import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';
import {
  VERIFIED_SERVICE_ROUTES,
  resolveVerifiedServiceRoute,
} from '../services/verifiedServiceRoutes';

test('verified assistant routes cover every catalog mobileRoute that is registered', () => {
  for (const service of ASSISTANT_SERVICES) {
    if (service.href === '/merchant' || service.href.startsWith('/merchant/')) continue;
    if (service.access === 'merchant') continue;
    if (!service.mobileRoute || !ROUTE_TO_TAB[service.mobileRoute]) continue;
    const destination = resolveVerifiedServiceRoute(service.href);
    expect(destination).toBeDefined();
    expect(ROUTE_TO_TAB[destination!.route]).toBeTruthy();
  }
  expect(Object.keys(VERIFIED_SERVICE_ROUTES).length).toBeGreaterThan(12);
});

test('canonical same-intent routes match web, while both native screens stay registered', () => {
  expect(resolveVerifiedServiceRoute('/messages')?.route).toBe('Notifications');
  expect(resolveVerifiedServiceRoute('/profile')?.route).toBe('MeHome');
  expect(resolveVerifiedServiceRoute('/lost-found')?.route).toBe('PlatformLostFound');
  expect(resolveVerifiedServiceRoute('/grades?tab=feedback')).toEqual({
    route: 'Grades',
    label: '成績回饋',
    params: { tab: 'feedback' },
  });
  expect(ROUTE_TO_TAB.Inbox).toBe('訊息');
  expect(ROUTE_TO_TAB.ProfileEdit).toBe('我的');
  expect(ROUTE_TO_TAB.LostFound).toBe('校園');
});

test('merchant catalog entries stay out of verified mobile routes', () => {
  expect(resolveVerifiedServiceRoute('/merchant')).toBeUndefined();
  expect(resolveVerifiedServiceRoute('/merchant/start')).toBeUndefined();
});
