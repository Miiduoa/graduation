'use client';

import {
  ASSISTANT_SERVICES,
  resolveAssistantServiceIntent,
  type AssistantServiceId,
} from '@campus/shared/src/assistantServices';
import {
  formatImportedAcademicSummary,
  parseImportedAcademicIntent,
  summarizeImportedAcademics,
} from '@campus/shared/src/importedAcademicSummary';
import type { LectureWatchEdit } from '@campus/shared/src/assistantWatchRules';
import type { LectureWatchWindow } from '@campus/shared/src/lectureWatch';
import { readPersonalImports, type PersonalImportScope } from './personalImports';
import { continueClassCalendarQuestion } from '@campus/shared/src/classCalendarOverlapQuestion';
import { answerLocalSchedule, parseLocalScheduleIntent } from './assistantLocalSchedule';

export type LocalAssistantResult = {
  kind: 'services' | 'academics' | 'personal' | 'schedule';
  content: string;
  serviceIds: AssistantServiceId[];
  calendarEvents?: Array<{ id: string; title: string }>;
  announcementTopic?: string;
  lectureWatch?: LectureWatchWindow;
  lectureWatchEdit?: LectureWatchEdit;
  assignmentWatchRequested?: true;
  sourceCoursework?: import('./assistantCoursework').AssistantCourseworkSource;
  courseworkSources?: import('./assistantCoursework').AssistantCourseworkSource[];
  schoolCoursework?: { revision: string; grantVersion: string; fetchedAt: string };
  schoolCourseworkUnavailable?: true;
  courseworkTargets?: import('./assistantCoursework').AssistantCourseworkTarget[];
  courseworkSelectionRequired?: true;
};

export function localScheduleFollowup(question: string, previous?: LocalAssistantResult): string {
  return continueClassCalendarQuestion(question, previous?.kind === 'schedule' && Array.isArray(previous.calendarEvents));
}

/** The caller supplies its verified account scope; text never selects an owner or school. */
export function isOfficialGraduationCreditQuestion(question: string): boolean {
  const text = question.replace(/\s+/g, '').replace(/[?？。]+$/u, '');
  return /^(?:我(?:還|目前還|現在還)?(?:差|缺)(?:多少|幾)(?:個)?學分(?:才(?:能|可以)畢業|才能畢業)?|(?:幫我|請幫我)?(?:查|查看|查詢)我的(?:校方|官方)(?:畢業)?學分(?:試算|紀錄|資料)?|(?:我)?(?:目前|現在)?(?:符合|達到)畢業(?:學分)?門檻(?:嗎)?)$/u.test(text);
}

export function canAnswerAssistantLocally(question: string): boolean {
  return isOfficialGraduationCreditQuestion(question) || !!resolveAssistantServiceIntent(question) || !!parseImportedAcademicIntent(question) || !!parseLocalScheduleIntent(question);
}

export function answerAssistantLocally(
  question: string,
  scope: PersonalImportScope,
  options: { preferCampusReads?: boolean; deferMissingSchedule?: boolean } = {},
): LocalAssistantResult | null {
  if (isOfficialGraduationCreditQuestion(question)) {
    return {
      kind: 'academics',
      content: '我不能用此瀏覽器的匯入學分判定你還差幾學分。請開啟「學分」查看校方學分試算；如果尚未匯入，請以 E 校園的學分試算表為準。你也可以問「幫我查我的學分」，查看已儲存的個人紀錄。',
      serviceIds: ['credits'],
    };
  }
  const service = resolveAssistantServiceIntent(question);
  if (service?.kind === 'catalog') {
    return {
      kind: 'services',
      content: '可以直接問「我今天有什麼課」「下一堂課在哪裡」「明天有什麼行程」，我會整理這台裝置保存的資料。也能查詢已接通的課務與餐點資訊，支援的代辦會先讓你核對並確認；可用範圍依帳號權限處理。需要自己操作時，也可以說「開啟圖書館」或選下方服務。',
      serviceIds: ASSISTANT_SERVICES.map((item) => item.id),
    };
  }
  if (service?.kind === 'open') {
    return {
      kind: 'services',
      content: service.service.summary,
      serviceIds: [service.service.id],
      ...(service.assignmentWatchRequested && { assignmentWatchRequested: true }),
      ...(service.lectureWatchEdit && { lectureWatchEdit: service.lectureWatchEdit }),
      ...(service.lectureWatch && { lectureWatch: service.lectureWatch }),
      ...(service.announcementTopic && { announcementTopic: service.announcementTopic }),
    };
  }
  const schedule = parseLocalScheduleIntent(question);
  if (schedule) {
    if (schedule.kind !== 'conflicts' && options.preferCampusReads) return null;
    const result = answerLocalSchedule(schedule, scope);
    if (schedule.kind !== 'conflicts' && options.deferMissingSchedule && result.availability === 'missing') return null;
    return { kind: 'schedule', content: result.content, serviceIds: result.serviceIds,
      ...(result.calendarEvents ? { calendarEvents: result.calendarEvents } : {}) };
  }
  const academic = parseImportedAcademicIntent(question);
  if (!academic) return null;
  if (options.preferCampusReads && !/匯入|儲存|保存/.test(question)) return null;
  const base = {
    schoolId: scope.schoolId,
    fetchedAt: new Date().toISOString(),
    academicYear: academic.academicYear,
    semester: academic.semester,
  };
  // Only the established, currently signed-in storage namespace may be read.
  const authenticated = /^(?:platform|school):[^\s:][^\r\n]{0,199}$/.test(scope.owner);
  let result;
  try {
    result = summarizeImportedAcademics({
      ...base,
      records: authenticated ? readPersonalImports(scope) : null,
      availability: authenticated ? 'available' : 'unavailable',
    });
  } catch {
    result = summarizeImportedAcademics({ ...base, records: null, availability: 'unavailable' });
  }
  return {
    kind: 'academics',
    content: '這次查看的是此帳號在這個瀏覽器保存的個人匯入紀錄。\n' + formatImportedAcademicSummary(result),
    serviceIds: ['import', 'credits'],
  };
}
