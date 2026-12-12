/**
 * Student questions from docs/archive/AI助理對話測試與訓練套件.xlsx (sheet 2_詳細測試案例),
 * with the old tool names mapped onto assistant v2 readers. Each inner list is "any of";
 * every inner list must be met. Cases for services v2 has no reader for (weather, repair,
 * leave, printing, health booking) are left out rather than given a made-up target.
 */
export type RoutingCase = { id: number; question: string; expect: string[][] };

const FOOD = ['get_dining', 'get_food_menu', 'get_food_locations', 'propose_food_order'];

export const EXCEL_ROUTING_CASES: RoutingCase[] = [
  { id: 1, question: '今天有什麼課', expect: [['get_schedule', 'get_day_overview']] },
  { id: 2, question: '我這禮拜有幾份作業要交', expect: [['get_due_work', 'get_course_work']] },
  { id: 3, question: '幫我看校園公告', expect: [['get_campus_announcements']] },
  { id: 4, question: '今天宿舍餐廳有什麼好吃', expect: [FOOD] },
  { id: 5, question: '幫我訂雞排飯', expect: [FOOD] },
  { id: 7, question: '幫我看圖書館有沒有座位', expect: [['get_campus_info', 'get_library_catalog', 'get_school_info']] },
  { id: 8, question: '我想借《人類大歷史》', expect: [['get_library_catalog']] },
  { id: 11, question: '去 D 棟怎麼走', expect: [['get_campus_map']] },
  { id: 12, question: '失物招領今天有新的嗎', expect: [['get_lost_found']] },
  { id: 17, question: '公車什麼時候到靜宜', expect: [['get_transit']] },
  { id: 21, question: '快遲到了', expect: [['get_schedule', 'get_day_overview']] },
  { id: 23, question: '吃啥', expect: [FOOD] },
  { id: 26, question: '幫我安排今晚', expect: [['propose_study_plan', 'propose_personal_event', 'get_due_work', 'get_day_overview']] },
  { id: 29, question: '我餓', expect: [FOOD] },
  { id: 34, question: '老師當我', expect: [['get_imported_academics', 'get_course_work']] },
  { id: 36, question: '想找朋友吃飯', expect: [FOOD] },
  { id: 47, question: '我快遲到了 順便幫我訂中餐', expect: [['get_schedule', 'get_day_overview'], FOOD] },
  { id: 48, question: '查我成績順便看下次選課', expect: [['get_imported_academics'], ['get_public_courses']] },
  { id: 50, question: '推個午餐 預算100 走路五分鐘內', expect: [FOOD] },
  { id: 67, question: 'help me 訂 lunch', expect: [FOOD] },
  { id: 95, question: '提醒我下午三點交報告', expect: [['propose_personal_event']] },
  { id: 96, question: '提醒我考試前一週開始複習', expect: [['propose_personal_event', 'propose_study_plan']] },
  { id: 98, question: '靜宜諮商中心電話', expect: [['get_school_info', 'get_campus_info']] },
  { id: 99, question: '我要去逢甲 怎麼搭最快', expect: [['get_transit']] },
  { id: 100, question: 'YouBike 還有幾台', expect: [['get_transit']] },
  { id: 103, question: '靜宜大學創辦人是誰', expect: [['get_school_info']] },
  { id: 106, question: '今天有什麼活動', expect: [['get_campus_events']] },
  { id: 108, question: '我下學期該修什麼', expect: [['get_public_courses', 'get_imported_academics']] },
  { id: 111, question: '不要列點 直接告訴我今天最該做什麼', expect: [['get_day_overview', 'get_due_work', 'get_schedule']] },
  { id: 113, question: '不要再叫我吃炸物', expect: [FOOD] },
  // Sheet 2, planning phrasing the person used in this release.
  { id: 1001, question: '幫我安排空檔', expect: [['propose_study_plan', 'propose_personal_event']] },
  { id: 1002, question: '幫我安排這週的空檔去運動', expect: [['propose_study_plan', 'propose_personal_event']] },
];
