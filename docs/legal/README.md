# nuni 政策與資料處理紀錄

更新日期：2026-12-03。

本目錄記錄產品政策的來源、已核對的程式行為及尚缺證據。它不是法律認證、商店提交回執，亦不代表所有功能已部署。公開政策的可讀內容以對應 Web 頁面為準，不再維護與產品行為不符的雙語範本。

## 對外入口與原始碼

| 入口                | 內容                               | 原始碼                               |
| ------------------- | ---------------------------------- | ------------------------------------ |
| `/privacy`          | 資料類別、目的、接收者、權利與申請 | `apps/web/src/app/privacy/page.tsx`  |
| `/terms`            | 服務、帳號、內容權利與費用         | `apps/web/src/app/terms/page.tsx`    |
| `/refunds`          | 現有收費狀態、店家交易、退款規則   | `apps/web/src/app/refunds/page.tsx`  |
| `/cookies`          | Web 必要儲存與告知控制             | `apps/web/src/app/cookies/page.tsx`  |
| `/about`            | 具公開證據的團隊與聯絡資料         | `apps/web/src/app/about/page.tsx`    |
| `/licenses`         | 字型、地圖、隨附授權及權利申請     | `apps/web/src/app/licenses/page.tsx` |
| `/privacy/requests` | 準備資料權利申請信，不冒充已送出   | `apps/web/src/app/privacy/requests/` |
| `/unsubscribe`      | 通知與行銷停止方式                 | `apps/web/src/app/unsubscribe/`      |

版本與公開聯絡信箱集中於 `apps/web/src/lib/legal.ts`。`demohan513@gmail.com` 原已出現在 privacy、terms、support 及 account-deletion 頁面；本次未發送測試信，信箱可送達性仍未在本輪驗證。

## 依實作確認的差異

- 團隊姓名來自根目錄 README 的專題團隊。沒有公司登記或地址證據，不把學校地址當營業地址，不補造統編。
- 正式環境的外部付款在 `backend/functions/index.js` 使用 `EXTERNAL_PAYMENT_ENABLED = !isProductionRuntime()` 關閉。餐飲到店付款與外部店家訂購不等於平台線上扣款；本輪未執行真實金融交易。
- Web 未發現分析／廣告 SDK 初始化；Mobile 的分析套件與歷史預設不同，須分別盤點。新原生設定須重新建置才會進入安裝版本，不能由 Web 部署推論 App 已更新。
- TronClass 綁定保存加密工作階段，清除與期限受實際服務設定控制；不把所有資料承諾為固定 30／90 天全部刪除。
- 權利申請的郵件準備、App 已有刪除功能及伺服器刪除查詢，是不同能力，沒有 Web 一鍵刪除的證據就不顯示為已提供。
- 未成年人自助帳號限制是產品政策，不是把 GDPR 13／16 歲當台灣法律。未建立可驗證代理人流程前，不以一個自行勾選宣稱取得代理人同意。

第三方資料流見 [SDK 盤點](sdk-inventory.md)，素材來源與未完成證據見 [素材登錄](asset-register.md)。

## 2026-12-03 官方法源核對

- [個人資料保護法](https://law.moj.gov.tw/LawClass/LawAll.aspx?PCode=I0050021)：第 3、5、7、8、11、13、20 條，分別涉及權利、最少必要、同意舉證、告知、刪除、更正處理期限及行銷拒絕。官方頁標示部分新修條文尚未施行，不能把全文所有條文一律當已施行。
- [個資委員會第 8 條函釋](https://www.pdpc.gov.tw/News_Content/101/395/)：依兒童年齡理解程度告知；不得將預設自動上傳直接推定為同意。
- [民法](https://law.moj.gov.tw/LawClass/LawAll.aspx?PCODE=B0000001)：第 12、13、77 條。成年 18 歲；行為能力與法定例外需個別判斷。
- [消費者保護法](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170001) 第 18、19、19-2 條及 [通訊交易解除權合理例外情事適用準則](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0170012)：先揭露交易條件，不以「數位服務」概括排除解除權。
- [W3C Privacy Principles](https://www.w3.org/TR/privacy-principles/)：同意與撤回的控制、必要資料與非必要目的分開。
- [WCAG 2.2](https://www.w3.org/TR/wcag/)：文字替代、鍵盤操作、焦點及對比。本輪修改不能當作全站 AA 驗證。

## 尚需部署或營運證據

1. 確認實際資料蒐集者的完整法律身分、有效聯絡資訊；若開始收費，補齊業者、代表人與營業所資訊。
2. 依正式部署核對 Firebase／Supabase／AI 各服務實際啟用情形、處理國家、DPA 與次處理者。原始碼預設區域不能代替雲端專案實際所在地。
3. 為每類資料指定可執行的保存期限、負責人、備份及清除證據；本次沒有憑空補上天數。
4. 用實際收到的申請驗證身分核對、準駁通知、必要保留說明與處理期限；寄信草稿不是已建立工單。
5. 若需支援未成年人帳號，建立法定代理人的身分與同意驗證、撤回及紀錄保存流程，並避免過度蒐集證件。
6. 完成原生 App 重建、SDK 網路行為與商店揭露核對；在指定瀏覽器／裝置驗證鍵盤、讀屏、放大與色彩對比。

## 歷史文件

過往草稿中的虛構團隊職務、未證實支付整合、IDFA、匿名分析、固定保存期限、SLA、強制仲裁與全面合規宣稱已移除；歷史內容仍可由 Git 記錄查閱。`app-store-review-notes.md` 保留 2026-10-08 的具版本來源準備紀錄，必須重新對照待上傳版本，不能當成目前商店狀態。
