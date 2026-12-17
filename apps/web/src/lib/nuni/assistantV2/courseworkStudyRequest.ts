import { currentSemesterStartUtc, rocSchoolYear } from '@campus/shared/src/campusAnnouncementQuality';
import { buildPersonalToday } from '@campus/shared/src/imports/today';
import { parsePersonalImportSnapshot } from '@campus/shared/src/imports/sync';
import { signCard } from './actions';
import {
  courseworkStudyTarget,
  assertCourseworkSourceCurrent,
  readCourseworkStudyTask,
  selectCourseworkStudyEvent,
  studyGuardForTask,
} from './courseworkStudy';
import {
  bounded,
  requireAssistantPermission,
  fail,
  type Adapter,
  type Binding,
  type Card,
  type CourseworkStudyTarget,
  type Step,
} from './contracts';
import { withOperationSignal } from './operation';

export const COURSEWORK_STUDY_MESSAGES: Record<string, string> = {
  ASSISTANT_PERMISSION_DENIED:
    '目前未開啟新增個人行程權限。請到[助理權限](/settings?section=assistant)開啟後再試。',
  ASSISTANT_PERMISSION_STORE_UNAVAILABLE:
    '目前無法核對你的助理權限，尚未建立行程。請稍後重試。',
  COURSEWORK_CHANGED:
    '這份作業或測驗的內容、期限或完成狀態已變更，請重新讀取後安排。這次沒有建立行程。',
  COURSEWORK_UNAVAILABLE:
    '目前無法核對這份作業或測驗的課程資格與原始資料，請重新查詢。這次沒有建立行程。',
  TRONCLASS_AGENT_PERMISSION_REQUIRED:
    '請先到[助理權限](/settings?section=assistant#tronclass-assistant-access)開啟讀取 TronClass 課程資料，再安排這份作業。',
  TRONCLASS_AGENT_PERMISSION_CHANGED:
    'TronClass 讀取權限已變更，請重新讀取作業後安排。這次沒有建立行程。',
  TRONCLASS_BINDING_CHANGED:
    'TronClass 綁定已變更，請重新讀取目前帳號的作業。這次沒有建立行程。',
  TRONCLASS_RECONNECT_REQUIRED:
    '請先到 [TronClass](/tronclass?campus=pu) 重新連接 TronClass，再安排作業。',
  COURSEWORK_DEADLINE_REQUIRED:
    '這份作業或測驗沒有可核對的未來截止時間，請先確認期限，再尋找準備時段。',
  STUDY_DATE_OUT_OF_RANGE: '請選擇今天起七天內的日期，再尋找準備時段。',
  STUDY_SLOT_CHANGED:
    '課表或個人行程已變更，或這個時段已開始。請重新尋找並確認時段，這次沒有建立行程。',
  SCHEDULE_MISSING: '這個帳號尚無已同步的課表，沒有建立準備時段。',
  SCHEDULE_STALE_TERM: '目前無法核對這個學期的已同步課表，沒有建立準備時段。',
  SCHEDULE_MISSING_TIMES: '已同步課表有課程缺少上課時間，無法確認空檔，沒有建立準備時段。',
  SCHEDULE_INCOMPLETE:
    '目前沒有完整的已同步課表，無法可靠判斷課間空堂。請先同步或補齊課表，再尋找時段。',
  CALENDAR_INCOMPLETE: '目前無法完整核對已同步的個人行程，請先檢查行事曆，再尋找時段。',
};

/** Use the exact term that the existing planner would select; never treat an older term as empty. */
function verifyStudyTimetable(ledger: Awaited<ReturnType<Adapter['ledger']>>, schoolId: string, at: Date) {
  let checked;
  try {
    checked = parsePersonalImportSnapshot(ledger, schoolId);
  } catch {
    return fail('SCHEDULE_INCOMPLETE', 409);
  }
  const classes = buildPersonalToday(checked.records, { schoolId, now: at });
  if (!classes.terms.length) return fail('SCHEDULE_MISSING', 409);
  const term = classes.terms.find(row => row.key === classes.termKey);
  const year = Number(term?.academicYear);
  const semester = currentSemesterStartUtc(at).getUTCMonth() === 7 ? '1' : '2';
  if ((year >= 1911 ? year - 1911 : year) !== rocSchoolYear(at) || term?.semester !== semester)
    return fail('SCHEDULE_STALE_TERM', 409);
  if (classes.unplacedCount) return fail('SCHEDULE_MISSING_TIMES', 409);
}

