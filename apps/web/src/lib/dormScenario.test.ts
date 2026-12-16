import { describe, expect, it } from 'vitest';
import { DORM_SCENARIOS, scenariosForRole } from './dormScenario';
describe('dormScenario', () => {
 it('covers resident daily scenarios with privacy notes', () => {
  expect(scenariosForRole('resident').map((s) => s.id)).toEqual(['roommate','repair','visitor','emergency','move']);
  expect(DORM_SCENARIOS.every((s) => s.privacy.length > 0 && s.steps.length >= 3)).toBe(true);
 });
 it('visitor only sees visitor scenario', () => {
  expect(scenariosForRole('visitor').map((s) => s.id)).toEqual(['visitor']);
 });
});
