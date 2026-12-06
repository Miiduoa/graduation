import type { Metadata } from 'next';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { BrowserPushUnsubscribe } from './BrowserPushUnsubscribe';
import { MarketingUnsubscribeDraft } from './MarketingUnsubscribeDraft';
import styles from '../servicePages.module.css';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '通知與行銷退訂',
  description: '取消這個瀏覽器的推播、調整帳號通知，或提出行銷訊息退訂。',
  path: '/unsubscribe',
});

export default function UnsubscribePage() {
  return (
    <SiteShell title="通知與行銷退訂" subtitle="依照訊息來源選擇取消方式；取消這個瀏覽器的推播不需要登入。">
      <article className={styles.document}>
        <section>
          <h2>這個瀏覽器的推播</h2>
          <p>取消這個瀏覽器向 nuni 訂閱的推播，不會刪除帳號、課務資料或變更其他裝置的設定。</p>
          <BrowserPushUnsubscribe />
          <p>這個操作不會更改瀏覽器的系統通知權限。要一併禁止此網站顯示通知，可到瀏覽器的網站設定關閉通知權限。</p>
        </section>
        <section>
          <h2>帳號內的通知選擇</h2>
          <p>登入後可到 <Link href="/settings?section=notifications">通知設定</Link> 調整已提供的通知類別。手機 App 的推播權限也可在手機系統設定中關閉。</p>
        </section>
        <section>
          <h2>不想再收到行銷訊息</h2>
          <p>
            如收到不想再收的 nuni 行銷訊息，請用收到訊息的信箱寄出下方草稿，
            或直接寫信至 <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>，主旨寫「行銷訊息退訂」。不需要登入，也不需要提供證件或密碼。
          </p>
          <MarketingUnsubscribeDraft />
          <p>開啟郵件草稿{/* ui-copy-allow: legal notice */}不代表已提出退訂，請核對後自行寄出。帳號安全或完成你要求的交易所需通知，與行銷訊息分開處理。</p>
        </section>
        <section>
          <h2>其他需要處理的事項</h2>
          <p>
            取消或退還店家訂單請見 <Link href="/refunds">退款政策</Link>；要刪除個人資料請到{' '}
            <Link href="/privacy/requests?right=delete">個人資料申請</Link>。外部店家或第三方服務的訂閱，需要向實際提供服務者取消。
          </p>
        </section>
      </article>
    </SiteShell>
  );
}
