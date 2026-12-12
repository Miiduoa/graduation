# nuni 素材來源與授權登錄

核對日期：2026-12-03。這是目前可取得的來源紀錄，不是全專案授權完成證明。

| 項目                         | 已取得的程式／文件依據                                                                                                       | 狀態與下一步                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Web 介面字型                 | `apps/web/src/app/globals.css` 系統字型 fallback；未發現 Web `@font-face`、Google Fonts、`next/font` 或附帶的 woff／ttf／otf | 沒有額外散布介面字型；上傳文件內字型另算                               |
| PDF／試算表閱讀器            | `apps/web/public/documents/LICENSES.txt` 與 mobile 對應文件                                                                  | 已保留元件隨附授權與聲明；依實際打包版本維護                           |
| OpenStreetMap 圖磚與建築資料 | `MapCanvas.tsx`、`CampusSpatialExplorer.tsx`、`packages/shared/src/providenceCampus.ts` 均有來源                             | 保留 © OpenStreetMap contributors 與著作權連結；新增匯出圖像也需帶署名 |
| nuni 標誌與 Web icon PNG     | `apps/web/public/icons/mark.svg` 及同目錄 PNG                                                                                | 尚無獨立原作／委託／授權證明；需由維護者補來源與權利紀錄               |
| Mobile generated-icons       | `scripts/generate-button-icons-comfyui.py` 提到模型使用條件                                                                  | 需核對實際產出所用模型、版本與授權；不能僅憑檔名宣稱可商用或違規       |
| Mobile generated-game        | `apps/mobile/assets/generated-game/README.md` 要求模型授權另核對                                                             | 待補實際來源及使用範圍證據                                             |
| 使用者／店家照片、附件及品牌 | 上傳者與原權利人各自提供                                                                                                     | 不因出現在產品就取得自由再授權；提供權利申訴及移除管道                 |

公開說明頁為 `/licenses`。尚未驗證的素材不能以「全部正版授權」對外宣稱。新增素材時記錄來源、作者、授權文字／版本、取得日期、使用範圍、修改與署名要求；涉及付費素材時另留購買證明。
