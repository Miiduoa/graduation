import AsyncStorage from '@react-native-async-storage/async-storage';
import { emptyOralExamPlayState, ORAL_EXAM_STORAGE_KEY } from '@campus/shared/src/oralExamDemo';
import { readOralExamPlayState, writeOralExamPlayState } from '../../services/oralExamDemoStore';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

const getItem = jest.mocked(AsyncStorage.getItem);
const setItem = jest.mocked(AsyncStorage.setItem);

beforeEach(() => {
  getItem.mockReset().mockResolvedValue(null);
  setItem.mockReset().mockResolvedValue(undefined);
});

test('a new reader waits for all previously queued snapshots', async () => {
  let stored: string | null = null;
  let release!: () => void;
  getItem.mockImplementation(async () => stored);
  setItem.mockImplementationOnce((_, value) => new Promise<void>((resolve) => {
    release = () => { stored = value; resolve(); };
  })).mockImplementation(async (_, value) => { stored = value; });

  const first = { ...emptyOralExamPlayState(), assignmentSubmitted: true };
  const latest = { ...first, attendanceCheckedIn: true };
  const firstWrite = writeOralExamPlayState(first);
  const secondWrite = writeOralExamPlayState(latest);
  const read = readOralExamPlayState();

  await Promise.resolve();
  expect(setItem).toHaveBeenCalledTimes(1);
  expect(getItem).not.toHaveBeenCalled();
  release();

  await Promise.all([firstWrite, secondWrite]);
  await expect(read).resolves.toEqual(latest);
  expect(setItem).toHaveBeenNthCalledWith(2, ORAL_EXAM_STORAGE_KEY, JSON.stringify(latest));
});

test('a failed write does not poison the queue for later snapshots and reads', async () => {
  const latest = { ...emptyOralExamPlayState(), orderReady: true };
  setItem.mockRejectedValueOnce(new Error('storage unavailable'));
  setItem.mockImplementationOnce(async (_, value) => {
    getItem.mockResolvedValue(value);
  });

  const failed = writeOralExamPlayState(emptyOralExamPlayState());
  const rejected = expect(failed).rejects.toThrow('storage unavailable');
  const next = writeOralExamPlayState(latest);
  const read = readOralExamPlayState();

  await rejected;
  await next;
  await expect(read).resolves.toEqual(latest);
});
