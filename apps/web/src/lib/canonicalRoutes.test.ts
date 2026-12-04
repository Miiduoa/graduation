import { describe, expect, it } from 'vitest';
import {
  CANONICAL_PILLARS,
  REDUNDANT_ROUTE_RULES,
  resolveCanonicalPillar,
  resolveCanonicalRoute,
} from '@campus/shared/src/canonicalRoutes';

describe('canonicalRoutes IA consolidation', () => {
  it('defines four clean top-level pillars', () => {
    expect(CANONICAL_PILLARS.map((p) => p.id)).toEqual(['ask', 'workspace', 'tools', 'account']);
  });

  it('resolves redundant routes to their canonical destinations', () => {
    expect(resolveCanonicalRoute('/today')).toBe('/');
    expect(resolveCanonicalRoute('/today-v2/')).toBe('/');
    expect(resolveCanonicalRoute('/hub')).toBe('/');
    expect(resolveCanonicalRoute('/food')).toBe('/cafeteria');
    expect(resolveCanonicalRoute('/shops')).toBe('/cafeteria');
    expect(resolveCanonicalRoute('/social')).toBe('/community');
    expect(resolveCanonicalRoute('/dms')).toBe('/messages');
    expect(resolveCanonicalRoute('/profile')).toBe('/me');
    expect(resolveCanonicalRoute('/timetable')).toBe('/timetable');
  });

  it('maps routes into the expected IA pillar without overlapping targets', () => {
    expect(resolveCanonicalPillar('/')).toBe('ask');
    expect(resolveCanonicalPillar('/ai-assistant')).toBe('ask');
    expect(resolveCanonicalPillar('/tronclass')).toBe('workspace');
    expect(resolveCanonicalPillar('/classroom/course/123')).toBe('workspace');
    expect(resolveCanonicalPillar('/bus')).toBe('tools');
    expect(resolveCanonicalPillar('/profile')).toBe('account');
    expect(REDUNDANT_ROUTE_RULES.every((rule) => rule.source !== rule.destination)).toBe(true);
  });
});
