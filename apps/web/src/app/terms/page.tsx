import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SERVICE_OPERATOR, SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '服務條款',
  description: 'nuni 服務範圍、帳號使用、內容權利與交易條件。',
  path: '/terms',
});

const sections: PolicySection[] = [
  {
    id: 'service',
    title: '服務與提供者',
    content: (
      <p>
        {SERVICE_OPERATOR} 提供校園資訊、課務整理、AI 助理及依帳號權限開放的功能。團隊資訊見{' '}
        <Link href="/about">營運資訊</Link>
        。可使用的服務依學校、帳號、裝置版本與頁面所示狀態而定；nuni
        並非學校機關，選擇學校{/* ui-copy-allow: legal notice */}不代表已取得校籍驗證。
      </p>
    ),
  },
  {
    id: 'account',
    title: '帳號與使用資格',
    content: (
      <p>
        本網站的 Google 登入與學校帳密表單會要求使用者本人確認已滿 18
        歲並接受條款。目前尚未提供能核實法定代理人同意的自助流程；未成年人可先瀏覽公開資訊，並由法定代理人聯絡支援確認。請提供處理服務所需的正確資訊，妥善保管登入與查詢碼。僅可連結本人或已獲合法授權的帳號；不得冒用身分、越權存取、干擾他人或散布違法及侵權內容。
      </p>
    ),
  },
  {
    id: 'consent',
    title: '條款與可選資料用途',
    content: (
      <p>
        登入流程提供條款與隱私權政策供你閱讀並主動選擇。接受條款不等於訂購、同意行銷或授權所有 AI
        操作；定位、雲端圖片辨識及其他可選資料用途，在相應功能另外說明。個資處理與權利申請見{' '}
        <Link href="/privacy">隱私權政策</Link>。
      </p>
    ),
  },
  {
    id: 'actions',
    title: '校務、AI 與執行結果',
    content: (
      <p>
        AI
        會依可取得的來源產生回應，內容可能不完整或需要修正。作業、成績、出缺席及正式公告，請核對原始課程或學校紀錄。確認操作前，先檢查對象、內容及影響；以實際成功回執判斷是否完成，不能把草稿、準備計畫或等待店家確認視為已繳交、已核准或已付款。
      </p>
    ),
  },
  {
    id: 'content',
    title: '你提供的內容與權利',
    content: (
      <p>
        你保有自己內容原有的權利，並應具有上傳及分享的權限。為提供你選擇的服務，nuni
        得在該功能必要範圍內保存、處理及顯示內容給有權使用的對象。這{/* ui-copy-allow: legal notice */}不代表授權任何人任意轉售或公開你的私人資料。涉及侵權或不當公開時，可透過{' '}
        <Link href="/support">支援</Link> 提供頁面位置與必要說明；第三方素材資訊見{' '}
        <Link href="/licenses">素材與授權</Link>。
      </p>
    ),
  },
  {
    id: 'charges',
    title: '費用與交易',
    content: (
      <p>
        目前一般 nuni
        帳號沒有付費會員訂閱，正式服務尚未提供平台線上刷卡與儲值。店家到店付款或外部訂購，須依確認頁顯示的交易對象、項目與總額判斷。新增收費或續訂須在訂購前另行明確說明並取得選擇，不會以瀏覽、登入或條款同意替代訂購。取消與退款見{' '}
        <Link href="/refunds">退款政策</Link>。
      </p>
    ),
  },
  {
    id: 'changes',
    title: '服務調整與停止使用',
    content: (
      <p>
        功能可能因來源異動、維護或資訊安全需要調整；涉及使用者權益的重要條件會在相關入口說明。若發現帳號遭濫用，可能限制相關功能以保護資料，並提供聯絡處理管道。你可停止使用、解除可用的帳號連結或提出{' '}
        <Link href="/privacy/requests">資料處理申請</Link>
        ；停止使用本身{/* ui-copy-allow: legal notice */}不會自動刪除雲端或外部帳號的資料。
      </p>
    ),
  },
  {
    id: 'disputes',
    title: '問題與爭議處理',
    content: (
      <p>
        服務問題與申訴請寄至 <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        ，附上問題發生的頁面及必要紀錄。台灣使用者的契約與消費者權益依中華民國法律處理；本條款不排除法律保障的請求、申訴或訴訟管道，也不要求預先放棄個資或消費者權利。
      </p>
    ),
  },
];
export default function TermsPage() {
  return (
    <PolicyDocument
      title="服務條款"
      subtitle="使用哪些服務、確認哪些操作，以及遇到問題時如何處理。"
      sections={sections}
    />
  );
}
