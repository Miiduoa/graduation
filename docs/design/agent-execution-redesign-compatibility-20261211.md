# 助理執行分支與新版介面相容性核查

日期：2026-12-11（台灣時間）。本文件保存 PR #1137 固定版本的接線需求與角色流程斷點，供後續整合使用。

**結論：新版對話殼、操作卡片與四個主要入口可以保留。PR #1137 的新增功能需要按契約接入；本次介面改版不代表該候選後端已合併、部署或完成正式帳號驗收。** 此次只讀核對候選來源，沒有匯入整個分支，也沒有在正式服務執行提交、提醒或管理操作。

## 固定版本與證據範圍

| 代號 | 固定版本 | 用途 |
| --- | --- | --- |
| H | `4732fb52a73dc0cb2735a9396e196cfe4a4f1122` | PR #1137，`fix/agent-execution-wiring-20261211`；本文件所有候選結論只適用此 head |
| B | `69c2c80c788c28abcfb119c60ca8a23db6aef9b2` | 核查時的主線；也是 H 的 merge-base，H 包含此版本 |
| R | `445c61d65de43c0b030974f9d18dd0329f16360a` | 已整合新版 Web 殼、Native 助理／四分頁與課務畫面的開發快照；不等同正式部署版本 |

`git diff B H` 有 127 個變更檔案、8,504 行新增、273 行刪除。這是程式差異規模，**不是功能數，也不是驗收數**。本次人工核對集中於 Web／Native 助理的輸入、卡片、確認、核對、journal、角色情境及新增作業後端契約；未重跑 H 的整套測試、CI、資料庫 migration 或真機流程。

下文證據採 `版本代號:檔案:行號`，可用 `git show <SHA>:<path>` 重現。R 的行號是上述固定開發快照，後續變更應以函式名稱重新定位。

## 可以沿用的介面與最小接線

| 接點 | 新版目前保留的能力 | H 新增內容 | 整合方式 |
| --- | --- | --- | --- |
| Web 對話版型 | `AssistantThread` 的對話、輸入、停止、工作情境、歷史切換；`onConfirm`、`onCancel`、`onReconcile`、`renderTronClass` | `onAssignmentSubmission(turn, target, body)` 與原文輸入元件 | 在原本回覆區加可選 callback 和作業草稿區；保留新版殼，不覆蓋整個 `AssistantThread.tsx`。[H1][R1] |
| Web 操作卡 | 原行程、開啟服務、訂餐交接，以及等待／執行／核對／未知／衝突狀態 | `propose_assignment_submission`、`submitted`、`historical`，作業繳交／核對時間與原作業連結 | 一併擴充 `types.ts`、`AssistantCards`、狀態判斷；未知 tool 仍拒絕作一般開頁卡，不能只多畫一個成功卡。[H2] |
| Web 執行入口 | 既有 signed card 的確認、取消、核對；帳號／校園／session 範圍；原操作復原 | `assignment-targets` → `assignment-preview` → 明確確認 → readback；submission journal；後續問句只核對既有操作 | 將 H 的工作函式按責任移植，保留新版 `switchConversation` 與三種修改草稿。`assignmentDraft` 不等於已送出，恢復歷史不可自動 confirm。[H3][R1] |
| Native 回覆區 | `AssistantBlock`、工作工具、服務返回接續、持續留意／記憶／權限入口 | `NativeAssistantReply`、`NativeAssignmentComposer`、`nativeRecovery` | 接入原 `AssistantBlock` 的 typed reply 分支與 `useAssistantContinuation`，保留課務、行程、已儲存計畫、原生權限等原分支。[H4][R2] |
| Native 模式與權限 | 新版對話／工作工具、本機／校園模式，以及獨立助理權限入口 | 平台帳號的 `NativeAssistantControls`、雲端同意、capability 讀取、原生 bearer transport | 用現有模式區與設定入口呈現；避免重複一組模式按鈕及行內權限面板。平台雲端與既有校方路徑要保留來源差異，不能將兩個不同 transport 當成同一個開關。[H4][H5][R2] |
| Native 持續處理 | 現有行程確認／核對、忙碌狀態、切換情境保護 | 雲端行程 mirror、裝置提醒、作業原操作 journal | 必須補下節 N2 的角色切換保護，再接 `onBusy`／`onTaskChange`。`continue` 可以處理已獲授權的裝置後續工作，`reconcile` 只讀原操作；二者不可共用「重試提交」文案。[H6] |
| 平台助理權限 | `createPersonalEvent`、`prepareFoodOrder` | 新增預設關閉的 `submitAssignment`，文案「繳交課程作業」 | 與設定頁、嚴格 parser、CAS store、相容舊 client 的更新語意及 migration 一起整合。這是平台權限契約，不是把既有校方／裝置權限列表換成三項。[H7] |

