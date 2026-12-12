// Official school service pages, checked 2026-10-08. No personal health record is inferred.
export const PROVIDENCE_HEALTH_SERVICES = [
  {
    id: 'counselling',
    label: '諮商申請',
    title: '想找人聊聊',
    description: '了解個別諮商與初次晤談的申請方式，依校方流程預約。',
    action: '查看諮商申請方式',
    url: 'https://osachc.pu.edu.tw/p/412-1067-1754.php?Lang=zh-tw',
  },
  {
    id: 'hospitals',
    label: '特約醫院',
    title: '查詢就醫資訊',
    description: '查看學校公告的特約醫院；看診與掛號請向醫療院所確認。',
    action: '查看特約醫院',
    url: 'https://osachc.pu.edu.tw/p/412-1067-1775.php?Lang=zh-tw',
  },
  {
    id: 'checkup',
    label: '學生健康檢查',
    title: '學生健康檢查',
    description: '查詢健檢公告與辦理方式。個人檢查結果請向校方或檢查單位查詢。',
    action: '查看健檢公告',
    url: 'https://osachc.pu.edu.tw/p/412-1067-1787.php?Lang=zh-tw',
  },
  {
    id: 'aed',
    label: '校園 AED 位置',
    title: '校園 AED 位置',
    description: '查看學校公布的 AED 分布圖；實際位置與設備狀態請以現場為準。',
    action: '開啟校方 AED 分布圖',
    url: 'https://osachc.pu.edu.tw/p/412-1067-1797.php?Lang=zh-tw',
  },
] as const;
