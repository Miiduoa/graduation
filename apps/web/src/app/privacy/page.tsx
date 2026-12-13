import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SERVICE_OPERATOR, SUPPORT_EMAIL } from '@/lib/legal';
import { ServiceLink, ServiceSection } from '@/components/services/ServiceWorkspace';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import { ExternalMark } from '@/components/ExternalMark';

export const metadata: Metadata = publicPageMetadata({
  title: '隱私權政策',
  description: 'nuni 的資料用途、第三方服務、保存範圍，以及查詢、更正與刪除申請方式。',
  path: '/privacy',
});

const sections: PolicySection[] = [
  {
    id: 'operator',
    title: '誰處理你的資料',
    content: (
      <p>
        本政策適用於 {SERVICE_OPERATOR} 提供的網站與 App。專題團隊與聯絡資料見{' '}
        <Link href="/about">營運資訊</Link>。隱私問題請寄至{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>；學校、TronClass、Google
        與外部店家另依各自政策處理其系統內的資料。
      </p>
    ),
  },
  {
    id: 'collection',
    title: '依你使用的功能蒐集',
    content: (
      <>
        <p>
          公開校園資訊可先以訪客身分瀏覽。需要帳號或個人資料的功能，依下列用途處理；不使用該功能時，不必為它提供資料。
        </p>
        <ul>
          <li>
            帳號與權限：登入服務提供的帳號識別碼、電子郵件、顯示名稱與頭像，以及你選擇的學校、角色申請及同意紀錄，用來登入、辨識本人與判斷可使用的服務。
          </li>
          <li>
            課務與校務連線：你自行輸入、匯入或授權讀取的課表、作業、成績、行程、學校帳號識別及連線憑證，用來顯示資料、同步與完成你要求的操作。
          </li>
          <li>
            AI
            與文件：你送出的問題、對話內容、選擇提供的課務脈絡、檔案或圖片，以及執行紀錄，用來辨識內容、產生回應與核對任務結果。
          </li>
          <li>
            社群、課程與店家：你主動發布的訊息、附件、繳交內容、活動報名、店家申請及訂單資訊，提供給該項功能中有權限的使用者或店家。
          </li>
          <li>
            裝置與服務維護：登入狀態、瀏覽器必要儲存、操作錯誤與安全紀錄。啟用推播時另處理通知權杖；選擇定位、拍攝或上傳時，才依該功能與裝置授權取得相關內容。
          </li>
          <li>客服與權利申請：你提供的聯絡信箱、問題與必要佐證，用來回覆、核對身分及處理請求。</li>
        </ul>
        <p>
          請勿在自由文字、附件或 AI
          對話中提供與任務無關的身分證號、付款卡號、密碼或他人的私人資料。一般登入不要求完整生日或監護人證件。
        </p>
      </>
    ),
  },
  {
    id: 'choices',
    title: '必要資料與你的選擇',
    content: (
      <p>
        不提供登入所需資料時，仍可瀏覽公開資訊，但無法使用本人課務等登入功能；不連結學校帳號，不會取得該帳號的校方資料。你可以拒絕定位、推播及雲端圖片辨識，改用不需該權限的功能。服務條款的接受不包含行銷、非必要追蹤或所有未來用途的概括同意。
      </p>
    ),
  },
  {
    id: 'school-connection',
    title: '學校帳號與連線',
    content: (
      <p>
        學校連線由你主動啟用，選擇校園本身不會取得學籍或私人課務。TronClass
        連結流程會把輸入的登入資訊送往對應學校服務驗證，並保存加密的連線憑證以維持連結；不把密碼另存為這項連結的長期資料。解除連結後，仍需依資料所在功能處理已匯入或自行保存的內容。刪除
        nuni 帳號不會刪除校方或 Google 帳號。
      </p>
    ),
  },
  {
    id: 'ai',
    title: '助理與雲端辨識',
    content: (
      <>
        <p>
          雲端模型處理時，問題與回應所需內容會傳至模型供應商。現有服務路徑包含 Groq、Google
          Gemini；部分助理備援與圖片辨識使用 Cloudflare Workers
          AI，依該功能啟用的服務而定。本機辨識功能會下載模型後在裝置處理輸入，與雲端辨識的資料流不同。雲端圖片辨識需在送出前取得你的明確選擇；圖片中仍可能包含你未裁切的個人資料。
        </p>
        <p>
          AI
          內容、任務紀錄與你主動送出的回饋可能保存在你使用的裝置或帳號服務，以提供歷史、接續任務與錯誤查核。不要把內容遮罩視為完全匿名，也不要上傳你無權提供的內容。若未來增加模型訓練或其他目的的資料使用，須另行說明範圍與選擇，不以本政策視為你已同意。
        </p>
      </>
    ),
  },
  {
    id: 'providers',
    title: '接收對象與處理地區',
    content: (
      <>
        <p>
          資料由執行服務所需的 nuni
          維運人員、經你授權的課程或店家參與者，以及受託技術服務處理。技術服務包含 Google 登入與
          Firebase、依功能設定啟用的 Supabase、前節列出的 AI 服務、本機 AI 功能下載模型時的 Hugging
          Face，以及開啟地圖時的 OpenStreetMap 圖磚服務。外部地圖與網站可接收到連線的
          IP、瀏覽器資訊及你向該服務提出的請求。
        </p>
        <p>
          雲端處理可能跨出台灣，依實際服務與供應商的處理地區運作，不能視為資料僅留在台灣。第三方的保存與處理條件可查閱{' '}
          <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
            Google
            <ExternalMark />
          </a>
          、
          <a href="https://supabase.com/privacy" target="_blank" rel="noopener noreferrer">
            Supabase
            <ExternalMark />
          </a>
          、
          <a href="https://groq.com/privacy-policy/" target="_blank" rel="noopener noreferrer">
            Groq
            <ExternalMark />
          </a>
          、
          <a
            href="https://www.cloudflare.com/privacypolicy/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Cloudflare
            <ExternalMark />
          </a>
          、
          <a href="https://huggingface.co/privacy" target="_blank" rel="noopener noreferrer">
            Hugging Face
            <ExternalMark />
          </a>{' '}
          與{' '}
          <a
            href="https://osmfoundation.org/wiki/Privacy_Policy"
            target="_blank"
            rel="noopener noreferrer"
          >
            OpenStreetMap Foundation
            <ExternalMark />
          </a>{' '}
          的說明。你可透過隱私申請詢問自己所使用功能的接收對象及處理範圍。
        </p>
        <p>
          nuni
          不出售你的個人資料。公開貼文與共同內容會依你使用的功能顯示給其他人；依法有必要提供資料時，僅處理與該要求有關的範圍。
        </p>
      </>
    ),
  },
  {
    id: 'retention',
    title: '保存期間與清除範圍',
    content: (
      <>
        <p>
          帳號、課務與你保存的內容，於相關服務目的存續且你保留該資料期間處理。裝置資料、登入工作階段、雲端內容與第三方服務各有不同生命週期，不存在適用所有資料的統一自動刪除天數。目的消失、期限屆滿或依法應刪除時，依資料種類處理刪除或停止利用。
        </p>
        <p>
          你可要求說明保存必要性、期間與刪除範圍。處理刪除申請時，會區分帳號內容、共同訊息、交易紀錄及依法或處理爭議所需保留的部分。外部系統資料及其他使用者已合法取得的副本，不會因
          nuni 的刪除操作同步消失。
        </p>
      </>
    ),
  },
  {
    id: 'storage',
    title: 'Cookie、通知與分析',
    content: (
      <>
        <p>
          網站目前使用登入、功能運作與偏好所需的儲存，未啟用廣告或網站行為分析 SDK。可在{' '}
          <Link href="/cookies">Cookie 與儲存設定</Link>{' '}
          查看用途及重設告知紀錄。這項網站設定不會更改手機 App 的獨立設定。
        </p>
        <p>
          手機 App 的診斷與分析行為依你安裝的版本及設定處理，不能以網站的設定推定 App
          已停止傳送。你可在裝置設定關閉推播，並透過 <Link href="/unsubscribe">通知與行銷退訂</Link>{' '}
          查看適用管道；帳號安全或完成你要求的交易所需通知，與行銷訊息分開處理。
        </p>
      </>
    ),
  },
  {
    id: 'minors',
    title: '未成年人',
    content: (
      <p>
        本網站的 Google 登入與學校帳密表單會要求使用者本人確認已滿 18
        歲並接受條款。目前尚未提供能核實法定代理人同意的自助流程。未滿 18
        歲者可瀏覽公開資訊；需要使用涉及個人資料的帳號服務時，請由法定代理人聯絡支援，先確認服務用途與適合的同意方式。尚未完成確認前，不以自行勾選代替法定代理人同意，也不要求上傳生日或證件來通過這個入口。其他既有
        App 或學校登入流程的限制，須依該版本與服務另外確認。
      </p>
    ),
  },
  {
    id: 'rights',
    title: '查詢、更正與刪除',
    content: (
      <>
        <p>
          你可申請查詢或閱覽、取得複製本、補充或更正、停止蒐集／處理／利用及刪除個人資料。請使用{' '}
          <Link href="/privacy/requests">個人資料申請</Link> 準備申請信，或直接寄至{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          。產生郵件草稿只準備信件內容；你寄出後才進入聯絡處理。
        </p>
        <p>
          核對申請人時只要求足以辨識本人及處理範圍的資訊，不要傳送密碼或完整證件。依個資法，查詢、閱覽或複製請求原則上於
          15 日內決定；更正、停止處理或刪除等請求原則上於 30
          日內決定。依法需要延長時，會說明原因及延長期間。
        </p>
        <p>
          已使用 App 送出帳號刪除且取得查詢碼者，可到{' '}
          <Link href="/account-deletion/status">刪除進度</Link> 查詢。查詢碼請自行保管。
        </p>
      </>
    ),
  },
  {
    id: 'changes',
    title: '政策更新',
    content: (
      <p>
        本頁標示內容更新日期。新的資料用途、第三方傳輸或可選功能，會在相關流程說明；需要另外同意時重新取得你的選擇。你的個資權利不因接受服務條款而被預先放棄。相關規定可查閱{' '}
        <a
          href="https://law.moj.gov.tw/LawClass/LawAll.aspx?PCode=I0050021"
          target="_blank"
          rel="noopener noreferrer"
        >
          個人資料保護法
          <ExternalMark />
        </a>
        。
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <PolicyDocument title="隱私權政策" sections={sections}>
      <ServiceSection title="管理資料與通知">
        <ServiceLink href="/privacy/manage" icon="profile">隱私與資料管理</ServiceLink>
        <ServiceLink href="/privacy/requests" icon="profile">個人資料申請</ServiceLink>
        <ServiceLink href="/cookies">Cookie 設定</ServiceLink>
        <ServiceLink href="/unsubscribe">通知與退訂</ServiceLink>
      </ServiceSection>
    </PolicyDocument>
  );
}
