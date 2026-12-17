import { keyPrefix, storeFromEnv, type KeyValueStore } from "@/lib/kv-store";
import {
  GRAPH_BASE,
  OAuthError,
  readIdTokenClaims,
  readOutlookConfig,
  redeemRefreshToken,
  randomToken,
  type GraphMe,
  type OutlookConfig,
  type TokenSet,
} from "@/lib/outlook-oauth";
import { openJson, sealJson } from "@/lib/secure-box";

// The stored Outlook connection: the mailbox owner's delegated refresh token (and the current access token), encrypted
// with AES-256-GCM before it is written to storage. Handles refresh with rotation, a cross-instance refresh lock,
// "reconnect required" when Microsoft revokes or expires the grant, and sending through Graph POST /me/sendMail.
// Nothing here logs or returns a token; errors carry codes and request IDs only.

export type ConnectionRecord = {
  v: 1;
  account: {
    /** OUTLOOK_SENDER at the time of connecting (lower-case); the record is only used while it still matches. */
    sender: string;
    upn: string;
    mail: string | null;
    displayName: string | null;
    oid: string;
    tid: string;
  };
  status: "connected" | "reconnect_required";
  refreshToken: string | null;
  accessToken: string | null;
  accessTokenExpiresAt: number;
  connectedAt: string;
  refreshedAt: string | null;
  /** Why a reconnect is needed: Microsoft error name and AADSTS numbers only. */
  problem: string | null;
};

export type OutlookDeps = {
  config: OutlookConfig;
  store: KeyValueStore;
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

const PURPOSE = "outlook-connection";
/** Refresh access tokens this long before they expire. */
const ACCESS_TOKEN_MARGIN_MS = 5 * 60_000;
const LOCK_TTL_MS = 20_000;
const LOCK_WAIT_MS = 8_000;
const LOCK_POLL_MS = 400;
export const GRAPH_TIMEOUT_MS = 20_000;

export const connectionKey = (env: NodeJS.ProcessEnv) => `${keyPrefix(env)}:outlook:connection`;
const refreshLockKey = (env: NodeJS.ProcessEnv) => `${keyPrefix(env)}:outlook:refresh-lock`;

/**
 * Builds the dependencies from the environment. On failure returns variable names / store problems only (safe to log).
 */
export function outlookDepsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; deps: OutlookDeps } | { ok: false; problems: string[] } {
  const config = readOutlookConfig(env);
  const store = storeFromEnv(env);
  const problems = [...(config.ok ? [] : config.problems), ...(store.ok ? [] : [store.problem])];
  if (!config.ok || !store.ok) return { ok: false, problems };
  return {
    ok: true,
    deps: { config: config.config, store: store.store, env, fetchImpl: fetch, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
  };
}

/** Outlook can't be used right now. `reason` decides what the admin page shows; the message is safe to log. */
export class OutlookUnavailableError extends Error {
  constructor(
    readonly reason: "not_connected" | "reconnect_required" | "wrong_account" | "config" | "transient",
    detail: string
  ) {
    super(detail);
    this.name = "OutlookUnavailableError";
  }
}

/** Graph refused or didn't answer the send. Message: status, Graph error code and request ID only. */
export class MailSendError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "MailSendError";
  }
}

/** `sealed` is the stored ciphertext; every write re-encrypts with a fresh IV, so it identifies this exact version. */
type Loaded = { state: "none" } | { state: "unreadable" } | { state: "ok"; record: ConnectionRecord; sealed: string };

export async function loadConnection(deps: OutlookDeps): Promise<Loaded> {
  const sealed = await deps.store.get(connectionKey(deps.env));
  if (!sealed) return { state: "none" };
  const record = openJson<ConnectionRecord>(sealed, deps.config.encryptionKey, PURPOSE);
  return record?.v === 1 ? { state: "ok", record, sealed } : { state: "unreadable" };
}

async function saveConnection(deps: OutlookDeps, record: ConnectionRecord): Promise<void> {
  await deps.store.set(connectionKey(deps.env), sealJson(record, deps.config.encryptionKey, PURPOSE));
}

/**
 * Writes `record` only if the stored connection is still exactly the version read before a token refresh. A
 * Disconnect or a fresh Connect that happened while the refresh was in flight therefore wins: it is never undone.
 */
function saveIfUnchanged(deps: OutlookDeps, before: string, record: ConnectionRecord): Promise<boolean> {
  return deps.store.compareAndSet(connectionKey(deps.env), before, sealJson(record, deps.config.encryptionKey, PURPOSE));
}

