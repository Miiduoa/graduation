# Figma 全畫面與程式路由對照 — 2026-12-12

這份清冊用來逐頁接續開發與防止功能遺漏。它不是「所有頁面已實作完成」的驗收報告。

程式基線：[`17cadee324e5b288bba28740c326f42021f07255`](https://github.com/Miiduoa/graduation/commit/17cadee324e5b288bba28740c326f42021f07255)（PR #1142）。
設計來源：[nuni Figma](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni)，本輪直接取得手機頁 `2:2` 與桌面頁 `2:3` 的 metadata。
本輪路由對照另外納入新檔 `apps/web/src/app/classroom/review/page.tsx`；以下基底缺口敘述仍保留版本界線，新頁的實際驗收另附證據。

## 覆蓋範圍

| 項目 | 本輪實際數量 | 證據界線 |
| --- | ---: | --- |
| 產品畫面 | 298 | M210、N46、D42；排除封面與規格卡 |
| 部分操作提案 | 29 | 保持提案標記，不得視為正式能力 |
| Web 路由 | 142 | 實際 `page.tsx`，含舊入口、回跳及示範 |
| Web 已有流程對照 | 134 | 同一流程可有多張狀態畫面，不是逐頁視覺通過 |
| Web 尚無獨立畫面 | 8 | 保留原路由並明列待補，不隱藏遺漏 |
| 原生 canonical route | 137 | 中央 tab 對照，不等於已註冊／可達／可操作 |
| 原生靜態註冊位置 | 225 | 176 個去重字面量名稱，未含動態註冊 |
| 本清冊新增視覺／互動驗收 | 0 | 僅靜態盤點；實際開發的驗收另依當輪證據 |

完整機讀資料：[figma-page-coverage-20261212.json](figma-page-coverage-20261212.json)。

## 開發優先與已知缺口

1. **原生我的 N13**：Web 我的已有前輪設計驗證；原生需核對學生證、NFC、學校帳號、好友、宿舍、記憶、留意、助理權限與隱私入口，不能只保留兩組舊帳號清單。
2. **助理權限 N04／M206／M208–210**：沿用平台／學校權限與保存契約；補齊 Figma 分區、開關、未保存、失敗保留與重試狀態。原始頁仍有通用卡片與大量說明，不能視為畫稿已落地。
3. **教師 D03、D05、D13**：各課批閱已存在；本基底跨課程批閱聚合未有實作。題庫、規準、測驗管理三條 Web route 仍使用 `UnavailableCourseTool`。
4. **店家 D06–D08、D16–D18、D32–D35**：接單、收退款及交班 handler 已有，先保留並對照。線上補件重送及營業後菜單／庫存編輯仍缺 API，不以初次建置取代。
5. **留意、記憶、提醒 N02–N05、N21–N31、N37–N42**：保留資料來源與裝置／帳號範圍、未知寫入、清除確認及提醒排程結果；這些頁不能只做開關造型。
6. **課務與官方交接 M146–M160、M190–M200**：點名 transport 與入口已在前輪修正，應接續驗證；官方測驗作答與教師管理仍依校方能力，冷啟動未確認簽到保存尚待補。
7. **行政／宿舍／平台 D09–D12、D18–D20、D41**：保留棟別、學校、指派與代操作範圍；跨處室案件、維修廠商派工與全服務健康中心另建資料契約。

以上缺口固定於基底版本；本輪其他改動完成後，應另附 commit、測試與畫面證據，不回寫成基底已完成。

## 已有工作應保留

Web 四入口、助理三欄及目前掛載工作區的對話歷史、Web 我的、原生 N34 外觀語言、原生 TronClass 點名 transport、測驗讀取及外宿撤回已有實作與前輪有限範圍測試。重設計應組合這些來源，避免改回舊契約。前輪測試不是本輪所有 Figma 畫面通過。

## 逐畫面來源與下一步

每列「來源」是可讀取的流程實作，並非完成狀態。`提案` 需另補能力；所有列仍需高保真設計內容、畫面檢視與真實互動驗證。機讀檔保留原圖層名稱與 action 名稱，供後續逐細節讀取，不能把名稱當成實際可點擊。

### 手機 Web／共用產品畫面

| 畫面 | 流程與來源 | 狀態／待辦 |
| --- | --- | --- |
| [M01 · 校園生活，從這裡開始。](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-14) | 登入與同意<br>[實作來源](../../apps/web/src/components/legal/AccountConsent.tsx) | 靜態對照，未視覺／互動驗收。對照登入方式、必填同意、取消、回跳、連線過期與失敗；保留原目標及已驗證的帳號範圍。 |
| [M02 · 登入學校帳號](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-46) | 登入與同意<br>[實作來源](../../apps/web/src/components/legal/AccountConsent.tsx) | 靜態對照，未視覺／互動驗收。對照登入方式、必填同意、取消、回跳、連線過期與失敗；保留原目標及已驗證的帳號範圍。 |
| [M03 · 正在準備你的課務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-79) | 登入與同意<br>[實作來源](../../apps/web/src/components/legal/AccountConsent.tsx) | 靜態對照，未視覺／互動驗收。對照登入方式、必填同意、取消、回跳、連線過期與失敗；保留原目標及已驗證的帳號範圍。 |
| [M04 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-119) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M05 · 課務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-218) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M06 · 資料庫管理](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-347) | 課程工作區<br>[實作來源](../../apps/web/src/features/tronclass/SchoolCourseWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對課程內教材、作業、測驗、出席、成員與返回路徑；保留閱讀位置與來源角色權限。 |
| [M07 · 課務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-417) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M08 · 課表](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-527) | 課表與個人行程<br>[實作來源](../../apps/web/src/components/timetable/PersonalTimetable.tsx) | 靜態對照，未視覺／互動驗收。核對週視圖、手機重排、衝堂、個人行程、空課表與返回位置；校方課程和個人行程不能混寫。 |
| [M09 · 資料庫正規化練習](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-642) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M10 · 確認繳交內容](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-684) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M11 · 正在提交作業](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-723) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M12 · 作業已收件](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-748) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M13 · 確認提交狀態](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-798) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M14 · 資料庫管理點名](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-826) | nuni 出席與簽到<br>[實作來源](../../apps/web/src/components/CourseAttendance.tsx) | 靜態對照，未視覺／互動驗收。保留短碼、QR、補簽、課堂範圍與教師／學生差異；核對送出中、截止、結果不明、成功與重讀。 |
| [M15 · 點名完成](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-858) | nuni 出席與簽到<br>[實作來源](../../apps/web/src/components/CourseAttendance.tsx) | 靜態對照，未視覺／互動驗收。保留短碼、QR、補簽、課堂範圍與教師／學生差異；核對送出中、截止、結果不明、成功與重讀。 |
| [M16 · 把空堂留給重要的事](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-891) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M17 · 確認今天的安排](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-929) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M18 · 安排好了](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-967) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M19 · 這次安排使用的資料](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=3-1004) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M20 · 校園](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-307) | 校園與全部服務<br>[實作來源](../../apps/web/src/components/ServiceDirectory.tsx) | 靜態對照，未視覺／互動驗收。逐列核對名稱、圖示、箭頭、分類、搜尋、返回篩選與焦點；依登入／校園／角色保留完整入口且不加灰色用途小字。 |
| [M21 · 校園餐坊](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-458) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M22 · 原味舒肥雞胸餐](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-508) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M23 · 確認訂單](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-548) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M24 · 訂單進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-589) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M25 · 可以取餐了](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-627) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M26 · 圖書館 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-659) | 圖書館、借閱與續借<br>[實作來源](../../apps/web/src/app/library/page.tsx) | 提案；靜態對照，未視覺／互動驗收。保留公開館藏、校區／館別、個人借閱授權與官方讀者帳戶；重新核對續借提案是否具正式 API 及回條。 缺口：Web 本人借閱與續借仍需官方讀者帳戶；沒有來源回條不得顯示續借完成。 |
| [M27 · 校園地圖](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-702) | 校園地圖與導航<br>[實作來源](../../apps/web/src/app/map/page.tsx) | 靜態對照，未視覺／互動驗收。核對搜尋、位置、校區、無障礙、步行導航、立體場景控制及返回；按需請求定位並保留定位失敗／無資料。 |
| [M28 · 宿舍](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-750) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M29 · 設備報修](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-801) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M30 · 活動](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-838) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M31 · 社群](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-892) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M32 · 貼文](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-990) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M33 · 與庭安的對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1031) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M34 · 我的](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1068) | 我的與身分入口<br>[實作來源](../../apps/web/src/app/profile/page.tsx) | 靜態對照，未視覺／互動驗收。對照 N13：身分、學生證、NFC／掃描、學校帳號、社群訊息、好友、宿舍、通知、記憶、留意、助理權限與隱私；保留原有服務及權限。 |
| [M35 · 數位學生證](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1201) | 學生證與核對<br>[實作來源](../../apps/web/src/app/student-card/page.tsx) | 靜態對照，未視覺／互動驗收。核對卡面、本人身分、出示／掃描、到期碼、核對結果與失敗；正式門禁資格不得由 nuni 卡面推定。 |
| [M36 · 學校帳號](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1232) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M37 · 設定](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1282) | 外觀、語言與設定<br>[實作來源](../../apps/web/src/app/settings/page.tsx) | 靜態對照，未視覺／互動驗收。核對系統／淺／深色、重點色、文字大小、語言、保存失敗與重載；四分頁語言一致且保留其他語言入口。 |
| [M38 · 請假 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1341) | 請假申請與進度<br>[實作來源](../../apps/web/src/app/leave/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對假別、日期、原因、附件、確認、受理與狀態；服務端能力與正式校方核假需各自證據。 缺口：站內請假資料與校方正式核假仍須依各學校已開通能力分開。 |
| [M39 · 成績](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1378) | 成績與回饋<br>[實作來源](../../apps/web/src/features/nuni/StudentGrades.tsx) | 靜態對照，未視覺／互動驗收。核對學期、課程、本人評分、老師回饋、部分資料與重讀；讀取失敗不能呈現 0 分。 |
| [M40 · 學分進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1424) | 學分與修課方案<br>[實作來源](../../apps/web/src/components/academic/CreditPlannerWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對匯入／手動、規則與年度、已修／規劃、方案比較、採用／復原、期限與衝突；個人規劃不可宣稱正式畢業核定。 |
| [M41 · 全部服務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=5-1465) | 校園與全部服務<br>[實作來源](../../apps/web/src/components/ServiceDirectory.tsx) | 靜態對照，未視覺／互動驗收。逐列核對名稱、圖示、箭頭、分類、搜尋、返回篩選與焦點；依登入／校園／角色保留完整入口且不加灰色用途小字。 |
| [M42 · 搜尋](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-659) | 全站搜尋<br>[實作來源](../../apps/web/src/app/search/page.tsx) | 靜態對照，未視覺／互動驗收。核對分組、輸入法、最近搜尋、空結果、來源範圍、鍵盤與返回位置；只在搜尋中顯示筆數。 |
| [M43 · 通知](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-714) | 通知與偏好<br>[實作來源](../../apps/web/src/app/settings/page.tsx) | 靜態對照，未視覺／互動驗收。核對未讀、通知目的地、偏好、安靜時段、提醒期限、推播取消未知結果與裝置權限。 |
| [M44 · 待辦](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-770) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M45 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-838) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M46 · 課務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-927) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M47 · 目前無法完成](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1016) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M48 · 校園身分](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1032) | 學校選擇與校園身分<br>[實作來源](../../apps/web/src/components/AccountIdentity.tsx) | 靜態對照，未視覺／互動驗收。核對選校、未支援學校、身分證據、角色資格與登入協助；自行選角色不可取代服務端授權。 |
| [M49 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-856) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M50 · 加入你的學校](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-955) | 學校選擇與校園身分<br>[實作來源](../../apps/web/src/components/AccountIdentity.tsx) | 靜態對照，未視覺／互動驗收。核對選校、未支援學校、身分證據、角色資格與登入協助；自行選角色不可取代服務端授權。 |
| [M51 · 選擇學校](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-983) | 學校選擇與校園身分<br>[實作來源](../../apps/web/src/components/AccountIdentity.tsx) | 靜態對照，未視覺／互動驗收。核對選校、未支援學校、身分證據、角色資格與登入協助；自行選角色不可取代服務端授權。 |
| [M52 · 登入協助](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-1010) | 學校選擇與校園身分<br>[實作來源](../../apps/web/src/components/AccountIdentity.tsx) | 靜態對照，未視覺／互動驗收。核對選校、未支援學校、身分證據、角色資格與登入協助；自行選角色不可取代服務端授權。 |
| [M53 · 本週教材](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-1034) | 教材、公告與閱讀<br>[實作來源](../../apps/web/src/features/nuni/CourseStudyPanel.tsx) | 靜態對照，未視覺／互動驗收。核對教材清單／下載／書籤／閱讀位置與公告詳情；保留教學／學習權限、離線及過期失敗恢復。 |
| [M54 · 課程公告](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-1065) | 教材、公告與閱讀<br>[實作來源](../../apps/web/src/features/nuni/CourseStudyPanel.tsx) | 靜態對照，未視覺／互動驗收。核對教材清單／下載／書籤／閱讀位置與公告詳情；保留教學／學習權限、離線及過期失敗恢復。 |
| [M55 · 測驗與出席](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=7-1093) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M56 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-946) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M57 · 正在送出點名](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1044) | nuni 出席與簽到<br>[實作來源](../../apps/web/src/components/CourseAttendance.tsx) | 靜態對照，未視覺／互動驗收。保留短碼、QR、補簽、課堂範圍與教師／學生差異；核對送出中、截止、結果不明、成功與重讀。 |
| [M58 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1063) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M59 · 還有一個時段待處理](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1162) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M60 · 發布貼文](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1061) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M61 · 社團](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1104) | 社團、社員與活動管理<br>[實作來源](../../apps/web/src/app/clubs/page.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [M62 · 資料與隱私](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1152) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M63 · 通知偏好](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=6-1216) | 通知與偏好<br>[實作來源](../../apps/web/src/app/settings/page.tsx) | 靜態對照，未視覺／互動驗收。核對未讀、通知目的地、偏好、安靜時段、提醒期限、推播取消未知結果與裝置權限。 |
| [M64 · 今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1199) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [M65 · 資料庫管理](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1297) | 課程工作區<br>[實作來源](../../apps/web/src/features/tronclass/SchoolCourseWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對課程內教材、作業、測驗、出席、成員與返回路徑；保留閱讀位置與來源角色權限。 |
| [M66 · 課務](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1367) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M67 · 預覽貼文](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=12-1154) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M68 · 社群](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=12-1181) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M69 · 正在發布](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=12-1279) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M70 · 課表](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=12-1306) | 課表與個人行程<br>[實作來源](../../apps/web/src/components/timetable/PersonalTimetable.tsx) | 靜態對照，未視覺／互動驗收。核對週視圖、手機重排、衝堂、個人行程、空課表與返回位置；校方課程和個人行程不能混寫。 |
| [M71 · 公車](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1224) | 公車與交通<br>[實作來源](../../apps/web/src/app/bus/page.tsx) | 靜態對照，未視覺／互動驗收。核對路線／方向／站牌、預估／班表／即時位置、更新時間、無資料與離線；保留校區與返回條件。 |
| [M72 · 失物招領](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1285) | 失物招領與刊登<br>[實作來源](../../apps/web/src/features/lost-found/PlatformLostFound.tsx) | 靜態對照，未視覺／互動驗收。核對校方／平台來源、類別與日期、刊登草稿／預覽、圖片、聯絡方式、提交失敗與狀態；保留既有權限。 |
| [M73 · 刊登失物 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1338) | 失物招領與刊登<br>[實作來源](../../apps/web/src/features/lost-found/PlatformLostFound.tsx) | 提案；靜態對照，未視覺／互動驗收。核對校方／平台來源、類別與日期、刊登草稿／預覽、圖片、聯絡方式、提交失敗與狀態；保留既有權限。 |
| [M74 · 失物招領](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1386) | 失物招領與刊登<br>[實作來源](../../apps/web/src/features/lost-found/PlatformLostFound.tsx) | 靜態對照，未視覺／互動驗收。核對校方／平台來源、類別與日期、刊登草稿／預覽、圖片、聯絡方式、提交失敗與狀態；保留既有權限。 |
| [M75 · 職涯](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1435) | 職涯與職缺<br>[實作來源](../../apps/web/src/app/career/page.tsx) | 靜態對照，未視覺／互動驗收。核對職缺搜尋、條件、內容、收藏與官方申請交接；以職缺來源可提供的動作呈現。 |
| [M76 · 軟體開發實習生](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1487) | 職涯與職缺<br>[實作來源](../../apps/web/src/app/career/page.tsx) | 靜態對照，未視覺／互動驗收。核對職缺搜尋、條件、內容、收藏與官方申請交接；以職缺來源可提供的動作呈現。 |
| [M77 · 確認續借 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1546) | 圖書館、借閱與續借<br>[實作來源](../../apps/web/src/app/library/page.tsx) | 提案；靜態對照，未視覺／互動驗收。保留公開館藏、校區／館別、個人借閱授權與官方讀者帳戶；重新核對續借提案是否具正式 API 及回條。 缺口：Web 本人借閱與續借仍需官方讀者帳戶；沒有來源回條不得顯示續借完成。 |
| [M78 · 續借結果 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1586) | 圖書館、借閱與續借<br>[實作來源](../../apps/web/src/app/library/page.tsx) | 提案；靜態對照，未視覺／互動驗收。保留公開館藏、校區／館別、個人借閱授權與官方讀者帳戶；重新核對續借提案是否具正式 API 及回條。 缺口：Web 本人借閱與續借仍需官方讀者帳戶；沒有來源回條不得顯示續借完成。 |
| [M79 · 報修工單](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1631) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M80 · 回覆工單](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1683) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M81 · 週六英語交流](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1719) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M82 · 確認報名](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1766) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M83 · 報名完成](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1804) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M84 · 取消這次報名？](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1841) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M85 · 已取消報名](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1866) | 活動與報名<br>[實作來源](../../apps/web/src/components/events/EventRegistrationPanel.tsx) | 靜態對照，未視覺／互動驗收。核對活動詳情、收藏、名額、報名確認、成功票券、取消與結果不明；不可只驗證連結或靜態成功卡。 |
| [M86 · 管理我的資料 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1895) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M87 · 確認刪除帳號 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1931) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M88 · 資料匯出進度 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1960) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M89 · 資料庫小測驗 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-1985) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 提案；靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M90 · 資料庫小測驗 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2014) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 提案；靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M91 · 確認交卷 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2053) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 提案；靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M92 · 交卷回執 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2091) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 提案；靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M93 · 確認請假申請](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2123) | 請假申請與進度<br>[實作來源](../../apps/web/src/app/leave/page.tsx) | 靜態對照，未視覺／互動驗收。核對假別、日期、原因、附件、確認、受理與狀態；服務端能力與正式校方核假需各自證據。 缺口：站內請假資料與校方正式核假仍須依各學校已開通能力分開。 |
| [M94 · 請假進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2153) | 請假申請與進度<br>[實作來源](../../apps/web/src/app/leave/page.tsx) | 靜態對照，未視覺／互動驗收。核對假別、日期、原因、附件、確認、受理與狀態；服務端能力與正式校方核假需各自證據。 缺口：站內請假資料與校方正式核假仍須依各學校已開通能力分開。 |
| [M95 · 訊息](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2190) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M96 · 新增對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2217) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M97 · 貼文選項](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2246) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M98 · 檢舉進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2273) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M99 · 加入桌遊社](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2305) | 社團、社員與活動管理<br>[實作來源](../../apps/web/src/app/clubs/page.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [M100 · 社團申請進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2333) | 社團、社員與活動管理<br>[實作來源](../../apps/web/src/app/clubs/page.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [M101 · 刪除申請進度](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=13-2362) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M102 · 助理 · 開始新對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-1986) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M103 · 助理 · 讀取本次資料](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2041) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M104 · 助理 · 作業安排初稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2091) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M105 · 助理 · 調整時段並確認](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2142) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M106 · 助理 · 正在加入行事曆](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2195) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M107 · 助理 · 行程已加入](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2248) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M108 · 助理 · 確認尚未回覆的結果](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2300) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M109 · 助理 · 對話紀錄 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2352) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M110 · 助理 · 語音錄音 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2388) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M111 · 助理 · 語音草稿 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2431) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M112 · 助理 · 教材問答](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2489) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M113 · 助理 · 附加檔案 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2540) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M114 · 助理 · 學校登入過期](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2586) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M115 · 助理 · 餐點訂單對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2632) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M116 · 助理 · 宿舍報修對話 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2684) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [M117 · 助理 · 已加入的行程](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2728) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M118 · 助理 · 重新登入並接續對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=30-2757) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M119 · 核對匯入資料 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2504) | 匯入與差異核對<br>[實作來源](../../apps/web/src/components/imports/PersonalImportCenter.tsx) | 靜態對照，未視覺／互動驗收。核對照片／文件、欄位修正、採計、差異、備份、還原與來源身分；匯入不混為官方同步成功。 |
| [M120 · 修課方案比較 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2576) | 學分與修課方案<br>[實作來源](../../apps/web/src/components/academic/CreditPlannerWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對匯入／手動、規則與年度、已修／規劃、方案比較、採用／復原、期限與衝突；個人規劃不可宣稱正式畢業核定。 |
| [M121 · 指定日期安排 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2646) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M122 · 我的繳交 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2733) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M123 · 出示學生證 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2784) | 學生證與核對<br>[實作來源](../../apps/web/src/app/student-card/page.tsx) | 靜態對照，未視覺／互動驗收。核對卡面、本人身分、出示／掃描、到期碼、核對結果與失敗；正式門禁資格不得由 nuni 卡面推定。 |
| [M124 · 核對這張學生證 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2834) | 學生證與核對<br>[實作來源](../../apps/web/src/app/student-card/page.tsx) | 靜態對照，未視覺／互動驗收。核對卡面、本人身分、出示／掃描、到期碼、核對結果與失敗；正式門禁資格不得由 nuni 卡面推定。 |
| [M125 · 資料庫小測驗 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2857) | nuni 測驗與回饋<br>[實作來源](../../apps/web/src/features/nuni/CourseQuizzes.tsx) | 靜態對照，未視覺／互動驗收。核對文字作答、確認、送出／更新、回執、回饋與結束狀態；Native 選項測驗和 Web 自有文字測驗維持各自能力界線。 缺口：Web teacher 題庫／評分規準仍為未開放頁，不能把此 nuni 文字測驗當作完整校方計時考試。 |
| [M126 · 圖書館 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2884) | 圖書館、借閱與續借<br>[實作來源](../../apps/web/src/app/library/page.tsx) | 靜態對照，未視覺／互動驗收。保留公開館藏、校區／館別、個人借閱授權與官方讀者帳戶；重新核對續借提案是否具正式 API 及回條。 缺口：Web 本人借閱與續借仍需官方讀者帳戶；沒有來源回條不得顯示續借完成。 |
| [M127 · 宿舍服務 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-2958) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M128 · 取餐憑證 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-3051) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M129 · 社群 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-3099) | 社群動態與發文<br>[實作來源](../../apps/web/src/features/social/SocialWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [M130 · 庭安的限時動態 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-3228) | 限時動態與作者頁<br>[實作來源](../../apps/web/src/app/community/story/new/page.tsx) | 靜態對照，未視覺／互動驗收。核對限時動態觀看、發布、圖片／影片草稿、過期、回覆、作者內容與可見對象；保持上傳失敗可恢復。 |
| [M131 · 好友與邀約 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-3259) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M132 · 刪除申請進度 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=49-3321) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M133 · 學校帳號 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-2869) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M134 · 核對同步差異 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-2956) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M135 · 繳交版本已更新 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-2992) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M136 · 驗證碼已到期 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3027) | 學生證與核對<br>[實作來源](../../apps/web/src/app/student-card/page.tsx) | 靜態對照，未視覺／互動驗收。核對卡面、本人身分、出示／掃描、到期碼、核對結果與失敗；正式門禁資格不得由 nuni 卡面推定。 |
| [M137 · 問題備忘 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3050) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M138 · 發布限時動態 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3102) | 限時動態與作者頁<br>[實作來源](../../apps/web/src/app/community/story/new/page.tsx) | 靜態對照，未視覺／互動驗收。核對限時動態觀看、發布、圖片／影片草稿、過期、回覆、作者內容與可見對象；保持上傳失敗可恢復。 |
| [M139 · 分享課表 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3141) | 分享課表<br>[實作來源](../../apps/web/src/components/timetable/PersonalTimetable.tsx) | 靜態對照，未視覺／互動驗收。核對分享範圍、有效期／撤回、權杖、預覽、複製及查看者無授權／已失效狀態；不暴露私人行程。 |
| [M140 · 採用修課方案 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3194) | 學分與修課方案<br>[實作來源](../../apps/web/src/components/academic/CreditPlannerWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對匯入／手動、規則與年度、已修／規劃、方案比較、採用／復原、期限與衝突；個人規劃不可宣稱正式畢業核定。 |
| [M141 · 學生證已核對 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3217) | 學生證與核對<br>[實作來源](../../apps/web/src/app/student-card/page.tsx) | 靜態對照，未視覺／互動驗收。核對卡面、本人身分、出示／掃描、到期碼、核對結果與失敗；正式門禁資格不得由 nuni 卡面推定。 |
| [M142 · 取餐憑證已到期 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3236) | 餐飲、訂單與取餐<br>[實作來源](../../apps/web/src/features/food/FoodWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對品項規格／加購、購物車、時段、確認、付款能力、取消／退款、訂單進度與到期取餐憑證；未知寫入保留原 id。 |
| [M143 · 報修進度 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3259) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M144 · 已採用新方案 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3286) | 學分與修課方案<br>[實作來源](../../apps/web/src/components/academic/CreditPlannerWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對匯入／手動、規則與年度、已修／規劃、方案比較、採用／復原、期限與衝突；個人規劃不可宣稱正式畢業核定。 |
| [M145 · 讀書白板 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=54-3887) | 讀書白板與進度<br>[實作來源](../../apps/web/src/features/nuni/CourseStudyPanel.tsx) | 靜態對照，未視覺／互動驗收。核對練習、筆記、引用、公式、備份還原、進度與練習回饋；保留原課程／教材範圍。 |
| [M146 · TronClass 點名 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4381) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M147 · 自主簽到 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4429) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M148 · 確認簽到結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4453) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M149 · 簽到結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4481) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M150 · 這次點名無法簽到 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4504) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M151 · 課程測驗 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4535) | TronClass 測驗與回條<br>[實作來源](../../apps/web/src/features/tronclass/TronClassExams.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [M152 · 校方交卷紀錄 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4585) | TronClass 測驗與回條<br>[實作來源](../../apps/web/src/features/tronclass/TronClassExams.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [M153 · 作業草稿 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6385) | TronClass 作業草稿與紀錄<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAssignment.tsx) | 靜態對照，未視覺／互動驗收。核對原文、附件、繳交版本、確認、未知結果、重讀、原回執、重繳／撤回與老師回饋；只在校方核實後顯示收件。 |
| [M154 · 確認繳交內容 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6422) | TronClass 作業草稿與紀錄<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAssignment.tsx) | 靜態對照，未視覺／互動驗收。核對原文、附件、繳交版本、確認、未知結果、重讀、原回執、重繳／撤回與老師回饋；只在校方核實後顯示收件。 |
| [M155 · 查證原繳交結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6443) | TronClass 作業草稿與紀錄<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAssignment.tsx) | 靜態對照，未視覺／互動驗收。核對原文、附件、繳交版本、確認、未知結果、重讀、原回執、重繳／撤回與老師回饋；只在校方核實後顯示收件。 |
| [M156 · 暫時無法確認帳號 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6463) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M157 · 確認帳號歸屬 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6480) | 學校帳號與資料同步<br>[實作來源](../../apps/web/src/features/tronclass/TronClassWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照學校帳號、綁定 revision、同步差異、本人核對與重新登入；確認晚到回應不能帶入舊帳號。 |
| [M158 · 我的課程 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6602) | 課務總覽<br>[實作來源](../../apps/web/src/features/nuni/UnifiedWorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [M159 · 課表與個人行程 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6686) | 課表與個人行程<br>[實作來源](../../apps/web/src/components/timetable/PersonalTimetable.tsx) | 靜態對照，未視覺／互動驗收。核對週視圖、手機重排、衝堂、個人行程、空課表與返回位置；校方課程和個人行程不能混寫。 |
| [M160 · 本人成績與活動 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6754) | 成績與回饋<br>[實作來源](../../apps/web/src/features/nuni/StudentGrades.tsx) | 靜態對照，未視覺／互動驗收。核對學期、課程、本人評分、老師回饋、部分資料與重讀；讀取失敗不能呈現 0 分。 |
| [M161 · 找取餐空檔 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6798) | 助理取餐安排<br>[實作來源](../../apps/web/src/features/food/FoodPickupAgent.tsx) | 靜態對照，未視覺／互動驗收。核對菜單／營業時間／課表可用性、取餐空檔、重新確認與建立行程；加入行程不是送出訂單。 |
| [M162 · 重新確認取餐時間 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6832) | 助理取餐安排<br>[實作來源](../../apps/web/src/features/food/FoodPickupAgent.tsx) | 靜態對照，未視覺／互動驗收。核對菜單／營業時間／課表可用性、取餐空檔、重新確認與建立行程；加入行程不是送出訂單。 |
| [M163 · 助理 · 準備作業 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6847) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M164 · 選擇要接續的草稿 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6877) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M165 · 重新開啟作業 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6892) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M166 · 安排接下來七天 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6907) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M167 · 課務安排預覽 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6953) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M168 · 接續未完成的安排 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6990) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [M169 · 平台私訊 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7876) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M170 · 邀請對方開始對話 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7912) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M171 · 單次邀請碼 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7936) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M172 · 小安 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7953) | 訊息、好友與邀請<br>[實作來源](../../apps/web/src/components/messaging/PlatformInbox.tsx) | 靜態對照，未視覺／互動驗收。核對平台／校內私訊分流、單次邀請碼、過期／429、對話、失敗與同 id 重試；換帳號立即丟棄前帳號輸入與晚到回應。 |
| [M173 · 登入 nuni · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8058) | 登入與同意<br>[實作來源](../../apps/web/src/components/legal/AccountConsent.tsx) | 靜態對照，未視覺／互動驗收。對照登入方式、必填同意、取消、回跳、連線過期與失敗；保留原目標及已驗證的帳號範圍。 |
| [M174 · Cookie 與儲存設定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8127) | Cookie 與政策<br>[實作來源](../../apps/web/src/components/legal/PolicyDocument.tsx) | 靜態對照，未視覺／互動驗收。核對同意現況、保存與撤回、政策目錄、公司資訊、素材授權及退款條款；固定提示不遮住主要操作。 |
| [M175 · 個人資料申請 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8164) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M176 · 核對申請信件 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8199) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M177 · 通知與退訂 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8225) | 通知與行銷退訂<br>[實作來源](../../apps/web/src/app/unsubscribe/page.tsx) | 靜態對照，未視覺／互動驗收。核對推播取消 timeout／unknown、郵件退訂草稿、預覽與交接；未收到回條前不宣稱已退訂。 |
| [M178 · 確認推播取消結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8262) | 通知與行銷退訂<br>[實作來源](../../apps/web/src/app/unsubscribe/page.tsx) | 靜態對照，未視覺／互動驗收。核對推播取消 timeout／unknown、郵件退訂草稿、預覽與交接；未收到回條前不宣稱已退訂。 |
| [M179 · 行銷退訂信 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8288) | 通知與行銷退訂<br>[實作來源](../../apps/web/src/app/unsubscribe/page.tsx) | 靜態對照，未視覺／互動驗收。核對推播取消 timeout／unknown、郵件退訂草稿、預覽與交接；未收到回條前不宣稱已退訂。 |
| [M180 · 政策與資料管理 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8312) | 隱私、資料管理與刪除<br>[實作來源](../../apps/web/src/app/privacy/page.tsx) | 靜態對照，未視覺／互動驗收。核對同意、申請種類、資料範圍、郵件預覽／交接、刪除確認、狀態與取消；草稿不顯示為正式受理。 缺口：部分個資申請與資料匯出仍為草稿／郵件交接；不能把郵件開啟當作已完成刪除或已送出。 |
| [M181 · 營運資訊 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8445) | Cookie 與政策<br>[實作來源](../../apps/web/src/components/legal/PolicyDocument.tsx) | 靜態對照，未視覺／互動驗收。核對同意現況、保存與撤回、政策目錄、公司資訊、素材授權及退款條款；固定提示不遮住主要操作。 |
| [M182 · Cookie 政策 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8478) | Cookie 與政策<br>[實作來源](../../apps/web/src/components/legal/PolicyDocument.tsx) | 靜態對照，未視覺／互動驗收。核對同意現況、保存與撤回、政策目錄、公司資訊、素材授權及退款條款；固定提示不遮住主要操作。 |
| [M183 · 素材與授權 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8512) | Cookie 與政策<br>[實作來源](../../apps/web/src/components/legal/PolicyDocument.tsx) | 靜態對照，未視覺／互動驗收。核對同意現況、保存與撤回、政策目錄、公司資訊、素材授權及退款條款；固定提示不遮住主要操作。 |
| [M184 · 退款政策 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8546) | Cookie 與政策<br>[實作來源](../../apps/web/src/components/legal/PolicyDocument.tsx) | 靜態對照，未視覺／互動驗收。核對同意現況、保存與撤回、政策目錄、公司資訊、素材授權及退款條款；固定提示不遮住主要操作。 |
| [M185 · 步行導航 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8585) | 校園地圖與導航<br>[實作來源](../../apps/web/src/app/map/page.tsx) | 靜態對照，未視覺／互動驗收。核對搜尋、位置、校區、無障礙、步行導航、立體場景控制及返回；按需請求定位並保留定位失敗／無資料。 |
| [M186 · 立體校園控制 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8619) | 校園地圖與導航<br>[實作來源](../../apps/web/src/app/map/page.tsx) | 靜態對照，未視覺／互動驗收。核對搜尋、位置、校區、無障礙、步行導航、立體場景控制及返回；按需請求定位並保留定位失敗／無資料。 |
| [M187 · 外宿申請 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8657) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M188 · 外宿申請結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8690) | 宿舍、報修與外宿<br>[實作來源](../../apps/web/src/components/dorm/DormWorkflow.tsx) | 靜態對照，未視覺／互動驗收。核對備忘與正式流程、照片授權、工單歷程、回覆、重開、外宿日期與原因、撤回、重讀失敗與競態。 缺口：正式宿舍流程須學校開通與住宿身分；獨立維修廠商登入、工班指派與雙方約時尚無工作流程。 |
| [M189 · 口試示範 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8792) | 口試示範<br>[實作來源](../../apps/web/src/app/demo/oral-exam/page.tsx) | 靜態對照，未視覺／互動驗收。保留示範入口與合成資料標記；示範成功不混入正式功能完成率。 |
| [M190 · 開啟校方測驗 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5604) | TronClass 測驗與回條<br>[實作來源](../../apps/web/src/features/tronclass/TronClassExams.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [M191 · 查看校方小考 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5622) | TronClass 測驗與回條<br>[實作來源](../../apps/web/src/features/tronclass/TronClassExams.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [M192 · 查看校方課程活動 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5640) | TronClass 測驗與回條<br>[實作來源](../../apps/web/src/features/tronclass/TronClassExams.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [M193 · TronClass 作業紀錄 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5655) | TronClass 作業草稿與紀錄<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAssignment.tsx) | 靜態對照，未視覺／互動驗收。核對原文、附件、繳交版本、確認、未知結果、重讀、原回執、重繳／撤回與老師回饋；只在校方核實後顯示收件。 |
| [M194 · 校方已確認收件 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5674) | TronClass 作業草稿與紀錄<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAssignment.tsx) | 靜態對照，未視覺／互動驗收。核對原文、附件、繳交版本、確認、未知結果、重讀、原回執、重繳／撤回與老師回饋；只在校方核實後顯示收件。 |
| [M195 · 自主簽到結果 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5700) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M196 · 簽到已截止 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5726) | TronClass 點名<br>[實作來源](../../apps/web/src/features/tronclass/TronClassAttendancePanel.tsx) | 靜態對照，未視覺／互動驗收。核對四碼／自主簽到、課程身分、截止、前景重讀、sending／unknown／confirmed、同帳號 binding revision 及教師官方管理入口。 缺口：App 未確認簽到目前保存於程序記憶體；冷啟動恢復仍待實作及實機驗證。 |
| [M197 · 加入 nuni 課程 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5748) | 建立、加入與封存課程<br>[實作來源](../../apps/web/src/features/nuni/WorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對加入碼、建立名稱、授權、已封存課程、確認與衝突；保留校方與自有課程入口區別。 |
| [M198 · 建立 nuni 課程 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5767) | 建立、加入與封存課程<br>[實作來源](../../apps/web/src/features/nuni/WorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對加入碼、建立名稱、授權、已封存課程、確認與衝突；保留校方與自有課程入口區別。 |
| [M199 · 已封存課程 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5786) | 建立、加入與封存課程<br>[實作來源](../../apps/web/src/features/nuni/WorkspaceList.tsx) | 靜態對照，未視覺／互動驗收。核對加入碼、建立名稱、授權、已封存課程、確認與衝突；保留校方與自有課程入口區別。 |
| [M200 · 預覽作業草稿 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5799) | nuni 作業與繳交版本<br>[實作來源](../../apps/web/src/features/nuni/AssignmentCard.tsx) | 靜態對照，未視覺／互動驗收。核對原文、相機／相簿／文件、照片轉 PDF、確認、送出、已收件、未知結果、重繳／撤回、版本衝突與老師回饋；不得用畫面成功取代回執。 |
| [M201 · 助理 · 繳交文字作業 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6188) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M202 · 核對作業與原文 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6233) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M203 · 核對原繳交操作 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6256) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M204 · nuni 作業繳交紀錄 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6273) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M205 · 原文與紀錄已核對 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6287) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M206 · 平台助理寫入權限 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6313) | 助理寫入權限<br>[實作來源](../../apps/web/src/app/settings/PlatformAssistantPermissions.tsx) | 靜態對照，未視覺／互動驗收。對照 N04／M206／M208–210：平台與學校帳號分區、開關、未保存、儲存中、失敗保留、成功、切帳號；使用服務端權限回執。 |
| [M207 · 首次繳交尚未接通 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6336) | 助理作業準備與首次繳交<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對指定作業、原文／附件、草稿續接、首次提交獨立 capability、權限、確認、原操作回查與收件證據；不能用一般 submit 替代首次提交。 缺口：#1137 等候選的首次提交／V2／寫入權限／migration／持久 index 需按整合版本核對；本基底不能由新 Figma M201–207 判定已接通。 |
| [M208 · 權限尚未儲存 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6467) | 助理寫入權限<br>[實作來源](../../apps/web/src/app/settings/PlatformAssistantPermissions.tsx) | 靜態對照，未視覺／互動驗收。對照 N04／M206／M208–210：平台與學校帳號分區、開關、未保存、儲存中、失敗保留、成功、切帳號；使用服務端權限回執。 |
| [M209 · 權限設定已更新 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6482) | 助理寫入權限<br>[實作來源](../../apps/web/src/app/settings/PlatformAssistantPermissions.tsx) | 靜態對照，未視覺／互動驗收。對照 N04／M206／M208–210：平台與學校帳號分區、開關、未保存、儲存中、失敗保留、成功、切帳號；使用服務端權限回執。 |
| [M210 · 稍後再試一次 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6495) | 助理寫入權限<br>[實作來源](../../apps/web/src/app/settings/PlatformAssistantPermissions.tsx) | 靜態對照，未視覺／互動驗收。對照 N04／M206／M208–210：平台與學校帳號分區、開關、未保存、儲存中、失敗保留、成功、切帳號；使用服務端權限回執。 |

