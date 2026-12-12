export { default } from '../interface-design/boundaries';
export * from '../interface-design/boundaries';

const reads: { courseId: string; uid: string }[] = [];
const writes: unknown[] = [];
const dueAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

export const useAuth = () => ({
  user: { uid: 'synthetic-course-student' },
  loading: false,
  error: null,
  signOutUser: async () => {},
});
export const useOptionalAuth = useAuth;

export const loadCourseWork = async (courseId: string, uid: string) => {
  reads.push({ courseId, uid });
  return {
    id: courseId, name: '資料結構與演算法', description: '', canTeach: false,
    modules: [
      { id: 'reading', title: '樹狀結構與走訪順序', description: '', order: 1, resourceUrl: '/synthetic-reading.pdf', resourceLabel: '閱讀講義' },
      { id: 'lab', title: '從佇列到優先佇列：應用範例與實作練習', description: '請先完成範例，再閱讀老師在課堂提供的補充說明。', order: 2, resourceUrl: null, resourceLabel: '' },
    ],
    assignments: [
      { id: 'work', title: '二元搜尋樹練習', type: 'assignment', description: '提交這週課堂練習的程式碼與說明。', dueAt, allowLateSubmission: true, closed: false, submittedText: null, submittedAt: null, points: 100, grade: null },
      { id: 'submitted', title: '陣列與鏈結串列', type: 'assignment', description: '', dueAt: null, allowLateSubmission: false, closed: false, submittedText: '合成已提交內容，非真實學生資料。', submittedAt: '2026-12-04T03:00:00Z', points: 100, grade: null },
    ],
  };
};

export const submitCourseText = async (...args: unknown[]) => {
  writes.push(args);
  throw new Error('Course visual fixture does not submit assignments');
};

Object.assign(window, { __courseProof: { snapshot: () => ({ reads, writes }) } });