/** The stored connection changed during a refresh (disconnected or reconnected): go by what is stored now. */
async function tokenAfterConcurrentChange(deps: OutlookDeps): Promise<string> {
  const now = usableRecord(deps, await loadConnection(deps)); // throws not_connected etc. if it was disconnected
  if (freshEnough(deps, now)) return now.accessToken!;
  throw new OutlookUnavailableError("transient", "the Outlook connection changed during a token refresh; try again");
}

export async function deleteConnection(deps: OutlookDeps): Promise<void> {
  await deps.store.del(connectionKey(deps.env));
}

const sameAddress = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** True when the signed-in Microsoft account is the configured sender (by UPN or primary SMTP address). */
export function isConfiguredSender(config: OutlookConfig, me: GraphMe): boolean {
  return sameAddress(me.userPrincipalName, config.sender) || sameAddress(me.mail, config.sender);
}

/** Stores a fresh connection after the callback has verified tenant, nonce, account and granted scopes. */
export async function saveNewConnection(deps: OutlookDeps, tokens: TokenSet, me: GraphMe, tid: string): Promise<ConnectionRecord> {
  const record: ConnectionRecord = {
    v: 1,
    account: { sender: deps.config.sender.toLowerCase(), upn: me.userPrincipalName, mail: me.mail, displayName: me.displayName, oid: me.id, tid },
    status: "connected",
    refreshToken: tokens.refreshToken,
    accessToken: tokens.accessToken,
    accessTokenExpiresAt: tokens.expiresAt,
    connectedAt: new Date(deps.now()).toISOString(),
    refreshedAt: null,
    problem: null,
  };
  await saveConnection(deps, record);
  return record;
}

/** Throws unless the loaded connection can be used for the configured sender. */
function usableRecord(deps: OutlookDeps, loaded: Loaded): ConnectionRecord {
  if (loaded.state === "none") throw new OutlookUnavailableError("not_connected", "Outlook is not connected");
  if (loaded.state === "unreadable") {
    throw new OutlookUnavailableError("reconnect_required", "stored connection can't be decrypted (was OUTLOOK_TOKEN_ENCRYPTION_KEY changed?)");
  }
  const { record } = loaded;
  if (record.account.sender !== deps.config.sender.toLowerCase()) {
    throw new OutlookUnavailableError("wrong_account", "the connected account is not the current OUTLOOK_SENDER");
  }
  if (record.status !== "connected" || !record.refreshToken) {
    throw new OutlookUnavailableError("reconnect_required", `reconnect required (${record.problem ?? "no refresh token"})`);
  }
  return record;
}

const freshEnough = (deps: OutlookDeps, r: ConnectionRecord) => !!r.accessToken && r.accessTokenExpiresAt - deps.now() > ACCESS_TOKEN_MARGIN_MS;

/**
 * Returns a valid access token for the connected mailbox, refreshing (and rotating the refresh token) when needed.
 * Only one instance refreshes at a time; others wait briefly for its result. A dead grant marks the connection
 * "reconnect_required" and drops the tokens.
 */
