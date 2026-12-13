import { BRAND } from '@/config/brand';
import { cn } from '@/lib/utils';

/**
 * The product logo from src/config/brand.ts (default: /public/brand/logo.svg).
 * Replace that file — or set NEXT_PUBLIC_BRAND_LOGO_URL — to rebrand.
 */
export function BrandLogo({
  className,
  size = 32,
}: {
  className?: string;
  size?: number;
}) {
  return (
    // A plain <img> keeps this working for SVGs and external URLs without
    // next/image remote-host configuration.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND.logoUrl}
      alt={`${BRAND.name} logo`}
      width={size}
      height={size}
      className={cn('shrink-0 rounded-lg object-contain', className)}
    />
  );
}
