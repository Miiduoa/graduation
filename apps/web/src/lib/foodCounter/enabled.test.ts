// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { isFoodCounterEnabled } from './enabled';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('is off unless the server flag is exactly true', () => {
  expect(isFoodCounterEnabled({})).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: undefined })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: '' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: 'false' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: 'TRUE' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: '1' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: 'yes' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: ' true' })).toBe(false);
  expect(isFoodCounterEnabled({ FOOD_COUNTER_ENABLED: 'true' })).toBe(true);
});

it('does not treat Supabase credentials as the switch', () => {
  expect(
    isFoodCounterEnabled({
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    }),
  ).toBe(false);
  expect(
    isFoodCounterEnabled({
      FOOD_COUNTER_ENABLED: 'true',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
    }),
  ).toBe(true);
});