export async function getAccessToken(deps: OutlookDeps, opts: { forceRefresh?: boolean } = {}): Promise<string> {
  const initial = usableRecord(deps, await loadConnection(deps));
  if (!opts.forceRefresh && freshEnough(deps, initial)) return initial.accessToken!;

  const lockKey = refreshLockKey(deps.env);
  const lockValue = randomToken(12);
  const locked = await deps.store.set(lockKey, lockValue, { ttlMs: LOCK_TTL_MS, onlyIfAbsent: true });

  if (!locked) {
    // Another request is refreshing: wait for it to store a newer token rather than refreshing twice.
    const deadline = deps.now() + LOCK_WAIT_MS;
    while (deps.now() < deadline) {
      await deps.sleep(LOCK_POLL_MS);
      const current = usableRecord(deps, await loadConnection(deps));
      if (freshEnough(deps, current) && current.refreshedAt !== initial.refreshedAt) return current.accessToken!;
      if (!opts.forceRefresh && freshEnough(deps, current)) return current.accessToken!;
    }
    // The holder may have crashed; its lock expires on its own. Refresh without it rather than fail the visitor.
  }

  try {
    // Re-read under the lock: the refresh token may have been rotated since the first read.
    const loaded = await loadConnection(deps);
    const current = usableRecord(deps, loaded);
    const before = loaded.state === "ok" ? loaded.sealed : "";
    if (current.refreshedAt !== initial.refreshedAt && freshEnough(deps, current)) return current.accessToken!;

    // Every write below is conditional (saveIfUnchanged): if the admin disconnected or reconnected while Microsoft was
    // answering, this refresh's result is discarded rather than written over theirs.
    const dead = { status: "reconnect_required" as const, refreshToken: null, accessToken: null, accessTokenExpiresAt: 0 };
    let tokens: TokenSet;
    try {
      tokens = await redeemRefreshToken(deps.config, current.refreshToken!, deps.fetchImpl, deps.now);
    } catch (err) {
      if (err instanceof OAuthError && err.kind === "reconnect") {
        if (!(await saveIfUnchanged(deps, before, { ...current, ...dead, problem: err.code }))) return tokenAfterConcurrentChange(deps);
        throw new OutlookUnavailableError("reconnect_required", `token refresh rejected: ${err.message}`);
      }
      if (err instanceof OAuthError) throw new OutlookUnavailableError(err.kind === "config" ? "config" : "transient", `token refresh failed: ${err.message}`);
      throw err;
    }

    // The refreshed ID token must still belong to the connected user.
    const claims = readIdTokenClaims(tokens.idToken);
    if (claims?.oid && claims.oid !== current.account.oid) {
      if (!(await saveIfUnchanged(deps, before, { ...current, ...dead, problem: "account_mismatch" }))) return tokenAfterConcurrentChange(deps);
      throw new OutlookUnavailableError("reconnect_required", "token refresh returned a different account");
    }

    const updated: ConnectionRecord = {
      ...current,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.expiresAt,
      // Microsoft normally rotates the refresh token; keep the old one if a response ever omits it.
      refreshToken: tokens.refreshToken ?? current.refreshToken,
      refreshedAt: new Date(deps.now()).toISOString(),
      problem: null,
    };
    if (!(await saveIfUnchanged(deps, before, updated))) return tokenAfterConcurrentChange(deps);
    return updated.accessToken!;
  } finally {
    if (locked) {
      const holder = await deps.store.get(lockKey).catch(() => null);
      if (holder === lockValue) await deps.store.del(lockKey).catch(() => undefined);
    }
  }
}

export type GraphMessage = {
  subject: string;
  body: { contentType: "HTML" | "Text"; content: string };
  toRecipients: { emailAddress: { address: string; name?: string } }[];
  replyTo?: { emailAddress: { address: string; name?: string } }[];
};

async function postSendMail(deps: OutlookDeps, accessToken: string, message: GraphMessage): Promise<Response> {
  try {
    return await deps.fetchImpl(`${GRAPH_BASE}/me/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message, saveToSentItems: true }),
      cache: "no-store",
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    throw new MailSendError(name === "TimeoutError" || name === "AbortError" ? `timeout after ${GRAPH_TIMEOUT_MS}ms` : "Graph unreachable");
  }
}

async function describeGraphFailure(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  const requestId = res.headers.get("request-id") ?? res.headers.get("client-request-id") ?? "n/a";
  return `status=${res.status} code=${body?.error?.code ?? "unknown"} requestId=${requestId}`;
}

/**
 * Sends `message` as the connected mailbox via POST /me/sendMail. Resolves only on 202 Accepted (queued by Exchange;
 * not proof of delivery). A 401 means the access token was rejected before anything was processed, so it is retried
 * exactly once with a freshly refreshed token; nothing else is retried (sendMail isn't idempotent).
 */
export async function sendAsConnectedMailbox(deps: OutlookDeps, message: GraphMessage): Promise<void> {
  let token = await getAccessToken(deps);
  for (let attempt = 1; ; attempt++) {
    const res = await postSendMail(deps, token, message);
    if (res.status === 202) return;
    const detail = await describeGraphFailure(res);
    if (res.status === 401 && attempt === 1) {
      token = await getAccessToken(deps, { forceRefresh: true });
      continue;
    }
    throw new MailSendError(detail);
  }
}

export type ConnectionStatus = {
  state: "not_connected" | "connected" | "reconnect_required" | "wrong_account" | "unreadable";
  account: { upn: string; displayName: string | null } | null;
  connectedAt: string | null;
  refreshedAt: string | null;
  problem: string | null;
};

/** What the admin page shows. Contains no tokens. */
export async function connectionStatus(deps: OutlookDeps): Promise<ConnectionStatus> {
  const loaded = await loadConnection(deps);
  if (loaded.state !== "ok") {
    return { state: loaded.state === "none" ? "not_connected" : "unreadable", account: null, connectedAt: null, refreshedAt: null, problem: null };
  }
  const r = loaded.record;
  const state =
    r.account.sender !== deps.config.sender.toLowerCase() ? "wrong_account" : r.status === "connected" && r.refreshToken ? "connected" : "reconnect_required";
  return {
    state,
    account: { upn: r.account.upn, displayName: r.account.displayName },
    connectedAt: r.connectedAt,
    refreshedAt: r.refreshedAt,
    problem: r.problem,
  };
}
