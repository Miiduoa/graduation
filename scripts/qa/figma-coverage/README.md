# nuni 新版 Figma 畫板與程式對照

[設計檔](https://www.figma.com/design/l5GePZdpZrAys3RtbKIWSc) 的手機及桌面兩個分頁合計 6,186 個頂層節點，包含各步驟及狀態。單一產品頁面可以對應多個畫板。設計中的成功畫面只描述預期結果。

在專案根目錄用 Python 3.9 以上版本執行，無須連線或安裝額外套件。

```sh
python3 scripts/qa/figma-coverage/audit.py
python3 scripts/qa/figma-coverage/audit.py M19 D07 LA071D SV1070D 6:24
python3 scripts/qa/figma-coverage/audit.py --search 取餐
python3 scripts/qa/figma-coverage/audit.py --gaps
python3 scripts/qa/figma-coverage/audit.py --all
python3 -B scripts/qa/figma-coverage/test_audit.py
```

查詢會列出原始節點連結、程式檔與仍需確認的行為。`--all` 將逐張對照表以 TSV 輸出。`--gaps` 聚焦功能差距、受限、交接、預覽、舊路由及僅找到原生來源的桌面畫板。其餘畫板也需要互動與視覺驗收。

## 索引範圍

- [frames.tsv](frames.tsv) 保留 74 張手機核心畫板、16 張桌面核心畫板、3,031 組配對及 34 張獨立桌面畫板。配對的桌面代碼在原碼末尾加 D。兩端標題不同時，標題欄用 `|` 分隔手機與桌面，缺少裝置節點用 `-`。僅納入設計標題，移除範例姓名、訂單及房號。
- [coverage.tsv](coverage.tsv) 按功能及狀態列出人工核對的產品來源。像 `LA1-5,48` 會對應 LA001 至 LA005 和 LA048，以及存在的桌面版本。編號保留原稿跳號。程式逐筆檢查節點唯一性、兩端數量、區間覆蓋、重複對應和檔案存在性。
- 如有同一設計檔的完整匯出，可加上 `--compare 路徑` 逐列核對，例如每行 `6:24 M01 · 今天`。未提供匯出時只核對已保存的索引。這份標題清單未包含原型連線、逐層控制項或尺寸規格。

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
