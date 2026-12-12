'use client';

import { useWebLanguage } from '@/lib/useWebLanguage';
import Link from 'next/link';
import styles from '@/app/home.module.css';

export function SiteFooter() {
  const t = useWebLanguage();
  return (
    <footer className={styles.footer}>
      <span className={styles.footerBrand}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/mark.svg" alt="" width={20} height={20} />
        nuni
      </span>
      <nav aria-label="網站資訊">
        <Link href="/about">{t('營運資訊', 'About')}</Link>
        <Link href="/terms">{t('服務條款', 'Terms')}</Link>
        <Link href="/privacy">{t('隱私權政策', 'Privacy')}</Link>
        <Link href="/refunds">{t('退款政策', 'Refunds')}</Link>
        <Link href="/cookies">{t('Cookie 政策與設定', 'Cookie policy')}</Link>
        <Link href="/privacy/requests">{t('資料權利申請', 'Data requests')}</Link>
        <Link href="/account-deletion">{t('刪除帳號', 'Delete account')}</Link>
        <Link href="/unsubscribe">{t('取消通知訂閱', 'Unsubscribe')}</Link>
        <Link href="/licenses">{t('素材與授權', 'Licenses')}</Link>
        <Link href="/support">{t('支援', 'Support')}</Link>
        <Link href="/settings">{t('設定', 'Settings')}</Link>
      </nav>
    </footer>
  );
}
