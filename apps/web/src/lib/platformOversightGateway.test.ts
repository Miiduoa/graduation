// @vitest-environment node
import { expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { handlePlatformOversight } from './platformOversightGateway';
import { createMemoryGroupStore } from './server/memoryGroupStore';
import { createPlatformOversight } from './server/platformOversight';

const actor = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' };

function get(path: string) {
  return new NextRequest(`https://nuni.tw/api/platform-admin/${path}`);
}

it('lists pending lost-and-found for an injected operator store', async () => {
  const store = createMemoryGroupStore([
    ['schools/pu', { displayName: '靜宜大學' }],
    ['schools/pu/lostFound/umbrella', { title: '雨傘', schoolId: 'pu' }],
  ]);
  const response = await handlePlatformOversight(
    get('oversight/lost-found'),
    'oversight/lost-found',
    actor,
    createPlatformOversight({ db: store.db as never, now: () => '2026-12-15T02:00:00.000Z' }),
  );
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
    items: [{ id: 'umbrella', title: '雨傘', state: 'pending' }],
  });
});
