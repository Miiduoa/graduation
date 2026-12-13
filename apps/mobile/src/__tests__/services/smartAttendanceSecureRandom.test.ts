/** @jest-environment node */
import { getRandomBytes } from 'expo-crypto';
import { generateNumberCode } from '../../services/smartAttendanceEngine';

jest.mock('expo-crypto', () => ({
  getRandomBytes: jest.fn((count: number) => new Uint8Array(require('crypto').randomBytes(count))),
}));
jest.mock('../../services/release', () => ({ getReleaseConfig: jest.fn(() => ({ appEnv: 'development' })) }));
jest.mock('../../firebase', () => ({ isFirebaseMockMode: jest.fn(() => true), getDb: jest.fn() }));
jest.mock('../../services/tronClassClient', () => ({}));
jest.mock('../../services/puDataCache', () => ({}));
jest.mock('../../services/mockAuth', () => ({}));
jest.mock('../../services/testSeedData', () => ({}));

const mockedBytes = jest.mocked(getRandomBytes);

afterEach(() => {
  jest.restoreAllMocks();
});

test('number codes come from expo-crypto, not Math.random, and stay six digits', () => {
  const mathRandom = jest.spyOn(Math, 'random');
  for (let i = 0; i < 200; i += 1) {
    expect(generateNumberCode()).toMatch(/^[1-9]\d{5}$/);
  }
  expect(mathRandom).not.toHaveBeenCalled();
  expect(mockedBytes).toHaveBeenCalledWith(4);
});

test('number codes reject biased draws above the largest multiple of the range', () => {
  mockedBytes
    .mockReturnValueOnce(new Uint8Array([0xff, 0xff, 0xff, 0xff]))
    .mockReturnValueOnce(new Uint8Array([0, 0, 0, 0]))
    .mockReturnValueOnce(new Uint8Array([0, 0x0d, 0xbb, 0xa0]));
  expect(generateNumberCode()).toBe('100000');
  expect(generateNumberCode()).toBe('100000');
});