### 原生補充畫面

| 畫面 | 流程與來源 | 狀態／待辦 |
| --- | --- | --- |
| [N01 · nuni · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3305) | 助理對話工作區<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [N02 · 持續留意 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3435) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N03 · 記憶 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3525) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N04 · 助理權限 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3599) | 助理寫入權限<br>[實作來源](../../apps/mobile/src/screens/AssistantPermissionsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N04／M206／M208–210：平台與學校帳號分區、開關、未保存、儲存中、失敗保留、成功、切帳號；使用服務端權限回執。 |
| [N05 · 本機模型 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3716) | 本機模型與資料來源<br>[實作來源](../../apps/mobile/src/screens/AIModelManagerScreen.tsx) | 靜態對照，未視覺／互動驗收。核對模型選擇、下載／取消／移除、空間／網路／錯誤、來源列表及裝置資料；本機與雲端執行結果不可混淆。 |
| [N06 · 學生證感應 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3798) | 學生證 NFC<br>[實作來源](../../apps/mobile/src/screens/StudentCardScreen.tsx) | 靜態對照，未視覺／互動驗收。核對 NFC 支援、權限、感應中／失敗／成功、掃描替代與真機；設計圖無法證明學校讀卡機支援。 缺口：正式門禁、讀卡機與 OS entitlement 仍需已授權整合及實機驗收。 |
| [N07 · 圖書館樓層 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3894) | 樓層與無障礙<br>[實作來源](../../apps/mobile/src/screens/IndoorFloorMapScreen.tsx) | 靜態對照，未視覺／互動驗收。核對樓層、設施索引、位置、無障礙路線與返回；缺少樓層圖時保持可理解替代。 |
| [N08 · 健康服務 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-3988) | 健康服務<br>[實作來源](../../apps/mobile/src/screens/HealthScreen.tsx) | 靜態對照，未視覺／互動驗收。保留原生健康服務、聯絡、開放時間、預約交接與校園範圍；不得因 Web 缺頁刪除原生入口。 |
| [N09 · 檔案列印 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-4079) | 檔案列印<br>[實作來源](../../apps/mobile/src/screens/PrintServiceScreen.tsx) | 靜態對照，未視覺／互動驗收。核對選檔、預覽、格式／份數、取消、系統列印交接與失敗；不能把交接視為實際列印完成。 |
| [N10 · 通知與裝置 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-4142) | 通知與偏好<br>[實作來源](../../apps/mobile/src/screens/NotificationsAiFirstScreen.tsx) | 靜態對照，未視覺／互動驗收。核對未讀、通知目的地、偏好、安靜時段、提醒期限、推播取消未知結果與裝置權限。 |
| [N11 · 今天 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-3499) | 今天與第一個任務<br>[實作來源](../../apps/mobile/src/screens/StudentTodayScreen.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [N12 · 課務 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-3606) | 課務總覽<br>[實作來源](../../apps/mobile/src/screens/LearnAiFirstScreen.tsx) | 靜態對照，未視覺／互動驗收。核對課程／待辦／課表及來源範圍；學生與教師工作不同，保留歷年課程、加入、建立與封存入口。 |
| [N13 · 我的 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-3756) | 我的與身分入口<br>[實作來源](../../apps/mobile/src/screens/MeAiFirstScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N13：身分、學生證、NFC／掃描、學校帳號、社群訊息、好友、宿舍、通知、記憶、留意、助理權限與隱私；保留原有服務及權限。 |
| [N14 · 校園服務 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-3923) | 校園與全部服務<br>[實作來源](../../apps/mobile/src/screens/ExploreScreen.tsx) | 靜態對照，未視覺／互動驗收。逐列核對名稱、圖示、箭頭、分類、搜尋、返回篩選與焦點；依登入／校園／角色保留完整入口且不加灰色用途小字。 |
| [N15 · 社群 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=51-4079) | 社群動態與發文<br>[實作來源](../../apps/mobile/src/screens/social/RealtimeSocialScreen.tsx) | 靜態對照，未視覺／互動驗收。核對看板、評價、共讀群、頻道、貼文預覽／發布／失敗、編輯／刪除／檢舉；保留媒體草稿與可見對象。 |
| [N16 · 核對校方帳號 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-4615) | TronClass 測驗與回條<br>[實作來源](../../apps/mobile/src/screens/tronclass/TronClassExamList.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [N17 · 確認目前帳號 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6285) | TronClass 測驗與回條<br>[實作來源](../../apps/mobile/src/screens/tronclass/TronClassExamList.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [N18 · 離開校方頁面？ · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6335) | TronClass 測驗與回條<br>[實作來源](../../apps/mobile/src/screens/tronclass/TronClassExamList.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [N19 · 綁定 Google · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6497) | Google 綁定<br>[實作來源](../../apps/mobile/src/screens/NuniWorkspaceScreen.tsx) | 靜態對照，未視覺／互動驗收。核對目前平台／校方帳號、Google 綁定確認、取消、已綁其他帳號、過期與回跳；不重建帳號或默默更換歸屬。 |
| [N20 · 確認 Google 綁定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6550) | Google 綁定<br>[實作來源](../../apps/mobile/src/screens/NuniWorkspaceScreen.tsx) | 靜態對照，未視覺／互動驗收。核對目前平台／校方帳號、Google 綁定確認、取消、已綁其他帳號、過期與回跳；不重建帳號或默默更換歸屬。 |
| [N21 · nuni 注意到 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7012) | 裝置留意與主動通知<br>[實作來源](../../apps/mobile/src/screens/AgentPerceptionSettingsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N21–24：提醒列表、暫停、留意／通知開關、提前時間、安靜時段、資料來源、學習紀錄與清除；按裝置與帳號隔離且可逐項停止。 |
| [N22 · 主動提醒已暫停 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7111) | 裝置留意與主動通知<br>[實作來源](../../apps/mobile/src/screens/AgentPerceptionSettingsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N21–24：提醒列表、暫停、留意／通知開關、提前時間、安靜時段、資料來源、學習紀錄與清除；按裝置與帳號隔離且可逐項停止。 |
| [N23 · 留意與通知設定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7161) | 裝置留意與主動通知<br>[實作來源](../../apps/mobile/src/screens/AgentPerceptionSettingsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N21–24：提醒列表、暫停、留意／通知開關、提前時間、安靜時段、資料來源、學習紀錄與清除；按裝置與帳號隔離且可逐項停止。 |
| [N24 · 清除裝置留意紀錄？ · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7265) | 裝置留意與主動通知<br>[實作來源](../../apps/mobile/src/screens/AgentPerceptionSettingsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N21–24：提醒列表、暫停、留意／通知開關、提前時間、安靜時段、資料來源、學習紀錄與清除；按裝置與帳號隔離且可逐項停止。 |
| [N25 · 助理 · 接續提醒 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7315) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N26 · 提醒已設定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7372) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N27 · 選擇要取消的提醒 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7424) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N28 · 提醒我交這份作業 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7476) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N29 · 交代給我的事 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7535) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N30 · 確認要停止留意的事 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7607) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N31 · 記得的事 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7657) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N32 · 助理 · 公告與活動 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7707) | 助理對話工作區<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [N33 · 助理 · 回覆與來源 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7785) | 助理對話工作區<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [N34 · 外觀與語言 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-7985) | 外觀、語言與設定<br>[實作來源](../../apps/mobile/src/screens/SettingsAiFirstScreen.tsx) | 靜態對照，未視覺／互動驗收。核對系統／淺／深色、重點色、文字大小、語言、保存失敗與重載；四分頁語言一致且保留其他語言入口。 |
| [N35 · 我的社團 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-8707) | 社團、社員與活動管理<br>[實作來源](../../apps/mobile/src/screens/ClubDirectory.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [N36 · 校方測驗頁 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5548) | TronClass 測驗與回條<br>[實作來源](../../apps/mobile/src/screens/tronclass/TronClassExamList.tsx) | 靜態對照，未視覺／互動驗收。核對清單、成績、個人交卷回條、校方頁交接／返回、登入帳號核對與離開確認；不能將開頁當作交卷。 缺口：TronClass 開始、作答與送卷仍在官方系統；本站讀取及回條不等於完整原生測驗。 |
| [N37 · 忘記所有記得的事？ · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5819) | 雲端留意與記憶<br>[實作來源](../../apps/mobile/src/screens/AssistantAccountScreens.tsx) | 靜態對照，未視覺／互動驗收。核對記憶增刪、留意事項、期限、停止確認、清除全部、衝突與未知寫入；讀回相同值不能證明本次寫入成功。 |
| [N38 · 我的提醒 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5869) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N39 · 作業提醒已設定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-5962) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N40 · 取消這份作業提醒？ · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6017) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N41 · 帶報告提醒已設定 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6069) | 裝置與作業提醒<br>[實作來源](../../apps/mobile/src/screens/AssignmentWatchEditor.tsx) | 靜態對照，未視覺／互動驗收。核對提醒內容與時間、選擇取消、作業識別、成功後列表、裝置權限拒絕與跨帳號清理；行程建立不等於通知排程成功。 |
| [N42 · 這台裝置的資料來源 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6119) | 裝置留意與主動通知<br>[實作來源](../../apps/mobile/src/screens/AgentPerceptionSettingsScreen.tsx) | 靜態對照，未視覺／互動驗收。對照 N21–24：提醒列表、暫停、留意／通知開關、提前時間、安靜時段、資料來源、學習紀錄與清除；按裝置與帳號隔離且可逐項停止。 |
| [N43 · 使用雲端助理 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6351) | 雲端助理選擇與執行<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。核對本機／校園／雲端模式、帳號與權限、工具能力、待確認卡片、行程／作業回條與角色切換。 缺口：新 Figma 的雲端首次交作業與候選 V2 執行須按實際已整合 API／能力核對；不依畫面推論可用。 |
| [N44 · nuni · 雲端助理 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6401) | 雲端助理選擇與執行<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。核對本機／校園／雲端模式、帳號與權限、工具能力、待確認卡片、行程／作業回條與角色切換。 缺口：新 Figma 的雲端首次交作業與候選 V2 執行須按實際已整合 API／能力核對；不依畫面推論可用。 |
| [N45 · 雲端行程已建立 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6518) | 雲端助理選擇與執行<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。核對本機／校園／雲端模式、帳號與權限、工具能力、待確認卡片、行程／作業回條與角色切換。 缺口：新 Figma 的雲端首次交作業與候選 V2 執行須按實際已整合 API／能力核對；不依畫面推論可用。 |
| [N46 · 助理 · 繳交文字作業 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=79-6570) | 雲端助理選擇與執行<br>[實作來源](../../apps/mobile/src/screens/CampusAssistantScreen.tsx) | 靜態對照，未視覺／互動驗收。核對本機／校園／雲端模式、帳號與權限、工具能力、待確認卡片、行程／作業回條與角色切換。 缺口：新 Figma 的雲端首次交作業與候選 V2 執行須按實際已整合 API／能力核對；不依畫面推論可用。 |

### 桌面角色工作台

| 畫面 | 流程與來源 | 狀態／待辦 |
| --- | --- | --- |
| [D01 · 學生・今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-14) | 今天與第一個任務<br>[實作來源](../../apps/web/src/app/today/page.tsx) | 靜態對照，未視覺／互動驗收。核對下一件事、課務待辦、課表、空資料、載入及部分資料；沿用四入口且從工作返回時保留位置。 |
| [D02 · 學生・每週課表](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-130) | 課表與個人行程<br>[實作來源](../../apps/web/src/components/timetable/PersonalTimetable.tsx) | 靜態對照，未視覺／互動驗收。核對週視圖、手機重排、衝堂、個人行程、空課表與返回位置；校方課程和個人行程不能混寫。 |
| [D03 · 教師・今天](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-341) | 教師首頁與待批閱<br>[實作來源](../../apps/web/src/features/nuni/TeacherReviewWorkspace.tsx) | 靜態對照，未視覺／互動驗收。對照 D03：課堂、待回饋、補簽與跨課程佇列；逐項回到已有課程授權操作，保留只讀／載入失敗。 缺口：本基底沒有跨課程教師批閱聚合；原流程仍以各課程作業與測驗回饋為主。 |
| [D04 · 教師・點名](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-468) | 教師點名與更正<br>[實作來源](../../apps/web/src/components/AttendanceRegisterPanel.tsx) | 靜態對照，未視覺／互動驗收。核對名冊、開始課堂、點名方式、補簽、更正前後差異、理由、回執、結果不明、衝突與復原。 |
| [D05 · 教師・批改工作區 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-615) | 教師批閱與成績簿<br>[實作來源](../../apps/web/src/features/nuni/CourseAssignments.tsx) | 提案；靜態對照，未視覺／互動驗收。保留各課作業／測驗回饋、篩選、儲存下一份與成績 CSV；核對數字評分／規準／公布是否有實際來源契約。 缺口：本基底既有 nuni 批閱以文字回饋為主；成績簿讀取／匯出不能當作完整數字規準評分與正式發布。 |
| [D06 · 店家・訂單看板](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=8-736) | 店家接單、收退款與交班<br>[實作來源](../../apps/web/src/features/merchant/MerchantOrderDesk.tsx) | 靜態對照，未視覺／互動驗收。對照訂單看板、門市／班別、收款、備餐、取餐核銷、取消／退款、開班與交班；保留 allowedActions、確認、未知結果與同 id 重試。 缺口：延長備餐 ETA 尚無既有 execute 指令；線上支付／退款須能力開通，櫃檯退款只是實際退款後登記。 |
| [D07 · 店家・菜單與庫存 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1640) | 店家申請與營運設定<br>[實作來源](../../apps/web/src/features/merchant/MerchantWorkspace.tsx) | 提案；靜態對照，未視覺／互動驗收。核對企業／門市／場域／聯絡欄位、申請草稿與確認、待審／補件原因、初次菜單、啟用與版本衝突。 缺口：線上補件重送、營業後菜單／庫存維護未接通；initial-menu 僅首次建立，不能取代後續編輯。 |
| [D08 · 店家・進駐申請進度 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1761) | 店家申請與營運設定<br>[實作來源](../../apps/web/src/features/merchant/MerchantWorkspace.tsx) | 提案；靜態對照，未視覺／互動驗收。核對企業／門市／場域／聯絡欄位、申請草稿與確認、待審／補件原因、初次菜單、啟用與版本衝突。 缺口：線上補件重送、營業後菜單／庫存維護未接通；initial-menu 僅首次建立，不能取代後續編輯。 |
| [D09 · 校方・人員與權限](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-1874) | 校方人員與整合<br>[實作來源](../../apps/web/src/features/school-admin/SchoolAdminConsole.tsx) | 靜態對照，未視覺／互動驗收。核對學校範圍、人員與邀請、職員／管理員能力、停用、學校資訊與店家；未送草稿和未知結果保留。 缺口：目前不是通用行政案件系統；跨處室指派、附件補件、SLA 與正式核准需新 API。 |
| [D10 · 平台・審核工作台 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-2007) | 平台審核與營運<br>[實作來源](../../apps/web/src/features/admin/AdminOverview.tsx) | 提案；靜態對照，未視覺／互動驗收。核對四類待審、案件詳情、能力開通、原因、15 分鐘代操作、稽核與範圍切換；保持未讀取資料與失敗獨立重試。 缺口：跨服務同步健康／失敗操作中心、通用停權／補件／退款／刪除與復原尚無完整流程。 |
| [D11 · 社團・活動與社員管理](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-2135) | 社團、社員與活動管理<br>[實作來源](../../apps/web/src/app/clubs/page.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [D12 · 宿舍職員・服務工作台](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=9-2269) | 宿舍職員與外宿審核<br>[實作來源](../../apps/web/src/app/staff/dorm/page.tsx) | 靜態對照，未視覺／互動驗收。對照棟別、報修、外宿審核、包裹、住宿名冊、公告；保留遮罩學號、權限、競態、部分成功與回執。 |
| [D13 · 教師・題庫與評分規準 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-333) | 題庫、測驗管理與規準<br>[實作來源](../../apps/web/src/components/teaching/UnavailableCourseTool.tsx) | 提案；靜態對照，未視覺／互動驗收。保留未提供狀態、返回課程與替代既有功能；需先新增題庫／規準／測驗管理的資料與授權契約。 缺口：三個 Web 路由實際使用 UnavailableCourseTool，占位不是可用編輯器。 |
| [D14 · 教師・匯入名冊核對 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-461) | 教學名冊匯入與教學管理<br>[實作來源](../../apps/web/src/app/teacher/course/[courseId]/modules/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對檔案、欄位、錯列、預覽、確認、部分成功、更新結果與原操作恢復；保留既有成員授權。 |
| [D15 · 教師・請假與申訴核閱 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-601) | 請假申請與進度<br>[實作來源](../../apps/web/src/app/leave/page.tsx) | 提案；靜態對照，未視覺／互動驗收。核對假別、日期、原因、附件、確認、受理與狀態；服務端能力與正式校方核假需各自證據。 缺口：站內請假資料與校方正式核假仍須依各學校已開通能力分開。 |
| [D16 · 店家・申請資料與文件 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-740) | 店家申請與營運設定<br>[實作來源](../../apps/web/src/features/merchant/MerchantWorkspace.tsx) | 提案；靜態對照，未視覺／互動驗收。核對企業／門市／場域／聯絡欄位、申請草稿與確認、待審／補件原因、初次菜單、啟用與版本衝突。 缺口：線上補件重送、營業後菜單／庫存維護未接通；initial-menu 僅首次建立，不能取代後續編輯。 |
| [D17 · 店家・收款取消與對帳](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-854) | 店家接單、收退款與交班<br>[實作來源](../../apps/web/src/features/merchant/MerchantOrderDesk.tsx) | 靜態對照，未視覺／互動驗收。對照訂單看板、門市／班別、收款、備餐、取餐核銷、取消／退款、開班與交班；保留 allowedActions、確認、未知結果與同 id 重試。 缺口：延長備餐 ETA 尚無既有 execute 指令；線上支付／退款須能力開通，櫃檯退款只是實際退款後登記。 |
| [D18 · 平台・案件詳情與補件 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-999) | 平台審核與營運<br>[實作來源](../../apps/web/src/features/admin/AdminOverview.tsx) | 提案；靜態對照，未視覺／互動驗收。核對四類待審、案件詳情、能力開通、原因、15 分鐘代操作、稽核與範圍切換；保持未讀取資料與失敗獨立重試。 缺口：跨服務同步健康／失敗操作中心、通用停權／補件／退款／刪除與復原尚無完整流程。 |
| [D19 · 校方・服務整合與同步](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-1137) | 校方人員與整合<br>[實作來源](../../apps/web/src/features/school-admin/SchoolAdminConsole.tsx) | 靜態對照，未視覺／互動驗收。核對學校範圍、人員與邀請、職員／管理員能力、停用、學校資訊與店家；未送草稿和未知結果保留。 缺口：目前不是通用行政案件系統；跨處室指派、附件補件、SLA 與正式核准需新 API。 |
| [D20 · 社團・加入申請核閱](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=15-1270) | 社團、社員與活動管理<br>[實作來源](../../apps/web/src/app/clubs/page.tsx) | 靜態對照，未視覺／互動驗收。核對社團列表、加入確認、申請進度、社員權限、群組邀請與所有權、活動報名及離線簽到。 |
| [D21 · 助理 · 午休還書與取餐 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=33-1077) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [D22 · 助理 · 資料庫管理・教材對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=33-1233) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [D23 · 助理 · 確認新增取餐行程 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=33-1353) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [D24 · 助理 · 取餐行程已新增 · 部分操作提案](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=33-1507) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 提案；靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |
| [D25 · 助理 · 新對話](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=36-1286) | 助理對話工作區<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。對照新對話、來源、教材問答、歷史、語音、附件、角色切換、等待、錯誤及重連續接；保留每個待確認工作與原任務。 缺口：Web 歷史目前只在同帳號／校園的掛載工作區記憶體中；跨裝置雲端歷史、任意附件等提案未能以設計稿視為完成。 |
| [D26 · 課務 · 保留教材閱讀位置](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=37-1352) | 課程工作區<br>[實作來源](../../apps/web/src/features/tronclass/SchoolCourseWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對課程內教材、作業、測驗、出席、成員與返回路徑；保留閱讀位置與來源角色權限。 |
| [D27 · 讀書白板 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5055) | 讀書白板與進度<br>[實作來源](../../apps/web/src/features/nuni/CourseStudyPanel.tsx) | 靜態對照，未視覺／互動驗收。核對練習、筆記、引用、公式、備份還原、進度與練習回饋；保留原課程／教材範圍。 |
| [D28 · 核對匯入資料 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5185) | 匯入與差異核對<br>[實作來源](../../apps/web/src/components/imports/PersonalImportCenter.tsx) | 靜態對照，未視覺／互動驗收。核對照片／文件、欄位修正、採計、差異、備份、還原與來源身分；匯入不混為官方同步成功。 |
| [D29 · 修課方案比較 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5299) | 學分與修課方案<br>[實作來源](../../apps/web/src/components/academic/CreditPlannerWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對匯入／手動、規則與年度、已修／規劃、方案比較、採用／復原、期限與衝突；個人規劃不可宣稱正式畢業核定。 |
| [D30 · 確認出席更正 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5427) | 教師點名與更正<br>[實作來源](../../apps/web/src/components/AttendanceRegisterPanel.tsx) | 靜態對照，未視覺／互動驗收。核對名冊、開始課堂、點名方式、補簽、更正前後差異、理由、回執、結果不明、衝突與復原。 |
| [D31 · 教學報表與匯出任務 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5519) | 課務管理與報表<br>[實作來源](../../apps/web/src/app/lms-admin/page.tsx) | 靜態對照，未視覺／互動驗收。核對報表、查詢、匯入匯出、失敗佇列、角色矩陣與審計；不同管理角色與課程範圍不可合併為全權。 |
| [D32 · 店家正式申請 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5658) | 店家申請與營運設定<br>[實作來源](../../apps/web/src/features/merchant/MerchantWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對企業／門市／場域／聯絡欄位、申請草稿與確認、待審／補件原因、初次菜單、啟用與版本衝突。 缺口：線上補件重送、營業後菜單／庫存維護未接通；initial-menu 僅首次建立，不能取代後續編輯。 |
| [D33 · 店家審核 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5775) | 平台審核與營運<br>[實作來源](../../apps/web/src/features/admin/AdminOverview.tsx) | 靜態對照，未視覺／互動驗收。核對四類待審、案件詳情、能力開通、原因、15 分鐘代操作、稽核與範圍切換；保持未讀取資料與失敗獨立重試。 缺口：跨服務同步健康／失敗操作中心、通用停權／補件／退款／刪除與復原尚無完整流程。 |
| [D34 · 建立首次菜單 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5889) | 店家申請與營運設定<br>[實作來源](../../apps/web/src/features/merchant/MerchantWorkspace.tsx) | 靜態對照，未視覺／互動驗收。核對企業／門市／場域／聯絡欄位、申請草稿與確認、待審／補件原因、初次菜單、啟用與版本衝突。 缺口：線上補件重送、營業後菜單／庫存維護未接通；initial-menu 僅首次建立，不能取代後續編輯。 |
| [D35 · 開班與交班 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-5999) | 店家接單、收退款與交班<br>[實作來源](../../apps/web/src/features/merchant/MerchantOrderDesk.tsx) | 靜態對照，未視覺／互動驗收。對照訂單看板、門市／班別、收款、備餐、取餐核銷、取消／退款、開班與交班；保留 allowedActions、確認、未知結果與同 id 重試。 缺口：延長備餐 ETA 尚無既有 execute 指令；線上支付／退款須能力開通，櫃檯退款只是實際退款後登記。 |
| [D36 · 個別作業評分 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-6107) | 教師批閱與成績簿<br>[實作來源](../../apps/web/src/features/nuni/CourseAssignments.tsx) | 靜態對照，未視覺／互動驗收。保留各課作業／測驗回饋、篩選、儲存下一份與成績 CSV；核對數字評分／規準／公布是否有實際來源契約。 缺口：本基底既有 nuni 批閱以文字回饋為主；成績簿讀取／匯出不能當作完整數字規準評分與正式發布。 |
| [D37 · 題庫與評分規準 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-6215) | 題庫、測驗管理與規準<br>[實作來源](../../apps/web/src/components/teaching/UnavailableCourseTool.tsx) | 靜態對照，未視覺／互動驗收。保留未提供狀態、返回課程與替代既有功能；需先新增題庫／規準／測驗管理的資料與授權契約。 缺口：三個 Web 路由實際使用 UnavailableCourseTool，占位不是可用編輯器。 |
| [D38 · 匯入課程成員 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-6316) | 教學名冊匯入與教學管理<br>[實作來源](../../apps/web/src/app/teacher/course/[courseId]/modules/page.tsx) | 靜態對照，未視覺／互動驗收。核對檔案、欄位、錯列、預覽、確認、部分成功、更新結果與原操作恢復；保留既有成員授權。 |
| [D39 · 更正結果待確認 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-6409) | 教師點名與更正<br>[實作來源](../../apps/web/src/components/AttendanceRegisterPanel.tsx) | 靜態對照，未視覺／互動驗收。核對名冊、開始課堂、點名方式、補簽、更正前後差異、理由、回執、結果不明、衝突與復原。 |
| [D40 · 名冊已更新 · 主線保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=50-6482) | 教學名冊匯入與教學管理<br>[實作來源](../../apps/web/src/app/teacher/course/[courseId]/modules/page.tsx) | 靜態對照，未視覺／互動驗收。核對檔案、欄位、錯列、預覽、確認、部分成功、更新結果與原操作恢復；保留既有成員授權。 |
| [D41 · 外宿申請審核 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6138) | 宿舍職員與外宿審核<br>[實作來源](../../apps/web/src/app/staff/dorm/page.tsx) | 靜態對照，未視覺／互動驗收。對照棟別、報修、外宿審核、包裹、住宿名冊、公告；保留遮罩學號、權限、競態、部分成功與回執。 |
| [D42 · 七天課務安排 · 分支保留補稿](https://www.figma.com/design/0rOjDd7VMebeofIgRALBRJ/nuni?node-id=69-6192) | 助理安排與部分完成<br>[實作來源](../../apps/web/src/features/nuni/Assistant.tsx) | 靜態對照，未視覺／互動驗收。核對資料來源、初稿、時間調整、確認、分批加入、部分完成及原操作回查；切角色或對話不能遺失待確認工作。 |

## Web 路由完整清冊

同一目的地可對應多張狀態稿。沒有專屬畫面的路由仍列出並保留；不因缺少設計就刪除既有功能。

| 路由 | 對應 Figma | 待辦 |
| --- | --- | --- |
| [/about](../../apps/web/src/app/about/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/account-deletion](../../apps/web/src/app/account-deletion/page.tsx) | M62、M86、M87、M88、M101、M132、M175、M176、M180 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/account-deletion/status](../../apps/web/src/app/account-deletion/status/page.tsx) | M62、M86、M87、M88、M101、M132、M175、M176、M180 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin/announcements](../../apps/web/src/app/admin/announcements/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin/login](../../apps/web/src/app/admin/login/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin/ops](../../apps/web/src/app/admin/ops/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin](../../apps/web/src/app/admin/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin/school-review](../../apps/web/src/app/admin/school-review/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/admin/students/[id]](../../apps/web/src/app/admin/students/[id]/page.tsx) | D10、D18、D33 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/ai-assistant](../../apps/web/src/app/ai-assistant/page.tsx) | M16、M17、M18、M19、M47、M59、M102、M103、M104、M105、M106、M107、M108、M109、M110、M111、M112、M113、M114、M115、M116、M117、M121、M161、M162、M163、M164、M165、M166、M167、M168、M201、M202、M203、M204、M205、M207、N01、N32、N33、N43、N44、N45、N46、D21、D22、D23、D24、D25、D42 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/announcements/[id]](../../apps/web/src/app/announcements/[id]/page.tsx) | M53、M54 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/announcements](../../apps/web/src/app/announcements/page.tsx) | M53、M54 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/appeals](../../apps/web/src/app/appeals/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/auth/account/callback](../../apps/web/src/app/auth/account/callback/page.tsx) | M01、M02、M03、M173 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/auth/account](../../apps/web/src/app/auth/account/page.tsx) | M01、M02、M03、M173 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/auth/platform/class-workspace/[workspaceId]](../../apps/web/src/app/auth/platform/class-workspace/[workspaceId]/page.tsx) | M197、M198、M199 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/auth/platform/class-workspace/join](../../apps/web/src/app/auth/platform/class-workspace/join/page.tsx) | M197、M198、M199 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/auth/platform/class-workspace/new](../../apps/web/src/app/auth/platform/class-workspace/new/page.tsx) | M197、M198、M199 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/auth/platform/link/google](../../apps/web/src/app/auth/platform/link/google/page.tsx) | N19、N20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/bus](../../apps/web/src/app/bus/page.tsx) | M71 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/bus/registered](../../apps/web/src/app/bus/registered/page.tsx) | M71 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/cafeteria/[id]/edit](../../apps/web/src/app/cafeteria/[id]/edit/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/cafeteria/[id]/order](../../apps/web/src/app/cafeteria/[id]/order/page.tsx) | M21、M22、M23、M24、M25、M128、M142 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/cafeteria/[id]](../../apps/web/src/app/cafeteria/[id]/page.tsx) | M21、M22、M23、M24、M25、M128、M142 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/cafeteria](../../apps/web/src/app/cafeteria/page.tsx) | M21、M22、M23、M24、M25、M128、M142 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/calendar](../../apps/web/src/app/calendar/page.tsx) | M08、M70、M159、D02 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/career](../../apps/web/src/app/career/page.tsx) | M75、M76 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/account](../../apps/web/src/app/classroom/account/page.tsx) | M36、M118、M133、M134、M156、M157 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/course/[workspaceId]](../../apps/web/src/app/classroom/course/[workspaceId]/page.tsx) | M06、M09、M10、M11、M12、M13、M55、M65、M89、M90、M91、M92、M122、M125、M135、M145、M200、D26、D27 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/grades](../../apps/web/src/app/classroom/grades/page.tsx) | M39、M160 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/login](../../apps/web/src/app/classroom/login/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/classroom/material-bookmarks](../../apps/web/src/app/classroom/material-bookmarks/page.tsx) | M53、M54 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom](../../apps/web/src/app/classroom/page.tsx) | M05、M07、M44、M46、M66、M158、N12 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/review](../../apps/web/src/app/classroom/review/page.tsx) | D03 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/classroom/school/[courseId]](../../apps/web/src/app/classroom/school/[courseId]/page.tsx) | M06、M65、M146、M147、M148、M149、M150、M151、M152、M190、M191、M192、M195、M196、N16、N17、N18、N36、D26 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/clubs/[groupId]](../../apps/web/src/app/clubs/[groupId]/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/clubs](../../apps/web/src/app/clubs/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/board/[boardId]](../../apps/web/src/app/community/board/[boardId]/page.tsx) | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/me](../../apps/web/src/app/community/me/page.tsx) | M130、M138 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/member/[uid]](../../apps/web/src/app/community/member/[uid]/page.tsx) | M130、M138 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community](../../apps/web/src/app/community/page.tsx) | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/post/[postId]](../../apps/web/src/app/community/post/[postId]/page.tsx) | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/post/new](../../apps/web/src/app/community/post/new/page.tsx) | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/community/story/new](../../apps/web/src/app/community/story/new/page.tsx) | M130、M138 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/connect](../../apps/web/src/app/connect/page.tsx) | M36、M118、M133、M134、M156、M157 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/cookies](../../apps/web/src/app/cookies/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/cookies/policy](../../apps/web/src/app/cookies/policy/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/course/[courseId]/attendance](../../apps/web/src/app/course/[courseId]/attendance/page.tsx) | M14、M15、M57 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/course/[courseId]](../../apps/web/src/app/course/[courseId]/page.tsx) | M06、M65、D26 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/credit-planner](../../apps/web/src/app/credit-planner/page.tsx) | M40、M120、M140、M144、D29 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/credit-planner/review](../../apps/web/src/app/credit-planner/review/page.tsx) | M40、M120、M140、M144、D29 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/demo/account](../../apps/web/src/app/demo/account/page.tsx) | M189 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/demo/oral-exam](../../apps/web/src/app/demo/oral-exam/page.tsx) | M189 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/dms/[conversationId]](../../apps/web/src/app/dms/[conversationId]/page.tsx) | M33、M95、M96、M131、M169、M170、M171、M172 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/dms/new](../../apps/web/src/app/dms/new/page.tsx) | M33、M95、M96、M131、M169、M170、M171、M172 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/dms](../../apps/web/src/app/dms/page.tsx) | M33、M95、M96、M131、M169、M170、M171、M172 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/dormitory/announcements/[schoolId]](../../apps/web/src/app/dormitory/announcements/[schoolId]/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/dormitory](../../apps/web/src/app/dormitory/page.tsx) | M28、M29、M79、M80、M127、M137、M143、M187、M188 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/events/[id]](../../apps/web/src/app/events/[id]/page.tsx) | M30、M81、M82、M83、M84、M85 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/events](../../apps/web/src/app/events/page.tsx) | M30、M81、M82、M83、M84、M85 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/explore](../../apps/web/src/app/explore/page.tsx) | M20、M41、N14 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/food](../../apps/web/src/app/food/page.tsx) | M21、M22、M23、M24、M25、M128、M142、M161、M162 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/friends](../../apps/web/src/app/friends/page.tsx) | M33、M95、M96、M131、M169、M170、M171、M172 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/grades](../../apps/web/src/app/grades/page.tsx) | M39、M160 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/groups/[groupId]/club/overview](../../apps/web/src/app/groups/[groupId]/club/overview/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/groups/[groupId]/club](../../apps/web/src/app/groups/[groupId]/club/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/groups/[groupId]](../../apps/web/src/app/groups/[groupId]/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/groups](../../apps/web/src/app/groups/page.tsx) | M61、M99、M100、N35、D11、D20 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/hub](../../apps/web/src/app/hub/page.tsx) | M20、M41、N14 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/import](../../apps/web/src/app/import/page.tsx) | M119、D28 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/join](../../apps/web/src/app/join/page.tsx) | M48、M50、M51、M52 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/leave](../../apps/web/src/app/leave/page.tsx) | M38、M93、M94、D15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/leave/review](../../apps/web/src/app/leave/review/page.tsx) | M38、M93、M94、D15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/library](../../apps/web/src/app/library/page.tsx) | M26、M77、M78、M126 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/licenses](../../apps/web/src/app/licenses/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/life](../../apps/web/src/app/life/page.tsx) | M20、M41、N14 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/ai-compliance](../../apps/web/src/app/lms-admin/ai-compliance/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/audit](../../apps/web/src/app/lms-admin/audit/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/bulk-import](../../apps/web/src/app/lms-admin/bulk-import/page.tsx) | D14、D38、D40 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/courses](../../apps/web/src/app/lms-admin/courses/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/dashboard](../../apps/web/src/app/lms-admin/dashboard/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/export-jobs](../../apps/web/src/app/lms-admin/export-jobs/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/members](../../apps/web/src/app/lms-admin/members/page.tsx) | D14、D38、D40 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/notify](../../apps/web/src/app/lms-admin/notify/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin](../../apps/web/src/app/lms-admin/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/push-logs](../../apps/web/src/app/lms-admin/push-logs/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/reports](../../apps/web/src/app/lms-admin/reports/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/role-matrix](../../apps/web/src/app/lms-admin/role-matrix/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/wave5](../../apps/web/src/app/lms-admin/wave5/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lms-admin/wave6](../../apps/web/src/app/lms-admin/wave6/page.tsx) | D31 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/login](../../apps/web/src/app/login/page.tsx) | M01、M02、M03、M173 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found/[id]](../../apps/web/src/app/lost-found/[id]/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found](../../apps/web/src/app/lost-found/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found/platform/[id]](../../apps/web/src/app/lost-found/platform/[id]/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found/platform](../../apps/web/src/app/lost-found/platform/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found/platform/post](../../apps/web/src/app/lost-found/platform/post/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/lost-found/post](../../apps/web/src/app/lost-found/post/page.tsx) | M72、M73、M74 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/map](../../apps/web/src/app/map/page.tsx) | M27、M185、M186、N07 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/me](../../apps/web/src/app/me/page.tsx) | M34、N13 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/merchant/apply](../../apps/web/src/app/merchant/apply/page.tsx) | D07、D08、D16、D32、D34 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/merchant](../../apps/web/src/app/merchant/page.tsx) | D07、D08、D16、D32、D34 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/merchant/workspace](../../apps/web/src/app/merchant/workspace/page.tsx) | D06、D07、D08、D16、D17、D32、D34、D35 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/messages](../../apps/web/src/app/messages/page.tsx) | M33、M95、M96、M131、M169、M170、M171、M172 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/orders](../../apps/web/src/app/orders/page.tsx) | M21、M22、M23、M24、M25、M128、M142 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/](../../apps/web/src/app/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/privacy/manage](../../apps/web/src/app/privacy/manage/page.tsx) | M62、M86、M87、M88、M101、M132、M175、M176、M180 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/privacy](../../apps/web/src/app/privacy/page.tsx) | M62、M86、M87、M88、M101、M132、M175、M176、M180 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/privacy/requests](../../apps/web/src/app/privacy/requests/page.tsx) | M62、M86、M87、M88、M101、M132、M175、M176、M180 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/profile](../../apps/web/src/app/profile/page.tsx) | M34、N13 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/refunds](../../apps/web/src/app/refunds/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school/account](../../apps/web/src/app/school/account/page.tsx) | M36、M118、M133、M134、M156、M157 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school/admin](../../apps/web/src/app/school/admin/page.tsx) | D09、D19 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school-courses](../../apps/web/src/app/school-courses/page.tsx) | M05、M07、M44、M46、M66、M158、N12 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school-info](../../apps/web/src/app/school-info/page.tsx) | M48、M50、M51、M52 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school-lms/homework/[courseId]/[homeworkId]](../../apps/web/src/app/school-lms/homework/[courseId]/[homeworkId]/page.tsx) | M153、M154、M155、M193、M194 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/school-lms](../../apps/web/src/app/school-lms/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/search](../../apps/web/src/app/search/page.tsx) | M42 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/services](../../apps/web/src/app/services/page.tsx) | M20、M41、N14 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/settings](../../apps/web/src/app/settings/page.tsx) | M37、M43、M63、M206、M208、M209、M210、N02、N03、N04、N05、N10、N21、N22、N23、N24、N25、N26、N27、N28、N29、N30、N31、N34、N37、N38、N39、N40、N41、N42 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/shops](../../apps/web/src/app/shops/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/social](../../apps/web/src/app/social/page.tsx) | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/sso-callback](../../apps/web/src/app/sso-callback/page.tsx) | M01、M02、M03、M173 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/staff/dorm](../../apps/web/src/app/staff/dorm/page.tsx) | D12、D41 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/student-card](../../apps/web/src/app/student-card/page.tsx) | M35、M123、M124、M136、M141、N06 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/student-card/verify](../../apps/web/src/app/student-card/verify/page.tsx) | M35、M123、M124、M136、M141 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/support](../../apps/web/src/app/support/page.tsx) | 尚無獨立畫面 | 保留既有路由；補齊獨立 Figma 畫面或明確歸入既有流程後才可判為設計覆蓋。 |
| [/teacher/course/[courseId]/attendance](../../apps/web/src/app/teacher/course/[courseId]/attendance/page.tsx) | D04、D30、D39 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]/gradebook](../../apps/web/src/app/teacher/course/[courseId]/gradebook/page.tsx) | D05、D36 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]/modules](../../apps/web/src/app/teacher/course/[courseId]/modules/page.tsx) | D14、D38、D40 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]](../../apps/web/src/app/teacher/course/[courseId]/page.tsx) | D03 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]/question-banks](../../apps/web/src/app/teacher/course/[courseId]/question-banks/page.tsx) | D13、D37 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]/quizzes](../../apps/web/src/app/teacher/course/[courseId]/quizzes/page.tsx) | D13、D37 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher/course/[courseId]/rubrics](../../apps/web/src/app/teacher/course/[courseId]/rubrics/page.tsx) | D13、D37 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/teacher](../../apps/web/src/app/teacher/page.tsx) | D03 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/terms](../../apps/web/src/app/terms/page.tsx) | M174、M181、M182、M183、M184 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/timetable](../../apps/web/src/app/timetable/page.tsx) | M08、M70、M139、M159、D02 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/timetable/s/[token]](../../apps/web/src/app/timetable/s/[token]/page.tsx) | M139 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/today](../../apps/web/src/app/today/page.tsx) | M04、M45、M49、M56、M58、M64、N11、D01 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/today-v2](../../apps/web/src/app/today-v2/page.tsx) | M04、M45、M49、M56、M58、M64、N11、D01 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/tronclass](../../apps/web/src/app/tronclass/page.tsx) | M146、M147、M148、M149、M150、M151、M152、M153、M154、M155、M190、M191、M192、M193、M194、M195、M196、N16、N17、N18、N36 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/unsubscribe/marketing](../../apps/web/src/app/unsubscribe/marketing/page.tsx) | M177、M178、M179 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |
| [/unsubscribe](../../apps/web/src/app/unsubscribe/page.tsx) | M43、M63、M177、M178、M179、N10 | 此為工作流程對應，不代表此頁的全部欄位／互動已符合畫稿。 |