H 的原生入口會把所有有效平台 session 的一般助理也接到平台能力。R 已用 `AssistantHomeScreen` 將主助理入口導向既有 `NuniTimetableAssistant`。整合時應保留 R 的 session 有效性判定及所有舊 route；H 對全域 overlay 的平台入口補強另行核對，不能只刪除 wrapper 或用 `Boolean(session)` 取代 loading／logout／error guards。[H4][R2]

## 三個角色／對話斷點

### W1：新對話與歷史切換未保存任務追蹤起點

**分類：H 與新版殼組合時的接線缺口；不是已證明 H 單獨運行時發生的錯誤。**

H 的 `executionFollowupStart` 是目前會話的 ref。新要求失敗、被取消或沒有新增 turn 時，也會向前移動此界線，避免「剛剛完成了嗎」回頭選到無關舊操作。`assistantExecutionFollowupSource` 依該位置掃描目前 turns。[H3][H8]

R 新增 `ConversationSnapshot` 與 `switchConversation`，目前保存 `conversationId`、`routeToken`、turns、states、輸入、工作情境及同意狀態；H 沒有這組多對話切換。因此直接加一個跨對話共用的 ref，可能讓 A 的界線阻擋 B 的有效回條，或把 B 原本不應再被接續的舊任務當作最近操作。[R1]

必要接線：把追蹤起點加入每個對話 snapshot，新對話設為 0，切回時恢復該對話的值。切換工作情境的後續問句也要有明確來源政策：若不允許跨情境隱含接續，切換時推進界線；若允許查看原任務，要求使用者指定原卡片。保留原始 card 的 conversation/token，不從顯示文字重建權限。

驗收：A 有已完成任務且最後一次新要求失敗；切到 B 後查 B 的回條，再切回 A 問「剛剛完成了嗎」。不得引用錯誤對話、不得重送，A 的失敗界線不能遺失。另測新空白對話、不同 school/account、切換 teacher／student 及停止後沒有新增 turn。

### N1：原生非學生情境仍能進入學生作業準備

**分類：H 靜態程式已存在的角色流程不一致；本次未以真機重現。**

H `apps/mobile/src/features/campusAssistant.ts:261–277` 在取得平台 client 後就辨識 assignment intent，會讀取目標或準備原文；這段沒有 `profile.id === 'student'` 檢查，且位於後面的專業情境分流之前。相對地，Web 的 `askAssignmentSubmission` 與 `previewAssignment` 明確拒絕非學生情境。[H3][H9]

後端仍核對本人、所選學校、經審查的課程與 student membership，所以不能由此推論成跨帳號越權。實際問題是多重身分使用者在教師、店家或行政情境提出作業要求時，畫面可能接到自己另一個學生身分的作業，讓工作脈絡混淆。[H10]

必要接線：原生 assignment intent 在任何 target read／preview 之前套用與 Web 相同的 student guard；非學生情境保留原文並提供明確切換到「學生與個人」的流程，不隱式切換角色、不發出作業請求。

驗收：同帳號同時有授課與修課，在 teacher、merchant、school、platform 各情境輸入含原文的繳交要求；target read／preview／confirm 呼叫皆為零。主動切到 student 後重新提出，才讀取本人可用作業。測試未知角色、失去角色資格、切換帳號後的晚回應。

### N2：原生切換角色會卸載未送出的新卡片／作業草稿

**分類：H 新增回覆型別未納入原生既有切換保護；本次未以真機重現。**

