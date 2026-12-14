/**
 * School-specific official public entry points.
 * Original entries: docs/SCHOOL_PUBLIC_SERVICE_SOURCES_2026-10-24.md.
 * These are external public pages only — not nuni integrations, private
 * records, appointments, job listings, or authenticated school APIs.
 */

export type SchoolPublicServiceKind = 'courses' | 'dormitory' | 'health' | 'career';

export type SchoolPublicServiceLink = {
  label: string;
  url: string;
  sourceLabel: string;
  entryKind: 'dedicated' | 'student-portal' | 'official-guide' | 'student-portal-fallback';
};

export type SchoolPublicServices = {
  schoolId: 'pu' | 'ncku' | 'ntpu' | 'ntu' | 'nchu' | 'yuntech' | 'nkust' | 'fcu';
  schoolName: string;
  services: Record<SchoolPublicServiceKind, SchoolPublicServiceLink>;
};

type CanonicalSchoolId = SchoolPublicServices['schoolId'];

const ALIASES: Record<string, CanonicalSchoolId> = {
  pu: 'pu',
  'tw-pu': 'pu',
  ncku: 'ncku',
  'tw-ncku': 'ncku',
  ntpu: 'ntpu',
  'tw-ntpu': 'ntpu',
  ntu: 'ntu',
  'tw-ntu': 'ntu',
  nchu: 'nchu',
  'tw-nchu': 'nchu',
  yuntech: 'yuntech',
  nkust: 'nkust',
  fcu: 'fcu',
};

/** Checked 2026-10-24 — 靜宜大學公開入口 */
const PU: SchoolPublicServices = {
  schoolId: 'pu',
  schoolName: '靜宜大學',
  services: {
    courses: {
      label: '靜宜課程綱要查詢入口',
      url: 'https://alcat.pu.edu.tw/',
      sourceLabel: '靜宜大學課程綱要查詢系統公開入口',
      entryKind: 'student-portal',
    },
    dormitory: {
      label: '靜宜住宿服務組',
      url: 'https://osadorm.pu.edu.tw/',
      sourceLabel: '靜宜大學住宿服務組公開網站',
      entryKind: 'dedicated',
    },
    health: {
      label: '靜宜諮商暨健康中心',
      url: 'https://osachc.pu.edu.tw/',
      sourceLabel: '靜宜大學諮商暨健康中心公開網站',
      entryKind: 'dedicated',
    },
    career: {
      label: '靜宜職涯發展暨產業促進處',
      url: 'https://cdif.pu.edu.tw/',
      sourceLabel: '靜宜大學職涯發展暨產業促進處公開網站',
      entryKind: 'dedicated',
    },
  },
};

/** Checked 2026-10-24 — 國立成功大學公開入口 */
const NCKU: SchoolPublicServices = {
  schoolId: 'ncku',
  schoolName: '國立成功大學',
  services: {
    courses: {
      label: '成大課程資訊及選課系統',
      url: 'https://course.ncku.edu.tw/index.php?c=portal',
      sourceLabel: '國立成功大學課程資訊及選課系統公開入口',
      entryKind: 'dedicated',
    },
    dormitory: {
      label: '成大住宿服務組',
      url: 'https://housing-osa.ncku.edu.tw/',
      sourceLabel: '國立成功大學住宿服務組公開網站',
      entryKind: 'dedicated',
    },
    health: {
      label: '成大心理健康與諮商輔導組',
      url: 'https://counseling-osa.ncku.edu.tw/',
      sourceLabel: '國立成功大學心理健康與諮商輔導組公開網站',
      entryKind: 'dedicated',
    },
    career: {
      label: '成大生涯發展與就業輔導組',
      url: 'https://grad-osa.ncku.edu.tw/',
      sourceLabel: '國立成功大學生涯發展與就業輔導組公開網站',
      entryKind: 'dedicated',
    },
  },
};

