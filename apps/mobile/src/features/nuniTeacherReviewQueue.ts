import { createCourseAccess, type parseAssignmentReviewQueue } from '@campus/shared/src/courseAccessClient';
import { createNuniClasses, NuniError } from '@campus/shared/src/nuni';
import { abortableCampusRead } from '../services/abortableCampusRead';
import { assistantCalendarOwner, type AssistantCalendarContext } from '../services/assistantCalendarExecution';
import type { CourseworkRequests } from './nuniCourseworkFollowUp';
import type { TeacherReviewRequest } from './nuniWorkContextReply';
import type { AssistantServiceSelection } from '../services/assistantServiceNavigation';
import { answerNuniWorkSession } from './nuniWorkSession';

const courseLimit = 3;

type Queue = ReturnType<typeof parseAssignmentReviewQueue>;
const hasWork = (queue: Queue) => queue.firstReviewCount > 0 || queue.resubmissionCount > 0;

async function readTeacherQueues(transport: CourseworkRequests, context: AssistantCalendarContext, signal?: AbortSignal) {
  const owner = assistantCalendarOwner(context);
  if (!context.platformTimetable || !owner || context.schoolId === 'personal') throw new Error('No school session');
  const check = () => {
    if (signal?.aborted || assistantCalendarOwner(context) !== owner) throw new Error('Session changed');
  };
  const request: CourseworkRequests['request'] = async (path, input) => {
    check();
    const result = await abortableCampusRead(() => transport.request(path, input), signal);
    check();
    return result;
  };
  const courses = await createNuniClasses(request, context.platformTimetable.accountId).list();
  if (new Set(courses.map(course => course.id)).size !== courses.length) throw new Error('Duplicate workspace');
  const active = courses.filter(course => course.state === 'active' && course.memberRole !== 'student');
  const owners = active.filter(course => course.memberRole === 'owner-teacher').slice(0, courseLimit);
  const access = createCourseAccess(request);
  const queues: Queue[] = [];
  for (const course of owners) {
    try { queues.push(await access.assignmentReviewQueue(course.id, context.schoolId)); }
    catch (error) {
      // This workspace may belong to another school or lack a reviewed course.
      if (!(error instanceof NuniError && error.status === 404)) throw error;
    }
  }
  return { queues, partial: queues.length < active.length };
}

export async function answerTeacherReviewQueue(intent: TeacherReviewRequest, context: AssistantCalendarContext,
  transport: CourseworkRequests | undefined, signal?: AbortSignal) {
  const openClassroom: AssistantServiceSelection = { kind: 'open', serviceIds: ['classroom'] };
  const unavailable = { content: '目前無法核對這所學校的作業待批數量，請從授課課程查看。', serviceSelection: openClassroom };
  if (!transport) return unavailable;
  try {
    const { queues, partial } = await readTeacherQueues(transport, context, signal);
    if (!queues.length) return partial ? unavailable : {
      content: '目前帳號沒有可查詢的授課課程。', serviceSelection: openClassroom,
    };
    const first = queues.reduce((total, queue) => total + queue.firstReviewCount, 0);
    const again = queues.reduce((total, queue) => total + queue.resubmissionCount, 0);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(again)) return unavailable;
    let summary = `本校已核對的 ${queues.length} 門課有 ${first} 份作業待首次批改，${again} 份重繳待複核。`;
    if (partial) summary += ' 其他授課工作區未納入。' + (intent.session ? '請先到課堂工作區核對，再安排批改時間。' : '');
    const pending = new Set(queues.filter(hasWork).map(queue => queue.workspaceId));
    if (!intent.session || partial || !pending.size) return { content: summary, serviceSelection: openClassroom };

    const session = await answerNuniWorkSession(intent.session, context, signal,
      () => transport.bffRequest('assistant-permissions'), async (atConfirmation, gate) => {
        // Recheck the exact courses that justified the draft. A newly assigned
        // course or a replaced directory entry cannot authorize the old plan.
        try {
          const fresh = await readTeacherQueues(transport, atConfirmation, gate);
          const sameCourses = !fresh.partial && fresh.queues.length === queues.length &&
            queues.every(before => fresh.queues.some(now => now.workspaceId === before.workspaceId &&
              now.courseId === before.courseId && now.courseVersion === before.courseVersion));
          const stillPending = fresh.queues.some(now => pending.has(now.workspaceId) && hasWork(now));
          return sameCourses && stillPending ? null : '待批作業或授課範圍已變更，請重新查詢。';
        } catch {
          return '目前無法重新核對授課作業，請稍後再試。';
        }
      });
    return { ...session, content: summary + '\n' + session.content };
  } catch {
    return unavailable;
  }
}
