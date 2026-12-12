import Link from 'next/link';
import styles from '@/app/home.module.css';

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <span className={styles.footerBrand}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/mark.svg" alt="" width={20} height={20} />
        nuni
      </span>
      <nav aria-label="網站資訊">
        <Link href="/about">營運資訊</Link>
        <Link href="/terms">服務條款</Link>
        <Link href="/privacy">隱私權政策</Link>
        <Link href="/refunds">退款政策</Link>
        <Link href="/cookies">Cookie 政策與設定</Link>
        <Link href="/privacy/requests">資料權利申請</Link>
        <Link href="/account-deletion">刪除帳號</Link>
        <Link href="/unsubscribe">取消通知訂閱</Link>
        <Link href="/licenses">素材與授權</Link>
        <Link href="/support">支援</Link>
        <Link href="/settings">設定</Link>
      </nav>
    </footer>
  );
}
