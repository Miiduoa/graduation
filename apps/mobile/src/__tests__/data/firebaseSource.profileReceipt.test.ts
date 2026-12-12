import { getDoc, getDocFromServer, updateDoc } from 'firebase/firestore';
import { firebaseSource, readCurrentProfileFromServer } from '../../data/firebaseSource';

let mockUid: string | null;
jest.mock('../../firebase', () => ({
  getDb: () => ({}),
  getAuthInstance: () => ({ currentUser: mockUid ? { uid: mockUid } : null }),
}));
jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  getDoc: jest.fn(),
  getDocFromServer: jest.fn(),
  updateDoc: jest.fn(),
  doc: (_db: unknown, ...parts: string[]) => ({ path: parts.join('/') }),
}));

function snapshot(metadata = { fromCache: false, hasPendingWrites: false }) {
  return {
    id: 'user-a',
    exists: () => true,
    data: () => ({ displayName: '新的名字' }),
    metadata,
  } as Awaited<ReturnType<typeof getDocFromServer>>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUid = 'user-a';
  jest.mocked(getDocFromServer).mockResolvedValue(snapshot());
});

test('profile mutation and recovery both require server reads', async () => {
  await expect(
    firebaseSource.updateUser('user-a', { displayName: '新的名字' }),
  ).resolves.toMatchObject({
    id: 'user-a',
    displayName: '新的名字',
  });
  await readCurrentProfileFromServer('user-a');
  expect(updateDoc).toHaveBeenCalledTimes(1);
  expect(getDocFromServer).toHaveBeenCalledTimes(2);
  expect(getDocFromServer).toHaveBeenCalledWith({ path: 'users/user-a' });
  expect(getDoc).not.toHaveBeenCalled();
});

test.each([
  { fromCache: true, hasPendingWrites: false },
  { fromCache: false, hasPendingWrites: true },
])('a local or pending snapshot does not confirm a profile', async (metadata) => {
  jest.mocked(getDocFromServer).mockResolvedValueOnce(snapshot(metadata));
  await expect(readCurrentProfileFromServer('user-a')).rejects.toThrow();
  expect(updateDoc).not.toHaveBeenCalled();
});

test('an account change before or during receipt lookup blocks the previous profile', async () => {
  mockUid = 'user-b';
  await expect(firebaseSource.updateUser('user-a', { displayName: '別人' })).rejects.toThrow();
  expect(updateDoc).not.toHaveBeenCalled();
  await expect(readCurrentProfileFromServer('user-a')).rejects.toThrow();
  expect(getDocFromServer).not.toHaveBeenCalled();
  mockUid = 'user-a';
  jest.mocked(getDocFromServer).mockImplementationOnce(async () => {
    mockUid = 'user-b';
    return snapshot();
  });
  await expect(readCurrentProfileFromServer('user-a')).rejects.toThrow();
});
