"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CheckCircle, AlertTriangle, Mail } from "lucide-react";

// Client side of /admin/outlook. Talks only to /api/admin/outlook/*; never sees a token.

type Connection = {
  state: "not_connected" | "connected" | "reconnect_required" | "wrong_account" | "unreadable";
  account: { upn: string; displayName: string | null } | null;
  connectedAt: string | null;
  refreshedAt: string | null;
  problem: string | null;
};

type Status =
  | { configured: false; signedIn: false; problems: string[]; redirectUri: string }
  | { configured: true; signedIn: false; redirectUri: string }
  | { configured: true; signedIn: true; sender: string; recipient: string; storage: string; connection: Connection }
  | { configured: true; signedIn: true; error: string };

const RESULT_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Outlook is connected. Send a test email below and check that it arrives in the inbox." },
  cancelled: { ok: false, text: "Sign-in was cancelled. Nothing was changed." },
  expired: { ok: false, text: "That sign-in attempt expired or was opened in a different browser. Please start again." },
  wrong_account: { ok: false, text: "That Microsoft account isn't the website's configured sending mailbox, so it wasn't connected. Sign in with the sending mailbox's account." },
  no_mail_send: { ok: false, text: "Permission to send email wasn't granted, so nothing was connected. Start again and accept the requested permissions." },
  no_offline_access: { ok: false, text: "Microsoft didn't allow lasting access (offline_access), so nothing was connected. Start again and accept the requested permissions." },
  config_error: { ok: false, text: "Microsoft rejected the app's settings (client ID, client secret or redirect URI). See the setup guide; details are in the server logs." },
  signin_failed: { ok: false, text: "Sign-in didn't complete. Please try again; details are in the server logs." },
  storage_error: { ok: false, text: "Sign-in worked, but the connection couldn't be saved because storage is unavailable. Check the Redis connection, then try again." },
  not_configured: { ok: false, text: "The website's Outlook settings are incomplete. See the list below." },
  rate_limited: { ok: false, text: "Too many sign-in attempts. Please wait 15 minutes and try again." },
};

const STATE_LABELS: Record<Connection["state"], string> = {
  connected: "Connected",
  not_connected: "Not connected",
  reconnect_required: "Reconnect required",
  wrong_account: "Connected to a different account than OUTLOOK_SENDER: reconnect",
  unreadable: "Stored connection can't be read (encryption key changed?): reconnect",
};

const formatTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—";

const ink = (pct: number) => `color-mix(in srgb, var(--sky-ink) ${pct}%, transparent)`;

// The sign-in outcome arrives as ?result=… on this static page. It is read from the browser's URL without a hydration
// mismatch (the server snapshot is null) and kept for this page load, because the panel then removes it from the
// address bar: a reload, bookmark or Back visit must not show an outcome that is no longer true.
let resultOnArrival: string | null | undefined;
const noSubscription = () => () => {};
const readResultParam = () => {
  if (resultOnArrival === undefined) resultOnArrival = new URLSearchParams(window.location.search).get("result");
  return resultOnArrival;
};
const noResultOnServer = () => null;

async function fetchStatus(): Promise<Status | null> {
  try {
    const res = await fetch("/api/admin/outlook/status", { cache: "no-store" });
    return (await res.json()) as Status;
  } catch {
    return null;
  }
}

