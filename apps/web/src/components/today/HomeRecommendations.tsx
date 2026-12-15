'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, useRef, type CSSProperties } from 'react';
import {
  HOME_RECOMMENDATION_LABELS,
  type HomeRecommendation,
} from '@campus/shared/src/homeRecommendations';
import styles from './HomeRecommendations.module.css';

const SPRING_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

function prefersReducedMotion() {
  return (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function HomeRecommendations({
  recommendations,
  loading = false,
}: {
  recommendations: readonly HomeRecommendation[];
  loading?: boolean;
}) {
  const baseId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  // Card positions relative to the list, keyed by recommendation id, from the last commit.
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const order = recommendations.map((item) => item.id).join('\n');
  const previousOrder = useRef(order);

  // FLIP: when the ranked order changes, start each moved card at its old place
  // and let it settle into the new one, animating transform only.
  useLayoutEffect(() => {
    const list = listRef.current;
    const before = positions.current;
    const next = new Map<string, { x: number; y: number }>();
    positions.current = next;
    const reordered = previousOrder.current !== order;
    previousOrder.current = order;
    if (!list) return;
    const origin = list.getBoundingClientRect();
    const items = Array.from(list.children) as HTMLElement[];
    for (const element of items) {
      const id = element.dataset.id;
      if (!id) continue;
      const rect = element.getBoundingClientRect();
      next.set(id, { x: rect.left - origin.left, y: rect.top - origin.top });
    }
    if (!reordered || prefersReducedMotion()) return;
    for (const element of items) {
      const id = element.dataset.id;
      const from = id ? before.get(id) : undefined;
      const to = id ? next.get(id) : undefined;
      if (!from || !to || typeof element.animate !== 'function') continue;
      const dx = from.x - to.x;
      const dy = from.y - to.y;
      if (!dx && !dy) continue;
      element.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 420, easing: SPRING_EASING },
      );
    }
  });

  let content: React.ReactNode = null;
  if (recommendations.length) {
    content = (
      <section className={styles.section} aria-labelledby="home-recommendations-title">
        <h2 id="home-recommendations-title" className={styles.heading}>
          為你推薦
        </h2>
        <ul ref={listRef} className={styles.list}>
          {recommendations.map((item, index) => {
            const titleId = `${baseId}-${index}-title`;
            const detailId = `${baseId}-${index}-detail`;
            const reasonId = `${baseId}-${index}-reason`;
            return (
              <li
                key={item.id}
                data-id={item.id}
                className={styles.item}
                data-tone={item.tone}
                data-kind={item.kind}
                style={{ '--i': index } as CSSProperties}
              >
                <Link
                  href={item.href}
                  className={styles.card}
                  aria-label={item.actionLabel}
                  aria-describedby={[titleId, item.detail ? detailId : null, reasonId]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className={styles.kind} aria-hidden="true">
                    {HOME_RECOMMENDATION_LABELS[item.kind]}
                  </span>
                  <span className={styles.body}>
                    <span id={titleId} className={styles.title}>
                      {item.title}
                    </span>
                    {item.detail ? (
                      <span id={detailId} className={styles.cardDetail}>
                        {item.detail}
                      </span>
                    ) : null}
                    <span id={reasonId} className={styles.why}>
                      為什麼推薦：{item.reason}
                    </span>
                  </span>
                  <span className={styles.action} aria-hidden="true">
                    {item.actionLabel}
                  </span>
                </Link>
                {item.assistantPrompt ? (
                  <Link
                    href={'/ai-assistant?q=' + encodeURIComponent(item.assistantPrompt)}
                    className={styles.ask}
                    aria-describedby={titleId}
                  >
                    請 nuni 處理
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    );
  } else if (loading) {
    content = (
      <div className={styles.section} aria-busy="true">
        <p role="status" className={styles.srOnly}>
          正在整理推薦…
        </p>
        <div className={styles.list} aria-hidden="true">
          {[0, 1].map((index) => (
            <div key={index} className={styles.skeleton} style={{ '--i': index } as CSSProperties}>
              <span className={styles.skeletonKind}>
                <span className={styles.skeletonBar} data-size="kind" />
              </span>
              <span className={styles.body}>
                <span className={styles.skeletonLine} data-line="title">
                  <span className={styles.skeletonBar} data-size="title" />
                </span>
                <span className={styles.skeletonLine} data-line="small">
                  <span className={styles.skeletonBar} data-size="detail" />
                </span>
                <span className={styles.skeletonLine} data-line="small">
                  <span className={styles.skeletonBar} data-size="reason" />
                </span>
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  // One stable slot keeps Today's layout from shifting as the section appears or leaves.
  return <div className={styles.slot}>{content}</div>;
}