H 的 `pendingProfileAction` 仍只檢查 `calendarTask` 與 `calendarBatch`。`nativeBusy` 只補到執行中的 `calendarBusy`，沒有涵蓋 `nativeReply` 中待確認的卡片或 `nativeAssignmentDraft`。父層以 `key={taskProfile}` 重掛對話，只保存主輸入 draft。新作業元件的選擇與原文是內部 state，切換角色時會卸載；尚未 confirm 的卡片也還沒有進 journal。[H4][H6]

必要接線：將新卡片的待確認／未核對狀態、作業目標選擇與原文草稿納入角色切換政策。最小安全做法是未處理前鎖住切換並顯示可理解的原因；若要允許切換，先按帳號／校園／情境保存完整 draft，恢復時重新核對來源，不能把還原草稿當成執行授權。只有已確認、已核對的結果才能當完成紀錄。

驗收：填寫作業原文並更換目標後切角色；產生 review 卡後切角色；confirm 回應遺失為 unknown 後切角色；只有裝置提醒尚未完成時切角色。每種情況均須保留可接續入口，不遺失原文、不新增第二筆寫入。切換帳號不得沿用前一帳號的草稿、卡片或提醒。

## 已修正記憶流程不得被候選覆蓋

R 的 `writeAgentAwarenessWithReadback` 只有取得經驗證的 mutation response 才回 `confirmed`。回應遺失後最多再做一次 scoped read，回傳 `unconfirmed` 與目前讀到的記憶；`agentAwarenessConversation` 只在 confirmed 時宣告成功及發出變更事件。[R3]

H 的 `agentAwarenessClient.ts:131–176` 則在回應遺失後，將「revision 恰好加一且目前值符合」視為成功。這不足以證明是本次 mutation：例如原先沒有記憶，本次 clear 的回應不明，另一裝置的偏好更新取得同一個下一版 revision，讀回仍是空記憶。H 沒有用唯一 operation receipt 證明這次 clear 成功。[H11]

整合決策：保留 R 的 confirmed／unconfirmed 契約，不覆蓋為 H 的自動成功判斷。否則外層 helper 可能把 H 的 readback 當作 mutation response，重新引入錯誤保證。若後續要縮小此不確定狀態，需有本次 mutation 的唯一 operation ID／可驗證回條，不能僅比較值與 revision。

驗收：丟失寫入回應後讀到相同值、相同目標已被其他操作改變、下一版 revision 被另一裝置取得、readback 再失敗、取消與換帳號。每種不確定情況只讀核對、不重送、不廣播已成功。本次已另交付 helper 與 callsite 回歸測試；H 的 client 變更未納入。

## 各角色如何接續真實工作

工作情境只選擇任務語彙與顯示入口，不能授予帳號角色。R 的選單依 `accountWork` 證據提供已確認工作；每個 reader／writer／目的頁仍重新核對帳號、校園與資源。[B1][R4]

| 情境 | 現有 Web 程式可接續的流程 | 現有 Native 程式可接續的流程 | 正式服務／候選界線 |
| --- | --- | --- | --- |
| 學生與個人 | 本人課務、教材、課表、行程、作業準備時間及原服務交接；已有行程確認／讀回 | 本機課表／已同步資料、課務選擇與原作業入口、行程草稿／確認／核對 | H 才新增助理內的 nuni 首次文字繳交，限使用者提供 1–8,000 字；不是 TronClass 代交、附件提交或覆寫既有作業。[B1][H10] |
| 教師與助教 | 經審查 owner-teacher 課程的作業／測驗概況與待批來源，接至授課工作區；個人備課／批改時間 | 已有待批改專門 reader 與個人工作時段；其他專業查詢主要由 `workContextReply` 接正式服務 | 評分、發布成績、授課名單與請假核閱由正式工作頁處理。co-teacher 不可被當作 owner-teacher；目前 overview 保留 scope-unverified／partial。[B2][R5] |
| 店家 | 本人已授權、所選校園門市的營運概況，再進店家工作區 | 個人盤點時段與正式店家入口；目前沒有直接沿用 Web 門市概況 reader | 接單、出餐、退款、菜單、交班仍在店家服務。H 的 Native V2 才使原生雲端路徑可使用平台概況讀取；需同意、capability 與真正資料權限，不能拿買家訂單冒充店家資料。[B3][R5][H9] |
| 校務與課務 | 公開公告／聯絡資訊、個人行政時間，交接請假核閱與課務申訴正式工作區 | 個人行政時間與服務入口；可選情境依目前學校資格與工作證據 | 沒有通用全校待辦 reader／任意核准 writer。校務管理身分不等於平台營運資格；核閱、公告發布及宿舍管理在目的頁重新驗證。[B1][R4][R5] |
| 平台營運 | 已驗證的 `isPlatformOperator` 選項、公開資料、個人維護時間與平台管理入口 | 平台 session 的 operator 證據、個人維護時間與正式入口 | 帳號處置、資格審查與管理寫入仍由管理工作區完成。切換情境不能讓一般帳號取得管理權。[B1][R4] |
| 社團幹部 | shared 定義已有社團工作流程及可見社團／動態能力 | shared 定義與服務入口保留 | 目前 `resolveAccountWork` 只產生 teaching／merchant／school／platform，未產生 club 工作證據。不能僅因存在 profile 就宣稱所有使用者有可達的社團幹部切換；後續需接經驗證的社團幹部證據，社團原服務入口保留。[B1][R4] |

