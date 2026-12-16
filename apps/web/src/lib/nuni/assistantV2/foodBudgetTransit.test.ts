// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crossServiceRequest, isReadOnlyFoodTransitRequest } from './crossServiceRequest';
import { parseAssistantTransitRequest } from './transitRequest';

const question = '我想買 80 元內的東西，吃完再搭公車回沙鹿車站，有什麼選擇？';

describe('food budget transit compound request', () => {
  it('parses the demo sentence as read-only food and transit operations', () => {
    const request = crossServiceRequest(question, Date.now(), 'pu');
    expect(request).not.toBeNull();
    expect(request?.operations.map((operation) => operation.kind)).toEqual([
      'food-budget',
      'transit',
    ]);
    expect(request?.operations[0].budget).toBe(80);
    expect(request?.operations[1].args.destination).toBe('沙鹿車站');
    expect(isReadOnlyFoodTransitRequest(question, 'pu')).toBe(true);
  });

  it('parses return-by-bus destinations', () => {
    expect(parseAssistantTransitRequest('搭公車回沙鹿車站', 'pu')?.destination).toBe('沙鹿車站');
  });
});
