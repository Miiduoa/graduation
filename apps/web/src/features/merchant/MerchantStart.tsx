import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import styles from './MerchantStart.module.css';

const steps = ['填寫申請', '審核進度', '準備店面', '確認開店'];

const applicationFields = [
  ['學校與校區', '申請場域、校區／營運區域'],
  ['門市名稱與地址', '品牌、門市／櫃位名稱、實際營業地址或校內位置'],
  ['營業型態與登記資料', '營業型態、登記名稱／負責單位'],
  ['聯絡方式', '聯絡人、電子信箱、電話'],
];

export function MerchantStart() {
  return (
    <SiteShell title="在 nuni 開店" showAcademicNavigation={false}>
      <div className={styles.start}>
        <nav className={styles.actions} aria-label="店家開店入口">
          <Link className={`btn btn-primary ${styles.primary}`} href="/merchant/apply">
            開始申請
          </Link>
          <Link className={styles.returnLink} href="/merchant/workspace?view=locations">
            我的門市
          </Link>
          <Link
            className={styles.returnLink}
            href="/merchant/workspace?view=applications#merchant-applications-title"
          >
            申請進度
          </Link>
        </nav>

        <div className={styles.sections}>
          <section className={styles.section} aria-labelledby="merchant-start-steps-title">
            <h2 id="merchant-start-steps-title">開店流程</h2>
            <ol className={styles.steps}>
              {steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>

          <section className={styles.section} aria-labelledby="merchant-start-fields-title">
            <h2 id="merchant-start-fields-title">申請資料</h2>
            <dl className={styles.fields}>
              {applicationFields.map(([name, fields]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{fields}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </SiteShell>
  );
}