這張表的「現有」指固定來源中已接的程式流程，並不替代真實帳號、實際 API、feature flag 或真機驗收。R 原生已修正版型與導覽本身不會把 H 的雲端執行 client 一併發布。

## 候選功能必須保留的狀態與發布條件

### 作業繳交

H 的 target read 是經核對的學生課程；讀取不完整時保留 partial，不把未讀來源當作沒有作業。preview 重新核對課程、作業、截止時間、本人既有 submission／附件索引和權限，signed args 包含原文 hash 與來源 fingerprint。confirm 再查權限與來源，成功後另讀正式作業核對結果。unknown、absent、conflict 與歷史成功但現況未核對都要保留。[H10]

後端要求獨立 `submit-first` capability 與原子首次提交路徑；舊主機未接通時回 unavailable，不能退回會修改既有內容的 `/submit`。另需 `submitAssignment` 預設關閉的新權限、287 migration、持久作業 index／idempotency store、簽章 secret、V2 與寫入旗標。候選 `prepare.py` 只是建置封裝，來源檔本身不是 migration 或部署收據。[H7][H10][H12]

### 行程、裝置提醒與失敗復原

H 原生 distinguish：雲端 verified、手機 mirror ready／unavailable、裝置提醒 scheduled／permission_needed／pending／unknown 等。確認行程成功不能讓 UI 同時宣告提醒已設定。提醒原授權與 lead time 留在 journal；純核對不產生新提醒，使用者選擇 continue 才接續允許的裝置後續工作。[H6]

Web 的後續問句只查既有操作；重新讀取未完成時保留上次核對時間／結果及警示。成功的行程儲存不等於 Web 已設定裝置提醒，不得在共用成功卡將這兩者合併。[H8]

### 最小整合與驗收順序

1. 保留 R 的四分頁、對話版型、所有舊 route、課務與服務入口；先接 typed 草稿／狀態的渲染插槽。
2. 完成 W1、N1、N2 的保護與測試，再接 H 的執行 client／journal；記憶流程維持 R 的不確定結果語意。
3. 後端、migration 與權限契約另行審查及發布；capability 未就緒時顯示可理解的未接通／權限狀態，不出現假的完成回條。
4. 驗收本人／他人帳號、跨校、多重角色、權限撤銷、截止、來源變更、重複點擊、作業原文保留、回應遺失、重開、歷史切換、OS 通知拒絕與 mirror 失敗。
5. 正式驗收必須記錄相同候選 head／建置映像／migration manifest 與實際 API 證據。不得以 Figma 原型點通、元件快照或這份靜態核查取代。

## 來源索引

