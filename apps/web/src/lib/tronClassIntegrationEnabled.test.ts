import { afterEach, expect, it, vi } from 'vitest';
import { isTronClassIntegrationEnabled } from './tronClassIntegrationEnabled';

afterEach(() => vi.unstubAllEnvs());

it.each([undefined, '', 'false', 'TRUE', '1', ' true '])('stays off unless the runtime value is exactly true: %j', (value) => {
  if (value === undefined) vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', undefined as unknown as string);
  else vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', value);
  expect(isTronClassIntegrationEnabled()).toBe(false);
});

it('reads the runtime env on each call instead of a build-time constant', () => {
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'false');
  expect(isTronClassIntegrationEnabled()).toBe(false);
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
  expect(isTronClassIntegrationEnabled()).toBe(true);
  expect(isTronClassIntegrationEnabled({ TRONCLASS_INTEGRATION_ENABLED: 'true' })).toBe(true);
  expect(isTronClassIntegrationEnabled({ TRONCLASS_INTEGRATION_ENABLED: 'false' })).toBe(false);
});
