// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { groqModel } from '../groq';
import { onlyGenericTools, routeWithModel } from '../modelRouting';
import { selectTools } from '../tools';
import { EXCEL_ROUTING_CASES } from './excelRouting.cases';

// Which tools reach the model for the Excel suite's student questions.
// Rules alone: the floor only rises; raise it when a change routes more cases.
const RULE_FLOOR = 17;
// With EXCEL_ROUTING_LIVE=1 and GROQ_API_KEY set, requests the rules leave generic also
// go through the model routing step, as they do in production.
const live = process.env.EXCEL_ROUTING_LIVE === '1' && !!process.env.GROQ_API_KEY;

async function route(question: string): Promise<string[]> {
  const tools = selectTools(question, true, 'pu');
  if (!live || !onlyGenericTools(tools)) return tools;
  const routed = await routeWithModel({
    question, history: [], model: groqModel(process.env.GROQ_API_KEY), allowed: () => true,
    signal: AbortSignal.timeout(15000),
  });
  return [...tools, ...routed.tools];
}

describe('Excel routing eval', () => {
  it(live ? 'routes the suite with the model step' : 'routes the suite at or above the rule floor', async () => {
    const misses: string[] = [];
    for (const c of EXCEL_ROUTING_CASES) {
      const tools = await route(c.question);
      const ok = c.expect.every(group => group.some(name => tools.includes(name)));
      if (!ok) misses.push(`#${c.id} ${c.question} → ${tools.join(',') || '(none)'}`);
    }
    const passed = EXCEL_ROUTING_CASES.length - misses.length;
    console.info(`Excel routing${live ? ' (live model)' : ''}: ${passed}/${EXCEL_ROUTING_CASES.length}\n${misses.join('\n')}`);
    expect(passed).toBeGreaterThanOrEqual(live ? Math.ceil(EXCEL_ROUTING_CASES.length * 0.85) : RULE_FLOOR);
  }, 300000);
});