/** Checked 2026-10-24 — 國立臺北大學公開入口 */
const NTPU: SchoolPublicServices = {
  schoolId: 'ntpu',
  schoolName: '國立臺北大學',
  services: {
    courses: {
      label: '北大課程查詢官方說明',
      url: 'https://sfai.ntpu.edu.tw/web/information/information.jsp?cp_id=CP1603460657954',
      sourceLabel: '國立臺北大學課程查詢官方說明頁',
      entryKind: 'official-guide',
    },
    dormitory: {
      label: '北大住宿輔導組',
      url: 'https://new.ntpu.edu.tw/osa/housing?lang=zh',
      sourceLabel: '國立臺北大學住宿輔導組公開網站',
      entryKind: 'dedicated',
    },
    health: {
      label: '北大學生諮商中心',
      url: 'https://new.ntpu.edu.tw/osa/counseling',
      sourceLabel: '國立臺北大學學生諮商中心公開網站',
      entryKind: 'dedicated',
    },
    career: {
      label: '北大職涯發展中心',
      url: 'https://career.ntpu.edu.tw/cht/index.php',
      sourceLabel: '國立臺北大學職涯發展中心公開網站',
      entryKind: 'dedicated',
    },
  },
};

/** Checked 2026-10-24 — 國立臺灣大學公開入口（宿舍／健康／職涯為學生專區後備） */
const NTU: SchoolPublicServices = {
  schoolId: 'ntu',
  schoolName: '國立臺灣大學',
  services: {
    courses: {
      label: '臺大課程網',
      url: 'https://course.ntu.edu.tw/',
      sourceLabel: '國立臺灣大學課程網公開網站',
      entryKind: 'dedicated',
    },
    dormitory: {
      label: '臺大學生專區（住宿資訊入口）',
      url: 'https://www.ntu.edu.tw/student.html',
      sourceLabel: '國立臺灣大學學生專區公開網頁',
      entryKind: 'student-portal-fallback',
    },
    health: {
      label: '臺大學生專區（諮商資訊入口）',
      url: 'https://www.ntu.edu.tw/student.html',
      sourceLabel: '國立臺灣大學學生專區公開網頁',
      entryKind: 'student-portal-fallback',
    },
    career: {
      label: '臺大學生專區（職涯資訊入口）',
      url: 'https://www.ntu.edu.tw/student.html',
      sourceLabel: '國立臺灣大學學生專區公開網頁',
      entryKind: 'student-portal-fallback',
    },
  },
};

// Checked against the public pages of each university on 2026-11-06.
function dedicated(label: string, url: string): SchoolPublicServiceLink {
  return { label, url, sourceLabel: label, entryKind: 'dedicated' };
}

const DIRECTORY: Record<CanonicalSchoolId, SchoolPublicServices> = {
  pu: PU,
  ncku: NCKU,
  ntpu: NTPU,
  ntu: NTU,
  nchu: {
    schoolId: 'nchu',
    schoolName: '國立中興大學',
    services: {
      courses: dedicated('中興大學課程查詢系統', 'https://onepiece.nchu.edu.tw/cofsys/plsql/crseqry_home'),
      dormitory: dedicated('中興大學住宿輔導組', 'https://www.osa.nchu.edu.tw/osa/dorm/index.html'),
      health: dedicated('中興大學健康及諮商中心', 'https://www.osa.nchu.edu.tw/osa/hac/'),
      career: dedicated('中興大學生涯發展中心', 'https://www.osa.nchu.edu.tw/osa/cdc/'),
    },
  },
  yuntech: {
    schoolId: 'yuntech',
    schoolName: '國立雲林科技大學',
    services: {
      courses: dedicated('雲科大課程資訊查詢', 'https://webapp.yuntech.edu.tw/WebNewCAS/Course/QueryCour.aspx'),
      dormitory: dedicated('雲科大宿舍服務中心', 'https://asx.yuntech.edu.tw/index.php/2020-02-26-09-23-21/item/371-2021-08-16-08-33-35/1000'),
      health: dedicated('雲科大諮商輔導中心', 'https://scc.yuntech.edu.tw/'),
      career: dedicated('雲科大實習就業發展組', 'https://ttx.yuntech.edu.tw/index.php/2020-02-26-09-22-35/2023-09-19-08-01-4'),
    },
  },
  nkust: {
    schoolId: 'nkust',
    schoolName: '國立高雄科技大學',
    services: {
      courses: dedicated('高科大課程資料查詢', 'https://stdsys.nkust.edu.tw/student/Course/QueryCourse'),
      dormitory: dedicated('高科大住宿服務組公告', 'https://osa.nkust.edu.tw/p/403-1154-1785-1.php?Lang=zh-tw'),
      health: dedicated('高科大諮商輔導預約資訊', 'https://osa.nkust.edu.tw/p/412-1154-10566.php?Lang=zh-tw'),
      career: dedicated('高科大職涯輔導組', 'https://ascdc.nkust.edu.tw/p/412-1022-1805.php'),
    },
  },
  fcu: {
    schoolId: 'fcu',
    schoolName: '逢甲大學',
    services: {
      // The registration portal links to Course Search before sign-in.
      courses: {
        label: '逢甲大學選課系統與課程檢索入口',
        url: 'https://course.fcu.edu.tw/',
        sourceLabel: '逢甲大學選課系統',
        entryKind: 'student-portal',
      },
      dormitory: dedicated('逢甲大學宿舍服務', 'https://dormitory.fcu.edu.tw/'),
      health: dedicated('逢甲大學諮商輔導中心', 'https://student.fcu.edu.tw/counseling-center/'),
      career: dedicated('逢甲大學成就學生中心職涯諮詢', 'https://ssc.fcu.edu.tw/careerCounseling'),
    },
  },
};

