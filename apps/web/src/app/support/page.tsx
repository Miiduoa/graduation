import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SupportQuestions } from './SupportQuestions';
import { SupportRequest } from './SupportRequest';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '支援',
  description: '帳號、資料權利、訂單與素材問題的聯絡方式。',
  path: '/support',
});

const sections: PolicySection[] = [
  {
    id: 'contact',
    title: '聯絡 nuni',
    content: (
      <p>
        請寄信至 <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        ，說明遇到問題的功能、發生時間及可重現步驟。附圖前請遮住無關的私人資料，不要傳送密碼、驗證碼、完整證件或付款卡號。這是電子郵件管道，沒有即時客服或自動回條。
      </p>
    ),
  },
  {
    id: 'privacy',
    title: '帳號與個人資料',
    content: (
      <p>
        查詢、複製、更正、停止利用及刪除請使用 <Link href="/privacy/requests">個人資料申請</Link>
        ；頁面會協助準備申請信，仍需由你寄出。已取得刪除查詢碼者可查看{' '}
        <Link href="/account-deletion/status">刪除進度</Link>。通知取消請見{' '}
        <Link href="/unsubscribe">通知與行銷退訂</Link>。
      </p>
    ),
  },
  {
    id: 'transactions',
    title: '訂單與權利問題',
    content: (
      <p>
        付款、取消與退款請先核對實際收款者，並參考 <Link href="/refunds">退款政策</Link>
        。素材權利與移除請見 <Link href="/licenses">素材與授權</Link>
        。提供訂單編號或內容網址即可開始查核，請勿一次寄送整份個人資料。
      </p>
    ),
  },
  {
    id: 'school',
    title: '學校事務',
    content: (
      <p>
        正式成績、選課、學籍、請假核准與原校方作業紀錄，由學校校務系統與各處室處理。若問題出在 nuni
        顯示或同步，可以聯絡我們查核；需更動正式校務紀錄時，請向課程教師或負責處室提出。
      </p>
    ),
  },
];
export default function SupportPage() {
  return (
    <PolicyDocument title="支援" sections={sections}>
      <SupportQuestions />
      <SupportRequest />
    </PolicyDocument>
  );
}
