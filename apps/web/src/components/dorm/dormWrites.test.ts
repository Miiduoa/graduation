import { expect, it } from 'vitest';
import { prepareDormWrite, validateDormWrite } from './dormWrites';

it('isolates pending writes by school, user and complete submitted contents', () => {
  const pending = new Map<string, string>();
  const data = { action: 'submitRepair', title: '冷氣異音', images: ['one'] };
  const request = prepareDormWrite(pending, 'pu:alice', data);
  expect(prepareDormWrite(pending, 'pu:alice', { ...data }).payload.key).toBe(request.payload.key);
  for (const other of [
    prepareDormWrite(pending, 'pu:bob', data),
    prepareDormWrite(pending, 'nthu:alice', data),
    prepareDormWrite(pending, 'pu:alice', { ...data, action: 'requestLeave' }),
    prepareDormWrite(pending, 'pu:alice', { ...data, images: ['two'] }),
  ]) expect(other.payload.key).not.toBe(request.payload.key);
  request.clear();
  expect(prepareDormWrite(pending, 'pu:alice', data).payload.key).not.toBe(request.payload.key);
});

it.each(['requestLeave', 'registerPackage', 'submitRepair', 'announce'])('requires success and ID on %s', (action) => {
  for (const value of [null, {}, { success: false, id: 'x' }, { success: true }, { success: true, id: ' ' },
    { success: false, updated: 1, id: 'ok' }]) {
    expect(() => validateDormWrite(action, value)).toThrow('尚未確認操作結果');
  }
  expect(validateDormWrite(action, { success: true, id: 'x' }).success).toBe(true);
});

it.each(['collectPackages', 'returnPackage'])('separates zero, partial and malformed receipts on %s', (action) => {
  const zero = { success: false, updated: 0, skipped: 1 };
  const partial = { success: true, updated: 2, skipped: 1 };
  expect(validateDormWrite(action, zero)).toEqual(zero);
  expect(validateDormWrite(action, partial)).toEqual(partial);
  for (const value of [{}, { ...zero, success: true }, { ...partial, success: false }, { ...partial, skipped: -1 }]) {
    expect(() => validateDormWrite(action, value)).toThrow('尚未確認操作結果');
  }
});
