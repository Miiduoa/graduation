const mockAdapterGetCourse = jest.fn();
const mockFallbackGetCourse = jest.fn();
const mockGetAdapter = jest.fn();
const mockHasAdapter = jest.fn();
jest.mock('../../data/firebaseSource', () => ({ firebaseSource: {} }));
jest.mock('../../data/mockSource', () => ({
  mockSource: { getCourse: (...args: unknown[]) => mockFallbackGetCourse(...args) },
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

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  setHybridSourceSchoolContext('pu');
  configureHybridSource({ preferRealApi: true, fallbackToMock: false });
  mockHasAdapter.mockReturnValue(true);
  mockGetAdapter.mockResolvedValue({ getCourse: mockAdapterGetCourse });
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('explicit school B overrides global school A when choosing the real adapter', async () => {
  mockAdapterGetCourse.mockResolvedValue({ id: 'shared', name: 'B course', schoolId: 'ntu' });
  await expect(hybridSource.getCourse('shared', 'ntu')).resolves.toMatchObject({ schoolId: 'ntu' });
  expect(mockGetAdapter).toHaveBeenCalledWith('ntu');
  expect(mockGetAdapter).not.toHaveBeenCalledWith('tw-pu');
  expect(mockAdapterGetCourse).toHaveBeenCalledWith('shared', 'ntu');
  expect(mockFallbackGetCourse).not.toHaveBeenCalled();
});

test('a wrong-school adapter result is rejected', async () => {
  mockAdapterGetCourse.mockResolvedValue({ id: 'shared', name: 'A course', schoolId: 'pu' });
  await expect(hybridSource.getCourse('shared', 'ntu')).resolves.toBeNull();
});

test('an explicitly enabled no-adapter fallback receives the explicit school instead of PU defaults', async () => {
  configureHybridSource({ fallbackToMock: true });
  mockHasAdapter.mockReturnValue(false);
  mockFallbackGetCourse.mockResolvedValue({ id: 'shared', name: 'A course', schoolId: 'pu' });
  await expect(hybridSource.getCourse('shared', 'ntu')).resolves.toBeNull();
  expect(mockFallbackGetCourse).toHaveBeenCalledWith('shared', 'ntu');
  expect(mockGetAdapter).not.toHaveBeenCalled();
});

test('missing real adapter never substitutes a demo course in real-only mode', async () => {
  mockHasAdapter.mockReturnValue(false);
  await expect(hybridSource.getCourse('shared', 'ntu')).rejects.toThrow('adapter unavailable');
  expect(mockFallbackGetCourse).not.toHaveBeenCalled();
});

test('an empty selection never derives a tenant from a course ID, cached user ID, or adapter default', async () => {
  setHybridSourceSchoolContext(null);
  await expect(hybridSource.getCourse('pu-previous-course')).rejects.toThrow('請先選擇學校');
  await expect(hybridSource.listGrades('pu-previous-student')).rejects.toThrow('請先選擇學校');
  await expect(hybridSource.listEnrollments('old-student')).rejects.toThrow('請先選擇學校');
  await expect(hybridSource.listBusRoutes()).rejects.toThrow('請先選擇學校');
  await expect(hybridSource.listWashingMachines()).rejects.toThrow('請先選擇學校');
  expect(mockGetAdapter).not.toHaveBeenCalled();
  expect(mockFallbackGetCourse).not.toHaveBeenCalled();
});

test('a selected campus is used consistently when an explicitly enabled fallback is needed', async () => {
  configureHybridSource({ fallbackToMock: true });
  setHybridSourceSchoolContext('nthu');
  mockHasAdapter.mockReturnValue(false);
  mockFallbackGetCourse.mockResolvedValue({ id: 'c', schoolId: 'nthu' });
  await expect(hybridSource.getCourse('c')).resolves.toMatchObject({ schoolId: 'nthu' });
  expect(mockFallbackGetCourse).toHaveBeenCalledWith('c', 'nthu');
  setHybridSourceSchoolContext(null);
  await expect(hybridSource.getCourse('c')).rejects.toThrow('請先選擇學校');
});
