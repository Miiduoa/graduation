import { act, renderHook } from '@testing-library/react-native';
import { useTronClassAssistantAccess } from '../hooks/useTronClassAssistantAccess';
import {
  clearTronClassCoursework, publishTronClassConnection, publishTronClassSnapshot,
} from '../services/tronClassCourseworkStore';
import type { TronClassConnection, TronClassSnapshot } from '../services/tronClassIntegrationTypes';

let mockEnabled = true;
let mockAccess: { client: Record<string, jest.Mock> } | null = null;
let mockOwner = 'firebase:A';
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => mockEnabled }));
jest.mock('../hooks/useNativeTronClassAccess', () => ({
  useNativeTronClassAccess: () => ({ access: mockAccess, owner: mockOwner }),
}));

const connection = (patch: Partial<TronClassConnection> = {}): TronClassConnection => ({
  schoolId: 'pu', connected: true, revision: 'rev-1', account: 's1110000', userName: null,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(), ...patch,
});
const snapshot = (patch: Partial<TronClassSnapshot> = {}): TronClassSnapshot => ({
  revision: 'rev-1', fetchedAt: new Date().toISOString(), courses: [], homework: [],
  announcements: [], materials: [], errors: [], partial: false, ...patch,
});

function client(status: () => Promise<TronClassConnection>) {
  return {
    isCurrent: jest.fn(() => true),
    status: jest.fn(status),
    sync: jest.fn(async () => snapshot({ fetchedAt: new Date(Date.now() + 1000).toISOString() })),
  };
}

beforeEach(() => {
  clearTronClassCoursework();
  mockEnabled = true;
  mockOwner = 'firebase:A';
  mockAccess = null;
});

test('is unavailable without a client or with TronClass data disabled', () => {
  expect(renderHook(() => useTronClassAssistantAccess()).result.current).toBeNull();
  mockAccess = { client: client(async () => connection()) };
  mockEnabled = false;
  expect(renderHook(() => useTronClassAssistantAccess()).result.current).toBeNull();
});

test('opening the assistant contacts nothing', () => {
  const fake = client(async () => connection());
  mockAccess = { client: fake };
  const { result } = renderHook(() => useTronClassAssistantAccess());
  expect(result.current?.owner).toBe('firebase:A');
  expect(result.current?.connection()).toBe('unknown');
  expect(fake.status).not.toHaveBeenCalled();
  expect(fake.sync).not.toHaveBeenCalled();
});

test('uses the shared fresh snapshot without a request', async () => {
  const fake = client(async () => connection());
  mockAccess = { client: fake };
  publishTronClassConnection('firebase:A', connection());
  const stored = snapshot();
  publishTronClassSnapshot('firebase:A', stored);
  const { result } = renderHook(() => useTronClassAssistantAccess());
  expect(result.current?.connection()).toBe('connected');
  await expect(result.current!.read()).resolves.toBe(stored);
  expect(fake.status).not.toHaveBeenCalled();
});

test('checks the binding, then reads once for concurrent questions', async () => {
  const fake = client(async () => connection());
  mockAccess = { client: fake };
  const { result } = renderHook(() => useTronClassAssistantAccess());
  let reads: Array<TronClassSnapshot | null> = [];
  await act(async () => { reads = await Promise.all([result.current!.read(), result.current!.read()]); });
  expect(reads[0]).not.toBeNull();
  expect(reads[1]).toBe(reads[0]);
  expect(fake.sync).toHaveBeenCalledTimes(1);
  expect(fake.sync).toHaveBeenCalledWith('rev-1');
});

test.each([
  ['an expired binding', async () => connection({ connected: false })],
  ['no binding', async () => connection({ connected: false, account: null, revision: null })],
  ['a failed status check', async () => { throw new Error('offline'); }],
])('reads nothing for %s', async (_label, status) => {
  const fake = client(status);
  mockAccess = { client: fake };
  const { result } = renderHook(() => useTronClassAssistantAccess());
  await expect(result.current!.read()).resolves.toBeNull();
  expect(fake.sync).not.toHaveBeenCalled();
});

test('a stale owner neither checks nor returns data', async () => {
  const fake = client(async () => connection());
  fake.isCurrent.mockReturnValue(false);
  mockAccess = { client: fake };
  const { result } = renderHook(() => useTronClassAssistantAccess());
  await expect(result.current!.read()).resolves.toBeNull();
  expect(fake.status).not.toHaveBeenCalled();
});

test('a read that outlives its owner is discarded', async () => {
  const fake = client(async () => connection());
  fake.sync.mockImplementation(async () => { fake.isCurrent.mockReturnValue(false); return snapshot(); });
  mockAccess = { client: fake };
  const { result } = renderHook(() => useTronClassAssistantAccess());
  await expect(result.current!.read()).resolves.toBeNull();
});
