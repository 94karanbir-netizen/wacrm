// ============================================================
// Brand configuration — the ONE place to rebrand the product.
//
// Change the defaults below (or set the NEXT_PUBLIC_BRAND_* env vars
// and rebuild) to put your own name, logo and colour on every screen,
// the browser tab, invite messages and the pricing page.
//
// NEXT_PUBLIC_* values are inlined at build time, so run
// `npm run build` again after changing them.
//
// Licence note: this product is built on the MIT-licensed "wacrm"
// template by Arnas Donauskas. The MIT licence lets you rename and sell
// it, but the original copyright notice in LICENSE must stay. See NOTICE.
// ============================================================

export interface BrandConfig {
  /** Product name shown in the sidebar, browser tab, emails and pricing page. */
  name: string;
  /** One-line description used for page metadata and the pricing page. */
  tagline: string;
  /** Path (under /public) or absolute URL of the logo image. */
  logoUrl: string;
  /** Main accent colour (hex) — used by the favicon and the pricing page. */
  primaryColor: string;
  /** Where customers write for help. Shown on billing and pricing pages. */
  supportEmail: string;
  /** Legal / billing name printed on the pricing page footer. */
  legalName: string;
  /** Credit to the open-source project this product is built on (keep it). */
  upstreamCredit: string;
}

export const BRAND: BrandConfig = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME || 'YourBrand',
  tagline:
    process.env.NEXT_PUBLIC_BRAND_TAGLINE ||
    'Shared inbox, broadcasts, AI replies and sales pipeline for your business chats.',
  logoUrl: process.env.NEXT_PUBLIC_BRAND_LOGO_URL || '/brand/logo.svg',
  primaryColor: process.env.NEXT_PUBLIC_BRAND_PRIMARY_COLOR || '#7c3aed',
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'support@example.com',
  legalName: process.env.NEXT_PUBLIC_BRAND_LEGAL_NAME || 'YourBrand',
  upstreamCredit:
    'Built on wacrm by Arnas Donauskas — MIT licence (https://github.com/ArnasDon/wacrm)',
};

/**
 * Replace the upstream product name ("wacrm") in UI copy with the
 * configured brand name. Applied to the whole message catalogue once at
 * load time (see src/i18n/request.ts and src/lib/i18n/translate.ts), so
 * translations don't need a {brand} placeholder in every string.
 */
export function brandText(text: string): string {
  if (BRAND.name === 'wacrm') return text;
  return text.replace(/\bwacrm\b/gi, BRAND.name);
}

/** Deep-apply `brandText` to a message catalogue (returns a new object). */
export function brandMessages<T>(messages: T): T {
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return brandText(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = walk(v);
      }
      return out;
    }
    return value;
  };
  const branded = walk(messages) as Record<string, unknown>;
  // The sidebar title is the product name itself.
  const sidebar = branded.Sidebar as Record<string, unknown> | undefined;
  if (sidebar && typeof sidebar === 'object') sidebar.title = BRAND.name;
  const meta = branded.Metadata as Record<string, unknown> | undefined;
  if (meta && typeof meta === 'object') meta.description = BRAND.tagline;
  return branded as T;
}
