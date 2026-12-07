const mockFirebaseProcessPayment = jest.fn();
const mockFirebaseEnrollCourse = jest.fn();
const mockFirebaseListCafeterias = jest.fn();
const mockFirebaseCreateActionQueueItem = jest.fn();
const mockMockProcessPayment = jest.fn();
const mockMockEnrollCourse = jest.fn();
const mockMockListCafeterias = jest.fn();
const mockMockCreateActionQueueItem = jest.fn();
const mockMockListEvents = jest.fn();
const mockGetAdapter = jest.fn();
const mockHasAdapter = jest.fn();

jest.mock('../../data/firebaseSource', () => ({
  firebaseSource: {
    processPayment: (...args: unknown[]) => mockFirebaseProcessPayment(...args),
    enrollCourse: (...args: unknown[]) => mockFirebaseEnrollCourse(...args),
    listCafeterias: (...args: unknown[]) => mockFirebaseListCafeterias(...args),
    createActionQueueItem: (...args: unknown[]) => mockFirebaseCreateActionQueueItem(...args),
  },
}));
jest.mock('../../data/mockSource', () => ({
  mockSource: {
    processPayment: (...args: unknown[]) => mockMockProcessPayment(...args),
    enrollCourse: (...args: unknown[]) => mockMockEnrollCourse(...args),
    listCafeterias: (...args: unknown[]) => mockMockListCafeterias(...args),
    createActionQueueItem: (...args: unknown[]) => mockMockCreateActionQueueItem(...args),
    listEvents: (...args: unknown[]) => mockMockListEvents(...args),
  },
}));
jest.mock('../../data/apiAdapters/AdapterRegistry', () => ({
  getAdapter: (...args: unknown[]) => mockGetAdapter(...args),
  hasAdapter: (...args: unknown[]) => mockHasAdapter(...args),
}));
jest.mock('../../data/apiAdapters/PUAdapter', () => ({ PUAdapter: class {} }));
jest.mock('../../data/courseSpaceSource', () => ({}));
jest.mock('../../data/campusAgentSource', () => ({}));
jest.mock('../../firebase', () => ({}));

import { configureHybridSource, hybridSource, setHybridSourceSchoolContext } from '../../data/hybridSource';

const outage = new Error('firestore unavailable');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  setHybridSourceSchoolContext('pu');
  mockHasAdapter.mockReturnValue(true);
  mockGetAdapter.mockReset();
  mockMockListEvents.mockResolvedValue([{ id: 'demo-event' }]);
  mockFirebaseProcessPayment.mockRejectedValue(outage);
  mockFirebaseEnrollCourse.mockRejectedValue(outage);
  mockFirebaseListCafeterias.mockRejectedValue(outage);
  mockFirebaseCreateActionQueueItem.mockRejectedValue(outage);
  mockMockProcessPayment.mockResolvedValue({ success: true, transactionId: 'demo' });
  mockMockEnrollCourse.mockResolvedValue({ id: 'demo-enrollment' });
  mockMockListCafeterias.mockResolvedValue([{ id: 'demo-cafeteria' }]);
  mockMockCreateActionQueueItem.mockResolvedValue({ id: 'demo-action' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('even while development reads may fall back to demo data', () => {
  beforeEach(() => configureHybridSource({ preferRealApi: true, fallbackToMock: true }));

  test('a failed payment is never reported as a demo success', async () => {
    await expect(
      hybridSource.processPayment({ userId: 'u1', amount: 50, merchantId: 'm1', description: '午餐' } as never),
    ).rejects.toBe(outage);
    expect(mockMockProcessPayment).not.toHaveBeenCalled();
  });

  test('a failed enrolment stays failed instead of creating a demo enrolment', async () => {
    await expect(hybridSource.enrollCourse('u1', 'course-1', '114-1', 'pu')).rejects.toBe(outage);
    expect(mockMockEnrollCourse).not.toHaveBeenCalled();
  });

  test('a failed action never lands in the in-memory demo queue', async () => {
    await expect(
      hybridSource.createActionQueueItem!({ title: '提醒', sensitivity: 'low', schoolId: 'pu' } as never),
    ).rejects.toBe(outage);
    expect(mockMockCreateActionQueueItem).not.toHaveBeenCalled();
  });

  test('an explicitly enabled fallback can show public demo rows without an adapter', async () => {
    mockHasAdapter.mockReturnValue(false);
    await expect(hybridSource.listEvents('pu')).resolves.toEqual([{ id: 'demo-event' }]);
    expect(mockMockListEvents).toHaveBeenCalledTimes(1);
  });

  test('a public read can still show demo data in development', async () => {
    await expect(hybridSource.listCafeterias('pu')).resolves.toEqual([{ id: 'demo-cafeteria' }]);
  });
});

describe('when real data is enforced', () => {
  beforeEach(() =>
    configureHybridSource({
      preferRealApi: true,
      fallbackToMock: false,
      enforceRealDataForCriticalDomains: true,
    }),
  );
  afterAll(() =>
    configureHybridSource({ fallbackToMock: true, enforceRealDataForCriticalDomains: false }),
  );

  test('a failed read surfaces the outage instead of demo rows labelled as real', async () => {
    await expect(hybridSource.listCafeterias('pu')).rejects.toBe(outage);
    expect(mockMockListCafeterias).not.toHaveBeenCalled();
  });

  test('a public read never uses demo rows when no adapter is registered', async () => {
    mockHasAdapter.mockReturnValue(false);
    await expect(hybridSource.listEvents('pu')).rejects.toThrow('adapter unavailable');
    expect(mockMockListEvents).not.toHaveBeenCalled();
  });

  test('a public read never uses demo rows when the adapter cannot be loaded', async () => {
    mockGetAdapter.mockResolvedValue(null);
    await expect(hybridSource.listEvents('pu')).rejects.toThrow('adapter unavailable');
    expect(mockMockListEvents).not.toHaveBeenCalled();
  });

  test('a public read never uses demo rows when the adapter lacks the method', async () => {
    mockGetAdapter.mockResolvedValue({});
    await expect(hybridSource.listEvents('pu')).rejects.toThrow('does not support listEvents');
    expect(mockMockListEvents).not.toHaveBeenCalled();
  });

  test('disabling the real API cannot override a disabled mock fallback', async () => {
    configureHybridSource({ preferRealApi: false });
    await expect(hybridSource.listEvents('pu')).rejects.toThrow('adapter unavailable');
    expect(mockMockListEvents).not.toHaveBeenCalled();
  });

  test('critical data is not replaced when the school adapter lacks the method', async () => {
    mockGetAdapter.mockResolvedValue({});
    await expect(hybridSource.listCourses('pu')).rejects.toThrow('does not support listCourses');
  });
});
