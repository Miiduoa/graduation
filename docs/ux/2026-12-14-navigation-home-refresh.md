# 導覽、搜尋與今日頁整理

## 問題與取捨

這輪從實際使用既有網站與閱讀目前主線開始。搜尋「作業」時，目錄順序會讓文字中提到作業的教師服務排在作業入口之前；頁首重複放置設定入口，窄螢幕需要容納過多操作；今日頁末端又有一組覆寫樣式，讓每一區都變成相似的大卡片，並覆蓋逾期任務的語意色。

目標是讓使用者更快找到下一步、保留校園脈絡，並建立明確的內容層級。沿用專案的暖白與深綠、共用字級與明暗主題，不引入新的視覺套件或用裝飾動畫取代流程改善。

## 參考來源

2026-12-14 查閱的原始來源與實際採用原則：

| 來源 | 採用方式 |
| --- | --- |
| [Anthropic frontend-design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md) | 以產品任務決定版型與層級，減少同質卡片、裝飾標籤與制式文案。沒有照搬展示網站的字體或色盤。 |
| [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/main/command.md) | 保留原生連結、鍵盤焦點、URL 脈絡與可到達的操作；複合搜尋欄位維持單一清楚的焦點外框。 |
| [Vercel React Best Practices](https://github.com/vercel-labs/agent-skills/blob/main/skills/react-best-practices/SKILL.md) | 沿用共用資料與元件邊界，避免為外觀改造再加入請求或大型依賴。 |
| [Impeccable adapt](https://impeccable.style/docs/adapt/) 與 [harden](https://impeccable.style/docs/harden/) | 窄螢幕重新安排操作密度，保留長名稱、大字、錯誤與空清單的可用性。 |

這些文件作為設計參考；產品規格仍以 `AGENTS.md` 與 `docs/design/CAMPUS_ONE_INTERFACE.md` 為準，未安裝或執行外部 skill 套件。

## 實際變更

- **頁首與空間名稱**：移除工具列重複的設定圖示，設定保留於桌面導覽與帳號選單。帳號連結保留選定校園，不攜帶 session 或 token 等無關參數。一般空間改稱「個人空間」，不再用目前路由暗示使用者必定是學生；權限判斷不變。
- **服務搜尋**：預設先顯示每類兩個常用入口，共八個，其他服務可展開或前往完整目錄。輸入查詢後改為單一結果清單，依名稱完全吻合、名稱開頭、名稱包含及關鍵字排序；同分維持原目錄順序。鍵盤選取與畫面順序一致。
- **作業入口**：搜尋中的「作業」與已登入今日頁的「全部」一致導向 `/classroom?workspace=tasks&task=all`，保留校園參數。避免只讀平台課程的舊作業清單成為學校作業的第一入口。舊 `/assignments` 直接網址仍保留課務導覽與麵包屑分類。
- **今日頁**：主要任務保留明確視覺重點，其餘課表與清單使用開放列與分隔線。合併後段重複覆寫，字級改用共用 tokens；逾期任務使用警示色，非互動內容不再顯示可點擊的 hover。按鈕保留 44px 最小操作高度、長文字換行與減少動態設定。
- **選單細節**：刪除瀏覽狀態下的項目計數與重複快捷鍵提示，完整目錄入口固定在結果區之後；清單未命中時不輸出空的搜尋結果地標。返回時仍恢復使用者主動展開的區段。

## 驗證範圍

本機使用 Node 22.24.0：

- 頁首、服務選單、服務目錄、搜尋、空間名稱與今日頁：9 檔、412 項測試通過。
- 舊作業深連結、主要導覽與麵包屑：2 檔、103 項測試通過。
- production `tsconfig.build.json` 獨立型別檢查通過；這不等同整體 production build 已完成。
- 新增介面文案、CSS 與 helper copy 通過既有 UI design gate；沒有新增套件。

既有 `Interface Design Browser` workflow 直接載入本次修改的 AppFrame、AppHeader、CampusServiceMenu 與 StudentToday，並以明確的合成資料替代登入與網路邊界。沿用其 320／390／1024／1440px、明暗主題、大字、鍵盤、短視窗與返回恢復測試；僅同步已更名的選單標題預期。最終瀏覽器畫面、來源雜湊與完整建置結果以此 PR 的 GitHub 檢查及 artifacts 為準。

本輪不把元件測試或合成資料當成正式登入、TronClass 同步、繳交與部署成功的證據。身份與資料同步的其他修正仍須依各自 PR 的版本與檢查追蹤。
