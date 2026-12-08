/**
 * Gemini 工具宣告與角色篩選；不載入工具執行所需的資料來源或服務。
 */
import type { CampusActorRole } from '../data/types';

export type GeminiToolDeclaration = {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
};

/**
 * 所有可用工具的宣告 — 給 Gemini 的 function calling schema
 */
export function getToolDeclarations(role?: CampusActorRole): GeminiToolDeclaration[] {
  const readTools: GeminiToolDeclaration[] = [
    // ── 學業資料查詢 ──
    {
      name: 'query_courses',
      description: '查詢使用者的課程列表（今日課表、本學期所有課程）。回傳課程名稱、教師、時間、地點。',
      parameters: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            description: '篩選條件：today=今天的課, all=所有課程, next=下一堂課',
            enum: ['today', 'all', 'next'],
          },
        },
        required: ['filter'],
      },
    },
    {
      name: 'query_grades',
      description: '查詢使用者的成績。回傳各科成績、GPA、學分數。可查詢特定學期或所有學期。',
      parameters: {
        type: 'object',
        properties: {
          semester: { type: 'string', description: '學期，如 "112-2"。留空則查全部。' },
        },
      },
    },
    {
      name: 'query_assignments',
      description: '查詢待繳作業和考試。回傳作業標題、截止日期、所屬課程、是否逾期。',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            description: '篩選：pending=尚未繳交（含已逾期但未繳）, overdue=已逾期且尚未繳交, all=全部相關作業/考試狀態',
            enum: ['pending', 'overdue', 'all'],
          },
        },
      },
    },
    {
      name: 'query_attendance',
      description: '查詢出席記錄。回傳各課出席率、缺席次數、風險等級。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'string', description: '指定課程 ID，留空查全部課程' },
        },
      },
    },
    {
      name: 'query_student_info',
      description: '查詢學生個人資訊（學號、系所、年級、入學年、學籍狀態）。',
      parameters: { type: 'object', properties: {} },
    },

    // ── 學分與畢業分析 ──
    {
      name: 'analyze_credits',
      description: '分析學分進度：已修學分、畢業需求 128 學分、各類別（通識/必修/選修）進度、預計畢業時間。',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'predict_gpa',
      description: '預測 GPA 趨勢：基於歷史成績用線性回歸分析未來走向，判斷畢業風險。',
      parameters: { type: 'object', properties: {} },
    },

    // ── 校園資訊 ──
    {
      name: 'query_announcements',
      description: '查詢校園公告。回傳最新公告標題、來源、發布時間。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'string', description: '數量限制，預設 5' },
        },
      },
    },
    {
      name: 'query_events',
      description: '查詢校園活動。回傳活動名稱、時間、地點、是否可報名。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'string', description: '數量限制，預設 5' },
        },
      },
    },
    {
      name: 'query_menus',
      description: '查詢餐廳菜單。回傳今日各餐廳的餐點名稱、價格。也可搜尋特定食物。',
      parameters: {
        type: 'object',
        properties: {
          cafeteria: { type: 'string', description: '指定餐廳名稱，留空查全部' },
          keyword: { type: 'string', description: '搜尋關鍵字，例如「滷肉飯」「蛋餅」' },
        },
      },
    },
    {
      name: 'recommend_lunch',
      description:
        '依已載入菜單推薦午餐／正餐（排除飲料甜點為主），先給候選再請使用者確認是否下單。不要用它取代 create_order。',
      parameters: {
        type: 'object',
        properties: {
          budget: { type: 'string', description: '預算上限（元），可留空' },
          timeSlot: {
            type: 'string',
            description: 'lunch / dinner / breakfast，預設 lunch',
            enum: ['lunch', 'dinner', 'breakfast'],
          },
        },
      },
    },
    {
      name: 'query_library',
      description: '搜尋圖書館書籍，查詢借閱記錄、座位可用數。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            description: 'search=搜尋書籍, loans=我的借閱, seats=座位狀態',
            enum: ['search', 'loans', 'seats'],
          },
          keyword: { type: 'string', description: '搜尋關鍵字（action=search 時使用）' },
        },
        required: ['action'],
      },
    },
    {
      name: 'query_bus',
      description: '查詢公車路線和即時到站資訊。',
      parameters: {
        type: 'object',
        properties: {
          stopId: { type: 'string', description: '站牌 ID，留空查所有路線' },
        },
      },
    },
    {
      name: 'query_notifications',
      description: '查詢使用者的通知列表。回傳未讀和已讀通知。',
      parameters: {
        type: 'object',
        properties: {
          unreadOnly: { type: 'string', description: 'true=只查未讀, false=全部', enum: ['true', 'false'] },
        },
      },
    },
    {
      name: 'query_calendar',
      description: '查詢行事曆事件。可指定日期範圍。',
      parameters: {
        type: 'object',
        properties: {
          startDate: { type: 'string', description: '起始日期 YYYY-MM-DD，預設今天' },
          endDate: { type: 'string', description: '結束日期 YYYY-MM-DD，預設七天後' },
        },
      },
    },
    {
      name: 'query_conversations',
      description: '查詢私訊對話列表。回傳最近對話、未讀訊息數。',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'query_orders',
      description: '查詢訂單記錄。回傳餐廳訂單狀態、金額。',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: '篩選狀態：pending, completed, all', enum: ['pending', 'completed', 'all'] },
        },
      },
    },

    // ── 綜合分析 ──
    {
      name: 'comprehensive_analysis',
      description: '進行全面學業分析：綜合成績、出席、作業、學分，產生深度報告和風險評估。使用者問到「分析我的狀況」「我的學業怎麼樣」時使用。',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'daily_briefing',
      description: '產生今日簡報：今天的課程、待繳作業、重要通知、行事曆事件的整合摘要。使用者問到「今天有什麼」「今日摘要」時使用。',
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'assistant_help',
      description: '說明 AI 校園助理可以做哪些事，以及哪些操作需要更多資訊或確認。',
      parameters: { type: 'object', properties: {} },
    },
  ];

  // ── 寫入/代理操作 ──
  const writeTools: GeminiToolDeclaration[] = [
    {
      name: 'send_message',
      description: '代替使用者發送私訊給其他同學。',
      parameters: {
        type: 'object',
        properties: {
          peerId: { type: 'string', description: '對方的使用者 ID' },
          content: { type: 'string', description: '訊息內容' },
        },
        required: ['peerId', 'content'],
      },
    },
    {
      name: 'create_calendar_event',
      description: '代替使用者在行事曆上建立新事件（讀書計畫、提醒等）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '事件標題' },
          startAt: { type: 'string', description: '開始時間 ISO 8601' },
          endAt: { type: 'string', description: '結束時間 ISO 8601' },
          location: { type: 'string', description: '地點（選填）' },
          description: { type: 'string', description: '說明（選填）' },
        },
        required: ['title', 'startAt'],
      },
    },
    {
      name: 'register_event',
      description: '代替使用者報名校園活動。',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: '活動 ID' },
        },
        required: ['eventId'],
      },
    },
    {
      name: 'reserve_library_seat',
      description: '代替使用者預約圖書館座位。',
      parameters: {
        type: 'object',
        properties: {
          seatId: { type: 'string', description: '座位 ID' },
          date: { type: 'string', description: '日期 YYYY-MM-DD' },
          startTime: { type: 'string', description: '開始時間 HH:mm' },
          endTime: { type: 'string', description: '結束時間 HH:mm' },
        },
        required: ['seatId', 'date', 'startTime', 'endTime'],
      },
    },
    {
      name: 'borrow_book',
      description: '代替使用者借閱圖書館的書。',
      parameters: {
        type: 'object',
        properties: {
          bookId: { type: 'string', description: '書籍 ID' },
        },
        required: ['bookId'],
      },
    },
    {
      name: 'renew_book',
      description: '代替使用者續借圖書館的書。',
      parameters: {
        type: 'object',
        properties: {
          loanId: { type: 'string', description: '借閱記錄 ID' },
        },
        required: ['loanId'],
      },
    },
    {
      name: 'mark_notifications_read',
      description: '代替使用者將通知標為已讀。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'all=全部已讀, single=單筆已讀', enum: ['all', 'single'] },
          notificationId: { type: 'string', description: '通知 ID（action=single 時使用）' },
        },
        required: ['action'],
      },
    },
    {
      name: 'create_repair_request',
      description: '幫使用者把宿舍報修存成個人備忘，不會送到學校。',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', description: '維修類型：electrical, plumbing, furniture, appliance, other' },
          title: { type: 'string', description: '問題描述標題' },
          description: { type: 'string', description: '詳細描述' },
          room: { type: 'string', description: '房間號' },
        },
        required: ['type', 'title', 'description'],
      },
    },
    // ── 新增：完整學生代理操作 ──
    {
      name: 'submit_assignment',
      description: '代替使用者繳交作業。',
      parameters: {
        type: 'object',
        properties: {
          assignmentId: { type: 'string', description: '作業 ID' },
          groupId: { type: 'string', description: '群組/課程 ID' },
          content: { type: 'string', description: '繳交的文字內容' },
        },
        required: ['assignmentId', 'groupId', 'content'],
      },
    },
    {
      name: 'enroll_course',
      description: '代替使用者選課。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'string', description: '課程 ID' },
          semester: { type: 'string', description: '學期，如 113-2' },
        },
        required: ['courseId', 'semester'],
      },
    },
    {
      name: 'drop_course',
      description: '代替使用者退選課程。',
      parameters: {
        type: 'object',
        properties: {
          enrollmentId: { type: 'string', description: '選課紀錄 ID' },
        },
        required: ['enrollmentId'],
      },
    },
    {
      name: 'cancel_seat_reservation',
      description: '代替使用者取消圖書館座位預約。',
      parameters: {
        type: 'object',
        properties: {
          reservationId: { type: 'string', description: '預約 ID' },
        },
        required: ['reservationId'],
      },
    },
    {
      name: 'return_book',
      description: '代替使用者歸還圖書館的書。',
      parameters: {
        type: 'object',
        properties: {
          loanId: { type: 'string', description: '借閱記錄 ID' },
        },
        required: ['loanId'],
      },
    },
    {
      name: 'unregister_event',
      description: '代替使用者取消活動報名。',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: '活動 ID' },
        },
        required: ['eventId'],
      },
    },
    {
      name: 'check_in_attendance',
      description: '代替學生簽到（出席打卡）。',
      parameters: {
        type: 'object',
        properties: {
          courseSpaceId: { type: 'string', description: '課程空間 ID' },
          sessionId: { type: 'string', description: '點名場次 ID' },
          qrToken: { type: 'string', description: '老師提供的簽到碼或掃碼取得的 token' },
        },
        required: ['courseSpaceId', 'sessionId', 'qrToken'],
      },
    },
    {
      name: 'create_health_appointment',
      description: '代替使用者預約健康中心看診。',
      parameters: {
        type: 'object',
        properties: {
          department: { type: 'string', description: '科別：general, dental, counseling, physical_therapy' },
          date: { type: 'string', description: '日期 YYYY-MM-DD' },
          timeSlot: { type: 'string', description: '時段 HH:mm' },
          reason: { type: 'string', description: '看診原因' },
        },
        required: ['department', 'date', 'timeSlot'],
      },
    },
    {
      name: 'reserve_washing_machine',
      description: '代替使用者預約洗衣機。',
      parameters: {
        type: 'object',
        properties: {
          machineId: { type: 'string', description: '洗衣機 ID' },
        },
        required: ['machineId'],
      },
    },
    {
      name: 'create_lost_found',
      description: '代替使用者發布失物招領或拾獲物品。',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', description: 'lost=遺失, found=拾獲', enum: ['lost', 'found'] },
          title: { type: 'string', description: '物品名稱' },
          description: { type: 'string', description: '詳細描述' },
          location: { type: 'string', description: '遺失/拾獲地點' },
          contactInfo: { type: 'string', description: '聯絡方式' },
        },
        required: ['type', 'title', 'description'],
      },
    },
    {
      name: 'join_group',
      description: '代替使用者加入群組（學習小組等）。',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: '群組 ID' },
          joinCode: { type: 'string', description: '加入碼（選填）' },
        },
        required: ['groupId'],
      },
    },
    {
      name: 'create_group_post',
      description: '代替使用者在群組內發布貼文。',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: '群組 ID' },
          content: { type: 'string', description: '貼文內容' },
          type: { type: 'string', description: '類型', enum: ['discussion', 'question', 'resource', 'announcement'] },
        },
        required: ['groupId', 'content'],
      },
    },
    {
      name: 'confirm_package_pickup',
      description: '代替使用者確認領取宿舍包裹。',
      parameters: {
        type: 'object',
        properties: {
          packageId: { type: 'string', description: '包裹 ID' },
        },
        required: ['packageId'],
      },
    },
    {
      name: 'request_leave',
      description: '代替使用者請假。自動查找今天/指定日期的課程，並提交請假申請。',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string', description: '請假原因（如：生病、家庭因素、個人事務）' },
          date: { type: 'string', description: '請假日期 YYYY-MM-DD（選填，預設今天）' },
          courseName: { type: 'string', description: '課程名稱（選填，自動查找當天課程）' },
          leaveType: { type: 'string', description: '假別：sick=病假, personal=事假, official=公假', enum: ['sick', 'personal', 'official'] },
        },
        required: ['reason'],
      },
    },
    {
      name: 'create_order',
      description:
        '代替使用者從「已載入菜單」訂餐（與 App 點餐流程一致：比對品項→送 createOrder API）。須已登入。菜單來自 Firestore 與（靜宜）內建目錄合併；若使用者的餐點名稱 0 筆匹配會回傳建議品項；多筆匹配回傳清單請使用者選；僅 1 筆則嘗試建立訂單。後端會驗證餐廳是否開通接單、店員是否上線，失敗時不可宣稱已下單。無 DataSource 時只能提示使用者到點餐頁手動確認。',
      parameters: {
        type: 'object',
        properties: {
          itemName: { type: 'string', description: '餐點名稱（如：牛肉麵、雞排飯；盡量與菜單用語一致）' },
          cafeteria: { type: 'string', description: '指定餐廳名稱（選填，用於多品項時縮小範圍）' },
          quantity: { type: 'string', description: '數量（預設 1）' },
          note: { type: 'string', description: '備註（如：不要香菜）' },
          paymentMethod: { type: 'string', description: 'demo 付款方式：online=線上付款，onsite=到店付款', enum: ['online', 'onsite'] },
        },
        required: ['itemName'],
      },
    },
    {
      name: 'cancel_order',
      description: '代替使用者取消訂單。',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string', description: '訂單 ID' },
        },
        required: ['orderId'],
      },
    },
    {
      name: 'create_print_job',
      description: '代替使用者提交列印工作。',
      parameters: {
        type: 'object',
        properties: {
          printerId: { type: 'string', description: '印表機 ID' },
          fileName: { type: 'string', description: '檔案名稱' },
          copies: { type: 'string', description: '份數' },
          colorMode: { type: 'string', description: '色彩模式', enum: ['bw', 'color'] },
          paperSize: { type: 'string', description: '紙張大小', enum: ['A4', 'A3', 'B5', 'Letter'] },
        },
        required: ['printerId', 'fileName'],
      },
    },
    {
      name: 'rate_menu_item',
      description: '代替使用者為餐廳菜色評分。',
      parameters: {
        type: 'object',
        properties: {
          menuItemId: { type: 'string', description: '菜色 ID' },
          rating: { type: 'string', description: '評分 1-5' },
        },
        required: ['menuItemId', 'rating'],
      },
    },
    {
      name: 'update_calendar_event',
      description: '代替使用者修改行事曆事件。',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: '事件 ID' },
          title: { type: 'string', description: '新標題（選填）' },
          startAt: { type: 'string', description: '新開始時間 ISO 8601（選填）' },
          endAt: { type: 'string', description: '新結束時間 ISO 8601（選填）' },
          location: { type: 'string', description: '新地點（選填）' },
        },
        required: ['eventId'],
      },
    },
    {
      name: 'delete_calendar_event',
      description: '代替使用者刪除行事曆事件。',
      parameters: {
        type: 'object',
        properties: {
          eventId: { type: 'string', description: '事件 ID' },
        },
        required: ['eventId'],
      },
    },
    {
      name: 'query_dorm_info',
      description: '查詢使用者的宿舍資訊（房號、包裹、洗衣機等）。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'query_health_records',
      description: '查詢使用者的健康記錄與看診紀錄。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'query_loans',
      description: '查詢使用者目前的圖書借閱紀錄。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'query_enrollments',
      description: '查詢使用者的選課紀錄。',
      parameters: {
        type: 'object',
        properties: {
          semester: { type: 'string', description: '學期（選填）' },
        },
      },
    },
    {
      name: 'query_exams',
      description: '查詢課程的考試列表，包含考試時間、總分、提交次數等詳細資訊。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填，不填則查全部）' },
        },
      },
    },
    {
      name: 'query_score_items',
      description: '查詢課程的評分項目（評量方式及佔比），包含作業、考試、出席等各項配分。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填）' },
        },
      },
    },
    {
      name: 'query_discussions',
      description: '查詢課程的討論區列表，包含貼文數、最新回覆時間等。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填）' },
        },
      },
    },
    {
      name: 'query_materials',
      description: '查詢課程教材與資源，包含檔案名稱、大小、類型等。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填）' },
        },
      },
    },
    {
      name: 'query_course_members',
      description: '查詢課程的成員名單（同學、教師、助教）。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID' },
        },
        required: ['courseId'],
      },
    },
    {
      name: 'query_homework_detail',
      description: '查詢各課程的作業活動詳情，包含繳交狀態、截止時間、提交紀錄等。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填）' },
        },
      },
    },
    {
      name: 'query_course_announcements',
      description: '查詢特定課程的公告列表。',
      parameters: {
        type: 'object',
        properties: {
          courseId: { type: 'number', description: '課程 ID（選填）' },
        },
      },
    },
  ];

  // ── 教師專用工具 ──
  const teacherTools: GeminiToolDeclaration[] = [
    {
      name: 'start_attendance',
      description: '教師專用：開始一堂課的點名（產生 QR Code）。',
      parameters: {
        type: 'object',
        properties: {
          courseSpaceId: { type: 'string', description: '課程空間 ID' },
        },
        required: ['courseSpaceId'],
      },
    },
    {
      name: 'create_assignment',
      description: '教師專用：建立新作業。',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: '群組 ID' },
          title: { type: 'string', description: '作業標題' },
          description: { type: 'string', description: '作業說明' },
          dueAt: { type: 'string', description: '截止日期 ISO 8601' },
        },
        required: ['groupId', 'title'],
      },
    },
    {
      name: 'grade_submission',
      description: '教師專用：批改學生繳交的作業。',
      parameters: {
        type: 'object',
        properties: {
          submissionId: { type: 'string', description: '繳交記錄 ID' },
          grade: { type: 'string', description: '分數 (0-100)' },
          feedback: { type: 'string', description: '批改回饋' },
        },
        required: ['submissionId', 'grade'],
      },
    },
    {
      name: 'review_leave',
      description: '教師/系主任專用：審核學生或教師送出的請假單，可核准或退回。',
      parameters: {
        type: 'object',
        properties: {
          leaveId: { type: 'string', description: '請假單 ID（可選，若只有一張待審可省略）' },
          decision: { type: 'string', description: '審核結果', enum: ['approved', 'rejected'] },
          studentName: { type: 'string', description: '學生或申請人姓名（多張假單時用來比對）' },
          note: { type: 'string', description: '給申請人的審核附註' },
        },
      },
    },
    {
      name: 'create_announcement',
      description: '教師/管理者專用：發布校園公告。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '公告標題' },
          body: { type: 'string', description: '公告內容' },
          category: { type: 'string', description: '類別', enum: ['general', 'academic', 'event', 'emergency'] },
        },
        required: ['title', 'body'],
      },
    },
  ];

  const tools = [...readTools, ...writeTools];

  // 加入教師/管理者專用工具
  if (role === 'teacher' || role === 'department_head' || role === 'admin' || role === 'staff') {
    tools.push(...teacherTools);
  }

  return tools;
}
