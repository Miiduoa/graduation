'use client';

import { forwardRef } from 'react';
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';
import styles from './Card.module.css';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'outlined' | 'filled' | 'inset' | 'accent';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  hoverable?: boolean;
  clickable?: boolean;
  children: ReactNode;
}

const variantClass: Record<NonNullable<CardProps['variant']>, string | undefined> = {
  default: undefined,
  elevated: styles.elevated,
  outlined: undefined,
  filled: styles.filled,
  inset: styles.inset,
  accent: styles.accent,
};

const paddingClass: Record<NonNullable<CardProps['padding']>, string> = {
  none: styles.paddingNone,
  sm: styles.paddingSm,
  md: styles.paddingMd,
  lg: styles.paddingLg,
};

const Card = forwardRef<HTMLDivElement, CardProps>(
  (
    {
      variant = 'default',
      padding = 'md',
      hoverable = true,
      clickable = false,
      className,
      children,
      ...props
    },
    ref,
  ) => (
    <div
      ref={ref}
      {...props}
      className={[
        styles.card,
        variantClass[variant],
        paddingClass[padding],
        hoverable ? styles.hoverable : undefined,
        clickable ? styles.clickable : undefined,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  ),
);

Card.displayName = 'Card';

interface CardHeaderProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  icon?: ReactNode;
}

function CardHeader({ title, subtitle, action, icon }: CardHeaderProps) {
  return (
    <div className={styles.header}>
      <div className={styles.headerMain}>
        {icon && (
          <div className={styles.headerIcon} aria-hidden="true">
            {icon}
          </div>
        )}
        <div>
          <h3 className={styles.title}>{title}</h3>
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
        </div>
      </div>
      {action && <div className={styles.headerAction}>{action}</div>}
    </div>
  );
}

function CardContent({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={style}>{children}</div>;
}

function CardFooter({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div className={styles.footer} style={style}>
      {children}
    </div>
  );
}

export { Card, CardHeader, CardContent, CardFooter };
export type { CardProps, CardHeaderProps };
