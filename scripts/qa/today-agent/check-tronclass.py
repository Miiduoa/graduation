"""Real compact TodayAgent with synthetic school/API data; never contacts a school account."""
import asyncio
import functools
import http.server
import json
import os
import shutil
import threading
from datetime import datetime
from pathlib import Path

from playwright.async_api import async_playwright, expect

OUTPUT = Path(__file__).resolve().parents[3] / 'artifacts' / 'today-agent'
TARGET = {'source': 'tronclass', 'courseId': 12, 'homeworkId': 51, 'revision': 'a' * 32, 'kind': 'assignment'}
HREF = '/tronclass?campus=pu&courseId=12&homeworkId=51&revision=' + 'a' * 32


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def snapshot(page):
    return await page.evaluate('window.__todayAgentQA.snapshot()')


async def geometry(page):
    return await page.evaluate('''() => {
      const visible = n => { const r=n.getBoundingClientRect();return r.width>0&&r.height>0; };
      const buttons=[...document.querySelectorAll('button')].filter(visible).map(n=>{
        const r=n.getBoundingClientRect();return {label:n.textContent.trim(),width:r.width,height:r.height};
      });
      return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,
        smallButtons:buttons.filter(r=>r.width<44||r.height<44),
        overflow:[...document.querySelectorAll('main,section,article,button,a,li')].filter(visible)
          .map(n=>({text:n.textContent.trim().slice(0,60),left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right}))
          .filter(r=>r.left < -1||r.right > innerWidth+1)};
    }''')


async def scenario(browser, port, width, theme, mode):
    label = f'tronclass-{width}-{theme}-{mode}'
    origin = f'http://127.0.0.1:{port}/'
    page = await browser.new_page(viewport={'width': width, 'height': 844}, timezone_id='Asia/Taipei')
    errors, external = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    async def local_only(route):
        if route.request.url.startswith(origin):
            await route.continue_()
        else:
            external.append(route.request.url)
            await route.abort()

    await page.route('**/*', local_only)
    result = {'scenario': label, 'fixture': True, 'geometry': [], 'pageErrors': errors, 'externalRequests': external}
    try:
        await page.clock.set_fixed_time(datetime.fromisoformat('2026-11-13T13:00:00+08:00'))
        await page.goto(f'{origin}?source=tronclass&theme={theme}&mode={mode}', wait_until='networkidle')
        confirm = page.get_by_role('button', name='確認', exact=True)
        await expect(confirm).to_be_enabled()
        await expect(page.get_by_role('heading', name='先處理這件事')).to_be_visible()
        await expect(page.get_by_role('link', name='查看這份作業')).to_have_attribute('href', HREF)
        before = await snapshot(page)
        assert [r['action'] for r in before['requests']] == ['plan', 'plan'], before
        assert all(r['body']['task'] == TARGET and r['body']['schoolId'] == 'pu' for r in before['requests']), before
        assert not before['writes'] and not before['proofs'], before
        assert before['nativeLocks'] and not before['violations'], before
        result['geometry'].append(await geometry(page))
        await page.screenshot(path=str(OUTPUT / f'{label}-preview.png'), full_page=True)
        tab_order = []
        for _ in range(20):
            await page.keyboard.press('Tab')
            tab_order.append(await page.evaluate('document.activeElement.textContent.trim()'))
            if await confirm.evaluate('(node)=>document.activeElement===node'):
                break
        await expect(confirm).to_be_focused()
        result['keyboard'] = {'tabOrder': tab_order, 'activatedBy': 'Enter'}
        await page.keyboard.press('Enter')
        tracked = page.get_by_role('group', name='「資料結構作業」的安排追蹤')
        await expect(tracked).to_contain_text('已安排')
        await expect(tracked).not_to_contain_text('作業已繳交')
        await expect(page.get_by_role('link', name='查看「資料結構作業」的作業')).to_have_attribute('href', HREF)
        after = await snapshot(page)
        expected = ['plan', 'plan', 'confirm'] + (['reconcile'] if mode == 'lost-response' else []) + ['followup']
        assert [r['action'] for r in after['requests']] == expected, after
        assert len(after['writes']) == len(after['records']) == len(after['imports']) == len(after['proofs']) == 1, after
        assert after['writes'] == after['records'] == after['imports'], after
        assert after['requests'][-1]['followup']['task'] == TARGET, after
        assert not after['journal'] and not after['violations'], after
        result['geometry'].append(await geometry(page))
        await page.screenshot(path=str(OUTPUT / f'{label}-verified.png'), full_page=True)
        await page.evaluate('window.__todayAgentQA.clearAutomaticCooldown()')
        await page.reload(wait_until='networkidle')
        await page.get_by_text('最近安排（1）', exact=True).click()
        await expect(page.get_by_role('group', name='「資料結構作業」的安排追蹤')).to_contain_text('已安排')
        reloaded = await snapshot(page)
        assert [r['action'] for r in reloaded['requests'] if r['action'] != 'followup'] == expected[:-1], reloaded
        assert len(reloaded['writes']) == 1 and len(reloaded['proofs']) == 1, reloaded
        await page.evaluate('window.__todayAgentQA.switchAccount()')
        await expect(page.get_by_role('group', name='「資料結構作業」的安排追蹤')).to_have_count(0)
        switched = await snapshot(page)
        assert not switched['imports'] and not switched['proofs'] and len(switched['writes']) == 1, switched
        assert not errors and not external, result
        for row in result['geometry']:
            assert row['documentWidth'] <= width and not row['smallButtons'] and not row['overflow'], row
        result.update(status='passed', requests=[r['action'] for r in after['requests']], writes=1,
                      exactSource=TARGET, reloadWrites=1, switchedAccountProofs=0)
    except Exception as error:
        result.update(status='failed', error=str(error))
        await page.screenshot(path=str(OUTPUT / f'{label}-failed.png'), full_page=True)
    finally:
        await page.close()
    return result


async def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    results = []
    try:
        async with async_playwright() as playwright:
            installed = playwright.chromium.executable_path
            browser = await playwright.chromium.launch(headless=True, executable_path=os.environ.get('QA_CHROMIUM_EXECUTABLE') or
                (installed if Path(installed).is_file() else shutil.which('chromium')))
            for width, theme, mode in [(320, 'light', 'normal'), (1280, 'light', 'normal'),
                                        (320, 'dark', 'lost-response'), (1280, 'dark', 'lost-response')]:
                results.append(await scenario(browser, server.server_address[1], width, theme, mode))
            await browser.close()
    finally:
        server.shutdown()
        server.server_close()
        (OUTPUT / 'tronclass-browser-check.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(json.dumps([{'scenario': row['scenario'], 'status': row['status'], **({'error': row['error']} if 'error' in row else {})}
                      for row in results], ensure_ascii=False, indent=2))
    if len(results) != 4 or any(row['status'] != 'passed' for row in results):
        raise SystemExit(1)


asyncio.run(main())
