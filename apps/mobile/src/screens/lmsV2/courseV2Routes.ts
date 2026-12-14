export const COURSE_V2_ROUTES = {
  materials: 'CourseMaterialsV2',
  assignments: 'CourseAssignmentsV2',
  assignmentDetail: 'CourseAssignmentDetailV2',
  quizzes: 'CourseQuizzesV2',
  announcements: 'CourseAnnouncementsV2',
} as const;

export const COURSE_V2_SHORTCUT_GROUPS = [
  {
    title: '學習內容',
    shortcuts: [
      { key: 'materials', label: '教材', route: COURSE_V2_ROUTES.materials },
      { key: 'assignments', label: '作業', route: COURSE_V2_ROUTES.assignments },
      { key: 'quizzes', label: '測驗', route: COURSE_V2_ROUTES.quizzes },
      { key: 'announcements', label: '公告', route: COURSE_V2_ROUTES.announcements },
    ],
  },
  {
    title: '互動與回饋',
    shortcuts: [
      { key: 'forum', label: '討論', route: 'CourseDiscussion' },
      { key: 'grades', label: '成績', route: 'CourseScores' },
      { key: 'assistant', label: '問 nuni', route: 'AIAgentConsole' },
      { key: 'live', label: '課堂與點名', route: 'Attendance' },
    ],
  },
] as const;
