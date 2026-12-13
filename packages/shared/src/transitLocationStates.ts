/**
 * 「找附近站牌」定位的各種結果（Figma SV1031–SV1035 / D）。手機與網頁共用文案：
 * 未授權、逾時、取消、失敗、誤差偏大彼此分開，且都能改用站名搜尋。
 */
export type TransitLocationProblem = 'denied' | 'timeout' | 'cancelled' | 'failed' | 'inaccurate';

export const TRANSIT_LOCATING_TITLE = '正在取得站牌查詢位置';

export const TRANSIT_LOCATION_COPY: Record<TransitLocationProblem, { title: string; message: string }> = {
  denied: { title: '請授權定位或搜尋站名', message: '尚未授權定位，仍可用站牌名稱查詢。' },
  timeout: { title: '定位逾時', message: '請重新定位，或改用站牌名稱搜尋。' },
  cancelled: { title: '已取消定位', message: '仍可輸入站牌名稱查詢。' },
  failed: { title: '無法取得位置', message: '仍可輸入站牌名稱查詢。' },
  inaccurate: { title: '定位誤差偏大', message: '定位精準度超過 500 公尺，請再次確認站牌位置與方向。' },
};

/** 定位精準度（公尺）超過這個值就提示誤差偏大，但仍列出站牌。 */
export const TRANSIT_LOCATION_ACCURACY_LIMIT = 500;
