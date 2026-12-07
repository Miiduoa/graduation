# 最新 main 影片狀態整合驗證

從 b9678673ee4792217b3fd29ea219dee6c929eb60 建立 dev/coursework-main-video-20261206，非ff合併 main 93da8c6e41cca483206e3afba49193671311d66e。無衝突，未採 ours/theirs 覆蓋。

實際受測 local commit：2d8b8b1e2a622d8f6fcf2ce1865910249cfec544；tree：74bf9537c3d8084c27fbcae18f6b855224b5c4db。四個Video檔的Git blobs與93da完全相同，其餘全部路徑與b967相同。完整blobs和SHA256在merge-metadata.json與result.json。

## 完成結果

- VideoMaterialScreen session：13/13。
- videoPlaybackState utils：30/30。
- 合計2檔43/43，0failed／0skipped，Jest exit0。
- Mobile完整typecheck：exit0，Node22.23.5、NODE_OPTIONS=--max-old-space-size=4096。
- 兩輪測試前後source hash相同，HEAD始終為local2d8，完成時工作目錄乾淨。

原始command、UTC／台灣時間、exit code、stdout與source fingerprints均保存；沒有重跑Web build或擴大測試。43項不加入舊3879，b967的遠端全CI仍屬歷史，新head遠端CI另行驗證。

## 精確行為範圍

課材預估長度只供進度顯示，達到觀看門檻要等播放器確認實際長度；零值或不完整timing保留已知長度。Fatal unloaded status會進既有fallback，不顯示原生錯誤細節。播放位置可能由seek跳動，因此不再把整支片長當成學習分鐘數送出。onMaterialRead只帶materialId，UI改稱「已達觀看門檻」，不宣稱已持久化，也不是TronClass校方回寫收件證據。

Root提供的remote code candidate b7e8561e42169d93b1f0415970592ce3e051aea9具有相同tree與parents；本地測試並非在該remote SHA執行。沒有push、更新remote ref、真人校方請求或修改既有evidence manifest。
