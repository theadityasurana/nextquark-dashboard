// Public base URL of this admin dashboard, without a trailing slash.
// ADMIN_URL overrides; on Vercel, VERCEL_PROJECT_PRODUCTION_URL is the project's
// production domain (set automatically), so a move to another Vercel project needs no edit.
export function adminUrl(): string {
  const explicit = process.env.ADMIN_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, "")
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  if (vercel) return `https://${vercel.replace(/\/+$/, "")}`
  return "https://admin.nextquark.in"
}
