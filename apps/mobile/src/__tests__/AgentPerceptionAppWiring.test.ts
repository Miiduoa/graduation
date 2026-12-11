import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * App.tsx cannot be rendered in jest (every provider, Firebase and both navigation trees), so the
 * wiring of "nuni 注意到" is checked in its source: the provider sits above both navigation trees,
 * the tap bridge is its first child, and each tree mounts the in-app note next to its continuation host.
 */
const app = readFileSync(join(__dirname, '..', '..', 'App.tsx'), 'utf8');

function body(name: string): string {
  const start = app.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = app.indexOf('\nfunction ', start + 1);
  const end = app.indexOf('\nclass ', start + 1);
  const stops = [next, end].filter((index) => index > start);
  return app.slice(start, stops.length ? Math.min(...stops) : undefined);
}

test('the provider wraps both navigation trees, with the tap bridge as its first child', () => {
  const inner = body('AppInner');
  expect(inner).toMatch(/<AgentPerceptionProvider>\s*<AgentNotificationTapBridge \/>\s*<AppNavigation \/>\s*<\/AgentPerceptionProvider>/);
  // Below what it reads: notifications (unread count) and the auth-aware providers.
  expect(inner.indexOf('<NotificationsProvider>')).toBeLessThan(inner.indexOf('<AgentPerceptionProvider>'));
  expect(inner.indexOf('<AuthAwareStateProviders>')).toBeLessThan(inner.indexOf('<AgentPerceptionProvider>'));
  // AppNavigation renders both trees.
  expect(body('AppNavigation')).toMatch(/<PublicNavigation \/>[\s\S]*<SchoolNavigation \/>/);
});

test('each navigation tree mounts the in-app note next to its continuation host', () => {
  expect(body('PublicNavigation')).toMatch(
    /<AssistantContinuationHost navigationRef=\{publicNavigationRef\} hasTabBar \/>\s*<AgentNudgeHost navigationRef=\{publicNavigationRef\} hasTabBar nav="public" \/>/,
  );
  expect(body('SchoolNavigation')).toMatch(
    /<AssistantContinuationHost navigationRef=\{rootNavigationRef\} hasTabBar \/>\s*<AgentNudgeHost navigationRef=\{rootNavigationRef\} hasTabBar nav="school" \/>/,
  );
});
