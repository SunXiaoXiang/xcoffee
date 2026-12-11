import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost';

const variantClass: Record<Variant, string> = {
  primary:
    'bg-[var(--color-brand)] text-[var(--color-cream)] hover:bg-[#2d1f18] disabled:opacity-50',
  secondary:
    'bg-white text-[var(--color-brand)] border border-[var(--color-brand)]/20 hover:bg-[var(--color-cream)]',
  ghost: 'bg-transparent text-[var(--color-brand)] hover:bg-black/5',
};

export function Button({
  className,
  variant = 'primary',
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex h-11 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] disabled:pointer-events-none',
        variantClass[variant],
        className,
      )}
      {...props}
    />
  );
}
