import { safeTronClassHref } from '@/lib/tronClassIntegrationClient';
import styles from './tronclass.module.css';
import { ExternalMark, NEW_TAB_LABEL } from '@/components/ExternalMark';

export function tronClassTime(value: string | null): string {
  if (!value) return '未提供時間';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '未提供時間';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function SourceLink({ href, children, label, onOpen, primary = false }: { href: string | null; children: React.ReactNode; label?: string; onOpen?: () => void; primary?: boolean }) {
  const safe = safeTronClassHref(href);
  const name = label && !label.includes('另開分頁') ? label + NEW_TAB_LABEL : label;
  return safe ? (
    <a className={primary ? 'btn primary' : styles.sourceLink} href={safe} aria-label={name} target="_blank" rel="noopener noreferrer"
      onClick={onOpen} onAuxClick={onOpen && (event => { if (event.button === 1) onOpen(); })}>
      {children}
      <ExternalMark />
    </a>
  ) : null;
}
