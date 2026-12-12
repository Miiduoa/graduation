import { collection, doc, getDocFromServer, getDocsFromServer, type Firestore } from 'firebase/firestore';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { getAuthInstance, getDb, isFirebaseMockMode } from '../firebase';
import { tcFetchCourseDetail } from '../services/tronClassClient';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import type { CourseHubTarget } from '../utils/courseHubRoute';
import { courseSubmissionState, type CourseSubmissionState } from './courseSubmissionState';

export type CourseHubScope = { uid: string; schoolId: string; target: CourseHubTarget };
type Section<T> = { status: 'ready'; items: T[] } | { status: 'error'; items: [] };
export type HubAssignment = {
  id: string;
  title: string;
  description: string;
  dueAt: string | null;
  closed: boolean;
  allowLateSubmission?: boolean;
  submission?: CourseSubmissionState;
};
export type HubMaterial = {
  id: string;
  title: string;
  description: string;
  url: string | null;
  order: number;
};
export type CourseHubDetail = { label: string; value: string };
export type CourseHubData = {
  name: string;
  description: string;
  /** Course facts shown as name/value rows in 課程資訊 (empty values are dropped). */
  details: CourseHubDetail[];
  canTeach?: boolean;
  assignments: Section<HubAssignment>;
  materials: Section<HubMaterial> | { status: 'partial'; items: HubMaterial[] };
};
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
export function courseResourceUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
/** Missing deadline → null (unrestricted). Present but unreadable → non-null unparseable string (blocked). */
function dateText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string' && !value.trim()) return 'invalid-due-at';
  try {
    if (typeof value === 'object' && value !== null && 'toDate' in value) {
      const toDate = (value as { toDate?: unknown }).toDate;
      if (typeof toDate === 'function') {
        const date = toDate.call(value);
        if (date instanceof Date) {
          const ms = date.getTime();
          if (Number.isFinite(ms)) return new Date(ms).toISOString();
        }
        return 'invalid-due-at';
      }
    }
    if (typeof value === 'string' || value instanceof Date) {
      const ms = parseTaipeiInstant(value);
      if (ms !== null) return new Date(ms).toISOString();
      return typeof value === 'string' ? value.trim() : 'invalid-due-at';
    }
    return 'invalid-due-at';
  } catch {
    return typeof value === 'string' && value.trim() ? value.trim() : 'invalid-due-at';
  }
}
function assertCurrent(scope: CourseHubScope, current: () => boolean) {
  if (
    !current() ||
    isFirebaseMockMode() ||
    !scope.uid ||
    getAuthInstance().currentUser?.uid !== scope.uid
  ) {
    throw new Error('請重新登入後開啟課程。');
  }
  if ([scope.uid, scope.schoolId].some((id) => !id || id.includes('/')))
    throw new Error('課程連結不完整。');
}
async function authorize(scope: CourseHubScope, current: () => boolean) {
  assertCurrent(scope, current);
  const db = getDb();
  const school = await getDocFromServer(doc(db, 'schools', scope.schoolId, 'members', scope.uid));
  assertCurrent(scope, current);
  if (!school.exists() || school.data().status !== 'active')
    throw new Error('目前無法確認學校成員資格。');
  if (scope.target.source === 'tronclass') return null;
  const { groupId } = scope.target;
  if (!groupId || groupId.includes('/')) throw new Error('課程連結不完整。');
  const [group, member] = await Promise.all([
    getDocFromServer(doc(db, 'groups', groupId)),
    getDocFromServer(doc(db, 'groups', groupId, 'members', scope.uid)),
  ]);
  assertCurrent(scope, current);
  if (
    !group.exists() ||
    group.data().type !== 'course' ||
    group.data().schoolId !== scope.schoolId ||
    group.data().isDemo === true ||
    group.data().source === 'demo' ||
    /^demo-/i.test(groupId) ||
    !member.exists() ||
    member.data().status !== 'active'
  )
    throw new Error('目前無法存取這門課，請回到課程列表重新選擇。');
  return {
    group: group.data(),
    role: String(member.data().role ?? ''),
  };
}

function isAvailableInCourse(
  id: string,
  row: Record<string, unknown>,
  schoolId: string,
  groupId: string,
): boolean {
  return (
    !['draft', 'retracted', 'archived', 'deleted'].includes(String(row.status)) &&
    row.isDemo !== true &&
    row.source !== 'demo' &&
    !/^demo-/i.test(id) &&
    (row.schoolId == null || row.schoolId === schoolId) &&
    (row.groupId == null || row.groupId === groupId)
  );
}

async function loadModuleMaterials(
  db: Firestore,
  schoolId: string,
  groupId: string,
  module: HubMaterial,
): Promise<HubMaterial[]> {
  const snapshot = await getDocsFromServer(
    collection(db, 'groups', groupId, 'modules', module.id, 'materials'),
  );
  const files: HubMaterial[] = [];
  let overviewUrl = module.url;
  for (const entry of snapshot.docs) {
    const row = entry.data();
    // Legacy attachments inherit publication and scope from their published module.
    const released =
      (row.published == null || row.published === true) &&
      (row.moduleId == null || row.moduleId === module.id) &&
      isAvailableInCourse(entry.id, row, schoolId, groupId);
    if (!released) {
      // The publisher also copies the primary attachment URL onto the module.
      if (
        overviewUrl &&
        [row.url, row.resourceUrl].some((url) => courseResourceUrl(url) === overviewUrl)
      ) {
        overviewUrl = null;
      }
      continue;
    }
    const url = courseResourceUrl(row.url) ?? courseResourceUrl(row.resourceUrl);
    if (!url) continue;
    files.push({
      id: `${module.id}:${entry.id}`,
      title: text(row.label) || text(row.title) || module.title,
      description: text(row.description) || module.description,
      url,
      order: module.order + files.length / 1000,
    });
  }
  return files.length ? files : [{ ...module, url: overviewUrl }];
}

