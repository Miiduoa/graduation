import { parseReferenceDue } from '../screens/nuni/publishInput';

test('blank input means no reference due time', () => {
  expect(parseReferenceDue('')).toEqual({ kind: 'none' });
  expect(parseReferenceDue('   ')).toEqual({ kind: 'none' });
});

test.each([
  ['2026-12-20 23:59', '2026-12-20T23:59:00+08:00'],
  [' 2026-01-05 08:00 ', '2026-01-05T08:00:00+08:00'],
  ['2028-02-29 00:00', '2028-02-29T00:00:00+08:00'],
  ['2026-12-20T07:30', '2026-12-20T07:30:00+08:00'],
])('reads %s as Taipei wall time', (value, dueAt) => {
  expect(parseReferenceDue(value)).toEqual({ kind: 'valid', dueAt });
});

test.each([
  '2026-02-30 10:00',
  '2027-02-29 10:00',
  '2026-13-01 10:00',
  '2026-12-20 24:00',
  '2026-12-20 23:60',
  '2026/12/20 23:59',
  '2026-12-20',
  '2026-12-20 9:00',
  '明天下午五點',
])('rejects %s instead of rolling it into another date', (value) => {
  expect(parseReferenceDue(value)).toEqual({ kind: 'invalid' });
});