function Button({ children, onClick, href, variant = "primary", disabled }: {
  children: React.ReactNode; onClick?: () => void; href?: string; variant?: "primary" | "secondary"; disabled?: boolean;
}) {
  const style: React.CSSProperties =
    variant === "primary"
      ? { backgroundColor: "var(--color-button)", color: "var(--color-button-text)" }
      : { backgroundColor: "rgba(255,255,255,0.7)", color: "var(--sky-ink)", border: `1px solid ${ink(25)}` };
  const className = "inline-flex items-center justify-center px-5 py-3 text-xs font-medium tracking-widest font-cinzel transition-opacity disabled:opacity-60 hover:opacity-90";
  // A plain link (not next/link), so the sign-in route is never prefetched.
  if (href) return <a href={href} className={className} style={style}>{children}</a>;
  return <button type="button" onClick={onClick} disabled={disabled} className={className} style={style}>{children}</button>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 py-3" style={{ borderBottom: `1px solid ${ink(12)}` }}>
      <dt className="text-xs tracking-wider font-cinzel" style={{ color: "var(--color-accent)" }}>{label}</dt>
      <dd className="sm:col-span-2 text-sm break-words" style={{ color: "var(--sky-ink)" }}>{children}</dd>
    </div>
  );
}

/** Microsoft accepts plain http:// redirect URIs only for localhost. */
function isUsableRedirectUri(uri: string): boolean {
  try {
    const { protocol, hostname } = new URL(uri);
    return protocol === "https:" || hostname === "localhost";
  } catch {
    return false;
  }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    if (!navigator.clipboard) return; // not available on insecure origins; the text can still be selected
    navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <button type="button" onClick={copy} className="px-3 py-1 text-[10px] font-medium tracking-widest font-cinzel hover:opacity-90"
      style={{ backgroundColor: "rgba(255,255,255,0.7)", color: "var(--sky-ink)", border: `1px solid ${ink(25)}` }}>
      {copied ? "COPIED" : "COPY"}
    </button>
  );
}

/** First-time setup: the exact redirect URI Microsoft must know before it lets the sign-in return here. */
function RedirectUriHelp({ redirectUri }: { redirectUri: string }) {
  return (
    <div className="p-4 space-y-3 text-sm leading-relaxed"
      style={{ backgroundColor: "rgba(255,255,255,0.6)", border: `1px solid ${ink(15)}`, color: "var(--sky-ink)" }}>
      <p className="text-xs tracking-wider font-cinzel" style={{ color: "var(--color-accent)" }}>FIRST TIME? DO THIS IN MICROSOFT ENTRA FIRST</p>
      <p>
        Register this exact redirect URI, or Microsoft will refuse the sign-in (error AADSTS50011 or AADSTS500113):
        entra.microsoft.com → App registrations → your app → Authentication → Add Redirect URI → Web.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="px-2 py-1 text-xs break-all select-all" style={{ backgroundColor: "rgba(255,255,255,0.85)", border: `1px solid ${ink(15)}` }}>
          {redirectUri}
        </code>
        <CopyButton text={redirectUri} />
      </div>
      {!isUsableRedirectUri(redirectUri) && (
        <Notice ok={false}>
          Microsoft only allows plain http:// sign-in addresses on localhost. Open this page at
          http://localhost:3000/admin/outlook (not a network address) and connect from there.
        </Notice>
      )}
    </div>
  );
}

/**
 * A message box. With `takeFocus`, it is the result of something the admin just did: it receives focus when it appears,
 * so screen readers read it and keyboard focus isn't lost when the pressed button disappears (e.g. after Disconnect).
 * Give it a new `key` per result so each one appears (and takes focus) afresh.
 */
function Notice({ ok, children, takeFocus = false }: { ok: boolean; children: React.ReactNode; takeFocus?: boolean }) {
  const Icon = ok ? CheckCircle : AlertTriangle;
  const focusOnMount = useCallback((el: HTMLDivElement | null) => el?.focus(), []);
  return (
    <div ref={takeFocus ? focusOnMount : undefined} tabIndex={takeFocus ? -1 : undefined}
      role={takeFocus ? undefined : ok ? "status" : "alert"} className="flex gap-3 p-4 text-sm leading-relaxed outline-none"
      style={{ backgroundColor: ok ? "rgba(255,255,255,0.75)" : "#FEF2F2", border: `1px solid ${ok ? ink(20) : "#FCA5A5"}`, color: ok ? "var(--sky-ink)" : "#991B1B" }}>
      <Icon size={18} className="shrink-0 mt-0.5" />
      <div>{children}</div>
    </div>
  );
}