function normalizeCanonicalSchoolId(schoolId: string | null | undefined): CanonicalSchoolId | null {
  const raw = (schoolId ?? '').trim().toLowerCase();
  if (!raw || raw === 'all') return null;
  return Object.prototype.hasOwnProperty.call(ALIASES, raw) ? ALIASES[raw] : null;
}

export function resolveSchoolPublicServices(
  schoolId: string | null | undefined,
): SchoolPublicServices | null {
  const canonical = normalizeCanonicalSchoolId(schoolId);
  if (!canonical) return null;
  return DIRECTORY[canonical];
}

/**
 * 各校官方失物招領入口（2026-12-13 查核）。
 *
 * 失物招領是學校公開的資訊，不登入、不是該校的人也要看得到，所以這裡只放學校自己的頁面，
 * 由 App 直接連過去，不抓資料：靜宜的失物系統在 e 校園（alcat.pu.edu.tw/lost/，由學務處網站
 * 連結），該頁的 robots.txt 不允許自動擷取，e 校園資料擷取也依 puEcampusDataPolicy 暫停中。
 * 之後有學校提供公開的 API 或 RSS，再新增會抓資料的來源種類。
 */
export type SchoolLostFoundSource = {
  schoolId: CanonicalSchoolId;
  schoolName: string;
  /** 管理單位，例如「學務處」。 */
  office: string;
  url: string;
  /** list：學校的拾獲物品清單；info：保管地點與認領方式。 */
  kind: 'list' | 'info';
};

const LOST_FOUND: Partial<Record<CanonicalSchoolId, SchoolLostFoundSource>> = {
  // 學務處首頁（osa.pu.edu.tw）的「失物招領」連到這裡。
  pu: {
    schoolId: 'pu',
    schoolName: '靜宜大學',
    office: '學務處',
    url: 'https://alcat.pu.edu.tw/lost/',
    kind: 'list',
  },
  // 學生事務處學生安全輔導室「遺失物品管理系統」。
  nchu: {
    schoolId: 'nchu',
    schoolName: '國立中興大學',
    office: '學務處',
    url: 'https://www.osa.nchu.edu.tw/osa/arm/sys/modules/lostfound/',
    kind: 'list',
  },
  // 學務處生活輔導組失物招領說明。
  yuntech: {
    schoolId: 'yuntech',
    schoolName: '國立雲林科技大學',
    office: '學務處',
    url: 'https://asx.yuntech.edu.tw/index.php/2020-02-26-09-23-21/item/294-2021-08-12-02-11-15',
    kind: 'info',
  },
  // 學生事務處「遺失物認領」，列出各校區遺失物清單與聯絡電話。
  nkust: {
    schoolId: 'nkust',
    schoolName: '國立高雄科技大學',
    office: '學務處',
    url: 'https://osa.nkust.edu.tw/p/406-1154-91755,r1824.php?Lang=zh-tw',
    kind: 'info',
  },
  // 學生事務處遺失物招領說明，生活輔導組承辦。
  fcu: {
    schoolId: 'fcu',
    schoolName: '逢甲大學',
    office: '學務處',
    url: 'https://student.fcu.edu.tw/en/%E9%81%BA%E5%A4%B1%E7%89%A9%E6%8B%9B%E9%A0%98/',
    kind: 'info',
  },
};

export function resolveSchoolLostFoundSource(
  schoolId: string | null | undefined,
): SchoolLostFoundSource | null {
  const canonical = normalizeCanonicalSchoolId(schoolId);
  if (!canonical) return null;
  return LOST_FOUND[canonical] ?? null;
}
