// @vitest-environment node
import { expect, it } from 'vitest';
import { createOrderRateLimiter } from './orderRateLimit';

it('retains six accepted requests per rolling minute, independently per account', () => {
  const limiter = createOrderRateLimiter();
  for (let i = 0; i < 6; i++) expect(limiter.allow('a', i * 1000)).toBe(true);
  expect(limiter.allow('a', 59_999)).toBe(false);
  expect(limiter.allow('b', 59_999)).toBe(true);
  expect(limiter.allow('a', 60_000)).toBe(true);
  expect(limiter.allow('a', 60_000)).toBe(false);
});

it('bounds memory without evicting live quotas and reclaims expired entries', () => {
  const limiter = createOrderRateLimiter(2);
  for (let i = 0; i < 6; i++) expect(limiter.allow('a', 0)).toBe(true);
  expect(limiter.allow('b', 1000)).toBe(true);
  for (let i = 0; i < 1000; i++) expect(limiter.allow(`new-${i}`, 59_999)).toBe(false);
  expect(limiter.size()).toBe(2);
  expect(limiter.allow('a', 59_999)).toBe(false);
  expect(limiter.allow('c', 60_000)).toBe(true);
  expect(limiter.size()).toBe(2);
  expect(limiter.allow('d', 61_000)).toBe(true);
  expect(limiter.size()).toBe(2);
  expect(limiter.allow('e', 121_000)).toBe(true);
  expect(limiter.size()).toBe(1);
});

it('reorders only accepted accounts and handles clock rollback conservatively', () => {
  const limiter = createOrderRateLimiter(2);
  expect(limiter.allow('a', 0)).toBe(true);
  expect(limiter.allow('b', 1000)).toBe(true);
  expect(limiter.allow('a', 2000)).toBe(true);
  expect(limiter.allow('a', 500)).toBe(true);
  expect(limiter.allow('c', 61_000)).toBe(true);
  expect(limiter.size()).toBe(2);
  expect(limiter.allow('d', 61_999)).toBe(false);
  expect(limiter.allow('d', 62_000)).toBe(true);
});

it('caps order creation per IP independently of the account quota', () => {
  const limiter = createOrderRateLimiter();
  for (let i = 0; i < 20; i++) expect(limiter.allow(`acct-${i}`, i * 100, '203.0.113.9')).toBe(true);
  expect(limiter.allow('acct-extra', 19_000, '203.0.113.9')).toBe(false);
  expect(limiter.allow('acct-extra', 19_000, '203.0.113.10')).toBe(true);
});
