import type { Metadata } from 'next';
import Link from 'next/link';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { CookiePreferences } from '@/components/privacy/CookiePreferences';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: 'Cookie 政策與儲存設定',
  description: '網站使用的必要儲存、告知紀錄及你的控制方式。',
  path: '/cookies',
});

const sections: PolicySection[] = [
  {
    id: 'purpose',
    title: '這些儲存做什麼',
    content: (
      <p>
        網站使用
        Cookie、瀏覽器本機儲存與快取，維持登入、辨識目前帳號、記住外觀與校園選擇，並保存你選用功能的資料。登入、課務內容與離線快取的用途不同，不能把它們全部視為廣告追蹤。
      </p>
    ),
  },
  {
    id: 'categories',
    title: '目前使用的類別',
    content: (
      <>
        <ul>
          <li>
            必要儲存：登入及安全工作階段、目前帳號、學校選擇、介面偏好，以及你要求保存的內容與離線資源。
          </li>
          <li>分析：目前網站未啟用網站行為分析 SDK。</li>
          <li>廣告：目前網站未啟用廣告追蹤 SDK。</li>
        </ul>
        <p>
          目前沒有可選的分析或廣告類別可開啟，因此不提供沒有實際用途的「全部接受」。若新增非必要類別，會先說明用途並取得相應選擇。
        </p>
      </>
    ),
  },
  {
    id: 'record',
    title: '選擇如何保存',
    content: (
      <p>
        本頁的告知紀錄保存在這個瀏覽器，包含政策版本與確認時間，最長 180
        天後重新顯示；不為這項紀錄新增個人識別碼。登入與功能資料另依各功能的生命週期保存，這 180
        天不是所有個資的刪除期限。
      </p>
    ),
  },
  {
    id: 'controls',
    title: '重設與清除',
    content: (
      <p>
        你可在上方重設告知紀錄。重設不會替你登出或刪除課務資料；若從瀏覽器清除所有網站資料，登入狀態、偏好與未同步的本機內容可能一併消失。更換瀏覽器、裝置或使用私密模式後，需要分別設定。
      </p>
    ),
  },
  {
    id: 'external',
    title: '外部服務與 App',
    content: (
      <p>
        Google 登入、外部地圖、校方或店家網站在其網域內的儲存由該服務管理。這個設定只適用於 nuni
        網站，不會更改手機 App 的診斷偏好或裝置權限。資料接收對象與權利申請見{' '}
        <Link href="/privacy">隱私權政策</Link>。
      </p>
    ),
  },
];
export default function CookiesPage() {
  return (
    <PolicyDocument
      title="Cookie 政策與儲存設定"
      subtitle="目前只使用提供功能所需的儲存，你可以隨時回來查看。"
      sections={sections}
    >
      <CookiePreferences />
    </PolicyDocument>
  );
}
