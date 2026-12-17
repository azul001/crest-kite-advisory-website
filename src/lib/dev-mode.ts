/**
 * True only under `next dev` (npm run dev) on your own computer. Never true in a Vercel deployment (Vercel sets
 * VERCEL=1 and serves production builds) or under `next start` (NODE_ENV=production).
 *
 * Local testing uses it to switch off the time-based protections that only get in the way there (the contact form's
 * rate limit and minimum fill time) and to tell the developer why a send failed. Production keeps all of them.
 */
export function isLocalDevServer(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.VERCEL && env.NODE_ENV === "development";
}
