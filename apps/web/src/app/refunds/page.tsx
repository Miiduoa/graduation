import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import { ExternalMark } from '@/components/ExternalMark';

export const metadata: Metadata = publicPageMetadata({
  title: '退款政策',
  description: '目前收費狀態、店家訂單取消與退款，以及消費問題的聯絡方式。',
  path: '/refunds',
});

const sections: PolicySection[] = [
  {
    id: 'current',
    title: '目前的收費狀態',
    content: (
      <p>
        一般 nuni
        帳號目前沒有付費會員訂閱，也沒有自動續訂費用。正式服務尚未提供平台線上刷卡與儲值，因此沒有可在
        nuni 取消的付費會員方案。若你看到不明扣款，請先核對帳單上的收款者與交易來源。
      </p>
    ),
  },
  {
    id: 'orders',
    title: '店家訂單與付款',
    content: (
      <p>
        到店付款訂單的送出回執，只記錄訂單已送出；款項尚未支付，店家也尚未接單。餐點價格、供應與取消條件依確認訂購時顯示的店家資訊處理；外部店家網站完成的交易，請向該收款店家提出退款。若爭議涉及
        nuni 顯示的內容、重複送單或錯誤紀錄，也可聯絡我們協助查核。
      </p>
    ),
  },
  {
    id: 'total',
    title: '先確認完整金額',
    content: (
      <p>
        支付前應看得到商品或服務、數量、單價、優惠、運送費或服務費、幣別與應付總額；需要定期扣款的方案還應顯示週期與取消方式。金額或交易對象不明時，請先向店家或支援確認。
      </p>
    ),
  },
  {
    id: 'rights',
    title: '解除契約與法定權利',
    content: (
      <p>
        符合消費者保護法的通訊交易，原則上可於收受商品或接受服務後 7
        日內依規定解除契約；例外須符合適用條件及告知要求。不能因服務在網路上提供，就一律排除退款。數位內容或一經提供即完成的線上服務，須符合法定例外並於提供前取得相應同意。易腐敗食品等商品的適用條件，也應由交易業者在訂購前說明。
      </p>
    ),
  },
  {
    id: 'request',
    title: '如何提出申請',
    content: (
      <p>
        請向實際收款者提供訂單編號、交易日期、金額與申請事項。如需 nuni 查核，請寄至{' '}
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('訂單與退款查詢')}`}>
          {SUPPORT_EMAIL}
        </a>
        。請遮住與查核無關的個資，不提供完整卡號、驗證碼或密碼。核對收款與交易狀態前，寄信只啟動查核；退款須在核對完成後才核准或退回。
      </p>
    ),
  },
  {
    id: 'law',
    title: '法規與其他取消方式',
    content: (
      <p>
        相關規定可查閱{' '}
        <a
          href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170001"
          target="_blank"
          rel="noopener noreferrer"
        >
          消費者保護法
          <ExternalMark />
        </a>{' '}
        與{' '}
        <a
          href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170012"
          target="_blank"
          rel="noopener noreferrer"
        >
          通訊交易解除權合理例外情事適用準則
          <ExternalMark />
        </a>
        。行銷或通知取消請見 <Link href="/unsubscribe">通知與行銷退訂</Link>；帳號資料請見{' '}
        <Link href="/privacy/requests">個人資料申請</Link>。
      </p>
    ),
  },
];
export default function RefundsPage() {
  return <PolicyDocument title="退款政策" sections={sections} />;
}
