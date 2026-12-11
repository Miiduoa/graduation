# 記憶結果核對與提醒補問保存

本輪接續 PR #1106 的 `8886651a8c295e6595f7117d57c904bc214e8773`，
已包含 main `41ad333fd255d78350bcb2784ac6a5eed5e96707`。
根據使用者附上的分支盤點重新核對目前程式後，只修復仍存在的問題。

## 帳號記憶寫入

原流程在 POST 已送出、回應卻遺失時，可能以「帳號記憶沒有變動」介紹裝置備援結果。
伺服器實際上可能已經完成該筆寫入，因此這句話不成立。

現在記憶新增、修改、刪除或全部清除遇到不確定回應時，只以原 scope 讀回一次。
僅在相同帳號、校園、精確下一個 revision，且記憶 ID、全文、種類、期限或刪除結果相符時，
才確認原操作成功。沒有再次送出 mutation，也不觸發來源 refresh。

明確的 4xx 拒絕、使用者取消與 scope 中止不自動核對。過舊或已前進多版的結果，
以及讀回失敗，都維持未確認。換帳號／學校的晚到回應不會被當作目前使用者的成功。

裝置備援的訊息分開呈現帳號未確認與本機結果；恢復問句改成「你記得我什麼」，
不再將原本的寫入指令放回輸入欄。帳號記憶編輯仍不修改裝置筆記。

## 提醒補問

Web 與 Native 的狀態指紋原本都缺少 `asked`，導致只變更補問時可能被判成狀態未變。
兩端現在都納入完整補問資料，包含原時間、重複設定與其他釐清欄位；清除補問也會造成指紋變更。
沒有延長原來五分鐘期限、改變權限或持久資料格式。

- Native：補問可以立即保存；重啟後能以「明天早上九點」接續原提醒。取消、轉換話題、
  逾期或裝置時鐘回退不會讓舊補問復活。帳號與校園各自隔離。
- Web：舊分頁待儲存的頁面造訪不會覆蓋另一分頁新增的補問，也不會復活已取消的補問。
  瀏覽器暫時拒絕儲存後，恢復時的 pagehide 可以補存。

## 驗證與重現

使用 Node `24.22.3`。Web alias 與 Native shared resolution 均核對為本次 checkout 的 source。

| 範圍 | 修正前重現 | 修正後 |
| --- | --- | --- |
| 記憶 recovery 新測試 | 14 項中 10 項失敗，沒有讀回 | 相關 4 個完整測試檔 48／48 通過 |
| Native 補問重啟 | 新增 6 項全部失敗 | engine、store、attack 3 檔 69／69 通過 |
| Web 補問跨分頁與儲存恢復 | 新增 3 項全部失敗 | engine、store 2 檔 163／163 通過 |
| 完整 Web TypeScript | 原 tsconfig，noEmit、incremental false | exit 0，沒有診斷 |
| 完整 Mobile TypeScript | 原 tsconfig，noEmit、incremental false | exit 0，沒有診斷 |
| 修改檔 ESLint、完整 PR UI design gate、diff check | 保留既有設定 | 通過 |

合計 9 個完整測試檔、280 項通過，先失敗後通過的重跑不重複計算。
記憶流程另由獨立檢視確認沒有重新送出 POST、跨 scope 接受結果或繞過明確拒絕。

主要命令（各自在 apps/web 或 apps/mobile 執行）：

```sh
node ../../node_modules/vitest/vitest.mjs run \
  src/lib/agentAwarenessConversation.recovery.test.ts \
  src/lib/agentAwarenessConversation.test.ts \
  src/lib/agentAwarenessClient.test.ts \
  src/features/nuni/Assistant.perception.test.tsx --maxWorkers=1

node ../../node_modules/vitest/vitest.mjs run \
  src/lib/agentPerception/engine.test.ts \
  src/lib/agentPerception/store.test.ts --maxWorkers=1

node ../../node_modules/jest/bin/jest.js \
  src/__tests__/agentPerceptionEngine.test.ts \
  src/__tests__/agentPerceptionStore.test.ts \
  src/__tests__/agentPerceptionEngineAttack.test.ts --runInBand

node ../../node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --incremental false
```

## 發布狀態

本輪沒有變更 CI workflow、policy、角色權限或發布條件。這些測試驗證程式與合成邊界，
不是正式帳號、真機通知或 production build 驗收。更新分支後仍需目前 head 的
Node `22.23.5` CI、CodeQL、指定審查與既有發布流程；不把 PR 更新宣稱為正式站已上線。
