import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Authenticated encryption (AES-256-GCM) for everything the server keeps outside its own memory: the stored Outlook
// refresh/access tokens, the admin session cookie and the OAuth state cookie. One secret (OUTLOOK_TOKEN_ENCRYPTION_KEY)
// is stretched with HKDF into a separate key per purpose, so a value sealed for one purpose can't be replayed as another.
// Any tampering, a wrong key or a wrong purpose makes open() return null; it never throws on bad input.

export const MIN_SECRET_LENGTH = 32;
const VERSION = "v1";

function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), `crest-line/${purpose}`, 32));
}

/** Encrypts and authenticates `plaintext`. The result is URL/cookie safe: `v1.<iv>.<ciphertext>.<tag>`. */
export function seal(plaintext: string, secret: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, purpose), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv, ciphertext, cipher.getAuthTag()].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

/** Decrypts a value produced by seal() with the same secret and purpose; null if it is malformed, altered or foreign. */
export function open(sealed: string | null | undefined, secret: string, purpose: string): string | null {
  if (!sealed) return null;
  const parts = sealed.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  try {
    const [iv, ciphertext, tag] = parts.slice(1).map((p) => Buffer.from(p, "base64url"));
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret, purpose), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** seal() for JSON values. */
export const sealJson = (value: unknown, secret: string, purpose: string) => seal(JSON.stringify(value), secret, purpose);

/** open() for JSON values; null on any failure, including invalid JSON. */
export function openJson<T>(sealed: string | null | undefined, secret: string, purpose: string): T | null {
  const text = open(sealed, secret, purpose);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
