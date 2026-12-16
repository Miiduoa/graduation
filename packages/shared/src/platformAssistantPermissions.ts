import { NuniError } from './nuni';

/** These preferences govern platform-account actions, never school membership. */
export const PLATFORM_ASSISTANT_PERMISSION_KEYS = [
  'createPersonalEvent',
  'prepareFoodOrder',
  'submitAssignment',
  'submitTronClassHomework',
] as const;
export type PlatformAssistantPermissionKey = (typeof PLATFORM_ASSISTANT_PERMISSION_KEYS)[number];
export type PlatformAssistantPermissions = Record<PlatformAssistantPermissionKey, boolean>;
const LEGACY_PERMISSION_KEYS = ['createPersonalEvent', 'prepareFoodOrder'] as const;
/** Added after the first release; an absent value is always off. */
const OPTIONAL_PERMISSION_KEYS = ['submitAssignment', 'submitTronClassHomework'] as const;
/** An omitted new preference means preserve it, never silently revoke or grant it. */
export type PlatformAssistantPermissionInput = Pick<
  PlatformAssistantPermissions, (typeof LEGACY_PERMISSION_KEYS)[number]
> & Partial<Pick<PlatformAssistantPermissions, (typeof OPTIONAL_PERMISSION_KEYS)[number]>>;
export type PlatformAssistantPermissionState = {
  scope: 'platform-account';
  accountId: string;
  revision: number;
  permissions: PlatformAssistantPermissions;
};

export const PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS: readonly {
  key: PlatformAssistantPermissionKey;
  label: string;
  description: string;
}[] = [
  {
    key: 'createPersonalEvent',
    label: '新增個人行程',
    description: '讓助理整理讀書計畫與個人行程；每次確認後才會加入你的行事曆。',
  },
  {
    key: 'prepareFoodOrder',
    label: '整理訂餐草稿',
    description: '讓助理依菜單整理訂餐草稿；下單與付款仍須依點餐頁流程確認。',
  },
  {
    key: 'submitAssignment',
    label: '繳交課程作業',
    description: '讓助理將你提供的文字繳交到 nuni 課程作業；每次都需確認課程、作業與完整內容。',
  },
  {
    key: 'submitTronClassHomework',
    label: '繳交 TronClass 作業',
    description: '讓助理在作業卡直接送出你準備好的 TronClass 文字作業；每次送出前都要先確認課程、作業與完整內容。考試、測驗、問卷與點名一律不代做。',
  },
] as const;

export const PLATFORM_ASSISTANT_MAX_REVISION = 2147483647;
const ACCOUNT = /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isPlatformAssistantAccountId(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT.test(value);
}

/** All assistant permissions are open by default; writes still require the person to confirm each action. */
export function createDefaultPlatformAssistantPermissions(): PlatformAssistantPermissions {
  return { createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: true, submitTronClassHomework: true };
}

function exactObject(
  value: unknown, keys: readonly string[], optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new NuniError(422, 'INVALID_INPUT');
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new NuniError(422, 'INVALID_INPUT');
  const names = Reflect.ownKeys(value);
  if (
    names.length < keys.length || names.length > keys.length + optionalKeys.length ||
    names.some((key) => typeof key !== 'string' || (!keys.includes(key) && !optionalKeys.includes(key)))
  )
    throw new NuniError(422, 'INVALID_INPUT');
  const result: Record<string, unknown> = {};
  for (const key of [...keys, ...optionalKeys.filter(key => names.includes(key))]) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) throw new NuniError(422, 'INVALID_INPUT');
    result[key] = descriptor.value;
  }
  return result;
}

function permissionInput(value: unknown): PlatformAssistantPermissionInput {
  const input = exactObject(value, LEGACY_PERMISSION_KEYS, OPTIONAL_PERMISSION_KEYS);
  if (Object.values(input).some(value => typeof value !== 'boolean'))
    throw new NuniError(422, 'INVALID_INPUT');
  // A TronClass grant is only stored together with an explicit assignment choice,
  // so one update never leaves the newer column without its predecessor.
  if (Object.hasOwn(input, 'submitTronClassHomework') && !Object.hasOwn(input, 'submitAssignment'))
    throw new NuniError(422, 'INVALID_INPUT');
  // The TronClass grant is a narrower case of assignment submission and is
  // never stored on its own.
  if (input.submitTronClassHomework === true && input.submitAssignment !== true)
    throw new NuniError(422, 'INVALID_INPUT');
  return {
    createPersonalEvent: input.createPersonalEvent as boolean,
    prepareFoodOrder: input.prepareFoodOrder as boolean,
    ...(Object.hasOwn(input, 'submitAssignment') ? { submitAssignment: input.submitAssignment as boolean } : {}),
    ...(Object.hasOwn(input, 'submitTronClassHomework')
      ? { submitTronClassHomework: input.submitTronClassHomework as boolean } : {}),
  };
}

/**
 * The single rule every reader uses: the assistant may submit TronClass
 * homework only while both the assignment grant and the TronClass grant are on.
 */
export function canAssistantSubmitTronClassHomework(permissions: PlatformAssistantPermissions): boolean {
  return permissions.submitAssignment === true && permissions.submitTronClassHomework === true;
}

/**
 * Change one switch and keep the dependent pair consistent: TronClass homework
 * submission is a narrower case of assignment submission, so opening it opens
 * assignment submission too, and closing assignment submission closes it.
 */
export function togglePlatformAssistantPermission(
  permissions: PlatformAssistantPermissions,
  key: PlatformAssistantPermissionKey,
  value: boolean,
): PlatformAssistantPermissions {
  const next = { ...permissions, [key]: value };
  if (key === 'submitTronClassHomework' && value) next.submitAssignment = true;
  if (key === 'submitAssignment' && !value) next.submitTronClassHomework = false;
  return next;
}

/** Old records remain readable; an absent assignment or TronClass grant is always disabled. */
export function parsePlatformAssistantPermissions(value: unknown): PlatformAssistantPermissions {
  const input = permissionInput(value);
  return {
    ...input,
    submitAssignment: input.submitAssignment ?? false,
    submitTronClassHomework: input.submitTronClassHomework ?? false,
  };
}

export function parsePlatformAssistantPermissionUpdate(value: unknown): {
  expectedRevision: number;
  permissions: PlatformAssistantPermissionInput;
} {
  const input = exactObject(value, ['expectedRevision', 'permissions']);
  if (
    !Number.isSafeInteger(input.expectedRevision) ||
    (input.expectedRevision as number) < 0 ||
    (input.expectedRevision as number) >= PLATFORM_ASSISTANT_MAX_REVISION
  )
    throw new NuniError(422, 'INVALID_INPUT');
  return {
    expectedRevision: input.expectedRevision as number,
    permissions: permissionInput(input.permissions),
  };
}

export function parsePlatformAssistantPermissionState(
  value: unknown,
): PlatformAssistantPermissionState {
  try {
    const input = exactObject(value, ['scope', 'accountId', 'revision', 'permissions']);
    if (
      input.scope !== 'platform-account' ||
      !isPlatformAssistantAccountId(input.accountId) ||
      !Number.isSafeInteger(input.revision) ||
      (input.revision as number) < 0 ||
      (input.revision as number) > PLATFORM_ASSISTANT_MAX_REVISION
    )
      throw new NuniError(422, 'INVALID_INPUT');
    const permissions = parsePlatformAssistantPermissions(input.permissions);
    return {
      scope: 'platform-account',
      accountId: input.accountId,
      revision: input.revision as number,
      permissions,
    };
  } catch {
    throw new NuniError(502, 'INVALID_RESPONSE');
  }
}
