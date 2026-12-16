"""Actual gradebook component and CSV download; synthetic data only."""
import asyncio
import functools
import http.server
import json
import os
import threading
from pathlib import Path
from playwright.async_api import async_playwright, expect

OUTPUT = Path(__file__).resolve().parents[3] / 'artifacts' / 'teacher-gradebook'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args): pass

async def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    reports = []
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH', '/tmp/chromium'))
            for width, theme, text in [(1280, 'light', 100), (320, 'light', 100), (320, 'dark', 100), (640, 'light', 200), (820, 'dark', 200), (900, 'light', 100), (901, 'light', 100)]:
                page = await browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce', accept_downloads=True)
                errors, external, writes = [], [], []
                page.on('pageerror', lambda error: errors.append(str(error)))
                async def route_request(route):
                    if not route.request.url.startswith(origin):
                        external.append(route.request.url); await route.abort(); return
                    if route.request.method != 'GET':
                        writes.append(route.request.url); await route.abort(); return
                    await route.continue_()
                await page.route('**/*', route_request)
                await page.goto(f'{origin}/?theme={theme}&text={text}')
                await expect(page.get_by_role('table', name='課程成績紀錄')).to_be_visible()
                measurements = await page.evaluate('''() => ({width:innerWidth,scroll:document.documentElement.scrollWidth,
                    small:[...document.querySelectorAll('button,input,select')].filter(node=>node.getClientRects().length&&node.getBoundingClientRect().height<43.5).map(node=>node.textContent),
                    rowHeaders:[...document.querySelectorAll('th[scope="row"]')].map(node=>{
                        const row=node.closest('tr'); const style=getComputedStyle(row);
                        return {name:node.textContent,width:node.getBoundingClientRect().width,
                            availableWidth:row.getBoundingClientRect().width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)};
                    })})''')
                assert measurements['scroll'] <= width + 1 and not measurements['small'], measurements
                minimum_name_width_ratio = 1 if width <= 900 else 0.16
                assert measurements['rowHeaders'] and all(
                    row['width'] + 1 >= row['availableWidth'] * minimum_name_width_ratio
                    for row in measurements['rowHeaders']
                ), measurements['rowHeaders']
                assert await page.locator('tbody tr').first.evaluate(
                    "(row, mobile) => (getComputedStyle(row).display === 'block') === mobile",
                    width <= 900,
                ), f'Wrong gradebook row layout at {width}px'
                await page.screenshot(path=str(OUTPUT / f'{width}-{theme}-{text}-gradebook.png'), full_page=True, animations='disabled')
                search = page.get_by_role('textbox', name='搜尋學生')
                await search.focus(); await page.keyboard.press('Tab')
                await expect(page.get_by_role('combobox', name='分數狀態')).to_be_focused()
                await page.get_by_role('combobox', name='分數狀態').select_option('missing')
                await expect(page.get_by_role('rowheader')).to_have_count(1)
                await expect(page.get_by_role('rowheader', name='=SUM(1,2)', exact=True)).to_be_visible()
                async with page.expect_download() as info:
                    await page.get_by_role('button', name='匯出可見列 CSV').click()
                download = await info.value
                saved = OUTPUT / f'{width}-{theme}-{text}-filtered.csv'
                await download.save_as(saved)
                csv = saved.read_text(encoding='utf-8-sig')
                assert '"\'=SUM(1,2)"' in csv and '"\'=SYNTHETIC()"' in csv
                assert 'student-001' not in csv and 'student-002' not in csv
                await page.get_by_role('button', name='清除篩選').click()
                await page.get_by_role('combobox', name='發布狀態').select_option('unpublished')
                await expect(page.get_by_role('rowheader', name='陳同學', exact=True)).to_be_visible()
                assert '0' in await page.get_by_role('table').inner_text()
                await search.fill('不存在的學生')
                await expect(page.get_by_text('沒有符合篩選的成績紀錄。', exact=True)).to_be_visible()
                await expect(page.get_by_role('button', name='匯出可見列 CSV')).to_be_disabled()
                assert not errors and not external and not writes, (errors, external, writes)
                reports.append({'width': width, 'theme': theme, 'textPercent': text, 'status': 'passed',
                    'checks': ['no horizontal overflow', 'responsive name column width', 'tablet layout threshold', '44px controls', 'keyboard field order', 'missing grades stay unknown', 'visible CSV range and formula escaping', 'zero and unpublished stay distinct from unknown', 'empty filter disables export', 'no writes or external requests'],
                    'rowHeaderMeasurements': measurements['rowHeaders']})
                await page.close()
            await browser.close()
        (OUTPUT / 'report.json').write_text(json.dumps({'status': 'passed', 'scenarios': reports}, ensure_ascii=False, indent=2))
        print(json.dumps({'scenarios': len(reports), 'checks': sum(len(row['checks']) for row in reports)}))
    finally:
        server.shutdown()

if __name__ == '__main__': asyncio.run(main())
