// Super-admin = the SaaS operator (you), not a customer's account admin.
// Gated by SUPER_ADMIN_EMAILS (comma-separated, case-insensitive).

export function superAdminEmails(): string[] {
  return (process.env.SUPER_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return superAdminEmails().includes(email.trim().toLowerCase());
}
