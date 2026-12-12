'use client';

import { forwardRef, ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './Button.module.css';

/**
 * Figma 2026.12 mapping: Primary = `primary`, Secondary = `secondary` (soft green),
 * Ghost (white) = `default`, Danger = `danger`, text-only = `ghost`.
 * `inverse` / `onBrand` sit on a brand-filled card (NextActionCard).
 */
type ButtonVariant =
  | 'default'
  | 'primary'
  | 'secondary'
  | 'success'
  | 'danger'
  | 'ghost'
  | 'outline'
  | 'inverse'
  | 'onBrand';
/** `action` is the 52px / radius 16 Figma button. */
type ButtonSize = 'sm' | 'md' | 'lg' | 'action';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  iconPosition?: 'left' | 'right';
  fullWidth?: boolean;
  children?: ReactNode;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'default',
      size = 'md',
      loading = false,
      icon,
      iconPosition = 'left',
      fullWidth = false,
      disabled,
      className = '',
      children,
      style,
      ...props
    },
    ref,
  ) => {
    return (
      <button
        {...props}
        ref={ref}
        aria-busy={loading || props['aria-busy']}
        disabled={disabled || loading}
        className={[
          'btn',
          styles.button,
          styles[variant],
          styles[size],
          loading ? styles.loading : '',
          fullWidth ? styles.fullWidth : '',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        style={style}
      >
        {icon && iconPosition === 'left' && icon}
        {children}
        {icon && iconPosition === 'right' && icon}
        {loading && <span className={styles.activity} aria-hidden="true" />}
      </button>
    );
  },
);

Button.displayName = 'Button';

/**
 * The same classes for a link that looks like a button (`<Link className={buttonClassName(...)}>`),
 * so link actions keep the Figma variants without a global stylesheet.
 */
function buttonClassName({
  variant = 'default',
  size = 'md',
  fullWidth = false,
}: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean } = {}): string {
  return ['btn', styles.button, styles[variant], styles[size], fullWidth ? styles.fullWidth : '']
    .filter(Boolean)
    .join(' ');
}

function LoadingSpinner({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={styles.spinner}
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="31.4 31.4"
        opacity="0.2"
      />
      <path
        d="M12 2a10 10 0 0 1 10 10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export { Button, LoadingSpinner, buttonClassName };
export type { ButtonProps, ButtonVariant, ButtonSize };
