import type { ReactNode } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { LEGAL_LINKS, POLICY_VERSION } from '@/lib/legal';
import pageStyles from '@/app/servicePages.module.css';
import styles from './PolicyDocument.module.css';

export type PolicySection = { id: string; title: string; content: ReactNode };

export function PolicyDocument({
  title,
  subtitle,
  sections,
  children,
}: {
  title: string;
  subtitle?: string;
  sections: readonly PolicySection[];
  children?: ReactNode;
}) {
  return (
    <SiteShell title={title} subtitle={subtitle}>
      <p className={styles.version}>
        更新日期：<time dateTime={POLICY_VERSION}>{POLICY_VERSION}</time>
      </p>
      {children ? <div className={styles.controls}>{children}</div> : null}
      <div className={pageStyles.documentLayout}>
        <nav className={pageStyles.contents} aria-label={`${title}章節`}>
          <p>本頁內容</p>
          <ol>
            {sections.map((section, index) => (
              <li key={section.id}>
                <a href={`#${section.id}`}>
                  <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                  {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <article className={`${pageStyles.document} ${styles.body}`} aria-label={`${title}內容`}>
          {sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`}>
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.content}
            </section>
          ))}
        </article>
      </div>
      <nav className={styles.related} aria-label="相關政策與營運資訊">
        {LEGAL_LINKS.map((link) => (
          <Link key={link.href} href={link.href}>
            {link.label}
          </Link>
        ))}
      </nav>
    </SiteShell>
  );
}