/** This selected-source operation is deterministic and never forwards coursework to a model. */
export async function prepareCourseworkStudyRequest(input: {
  target: CourseworkStudyTarget;
  adapter: Adapter;
  binding: Binding;
  secret: string;
  writes: boolean;
  now: number;
  signal: AbortSignal;
}): Promise<{ answer: string; cards: Card[]; steps: Step[]; stopReason: string; dataRead: true }> {
  const target = courseworkStudyTarget(input.target);
  if (target.source === 'tronclass' && input.binding.schoolId !== 'pu') return fail('FORBIDDEN_SCOPE', 403);
  const steps: Step[] = [];
  try {
    const result = await bounded(
      (signal) =>
        withOperationSignal(signal, async () => {
          await requireAssistantPermission(input.adapter, 'createPersonalEvent');
          const task = await readCourseworkStudyTask(input.adapter, target);
          steps.push({
            name: 'get_course_work',
            status: 'ok',
            summary: '已重新核對選取作業與課程資格',
          });
          const ledger = await input.adapter.ledger();
          signal.throwIfAborted();
          if (ledger.schoolId !== input.binding.schoolId) return fail('FORBIDDEN_SCOPE', 403);
          verifyStudyTimetable(ledger, input.binding.schoolId, new Date(input.now));
          const event = selectCourseworkStudyEvent(
            ledger,
            input.binding,
            task,
            input.now,
            target.date,
          );
          if (event) verifyStudyTimetable(ledger, input.binding.schoolId, new Date(event.date + 'T12:00:00+08:00'));
          steps.push({
            name: 'find_coursework_study_time',
            status: 'ok',
            summary: '已核對課間空堂與個人行程',
          });
          if (!event || !input.writes)
            await assertCourseworkSourceCurrent(input.adapter, studyGuardForTask(task, 'coursework-gap'));
          if (!event)
            return {
              answer: `${task.title}\n${target.date ? `${target.date} 當天` : '今天起七天內'}、截止前的已知課間空堂，沒有符合條件的 30 分鐘。已避開上課與個人行程，前後各保留 10 分鐘；尚未建立行程。`,
              cards: [],
              steps,
              stopReason: 'NO_STUDY_SLOT',
              dataRead: true as const,
            };
          if (!input.writes)
            return {
              answer: `可供核對的準備時段：\n${event.date} ${event.startTime}–${event.endTime}｜${task.title}\n目前未開放由助理儲存個人行程，這筆內容尚未加入行事曆。`,
              cards: [],
              steps,
              stopReason: 'WRITES_DISABLED',
              dataRead: true as const,
            };
          await requireAssistantPermission(input.adapter, 'createPersonalEvent');
          signal.throwIfAborted();
          const guard = studyGuardForTask(task, 'coursework-gap');
          await assertCourseworkSourceCurrent(input.adapter, guard);
          signal.throwIfAborted();
          const card = signCard(
            input.binding,
            'propose_personal_event',
            event,
            ledger.revision,
            input.secret,
            input.now,
            undefined,
            undefined,
            guard,
          );
          steps.push({
            name: 'propose_personal_event',
            status: 'ok',
            summary: '已準備 30 分鐘行程，等待確認',
          });
          return {
            answer: `找到這份${task.kind === 'quiz' ? '測驗' : '作業'}的準備時段：\n${event.date} ${event.startTime}–${event.endTime}｜${task.title}\n依已同步課表與個人行程，只使用 08:00–22:00 的課間空堂，前後各保留 10 分鐘。\n按下確認後，會再次核對原作業、課表與行程，再儲存並讀回確認；目前尚未保存。`,
            cards: [card],
            steps,
            stopReason: '',
            dataRead: true as const,
          };
        }),
      input.signal,
      16000,
    );
    input.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (input.signal.aborted || (error as { status?: number }).status === 401) throw error;
    const code = (error as { code?: string }).code || 'COURSEWORK_UNAVAILABLE';
    return {
      answer: COURSEWORK_STUDY_MESSAGES[code] || COURSEWORK_STUDY_MESSAGES.COURSEWORK_UNAVAILABLE,
      cards: [],
      steps: [...steps, { name: 'propose_coursework_study', status: 'error', summary: code }],
      stopReason: code,
      dataRead: true,
    };
  }
}