export async function loadCourseHub(
  scope: CourseHubScope,
  current: () => boolean = () => true,
): Promise<CourseHubData> {
  const courseAccess = await authorize(scope, current);
  if (scope.target.source === 'tronclass') {
    if (scope.schoolId !== 'pu' || !isTronClassDataFetchEnabled())
      throw new Error('目前無法連線到這門校方課程。');
    const course = await tcFetchCourseDetail(scope.target.courseId);
    assertCurrent(scope, current);
    if (!course || course.id !== scope.target.courseId || !text(course.name))
      throw new Error('目前無法確認校方課程資料，請重新連線後再試。');
    await authorize(scope, current);
    const teachers = course.instructors
      ?.map((teacher) => text(teacher.name))
      .filter(Boolean)
      .join('、');
    return {
      name: text(course.name),
      description: '',
      details: [
        { label: '課程代碼', value: text(course.course_code) },
        { label: '學期', value: text(course.semester?.name) },
        { label: '授課教師', value: teachers ?? '' },
        {
          label: '學分',
          value: typeof course.credit === 'number' && Number.isFinite(course.credit)
            ? `${course.credit} 學分`
            : '',
        },
      ].filter((detail) => detail.value),
      assignments: { status: 'ready', items: [] },
      materials: { status: 'ready', items: [] },
    };
  }
  const { groupId } = scope.target;
  const group = courseAccess?.group;
  const canTeach = ['owner', 'admin', 'instructor', 'moderator'].includes(courseAccess?.role ?? '');
  const db = getDb();
  const [assignments, materials] = await Promise.allSettled([
    getDocsFromServer(collection(db, 'groups', groupId, 'assignments')),
    getDocsFromServer(collection(db, 'groups', groupId, 'modules')),
  ]);
  assertCurrent(scope, current);
  await authorize(scope, current);
  const visible = (id: string, row: Record<string, unknown>) =>
    row.published === true && isAvailableInCourse(id, row, scope.schoolId, groupId);
  const modules =
    materials.status === 'fulfilled'
      ? materials.value.docs
          .filter((entry) => visible(entry.id, entry.data()))
          .map((entry) => {
            const row = entry.data();
            return {
              id: entry.id,
              title: text(row.title) || '課程單元',
              description: text(row.description),
              url: courseResourceUrl(row.resourceUrl),
              order: typeof row.order === 'number' ? row.order : 999,
            };
          })
          .sort((a, b) => a.order - b.order)
      : [];
  const fileLists = await Promise.allSettled(
    modules.map((module) => loadModuleMaterials(db, scope.schoolId, groupId, module)),
  );
  if (fileLists.length) {
    assertCurrent(scope, current);
    await authorize(scope, current);
  }
  const materialItems = fileLists.flatMap((result, index) =>
    result.status === 'fulfilled' ? result.value : [{ ...modules[index], url: null }],
  );
  const published = assignments.status === 'fulfilled'
    ? assignments.value.docs.filter(
        (entry) =>
          visible(entry.id, entry.data()) &&
          entry.data().type === 'assignment' &&
          ['published', 'closed'].includes(entry.data().status),
      )
    : [];
  const assignmentItems: HubAssignment[] = [];
  const batchSize = 8;

  for (let offset = 0; offset < published.length; offset += batchSize) {
    const batch = published.slice(offset, offset + batchSize);
    const receipts = canTeach
      ? []
      : await Promise.allSettled(
          batch.map((entry) =>
            getDocFromServer(doc(db, 'groups', groupId, 'assignments', entry.id, 'submissions', scope.uid)),
          ),
        );
    assertCurrent(scope, current);

    for (const [index, entry] of batch.entries()) {
      const row = entry.data();
      const receipt = receipts[index];
      const submission: CourseSubmissionState = canTeach
        ? { kind: 'instructor' }
        : receipt?.status === 'fulfilled'
          ? courseSubmissionState(receipt.value.exists() ? (receipt.value.data() ?? null) : null)
          : { kind: 'unavailable' };
      assignmentItems.push({
        id: entry.id,
        title: text(row.title) || '未命名作業',
        description: text(row.description),
        dueAt: dateText(row.dueAt),
        closed: row.status === 'closed',
        allowLateSubmission: row.allowLateSubmission === true,
        submission,
      });
    }
  }
  if (published.length) await authorize(scope, current);

  return {
    canTeach,
    name: text(group?.name) || '未命名課程',
    description: text(group?.description),
    details: [],
    assignments: assignments.status === 'rejected'
      ? { status: 'error', items: [] }
      : { status: 'ready', items: assignmentItems },
    materials:
      materials.status === 'rejected'
        ? { status: 'error', items: [] }
        : {
            status: fileLists.some((result) => result.status === 'rejected') ? 'partial' : 'ready',
            items: materialItems,
          },
  };
}
