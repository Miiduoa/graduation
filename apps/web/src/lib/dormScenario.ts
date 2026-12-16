export type DormRole = 'resident' | 'roommate' | 'floorLeader' | 'manager' | 'visitor';
export interface DormScenario { id: string; title: string; roles: DormRole[]; steps: string[]; privacy: string; }
export const DORM_SCENARIOS: DormScenario[] = [
 { id:'roommate', title:'室友共識', roles:['resident','roommate'], steps:['約定安靜時段與訪客規則','共用空間輪值與費用分攤先寫清楚','衝突先私下溝通，再找樓長協調'], privacy:'室友只看得到共同約定，看不到個人備忘與外宿紀錄。' },
 { id:'repair', title:'設備報修', roles:['resident','manager'], steps:['拍照記錄故障與位置','送出報修後保留案件編號','維修進房前先確認時間'], privacy:'管理員只看報修內容，不看個人行程。' },
 { id:'visitor', title:'訪客與門禁', roles:['resident','visitor','manager'], steps:['先確認宿舍訪客時段','訪客登記後由住宿生陪同','逾時離開並完成簽退'], privacy:'訪客資料只供門禁核對，不公開給其他住宿生。' },
 { id:'emergency', title:'緊急狀況', roles:['resident','roommate','floorLeader','manager'], steps:['先確保人身安全並離開危險區域','通知樓長與宿舍管理員','依疏散路線集合點名'], privacy:'緊急聯絡只用於安全確認。' },
 { id:'move', title:'入住與退宿', roles:['resident','manager'], steps:['入住時核對設備與鑰匙','退宿前清空個人物品','完成檢查後保留確認紀錄'], privacy:'檢查紀錄只供本人與宿舍管理單位查看。' },
];
export function scenariosForRole(role: DormRole): DormScenario[] { return DORM_SCENARIOS.filter((s) => s.roles.includes(role)); }
