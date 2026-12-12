import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// A ring drawn inside a control is seen against that control's fill. On a control filled
// with the brand colour the green ring measured 1.88:1 in light and 1.23:1 in dark, so
// there it takes the colour of the text on the fill (9.70:1 and 11.34:1).
test.each([
  ['src/components/calendar/MonthCalendar.module.css', ".grid .date[aria-pressed='true']"],
  ['src/components/transit.module.css', ".segment[aria-selected='true']"],
])('%s：填滿的選取狀態用文字色畫內縮的焦點環', (file, selector) => {
  const css = readFileSync(file, 'utf8');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const filled = new RegExp(`${escaped} \\{[^}]*background: var\\(--(bus-)?brand\\);`);
  const ring = new RegExp(`${escaped}:focus-visible \\{\\s*outline-color: var\\(--on-brand\\);\\s*\\}`);
  expect(css).toMatch(filled);
  expect(css).toMatch(ring);
});
