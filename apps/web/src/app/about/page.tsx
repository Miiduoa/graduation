import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SERVICE_OPERATOR, SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import { ExternalMark } from '@/components/ExternalMark';

export const metadata: Metadata = publicPageMetadata({
  title: '營運資訊',
  description: 'nuni 專題團隊、服務聯絡方式與公開的營運資訊。',
  path: '/about',
});

const sections: PolicySection[] = [
  {
    id: 'team',
    title: '服務提供團隊',
    content: (
      <p>
        {SERVICE_OPERATOR}{' '}
        來自靜宜大學資訊管理學系，公開專題成員為楊世堅、周攸晨、顧晉瑋與吳容陞。程式儲存庫由顧晉瑋（Miiduoa）維護。團隊資訊見{' '}
        <a
          href="https://github.com/Miiduoa/graduation#專題團隊"
          target="_blank"
          rel="noopener noreferrer"
        >
          專案介紹
          <ExternalMark />
        </a>
        。nuni 為專題服務，並非學校官方行政機關。
      </p>
    ),
  },
  {
    id: 'contact',
    title: '聯絡與申訴',
    content: (
      <p>
        一般支援、隱私、交易查核與權利申請皆可聯絡{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        。這是電子郵件聯絡管道，並非即時客服。可先查看 <Link href="/support">支援</Link>、
        <Link href="/privacy/requests">個人資料申請</Link> 或 <Link href="/refunds">退款政策</Link>
        。
      </p>
    ),
  },
  {
    id: 'business',
    title: '公司與商業登記資訊',
    content: (
      <p>
        目前公開的是上述專題團隊資訊，尚未公告公司登記名稱、統一編號、代表人與營業地址。nuni
        未把學校地址列為公司營業地址，也未提供付費會員訂閱；未來若新增收費服務，須先公布可核對的交易業者與完整聯絡資訊。
      </p>
    ),
  },
  {
    id: 'scope',
    title: '學校與店家的角色',
    content: (
      <p>
        學校處理正式校務，店家處理其販售商品與收款；nuni
        提供功能整合及資訊入口。個別學校或店家的名稱出現在頁面，只標示該項資料來源；學校或店家未對
        nuni 全部服務提供背書。可用功能與資料來源請依各頁的具體說明判斷。
      </p>
    ),
  },
];
export default function AboutPage() {
  return <PolicyDocument title="營運資訊" sections={sections} />;
}
