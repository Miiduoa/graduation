import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import styles from '../servicePages.module.css';

export const metadata: Metadata = publicPageMetadata({
  title: '刪除帳號',
  description: '如何刪除你在 nuni 的帳號資料',
  path: '/account-deletion',
});

export default function AccountDeletionPage() {
  return (
    <SiteShell title="刪除帳號" subtitle="刪的是你在 nuni 的資料，不是 Google 帳號，也不是學校學籍。">
      <article className={styles.document}>
        <section>
          <h2>在網站提出申請</h2>
          <p>
            <Link href="/privacy/requests?right=delete">準備刪除資料申請</Link>，
            確認要處理的資料範圍，再用原登入信箱自行寄出。網站目前不提供一鍵刪除全部帳號資料，
            準備草稿也{/* ui-copy-allow: legal notice */}不代表已寄送或完成刪除。受理後會先核對本人、處理範圍及需要保留的紀錄。
          </p>
        </section>
        <section>
          <h2>已安裝手機 App</h2>
          <p>
            手機 App 提供帳號刪除流程，會先顯示匯出資料選擇、刪除範圍與操作確認。
            尚未完成的訂單、款項或你持有的管理權可能需要先處理；共享內容、交易及依法需保存的紀錄，依頁面說明辦理。
          </p>
        </section>
        <section>
          <h2>查刪除進度</h2>
          <p>
            若你已經送出刪除請求並拿到查詢碼，可到 <Link href="/account-deletion/status">刪除進度</Link>
            查詢，不需要登入。這一頁不會顯示你是誰，也不會列出資料內容。
          </p>
        </section>
        <section>
          <h2>用信件提出</h2>
          <p>
            不論是否能登入，都可以直接來信 <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>{' '}
            ，主旨寫「刪除帳號」。請優先用原登入信箱寄出，不要附上密碼、完整證件或與申請無關的資料。
            如需其他核對方式，請在信中說明。
          </p>
        </section>
        <section>
          <h2>刪不掉的東西</h2>
          <p>學校帳號、TronClass、e 校園與其他服務的資料不會一併刪除，需要向各系統分別申請。</p>
        </section>
      </article>
    </SiteShell>
  );
}
