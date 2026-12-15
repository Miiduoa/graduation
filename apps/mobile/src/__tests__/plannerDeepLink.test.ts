import {
  planMobileNotifications,
  plannerDeepLinkIsRegistered,
  rewritePlannerDeepLink,
} from '../utils/plannerDeepLink';

test('rewrites CourseHome onto CourseHub with groupId and courseId', () => {
  expect(rewritePlannerDeepLink('CourseHome?courseId=c1')).toBe(
    'CourseHub?groupId=c1&courseId=c1',
  );
  expect(plannerDeepLinkIsRegistered('CourseHome?courseId=c1')).toBe(true);
});

test('rewrites DiscussionThread onto DiscussionThreadDetail with registered params', () => {
  expect(rewritePlannerDeepLink('DiscussionThread?threadId=t1&courseId=c1')).toBe(
    'DiscussionThreadDetail?groupId=c1&discussionId=t1&topicId=t1',
  );
  expect(plannerDeepLinkIsRegistered('DiscussionThread?threadId=t1&courseId=c1')).toBe(true);
});

test('planMobileNotifications maps planner deep links onto registered screens', () => {
  const items = planMobileNotifications({
    now: '2026-05-15T10:00:00+08:00',
    upcomingClasses: [
      {
        courseId: 'c1',
        courseName: 'ML',
        startAt: '2026-05-15T10:25:00+08:00',
        location: 'M101',
      },
    ],
    discussionReplies: [
      {
        threadId: 't1',
        courseId: 'c1',
        courseName: 'ML',
        title: '題目',
        replierName: '同學',
        repliedAt: '2026-05-15T09:00:00+08:00',
      },
    ],
  });
  const soon = items.find((item) => item.kind === 'class_soon');
  const reply = items.find((item) => item.kind === 'discussion_reply');
  expect(soon?.deepLink).toBe('CourseHub?groupId=c1&courseId=c1');
  expect(reply?.deepLink).toBe(
    'DiscussionThreadDetail?groupId=c1&discussionId=t1&topicId=t1',
  );
  expect(plannerDeepLinkIsRegistered(soon?.deepLink)).toBe(true);
  expect(plannerDeepLinkIsRegistered(reply?.deepLink)).toBe(true);
});
