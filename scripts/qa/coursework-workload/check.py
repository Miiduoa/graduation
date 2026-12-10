"""Chromium regression on real workload controls with explicitly synthetic API.

Server tests separately verify signed provenance, calendar matching and the
allocation algorithm. This checks persistence, display, isolation and layout.
"""
import asyncio
import functools
import json
import os
import threading
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/coursework-workload'
NAME = '資料庫・期末報告'


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def expand(page):
    button = page.get_by_role('button', name='安排讀書時間', exact=True)
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(button).to_have_attribute('aria-expanded', 'true')


async def choose(page):
    await page.get_by_role('checkbox', name='安排' + NAME, exact=True).check()
    return page.get_by_role('spinbutton', name=NAME + '還需要幾分鐘', exact=True)


async def snapshot(page):
    return await page.evaluate('window.__workloadQA.snapshot()')


async def check():
    handler = functools.partial(QuietHandler, directory=str(OUT))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}'
    checks, errors = [], []
    async with async_playwright() as playwright:
        launch = {'headless': True}
        if os.environ.get('CHROMIUM_EXECUTABLE'):
            launch['executable_path'] = os.environ['CHROMIUM_EXECUTABLE']
        browser = await playwright.chromium.launch(**launch)
        context = await browser.new_context(viewport={'width': 1280, 'height': 1000}, timezone_id='Asia/Taipei')
        page = await context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.clock.set_fixed_time(datetime(2026, 12, 11, tzinfo=timezone.utc))
        await page.goto(url)
        await page.get_by_role('button', name='載入已安排三十分鐘').click()
        await expand(page)
        await expect(page.get_by_role('checkbox', name='安排' + NAME)).not_to_be_checked()
        assert (await snapshot(page))['requests'] == []
        checks.append('keyboard expansion has no preselection or automatic request')
        estimate = await choose(page)
        await estimate.fill('90')
        await page.get_by_label('每天開始時間', exact=True).fill('17:30')
        await page.get_by_label('每天結束時間', exact=True).fill('22:30')
        await page.get_by_label('每日上限（含休息，分鐘）', exact=True).fill('150')
        await page.get_by_label('每段最長（分鐘）', exact=True).fill('30')
        # Wait for the real preference writer; no fixture writes product prefs.
        await page.wait_for_function("""() => {
          const raw = localStorage.getItem('campus.study-workload-preferences.v1:platform%3Aqa-workload:pu');
          const saved = raw && JSON.parse(raw);
          return saved?.settings?.fromTime === '17:30' && saved.settings.toTime === '22:30' &&
            saved.settings.dailyBudgetMinutes === 150 && saved.settings.sessionMinutes === 30 &&
            saved.estimates['[\"cw_database\",\"assignment\",\"cwa_report\"]'] === 90;
        }""")
        await page.reload()
        await expand(page)
        await expect(page.get_by_role('checkbox', name='安排' + NAME)).not_to_be_checked()
        estimate = await choose(page)
        await expect(estimate).to_have_value('90')
        await expect(page.get_by_label('每天開始時間', exact=True)).to_have_value('17:30')
        await expect(page.get_by_label('每天結束時間', exact=True)).to_have_value('22:30')
        await expect(page.get_by_label('每日上限（含休息，分鐘）', exact=True)).to_have_value('150')
        checks.append('reload restores effort and availability without selecting a task')
        await page.get_by_role('button', name='預覽安排', exact=True).click()
        preview = page.get_by_role('region', name='工作量預覽', exact=True)
        await expect(preview).to_be_visible()
        await expect(preview).to_contain_text('90 分鐘')
        await expect(preview).to_contain_text('30 分鐘')
        await expect(preview).to_contain_text('60 分鐘')
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(2)
        state = await snapshot(page)
        assert [row['action'] for row in state['requests']] == ['workload', 'workload'], state
        assert len(state['requests'][-1]['body']['workload']['existingPlans']) == 1
        assert state['writes'] == []
        checks.append('preview transmits original proof and separates covered from newly planned minutes')
        for width, theme in [(1280, 'light'), (320, 'light'), (320, 'dark'), (390, 'dark')]:
            await page.set_viewport_size({'width': width, 'height': 1000})
            await page.evaluate("theme => {document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;}", theme)
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (width, theme)
            await page.screenshot(path=str(OUT / f'{width}-{theme}.png'), full_page=True)
            checks.append(f'{width}px {theme} has no horizontal overflow')
        await estimate.fill('100')
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(0)
        await page.wait_for_function("""() => JSON.parse(localStorage.getItem(
          'campus.study-workload-preferences.v1:platform%3Aqa-workload:pu'
        )).estimates['[\"cw_database\",\"assignment\",\"cwa_report\"]'] === 100""")
        checks.append('editing effort invalidates the old confirmation cards')
        await page.get_by_role('button', name='預覽安排', exact=True).click()
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(3)
        other = await context.new_page()
        await other.clock.set_fixed_time(datetime(2026, 12, 11, tzinfo=timezone.utc))
        await other.goto(url)
        await expand(other)
        await other.get_by_label('每日上限（含休息，分鐘）', exact=True).fill('160')
        await expect(page.get_by_role('alert').filter(has_text='另一個分頁已更新安排設定')).to_be_visible()
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(0)
        await page.get_by_role('button', name='載入已保存設定', exact=True).click()
        await expect(page.get_by_label('每日上限（含休息，分鐘）', exact=True)).to_have_value('160')
        await expect(page.get_by_role('checkbox', name='安排' + NAME)).not_to_be_checked()
        await other.close()
        checks.append('a real second-tab update invalidates cards and reloads settings without preselection')
        await choose(page)
        await page.get_by_role('button', name='預覽安排', exact=True).click()
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(3)
        await page.get_by_role('button', name='更新測試期限').click()
        await expect(page.get_by_role('article', name='行程確認卡')).to_have_count(0)
        checks.append('a changed coursework deadline invalidates old confirmation cards')
        await page.get_by_role('button', name='切換測試帳號').click()
        await expand(page)
        await expect(await choose(page)).to_have_value('60')
        await expect(page.get_by_label('每天開始時間', exact=True)).to_have_value('18:00')
        checks.append('another account starts with isolated defaults')
        await page.get_by_role('button', name='切換測試帳號').click()
        await expand(page)
        await expect(await choose(page)).to_have_value('100')
        await page.get_by_role('button', name='切換測試校園').click()
        await expand(page)
        await expect(await choose(page)).to_have_value('60')
        checks.append('another school has independent estimates and settings')
        state = await snapshot(page)
        assert state['writes'] == [] and all(row['action'] == 'workload' for row in state['requests']), state
        assert not errors, errors
        checks.append('no browser JavaScript errors')
        manifest = json.loads((OUT / 'source-manifest.json').read_text())
        (OUT / 'browser-check.json').write_text(json.dumps({
            'sourceDigest': manifest['sourceDigest'], 'browserVersion': browser.version,
            'fixtureTime': '2026-12-11T00:00:00Z', 'passed': len(checks), 'checks': checks,
            'requests': state['requests'], 'writes': [], 'browserErrors': errors,
            'scope': 'Actual component/client/preferences; synthetic account/API/signatures; no production or school service',
        }, ensure_ascii=False, indent=2) + '\n')
        await browser.close()
    server.shutdown()
    print(json.dumps({'passed': len(checks), 'output': str(OUT)}, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(check())