## 原生路由完整清冊

中央 route registry 與字面量 Screen 註冊位置保存在 JSON；兩者有不同用途。下列不以名稱存在宣稱實際註冊、導航或裝置成功。

| 原生 route | 主要分頁 | 對應 Figma |
| --- | --- | --- |
| TodayHome | Today | M04、M45、M49、M56、M58、M64、N11、D01 |
| AIChat | 助理 | M16、M17、M18、M19、M47、M59、M102、M103、M104、M105、M106、M107、M108、M109、M110、M111、M112、M113、M114、M115、M116、M117、M121、M163、M164、M165、M166、M167、M168、M201、M202、M203、M204、M205、M207、N01、N25、N26、N27、N28、N32、N33、N38、N39、N40、N41、N43、N44、N45、N46、D21、D22、D23、D24、D25、D42 |
| AssistantAwareness | 助理 | N02、N03、N29、N30、N31、N37 |
| AssistantMemory | 助理 | N02、N03、N29、N30、N31、N37 |
| NuniTimetableAssistant | 我的 | M16、M17、M18、M19、M59、M104、M105、M106、M107、M108、M117、M121、M161、M162、M166、M167、M168、D23、D24、D42 |
| 公告總覽 | Today | M53、M54 |
| 公告詳情 | Today | M53、M54 |
| 活動總覽 | Today | M30、M81、M82、M83、M84、M85 |
| 活動詳情 | Today | M30、M81、M82、M83、M84、M85 |
| SmartCalendarScreen | Today | 尚無獨立畫面；保留原功能並補對照 |
| LearnHome | 學習 | M05、M07、M44、M46、M66、M158、N12 |
| CoursesHome | 學習 | M05、M07、M44、M46、M66、M158、N12 |
| AcademicStack | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| CourseHub | 學習 | M06、M65、D26 |
| CourseAppeals | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| CourseModules | 學習 | M53、M54 |
| CourseCatalog | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| TronClassWorkspace | 學習 | M06、M36、M65、M118、M133、M134、M146、M147、M148、M149、M150、M151、M152、M153、M154、M155、M156、M157、M190、M191、M192、M193、M194、M195、M196、N16、N17、N18、N36、D26 |
| CourseSchedule | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| PersonalImport | 學習 | M119、D28 |
| PersonalTimetable | 學習 | M08、M70、M139、M159、D02 |
| PersonalCalendar | 學習 | M08、M70、M159、D02 |
| CourseMaterialViewer | 學習 | M53、M54、M145、D27 |
| CourseDiscussion | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| DiscussionThreadDetail | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| CourseNotes | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| CourseScores | 學習 | M39、M160 |
| CourseGradebook | 學習 | D05、D36 |
| AddCourse | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| Attendance | 學習 | M14、M15、M57 |
| AttendanceLive | 學習 | M14、M15、M57、D04、D30、D39 |
| AttendanceAnalytics | 學習 | D04、D30、D39 |
| AttendanceMultiMethod | 學習 | M14、M15、M57 |
| Classroom | 學習 | M05、M07、M44、M46、M66、M145、M158、M197、M198、M199、N12、D27 |
| QuizCenter | 學習 | M55、M89、M90、M91、M92、M125 |
| QuizTaking | 學習 | M55、M89、M90、M91、M92、M125 |
| PeerReview | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| PeerReviewSubmit | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| HomeworkSubmit | 學習 | M09、M10、M11、M12、M13、M122、M135、M200 |
| TeacherGrading | 學習 | D05、D36 |
| VideoMaterial | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| Survey | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| MyQuizScores | 學習 | M39、M55、M89、M90、M91、M92、M125、M160 |
| MyAttendanceHistory | 學習 | M14、M15、M57 |
| TeachingHub | 學習 | D03 |
| AdminDashboard | 學習 | D31 |
| AdminCourseVerify | 學習 | D31 |
| Grades | 學習 | M39、M160 |
| AcademicOverview | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| AcademicInsights | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| LearningAnalytics | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| AICourseAdvisor | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| Calendar | 學習 | M08、M70、M159、D02 |
| TodayCockpit | 學習 | M04、M45、M49、M56、M58、M64、N11、D01 |
| TeacherCockpit | 學習 | D03 |
| PomodoroSession | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| AIAgentObservatory | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| AIAgentConsole | 學習 | 尚無獨立畫面；保留原功能並補對照 |
| StudentOrders | 學習 | M21、M22、M23、M24、M25、M128、M142 |
| CreditAuditStack | 學習 | M40、M120、M140、M144、D29 |
| CampusHome | 助理 | M20、M41、N14 |
| Explore | 助理 | M20、M41、N14 |
| MapV2 | 助理 | M27、M185、M186、N07 |
| Library | 助理 | M26、M77、M78、M126 |
| LibraryCatalog | 助理 | M26、M77、M78、M126 |
| SchoolInfo | 助理 | M48、M50、M51、M52 |
| Dormitory | 助理 | M28、M29、M79、M80、M127、M137、M143、M187、M188 |
| Career | 助理 | M75、M76 |
| Clubs | 助理 | M61、M99、M100、N35、D11、D20 |
| ClubDetail | 助理 | M61、M99、M100、N35、D11、D20 |
| Health | 助理 | N08 |
| BusSchedule | 助理 | M71 |
| BusStopDetail | 助理 | M71 |
| BusV2 | 助理 | M71 |
| OnBusMode | 助理 | M71 |
| TripPlanner | 助理 | M71 |
| TransportHub | 助理 | M71 |
| PoiDetail | 助理 | M27、M185、M186 |
| AccessibleRoute | 助理 | M27、M185、M186、N07 |
| PlatformLostFound | 助理 | M72、M73、M74 |
| LostFound | 助理 | M72、M73、M74 |
| LostFoundDetail | 助理 | M72、M73、M74 |
| LostFoundPost | 助理 | M72、M73、M74 |
| PrintService | 助理 | N09 |
| 餐廳總覽 | 助理 | 尚無獨立畫面；保留原功能並補對照 |
| Cafeteria | 助理 | M21、M22、M23、M24、M25、M128、M142 |
| Storefront | 助理 | 尚無獨立畫面；保留原功能並補對照 |
| HonestOrder | 助理 | 尚無獨立畫面；保留原功能並補對照 |
| MenuDetail | 助理 | M21、M22、M23、M24、M25、M128、M142 |
| MenuSubscription | 助理 | 尚無獨立畫面；保留原功能並補對照 |
| Ordering | 助理 | M21、M22、M23、M24、M25、M128、M142 |
| Payment | 助理 | M21、M22、M23、M24、M25、M128、M142 |
| AdminCafeteria | 助理 | 尚無獨立畫面；保留原功能並補對照 |
| MessagesHome | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| Inbox | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| Chat | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| Dms | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| Groups | 我的 | M61、M99、M100、N35、D11、D20 |
| GroupDetail | 我的 | M61、M99、M100、N35、D11、D20 |
| GroupMembers | 我的 | M61、M99、M100、N35、D11、D20 |
| GroupAssignments | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| GroupPost | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| AssignmentDetail | 我的 | M09、M10、M11、M12、M13、M122、M135、M200 |
| FriendSearch | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| FriendsManage | 我的 | M33、M95、M96、M131、M169、M170、M171、M172 |
| FollowingLists | 我的 | M130、M138 |
| CampusSocialScreen | 我的 | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 |
| BoardDetail | 我的 | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 |
| PostCompose | 我的 | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 |
| CreatorPostCompose | 我的 | M130、M138 |
| PostDetail | 我的 | M31、M32、M60、M67、M68、M69、M97、M98、M129、N15 |
| StoryCompose | 我的 | M130、M138 |
| CreatorProfile | 我的 | M130、M138 |
| Notifications | 我的 | M43、M63、N10 |
| MeHome | 我的 | M34、N13 |
| SSOLogin | 我的 | M01、M02、M03、M48、M50、M51、M52、M173 |
| NuniWorkspace | 我的 | M05、M07、M44、M46、M66、M158、M197、M198、M199、N12、N19、N20 |
| ProfileEdit | 我的 | M34、N13 |
| Settings | 我的 | M37、N05、N34 |
| AssistantPermissions | 我的 | M206、M208、M209、M210、N04 |
| NotificationSettings | 我的 | M43、M63、N10、N25、N26、N27、N28、N38、N39、N40、N41 |
| LanguageSettings | 我的 | M37、N34 |
| AccessibilitySettings | 我的 | M37、N34 |
| AccountDeletion | 我的 | M62、M86、M87、M88、M101、M132、M175、M176、M180 |
| BlockedUsers | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| BugReport | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| Feedback | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| Help | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| DataExport | 我的 | M62、M86、M87、M88、M101、M132、M175、M176、M180 |
| ThemePreview | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| WidgetPreview | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| Achievements | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| MerchantHub | 我的 | D06、D07、D08、D16、D17、D32、D34、D35 |
| ServiceTickets | 我的 | 尚無獨立畫面；保留原功能並補對照 |
| GlobalSearch | 我的 | M42 |
| QRCode | 我的 | M35、M123、M124、M136、M141 |
| StudentCard | 我的 | M35、M123、M124、M136、M141、N06 |

## 可重跑的靜態檢查

```sh
node scripts/check-figma-coverage.mjs
```

此檢查只確認畫面識別、提案狀態、來源檔案、完整 Web 路由與原生中央 registry 沒有在清冊中被遺漏。新增／刪除／重新命名路由時需更新本清冊；它不能取代使用者流程、像素比對、正式帳號、後端回條或實機驗收。

## 來源與解讀

- [介面規範](CAMPUS_ONE_INTERFACE.md)
- [前輪 Figma 接續](figma-continuation-20261211.md)
- [點名 transport 與入口](figma-tronclass-entry-closure-20261211.md)
- [課務角色核對](coursework-role-journey-audit-20261211.md)
- [服務角色核對](services-role-journey-audit-20261211.md)
- [執行分支相容性](agent-execution-redesign-compatibility-20261211.md)
