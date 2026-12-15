import type { CSSProperties } from 'react';
import Link from 'next/link';
import {
  CONTEXT_ACTIONS_LEAD,
  contextActionHref,
  contextActions,
  type ContextActionContext,
  type ContextScreen,
} from '@campus/shared/src/contextActions';
import styles from './ContextActions.module.css';

export type ContextActionsProps = {
  screen: ContextScreen;
  ctx?: ContextActionContext;
  className?: string;
};

/**
 * 情境式快速動作列。
 * 全部都是真正的連結：只會開啟助理並帶入問題，
 * 任何寫入動作都由助理出示確認卡片後才會執行。
 * 沒有狀態，可在 server component 中直接使用。
 */
export function ContextActions({ screen, ctx, className }: ContextActionsProps) {
  const actions = contextActions(screen, ctx);
  if (actions.length === 0) return null;

  return (
    <nav
      aria-label={CONTEXT_ACTIONS_LEAD}
      className={className ? `${styles.root} ${className}` : styles.root}
      data-context-actions={screen}
    >
      <ul className={styles.list} role="list">
        {actions.map((action, index) => (
          <li
            key={action.id}
            className={styles.item}
            style={{ '--i': index } as CSSProperties}
          >
            <Link
              className={styles.pill}
              href={contextActionHref(action, screen)}
              prefetch={false}
              data-kind={action.kind}
            >
              {action.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export default ContextActions;
