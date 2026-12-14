import type { Metadata } from 'next';
import { PolicyDocument, type PolicySection } from '@/components/legal/PolicyDocument';
import { SUPPORT_EMAIL } from '@/lib/legal';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import { ExternalMark } from '@/components/ExternalMark';

export const metadata: Metadata = publicPageMetadata({
  title: '素材與授權',
  description: '字型、地圖、文件閱讀元件與使用者內容的來源說明。',
  path: '/licenses',
});

const sections: PolicySection[] = [
  {
    id: 'fonts',
    title: '介面字型',
    content: (
      <p>
        網站介面使用你裝置可用的系統字型；沒有額外從 Google Fonts
        下載字型檔。文件閱讀器顯示文件內字型時，另依該文件及閱讀元件的授權處理，不能將介面字型的說明套用到所有上傳文件。
      </p>
    ),
  },
  {
    id: 'map',
    title: '地圖資料',
    content: (
      <p>
        使用 OpenStreetMap 的地圖與校園建築資料保留來源署名：© OpenStreetMap
        貢獻者。資料授權與使用條件見{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap 著作權與授權說明
          <ExternalMark />
        </a>
        。地圖來源不等於校方實地測量或官方認證。
      </p>
    ),
  },
  {
    id: 'software',
    title: '文件閱讀與開源元件',
    content: (
      <p>
        文件閱讀元件隨附的授權及著作權聲明可在 <a href="/documents/LICENSES.txt">第三方授權聲明</a>{' '}
        完整查閱，包含 PDF.js、SheetJS 及其隨附資源。不同元件依各自授權使用；本頁不把它們改列成 nuni
        自有作品。
      </p>
    ),
  },
  {
    id: 'uploads',
    title: '圖片、品牌與上傳內容',
    content: (
      <p>
        學校、店家及其他品牌標識的權利由各權利人保有。使用者或店家提供的照片與附件，應具有分享權限；出現在本服務未授權其他人任意下載、轉售或再次發布。個別圖像的來源與授權應依該素材紀錄判斷。
      </p>
    ),
  },
  {
    id: 'report',
    title: '權利問題與移除申請',
    content: (
      <p>
        如認為內容侵害你的權利，請寄至{' '}
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('素材權利與移除申請')}`}>
          {SUPPORT_EMAIL}
        </a>
        ，提供內容網址、原作品或權利依據及可回覆的聯絡方式。請只提供核對所需資料；我們會依具體內容查核與處理。
      </p>
    ),
  },
];
export default function LicensesPage() {
  return <PolicyDocument title="素材與授權" sections={sections} />;
}