export default function OutlookAdminPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState(false);
  const resultParam = useSyncExternalStore(noSubscription, readResultParam, noResultOnServer);
  // Hide the sign-in outcome once the admin does something else on the page.
  const [resultDismissed, setResultDismissed] = useState(false);
  const result = resultDismissed ? null : resultParam;
  const [busy, setBusy] = useState<null | "test" | "disconnect" | "logout">(null);
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  // Bumped after every action to re-read the status.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);

  // Remove ?result= from the address bar once it has been read (see readResultParam). Next.js supports
  // history.replaceState and keeps its router in sync.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("result")) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    let active = true;
    fetchStatus().then((s) => {
      if (!active) return;
      if (s) setStatus(s);
      setLoadError(!s);
    });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const post = async (path: string) => {
    const res = await fetch(path, { method: "POST", cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; detail?: string; sentTo?: string };
    return { ok: res.ok && !!body.ok, body };
  };

  const sendTest = async () => {
    setResultDismissed(true);
    setBusy("test");
    setActionNotice(null);
    try {
      const { ok, body } = await post("/api/admin/outlook/test");
      setActionNotice(ok
        ? { ok: true, text: `Microsoft accepted the test email for ${body.sentTo}. Check that inbox. Only a message in the inbox proves delivery.` }
        : { ok: false, text: `The test email was not sent (${body.error ?? "error"}${body.detail ? `: ${body.detail}` : ""}).` });
    } catch {
      setActionNotice({ ok: false, text: "The test request failed. Check your connection and try again." });
    } finally {
      setBusy(null);
      reload();
    }
  };

  const disconnect = async () => {
    setResultDismissed(true);
    if (!confirmDisconnect) {
      setConfirmDisconnect(true);
      return;
    }
    setBusy("disconnect");
    setConfirmDisconnect(false);
    setActionNotice(null);
    try {
      const { ok } = await post("/api/admin/outlook/disconnect");
      setActionNotice(ok
        ? { ok: true, text: "Outlook was disconnected. The contact form can't send email until you connect again." }
        : { ok: false, text: "Disconnect failed. Please try again." });
    } finally {
      setBusy(null);
      reload();
    }
  };

  const logout = async () => {
    setResultDismissed(true);
    setBusy("logout");
    try {
      await post("/api/admin/outlook/logout");
    } finally {
      setBusy(null);
      setActionNotice(null);
      reload();
    }
  };

  const resultMessage = result ? RESULT_MESSAGES[result] ?? RESULT_MESSAGES.signin_failed : null;

  return (
    <section className="on-sky w-full"
      style={{ background: "linear-gradient(145deg, var(--color-primary-deep) 0%, var(--color-primary) 55%, var(--color-primary-light) 100%)" }}>
      <div className="max-w-3xl mx-auto px-6 py-20">
        <p className="text-xs tracking-[0.3em] mb-4 font-cinzel" style={{ color: "var(--color-accent)" }}>WEBSITE ADMIN</p>
        <h1 className="font-playfair text-4xl font-bold leading-tight mb-4" style={{ color: "var(--sky-ink)" }}>Outlook connection</h1>
        <div className="w-12 h-0.5 mb-6" style={{ backgroundColor: "var(--color-line)" }} />
        <p className="text-sm leading-relaxed mb-8" style={{ color: ink(80) }}>
          The contact form sends each enquiry from the firm&apos;s Outlook mailbox. Connect it once here by signing in with
          Microsoft as that mailbox&apos;s owner. Website visitors never sign in.
        </p>

        <div className="p-8 rounded-sm space-y-6"
          style={{ backgroundColor: "rgba(255,255,255,0.35)", border: "1px solid color-mix(in srgb, var(--color-line) 45%, transparent)", backdropFilter: "blur(8px)" }}>
          {resultMessage && <Notice key={`result-${result}`} ok={resultMessage.ok} takeFocus>{resultMessage.text}</Notice>}
          {actionNotice && <Notice key={`action-${actionNotice.text}`} ok={actionNotice.ok} takeFocus>{actionNotice.text}</Notice>}

          {loadError && <Notice ok={false}>Couldn&apos;t load the status. Refresh the page to try again.</Notice>}
          {!status && !loadError && <p className="text-sm" style={{ color: ink(70) }}>Loading…</p>}

          {status && !status.configured && (
            <div className="space-y-3">
              <Notice ok={false}>The website&apos;s Outlook settings are incomplete, so the contact form can&apos;t send email yet.</Notice>
              <ul className="list-disc pl-6 text-sm space-y-1" style={{ color: "var(--sky-ink)" }}>
                {status.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
              <p className="text-xs" style={{ color: ink(70) }}>Set these in Vercel (Settings → Environment Variables), then redeploy.</p>
              <RedirectUriHelp redirectUri={status.redirectUri} />
            </div>
          )}

          {status?.configured && !status.signedIn && (
            <div className="space-y-5">
              <p className="text-sm leading-relaxed" style={{ color: "var(--sky-ink)" }}>
                Sign in with the Microsoft 365 account that sends the website&apos;s emails. Signing in also connects (or
                reconnects) Outlook. Any other account is refused.
              </p>
              <RedirectUriHelp redirectUri={status.redirectUri} />
              <Button href="/api/admin/outlook/connect">SIGN IN WITH MICROSOFT &amp; CONNECT OUTLOOK →</Button>
            </div>
          )}

          {status?.configured && status.signedIn && "error" in status && (
            <Notice ok={false}>The connection status couldn&apos;t be read (storage problem). Check the Redis connection.</Notice>
          )}

          {status?.configured && status.signedIn && "connection" in status && (
            <>
              <dl>
                <Row label="STATUS">
                  <span className="inline-flex items-center gap-2 font-medium">
                    {status.connection.state === "connected"
                      ? <CheckCircle size={16} style={{ color: "#15803D" }} />
                      : <AlertTriangle size={16} style={{ color: "#B45309" }} />}
                    {STATE_LABELS[status.connection.state]}
                    {status.connection.problem ? ` (${status.connection.problem})` : ""}
                  </span>
                </Row>
                <Row label="SENDS AS">{status.connection.account?.upn ?? status.sender}</Row>
                <Row label="DELIVERS TO">{status.recipient}</Row>
                <Row label="CONNECTED">{formatTime(status.connection.connectedAt)}</Row>
                <Row label="LAST TOKEN REFRESH">{formatTime(status.connection.refreshedAt)}</Row>
                <Row label="TOKEN STORAGE">{status.storage === "redis" ? "Redis (encrypted)" : status.storage === "file" ? "Local file (development only, encrypted)" : status.storage}</Row>
              </dl>

              <div className="flex flex-wrap gap-3">
                {status.connection.state === "connected" ? (
                  <Button onClick={sendTest} disabled={busy !== null}>
                    <Mail size={14} className="mr-2" />{busy === "test" ? "SENDING…" : "SEND TEST EMAIL"}
                  </Button>
                ) : (
                  <Button href="/api/admin/outlook/connect">CONNECT OUTLOOK →</Button>
                )}
                {status.connection.state === "connected" && (
                  <Button href="/api/admin/outlook/connect" variant="secondary">RECONNECT</Button>
                )}
                {status.connection.state !== "not_connected" && (
                  <Button onClick={disconnect} variant="secondary" disabled={busy !== null}>
                    {busy === "disconnect" ? "DISCONNECTING…" : confirmDisconnect ? "CLICK AGAIN TO DISCONNECT" : "DISCONNECT"}
                  </Button>
                )}
                <Button onClick={logout} variant="secondary" disabled={busy !== null}>SIGN OUT</Button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
