import {
  planNotifications,
  type NotificationContext,
  type NotificationItem,
  type PlanNotificationsOptions,
} from '@campus/shared';
import { ROUTE_TO_TAB } from './routeRegistry';

function withQuery(route: string, params: Record<string, string>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const encoded = query.toString();
  return encoded ? `${route}?${encoded}` : route;
}

/**
 * Shared planner still emits CourseHome / DiscussionThread. Map those names
 * onto the screens actually registered in LearnStack, with the params those
 * screens read.
 */
export function rewritePlannerDeepLink(deepLink?: string): string | undefined {
  if (!deepLink) return deepLink;
  const queryAt = deepLink.indexOf('?');
  const name = queryAt < 0 ? deepLink : deepLink.slice(0, queryAt);
  const params = new URLSearchParams(queryAt < 0 ? '' : deepLink.slice(queryAt + 1));
  if (name === 'CourseHome') {
    const courseId = params.get('courseId') ?? '';
    return withQuery('CourseHub', { groupId: courseId, courseId });
  }
  if (name === 'DiscussionThread') {
    const courseId = params.get('courseId') ?? '';
    const threadId = params.get('threadId') ?? '';
    return withQuery('DiscussionThreadDetail', {
      groupId: courseId,
      discussionId: threadId,
      topicId: threadId,
    });
  }
  return deepLink;
}

export function plannerDeepLinkRoute(deepLink?: string): string | undefined {
  const rewritten = rewritePlannerDeepLink(deepLink);
  if (!rewritten) return rewritten;
  return rewritten.split('?')[0];
}

export function planMobileNotifications(
  ctx: NotificationContext,
  options: PlanNotificationsOptions = {},
): NotificationItem[] {
  return planNotifications(ctx, options).map((item) => ({
    ...item,
    deepLink: rewritePlannerDeepLink(item.deepLink),
  }));
}

export function plannerDeepLinkIsRegistered(deepLink?: string): boolean {
  const route = plannerDeepLinkRoute(deepLink);
  return typeof route === 'string' && Boolean(ROUTE_TO_TAB[route]);
}
