# nuni 新版 Figma 畫板與程式對照

[設計檔](https://www.figma.com/design/l5GePZdpZrAys3RtbKIWSc) 的手機及桌面兩個分頁合計 6,186 個頂層節點，包含各步驟及狀態。單一產品頁面可以對應多個畫板。設計中的成功畫面只描述預期結果。

在專案根目錄用 Python 3.9 以上版本執行，無須連線或安裝額外套件。

```sh
python3 scripts/qa/figma-coverage/audit.py
python3 scripts/qa/figma-coverage/audit.py M19 D07 LA071D SV1070D 6:24
python3 scripts/qa/figma-coverage/audit.py --search 取餐
python3 scripts/qa/figma-coverage/audit.py --gaps
python3 scripts/qa/figma-coverage/audit.py --all
python3 scripts/qa/figma-coverage/audit.py --controls M02 NX321
python3 scripts/qa/figma-coverage/audit.py --missing-controls
python3 -B scripts/qa/figma-coverage/test_audit.py
```

查詢會列出原始節點連結、程式檔與仍需確認的行為。`--all` 將逐張對照表以 TSV 輸出。`--gaps` 聚焦功能差距、受限、交接、預覽、舊路由及僅找到原生來源的桌面畫板。其餘畫板也需要互動與視覺驗收。

## 索引範圍

- [frames.tsv](frames.tsv) 保留 74 張手機核心畫板、16 張桌面核心畫板、3,031 組配對及 34 張獨立桌面畫板。配對的桌面代碼在原碼末尾加 D。兩端標題不同時，標題欄用 `|` 分隔手機與桌面，缺少裝置節點用 `-`。僅納入設計標題，移除範例姓名、訂單及房號。
- [coverage.tsv](coverage.tsv) 按功能及狀態列出人工核對的產品來源。像 `LA1-5,48` 會對應 LA001 至 LA005 和 LA048，以及存在的桌面版本。編號保留原稿跳號。程式逐筆檢查節點唯一性、兩端數量、區間覆蓋、重複對應和檔案存在性。
- 如有同一設計檔的完整匯出，可加上 `--compare 路徑` 逐列核對，例如每行 `6:24 M01 · 今天`。未提供匯出時只核對已保存的索引。這份標題清單未包含原型連線、逐層控制項或尺寸規格。

## 控制項與原型導向

[controls.tsv](controls.tsv) 已涵蓋全部 6,186 張產品畫板。2026-12-12 先用 Figma 逐畫板讀取，之後用同一份設計的官方本機副本補齊 2,656 張桌面畫板。每列保留畫板代碼、節點、依名稱辨識的控制項數量，以及已設定的原型動作。

| 分頁 | 畫板 | 展開後的可見節點 | 可辨識控制項圖層 | 有原型動作的畫板 | 原型動作 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 手機 | 3,105 | 132,538 | 24,572 | 74 | 755 |
| 桌面 | 3,081 | 295,592 | 23,978 | 16 | 283 |
| 合計 | 6,186 | 428,130 | 48,550 | 90 | 1,038 |

本機副本的 SHA-256 為 `5f81771448087e1c574e28743ac3af3a7edc5d8cae9acb980b84ed8e783bfdab`。從手機頁 `3:2` 與桌面頁 `3:3` 的畫板往下展開元件實例，套用可見性、元件交換及圖層名稱覆寫，再依控制項圖層命名計數。巢狀控制項各自計數，例如一個 Tabs 容器與其 Tab 項目。未依這些名稱命名的自訂控制項仍須人工辨識。

原先逐畫板讀取的 3,105 張手機與 425 張桌面，逐張的類別數量與原型動作集合均與副本相符。30 個批次各自的可見節點總數也吻合，合計 173,983。另核對的 100 張桌面試讀記錄已包含在上述 425 張。

1,038 筆動作中，894 筆導向設計節點、143 筆開啟網址、1 筆返回。每筆依序記錄來源節點、觸發方式、動作類型、導覽方式與目的節點，多筆用 `|` 分隔，缺值用 `-`。元件覆寫中相同識別碼的動作只計一次。新補的 2,656 張桌面畫板皆無明確原型綁定。表內省略外部網址、範例內容及欄位值；實際控制項操作與視覺呈現仍須在產品中驗收。

## 如何解讀

| 分類 | 核對範圍 |
| --- | --- |
| partial | 找到相關程式，需再驗證各種角色、資料來源及狀態 |
| gap | 已標出需要補功能或核對整合的部分 |
| blocked | 需驗證未開通、停用或不支援時的阻擋行為 |
| handoff | 需透過校方或外部服務完成，並驗證返回後的狀態 |
| demo | 示範、預覽或開發工具，不能用來驗收正式交易 |
| legacy | 舊入口存在重新導向，需另查有效路徑 |

來源範圍依列出的程式位置判定。桌面畫板若僅找到 App 來源，會列為「缺桌面對應」。手機若只列網頁，仍待核對原生版本。兩端均有來源時，也須分別核對入口、版面、按鈕和真實回條。以上分類不產生完成率。

## 設計總覽與共用元件

Figma 第 00 頁「設計總覽與元件」有 42 個頂層項目。36 個獨立元件包含 32 枚圖示、1 個設計樣本 QR 與 3 個欄位元件。Button、Entry、Tab 三組元件各有 5、2、2 個變體，合計 45 個元件定義。其餘三張是設計說明畫板，C01「開始這裡」、C02「五個入口與完整功能分區」、C03「審閱路徑與實作界線」各有 7、5、12 個開啟網址動作。總覽索引只保存外連數量。產品畫板的 6,186 張統計來自第 01、02 頁。[總覽索引](overview.tsv)

執行 `python3 -B scripts/qa/figma-coverage/audit.py --overview` 可列出頂層節點、變體節點與名稱，加上 `--search Button` 可篩選。Web 可從共用按鈕、文字欄位及圖示實作核對各控制項。[Button](../../../apps/web/src/components/ui/Button.tsx) · [Input 與 Textarea](../../../apps/web/src/components/ui/Input.tsx) · [CampusIcon](../../../apps/web/src/components/CampusIcon.tsx)

App 可從原生按鈕、表單、分頁及圖示入口核對對應狀態。每枚圖示在兩端的圖形、尺寸與色彩仍需逐項比對。[按鈕](../../../apps/mobile/src/ui/components.tsx) · [表單](../../../apps/mobile/src/ui/FormComponents.tsx) · [分頁](../../../apps/mobile/src/components/ShellTabBar.tsx) · [圖示](../../../apps/mobile/src/ui/AppActionIcon.tsx)
