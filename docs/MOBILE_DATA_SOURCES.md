# 手機版資料來源規則

手機版有三種資料模式（`apps/mobile/src/config/runtime.ts`）：

| 模式 | 用途 | 資料 |
| --- | --- | --- |
| `firebase` | 正式版、預設 | 只讀 Firebase 與學校 API |
| `hybrid` | 串接學校 API 時 | 學校 API／Firebase 為主，示範資料只依下方規則補位 |
| `mock` | 本機開發 | 全部示範資料 |

正式版設定（`eas.json` 的 `production`）固定為 `firebase`、`FORCE_REAL_DATA=true`、`HYBRID_FALLBACK_TO_MOCK=false`；`apps/mobile/scripts/app-release-config.test.cjs` 會擋下任何改動。

## 何時可以退回示範資料（`hybrid`）

| 情況 | 讀取 | 寫入（加退選、借還、預約、報修、付款、申請…） |
| --- | --- | --- |
| 真實來源丟出錯誤 | 只有 `fallbackToMock=true`（開發）才退回 | 永遠回報失敗，不假裝成功 |
| 學校沒有轉接器、轉接器未載入或停用真實 API | 只有 `fallbackToMock=true` 且未被關鍵資料限制時才可用示範資料；否則回報無法讀取 | 不適用 |
| 轉接器缺少該方法 | 同上；`fallbackToMock=false` 時公開資料也不得退回示範資料 | 不適用 |

檢查點是 `hybridSource.ts` 的 `assertMockFallbackAllowed()`，新增方法時請在 `catch` 第一行呼叫它，寫入方法也要加進 `WRITE_METHODS_WITHOUT_MOCK_FALLBACK`。

## 示範帳號與示範課程

- 示範帳號（`demo_` 開頭）只在本機開發版生效（`isDevelopmentDemoSession`）。
- 示範課程（`demoCoursesAdapter`）只在本機開發版比對課程 ID；它們用的是真實學期的課程編號，preview 與商店版若比對，修課學生會看到示範教材取代自己的課。
- 登入頁的「口試示範工作區」目前在正式版仍可進入，進入後有清楚標示；是否在商店版隱藏由產品決定。
