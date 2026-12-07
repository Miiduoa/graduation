'use client';

import type { ReactNode } from 'react';
import { StatusView } from './StatusView';

// Convenience wrappers over StatusView, kept for the existing ui exports.
// They use no emoji and only say what is known.

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
  size?: 'sm' | 'md' | 'lg';
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  size = 'md',
}: EmptyStateProps) {
  return (
    <StatusView
      kind="empty"
      icon={icon}
      title={title}
      description={description}
      action={action}
      secondaryAction={secondaryAction}
      size={size === 'sm' ? 'compact' : 'regular'}
    />
  );
}

interface ErrorStateProps {
  title?: string;
  message?: string;
  /** Required: an error always offers a retry. */
  onRetry: () => void;
  retryLabel?: string;
}

export function ErrorState({ title, message, onRetry, retryLabel }: ErrorStateProps) {
  return (
    <StatusView
      kind="error"
      title={title}
      description={message}
      onRetry={onRetry}
      retryLabel={retryLabel}
    />
  );
}

interface NoDataStateProps {
  title?: string;
  message?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export function NoDataState({ title = '目前沒有資料', message, action }: NoDataStateProps) {
  return <StatusView kind="empty" title={title} description={message} action={action} />;
}

interface NoSearchResultsProps {
  query: string;
  onClear?: () => void;
}

export function NoSearchResults({ query, onClear }: NoSearchResultsProps) {
  return (
    <StatusView
      kind="empty"
      title={`找不到「${query}」`}
      description="試試其他關鍵字。"
      action={onClear ? { label: '清除搜尋', onClick: onClear } : undefined}
    />
  );
}

export type { EmptyStateProps, ErrorStateProps, NoDataStateProps, NoSearchResultsProps };
