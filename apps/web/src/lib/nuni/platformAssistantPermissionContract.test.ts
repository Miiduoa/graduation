// @vitest-environment node
import { expect, it, vi } from 'vitest';
import {
  createDefaultPlatformAssistantPermissions,
  parsePlatformAssistantPermissions,
  parsePlatformAssistantPermissionState,
  parsePlatformAssistantPermissionUpdate,
  togglePlatformAssistantPermission,
  canAssistantSubmitTronClassHomework,
} from '@campus/shared/src/platformAssistantPermissions';

const legacy = { createPersonalEvent: false, prepareFoodOrder: true };
const state = { scope: 'platform-account', accountId: 'pa_11111111-1111-4111-8111-111111111111', revision: 3 };

it('leaves the new assignment action disabled for new accounts and exact legacy records', () => {
  expect(createDefaultPlatformAssistantPermissions()).toEqual({ createPersonalEvent: false, prepareFoodOrder: true,
    submitAssignment: false, submitTronClassHomework: false });
  expect(parsePlatformAssistantPermissions(legacy)).toEqual({ ...legacy, submitAssignment: false, submitTronClassHomework: false });
  expect(parsePlatformAssistantPermissionState({ ...state, permissions: legacy })).toEqual({
    ...state, permissions: { ...legacy, submitAssignment: false, submitTronClassHomework: false } });
});

it.each([false, true])('preserves an explicit assignment preference of %s', (submitAssignment) => {
  const permissions = { ...legacy, submitAssignment };
  expect(parsePlatformAssistantPermissions(permissions)).toEqual({ ...permissions, submitTronClassHomework: false });
  expect(parsePlatformAssistantPermissionUpdate({ expectedRevision: 3, permissions })).toEqual({ expectedRevision: 3, permissions });
});

it.each([[false, false], [true, false], [true, true]])('preserves an explicit assignment/TronClass pair of %s/%s', (submitAssignment, submitTronClassHomework) => {
  const permissions = { ...legacy, submitAssignment, submitTronClassHomework };
  expect(parsePlatformAssistantPermissions(permissions)).toEqual(permissions);
  expect(parsePlatformAssistantPermissionUpdate({ expectedRevision: 3, permissions })).toEqual({ expectedRevision: 3, permissions });
});

it('requires the assignment choice whenever the TronClass homework choice is sent', () => {
  expect(() => parsePlatformAssistantPermissionUpdate({ expectedRevision: 3,
    permissions: { ...legacy, submitTronClassHomework: true } })).toThrow();
  expect(() => parsePlatformAssistantPermissions({ ...legacy, submitTronClassHomework: 'true', submitAssignment: false })).toThrow();
});

it('refuses a TronClass grant whose assignment grant is off', () => {
  expect(() => parsePlatformAssistantPermissionUpdate({ expectedRevision: 3,
    permissions: { ...legacy, submitAssignment: false, submitTronClassHomework: true } })).toThrow();
  expect(() => parsePlatformAssistantPermissions({ ...legacy, submitAssignment: false, submitTronClassHomework: true })).toThrow();
});

it.each<[boolean, boolean, boolean]>([[false, false, false], [false, true, false], [true, false, false], [true, true, true]])(
  'lets the assistant submit only when both grants are on: %s/%s', (submitAssignment, submitTronClassHomework, allowed) => {
    expect(canAssistantSubmitTronClassHomework({ ...legacy, submitAssignment, submitTronClassHomework })).toBe(allowed);
  });

it('keeps omission distinct from an explicit revocation for CAS updates', () => {
  const parsed = parsePlatformAssistantPermissionUpdate({ expectedRevision: 3, permissions: legacy });
  expect(parsed).toEqual({ expectedRevision: 3, permissions: legacy });
  expect(Object.hasOwn(parsed.permissions, 'submitAssignment')).toBe(false);
});

it.each([
  { createPersonalEvent: true },
  { ...legacy, submitAssignment: undefined },
  { ...legacy, submitAssignment: 'true' },
  { ...legacy, submitAssignment: null },
  { ...legacy, submitAssignment: true, submitQuiz: true },
  Object.assign(Object.create({ submitAssignment: true }), legacy),
])('rejects malformed or inherited grants without treating them as defaults', (permissions) => {
  expect(() => parsePlatformAssistantPermissions(permissions)).toThrow();
  expect(() => parsePlatformAssistantPermissionUpdate({ expectedRevision: 3, permissions })).toThrow();
  expect(() => parsePlatformAssistantPermissionState({ ...state, permissions })).toThrow();
});

it('does not invoke an accessor while validating an assignment grant', () => {
  const get = vi.fn(() => true);
  const permissions = Object.defineProperty({ ...legacy }, 'submitAssignment', { enumerable: true, get });
  expect(() => parsePlatformAssistantPermissions(permissions)).toThrow();
  expect(get).not.toHaveBeenCalled();
});

it('opens assignment submission with TronClass submission and closes TronClass with assignment submission', () => {
  const base = { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false };
  const on = togglePlatformAssistantPermission(base, 'submitTronClassHomework', true);
  expect(on).toEqual({ ...base, submitAssignment: true, submitTronClassHomework: true });
  expect(togglePlatformAssistantPermission(on, 'submitAssignment', false)).toEqual(base);
  expect(togglePlatformAssistantPermission(on, 'submitTronClassHomework', false)).toEqual({ ...base, submitAssignment: true });
  expect(base.submitAssignment).toBe(false);
});
