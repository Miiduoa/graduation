import { deleteDoc, getDocs, getDocsFromServer } from 'firebase/firestore';
import { hasBlockedUser, unblockUser } from '../../services/friends';

jest.mock('../../firebase', () => ({ getDb: () => ({}) }));
jest.mock('firebase/firestore', () => ({
  collection: jest.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  doc: jest.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  where: jest.fn((field: string, op: string, value: string) => ({ field, op, value })),
  limit: jest.fn((value: number) => ({ limit: value })),
  query: jest.fn((collection: unknown, ...args: unknown[]) => ({ collection, args })),
  getDocs: jest.fn(),
  getDocsFromServer: jest.fn(),
  deleteDoc: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getDocsFromServer).mockReset();
  jest.mocked(deleteDoc).mockReset().mockResolvedValue(undefined);
});

test('asks the server only for my own block of that one person', async () => {
  jest.mocked(getDocsFromServer).mockResolvedValueOnce({ empty: false } as never);
  await expect(hasBlockedUser('alice', 'bob')).resolves.toBe(true);
  expect(getDocsFromServer).toHaveBeenCalledWith({
    collection: { path: 'friendBlocks' },
    args: [
      { field: 'blockerUid', op: '==', value: 'alice' },
      { field: 'blockedUid', op: '==', value: 'bob' },
      { limit: 1 },
    ],
  });
});

test('no matching record means the person is not blocked', async () => {
  jest.mocked(getDocsFromServer).mockResolvedValueOnce({ empty: true } as never);
  await expect(hasBlockedUser('alice', 'bob')).resolves.toBe(false);
});

test('an unreachable server is an error, never an empty cached answer', async () => {
  const offline = Object.assign(new Error('offline'), { code: 'unavailable' });
  jest.mocked(getDocsFromServer).mockRejectedValueOnce(offline);
  jest.mocked(getDocs).mockResolvedValue({ empty: true } as never);
  await expect(hasBlockedUser('alice', 'bob')).rejects.toBe(offline);
  expect(getDocs).not.toHaveBeenCalled();
});

test('removing a block deletes only my record of that person', async () => {
  await unblockUser('alice', 'bob');
  expect(deleteDoc).toHaveBeenCalledTimes(1);
  expect(deleteDoc).toHaveBeenCalledWith({ path: 'friendBlocks/alice_bob' });
});