- **[H1]** H `apps/web/src/features/nuni/assistant/AssistantThread.tsx:262,302,568,1022`：可選作業 callback、免模型 intent 與學生草稿渲染。
- **[H2]** H `apps/web/src/features/nuni/assistant/types.ts:47–95`；`AssistantCards.tsx:16–23,232–246,337–349,495–548`：作業型別、提交回執、確認與核對按鈕。
- **[H3]** H `apps/web/src/features/nuni/Assistant.tsx:542,1235–1388,2177–2230,2308–2362,3016`：任務界線、學生 guard、preview、journal、確認與 readback。
- **[H4]** H `apps/mobile/src/screens/CampusAssistantScreen.tsx:462–469,582–585,708,891–923,986,1063–1073,2413–2420,2557–2568`；`NativeAssignmentComposer.tsx:7–40`：平台入口、client、角色切換與草稿內部 state。
- **[H5]** H `apps/mobile/src/screens/NativeAssistantControls.tsx:18–43`；`apps/mobile/src/services/nuniClient.ts:176–238`；`apps/web/src/lib/nuni/nativeAssistantV2.ts:12–29`：同意、capability、native bearer、禁止 mutation wake retry。
- **[H6]** H `apps/mobile/src/services/nativeAssistantV2.ts:106–149,182–219,279–355`；`NativeAssistantReply.tsx:29–38,74–115`：journal、原卡確認、復原、只讀核對與裝置後續工作。
- **[H7]** H `packages/shared/src/platformAssistantPermissions.ts:4–15,38–53`；`apps/web/src/lib/nuni/platformAssistantPermissionStore.ts:118–160`：新權限預設關閉、舊 client 保留欄位與 CAS 更新。
- **[H8]** H `apps/web/src/features/nuni/assistant/execution.ts:120–211`：任務選取界線、回條核對、未知／歷史狀態與 Web 提醒界線。
- **[H9]** H `apps/mobile/src/features/campusAssistant.ts:234–307`：原生後續要求、作業 intent、雲端同意與 V2 接線。
- **[H10]** H `packages/shared/src/assistantAssignmentSubmission.ts:15–33,64–92`；`apps/web/src/lib/nuni/assistantV2/assignmentTargets.ts:5–35`；`assignmentSubmission.ts:70–131`；`assignmentSubmissionAdapter.ts:90–123,145–182`；`actions.ts:626–664`：原文限制、課程來源、student scope、確認與回條。
- **[H11]** H `apps/web/src/lib/agentAwarenessClient.ts:131–180`：回應遺失後的值／revision 比較與成功回傳。
- **[H12]** H `deploy/nuni-api/assignment-first-submission/README.md:3–34`；`deploy/nuni-api/assistant-permissions/README.md:18–26`：原子 API、migration 及候選建置的發布邊界。
- **[R1]** R `apps/web/src/features/nuni/Assistant.tsx:545–559,2690–2733,2763–2839`；`assistant/conversationNavigation.ts:5–17`：多對話 snapshot、切換、原操作鎖與既有 callbacks。
- **[R2]** R `apps/mobile/src/screens/AssistantHomeScreen.tsx:1–18`；`CampusAssistantScreen.tsx:647–734,1809–1859,2149–2160`：新版入口、情境 generation、模式／工具與版型。
- **[R3]** R `apps/web/src/lib/agentAwarenessWriteReadback.ts:23–64`；`agentAwarenessConversation.ts:20–33`：已整合的 confirmed／unconfirmed 語意。
- **[R4]** R `packages/shared/src/accountWork.ts:292–449`；`apps/web/src/lib/useAssistantWorkContexts.ts:21–84`；`apps/mobile/src/hooks/useAccountWork.ts:68–129`；`CampusAssistantScreen.tsx:659–733`：實際工作資格、可選情境、草稿與 scope。
- **[R5]** R `apps/mobile/src/features/campusAssistant.ts:235–263`；`features/nuniWorkContextReply.ts:46–72`；`screens/AssistantWorkContextPicker.tsx:12–16,73–80`：原生教師待批、個人工作時段與正式服務交接。
- **[B1]** B `packages/shared/src/assistantRoleProfiles.ts:60–120,142–242`；`assistantRoleWorkflows.ts:21–75`：角色流程、reader／prepare／service 的能力邊界。
- **[B2]** B `apps/web/src/lib/nuni/assistantV2/teacherWorkspaceAdapter.ts:81–155`：owner-teacher 與 reviewed course 的真實讀取，co-teacher／不完整來源的保留狀態。
- **[B3]** B `apps/web/src/lib/nuni/assistantV2/merchantWorkspaceAdapter.ts:55–115`：門市概況採本人授權門市與所選校園範圍，不採買家訂單替代。
