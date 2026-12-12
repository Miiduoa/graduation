# 乾淨 CI 環境的固定歷史物件驗證

[evidence.zip](evidence.zip) 保存原始資料與逐項 bytes／SHA256 index。

原 `bb6cf18b` 的安全 history job 在 43 個測試通過後，讀取 squash 前固定 Podfile commit `a818d9e02eb57cadd7fe0a0041a1fedba452e8a4` 時失敗。`fetch-depth: 0` 仍只取得已抓取 refs 可達的歷史，本機預先存在物件的成功不能證明乾淨 runner 可讀到該物件。

修正只在嚴格完整 40 字元 SHA 的物件不存在時，以固定 `origin` 取回該確切 commit，保留 HEAD、FETCH_HEAD 與 refs。之後重驗物件類型及身份，原 report／source blob、行號、SHA256 證明全部保留；取回失敗或非 commit 仍拒絕。沒有改 manifest、102 筆精確例外、scanner 規則、workflow 或審查門檻。

- 原 43 個測試本體逐 byte 保留，加 4 個真實 bare remote 案例，共 47／47 passed。
- 原 110 個相同位置的實際 scanner 控制仍全部偵測。
- `repair/`：原 CI 失敗、第一次 fixture 設定失敗、最終測試與獨立 agent 交叉檢查。此檢查不替代人工核准。
- `browser-ci/`：父版 `bb6cf18b` 的 Saved Plans、Revision、Timetable、First Value、Interface Design 五項遠端 workflow 首次執行皆 success。
- `mobile-agent-ci/`：同父版 Mobile Agent 76 suites／3,235 cases 通過；另列後端 3 suites／108 cases，不重複累加。
- `parent-full-history-scan/`：同父版的實際 GitHub head，2,127 commits、157,587,870 bytes、0 findings。新 child 的最終掃描結果另記於 PR。
- `credit-deadline-*`：同父版 Chrome 啟動超過原 10 秒限制，一次同 head、同程式／門檻重跑通過，48 checks／12 screenshots／0 errors；原未保留 Chrome stderr，未把重跑成功當成根因已證明。

最後 code 對應：本機 `2fbf6ef9d00d1d11ea8dc5eef4e97a1108c0b705` 與 GitHub `c90fb119dd24c26ae879ae191cba8a3278a8c6d2` 的完整 tree 均為 `bb4dd7424509345884019250c2941607518c11dd`。只有兩個驗證腳本變更，應用來源不變；測試／建置的原執行 head 不被改標為新 head。
