"""Local component QA. Product components and CSS, synthetic data, no live account."""

import argparse
import asyncio
import functools
import hashlib
import http.server
import importlib.metadata
import json
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
ARTIFACTS = ROOT / 'artifacts' / 'academic-workspace'
MATRIX = [(1280, 'light'), (1280, 'dark'), (390, 'light'), (390, 'dark'), (320, 'light'), (320, 'dark')]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        # Browser back/reload and direct task URLs still serve the isolated app.
        if not Path(self.translate_path(self.path)).is_file():
            self.path = '/index.html'
        super().do_GET()


def file_fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:8]


def redact_report(value):
    if isinstance(value, dict):
        return {
            key: '<redacted-idempotency-key>' if key == 'idempotencyKey' and isinstance(item, str)
            else redact_report(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact_report(item) for item in value]
    return value


def changed_sources(manifest):
    if manifest['mode'] != 'working-tree':
        return []
    return [name for name, expected in manifest['files'].items()
            if not file_fingerprint(ROOT / name).startswith(expected)]


async def scenario(browser, origin, output, width, theme, baseline, reports):
    page = await browser.new_page(viewport={'width': width, 'height': 900}, device_scale_factor=1)
    page.set_default_timeout(7000)
    page.set_default_navigation_timeout(10000)
    await page.clock.set_fixed_time(datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc))
    errors, external = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    report = {'viewport': width, 'theme': theme, 'status': 'running', 'checks': [], 'screenshots': []}
    reports.append(report)

    async def local_only(route):
        if urlparse(route.request.url).netloc == urlparse(origin).netloc:
            await route.continue_()
        else:
            external.append(route.request.url)
            await route.abort()

    await page.route('**/*', local_only)

    async def snapshot():
        return await page.evaluate('window.__academicWorkspaceQA.snapshot()')

    async def capture(name):
        await page.evaluate('window.scrollTo(0, 0)')
        assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), name + ': horizontal overflow'
        filename = f'{width}-{theme}-{name}.png'
        await page.screenshot(path=str(output / filename), full_page=True)
        report['screenshots'].append(filename)
        report['checks'].append(name + ': no horizontal overflow')

    async def metrics():
        return await page.evaluate('''() => {
          const box = node => {
            if (!node) return null;
            const r = node.getBoundingClientRect();
            return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height };
          };
          const find = text => Array.from(document.querySelectorAll('button')).find(node => node.textContent.trim() === text);
          return {
            pageHeight: document.documentElement.scrollHeight,
            join: box(find('加入課程')),
            materials: box(find('找教材') || Array.from(document.querySelectorAll('h2')).find(node => node.textContent.trim() === '找教材')),
            activeElement: document.activeElement?.getAttribute('name') || document.activeElement?.tagName,
          };
        }''')

    try:
        await page.goto(origin + '?theme=' + theme, wait_until='domcontentloaded')
        await expect(page.get_by_role('heading', name='課務', exact=True)).to_be_visible()
        await expect(page.get_by_role('link', name=re.compile('^網頁程式設計，'))).to_be_visible()
        await expect(page.get_by_role('button', name='更新課程', exact=True)).to_be_enabled()
        if baseline:
            await expect(page.locator('[aria-labelledby="study-agenda-title"]')).to_have_attribute('aria-busy', 'false')
        initial = await snapshot()
        report['initialTaskReads'] = len([r for r in initial['requests'] if re.search('/(assignments|quizzes)$', r['path'])])
        report['entryMetrics'] = await metrics()
        await capture('courses')

        if not baseline:
            assert report['initialTaskReads'] == 0, initial['requests']
            await expect(page.get_by_role('heading', name='課業待辦', exact=True)).to_have_count(0)
            join = page.get_by_role('button', name='加入課程', exact=True)
            for control in [join, page.get_by_role('button', name='找教材', exact=True)]:
                rect = await control.bounding_box()
                assert rect and rect['y'] + rect['height'] <= 900 and rect['height'] >= 43.5, rect
            report['checks'].append('Core actions are in the first viewport with 44px targets; no hidden agenda reads')
            await join.click()
            code = page.get_by_role('textbox', name='邀請碼', exact=True)
            await expect(code).to_be_focused()
            await code.fill('ab-1234')
            await capture('join')
            await page.get_by_role('button', name='我要開課', exact=True).click()
            await expect(page.get_by_role('textbox', name='課程名稱', exact=True)).to_be_focused()
            await join.click()
            await expect(code).to_be_focused()
            await expect(code).to_have_value('ab-1234')
            await join.click()
            await expect(code).to_be_hidden()
            report['checks'].append('Join/create panels move focus and retain an unsubmitted invitation draft')

            search_toggle = page.get_by_role('button', name='找教材', exact=True)
            await search_toggle.click()
            material = page.get_by_role('searchbox', name='找所有課的教材', exact=True)
            await expect(material).to_be_focused()
            await material.fill('網站')
            material_result = page.get_by_role('link', name=re.compile('期末網站設計教材'))
            await expect(material_result).to_be_visible()
            await capture('materials')
            await material_result.click()
            await expect(page.locator('[data-qa-destination]')).to_be_visible()
            await page.go_back(wait_until='commit')
            await expect(material).to_be_visible()
            await expect(material).to_have_value('網站')
            await search_toggle.click()
            await expect(material).to_be_hidden()
            report['checks'].append('Material search receives focus and retains its panel and query after opening a result and returning')

            # Keyboard focus rings must stay visible within clipped EntryGroups.
            await page.keyboard.press('Tab')
            featured = page.get_by_role('list', name='常用課務').get_by_role('link', name='成績與學分', exact=True)
            await featured.focus()
            for link in [featured]:
                await expect(link).to_be_focused()
                assert await link.evaluate('''node => {
                  const style = getComputedStyle(node), rect = node.getBoundingClientRect();
                  const width = parseFloat(style.outlineWidth), spread = Math.max(0, width + parseFloat(style.outlineOffset));
                  if (style.outlineStyle === 'none' || width < 2) return false;
                  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
                    const p = getComputedStyle(parent), r = parent.getBoundingClientRect();
                    if (['hidden', 'clip'].includes(p.overflowX) && (rect.left - spread < r.left - 1 || rect.right + spread > r.right + 1)) return false;
                    if (['hidden', 'clip'].includes(p.overflowY) && (rect.top - spread < r.top - 1 || rect.bottom + spread > r.bottom + 1)) return false;
                  }
                  return true;
                }'''), 'Featured entry focus is missing or clipped'
            disclosure = page.locator('summary').filter(has_text='更多課務')
            await disclosure.focus()
            await disclosure.press('Enter')
            secondary = page.get_by_role('list', name='其他課務').get_by_role('link', name='課業成績與回饋', exact=True)
            await expect(secondary).to_be_visible()
            await secondary.focus()
            focus = await secondary.evaluate('node => ({width: getComputedStyle(node).outlineWidth, offset: getComputedStyle(node).outlineOffset, style: getComputedStyle(node).outlineStyle})')
            assert focus['style'] != 'none' and float(focus['width'].replace('px', '')) >= 2 and float(focus['offset'].replace('px', '')) < 0, focus
            await capture('tools-keyboard')
            await disclosure.focus()
            await disclosure.press('Enter')
            report['checks'].append('Featured and expanded tool links retain visible inset keyboard focus')

        await page.get_by_role('navigation', name='課務工作區').get_by_role('button', name='待辦', exact=True).click()
        agenda = page.locator('[aria-labelledby="study-agenda-title"]')
        await expect(page.get_by_role('heading', name='課業待辦', exact=True)).to_be_visible()
        await expect(agenda).to_have_attribute('aria-busy', 'false')
        await expect(page.get_by_role('link', name=re.compile('前往繳交，網頁程式設計'))).to_be_visible()
        after_tasks = await snapshot()
        report['taskReadsAfterOpen'] = len([r for r in after_tasks['requests'] if re.search('/(assignments|quizzes)$', r['path'])])
        await capture('tasks')

        if not baseline:
            assert report['taskReadsAfterOpen'] > 0, after_tasks['requests']
            export = page.get_by_role('button', name='匯出未繳期限 ICS', exact=True)
            await export.click()
            await expect(export).to_have_attribute('aria-expanded', 'true')
            await page.get_by_role('navigation', name='課務工作區').get_by_role('button', name='課程', exact=True).click()
            await expect(page.get_by_role('heading', name='課業待辦', exact=True)).to_be_hidden()
            await page.get_by_role('navigation', name='課務工作區').get_by_role('button', name='待辦', exact=True).click()
            await expect(export).to_have_attribute('aria-expanded', 'true')
            preserved = await snapshot()
            reads = len([r for r in preserved['requests'] if re.search('/(assignments|quizzes)$', r['path'])])
            assert reads == report['taskReadsAfterOpen'], preserved['requests']
            await export.click()
            report['checks'].append('First task visit loads sources; returning keeps component state and does not refetch')

        # The right-side action is deliberately covered by taskTitle::after.
        # A coordinate click exercises the stretched anchor, not a fake button.
        task_link = page.get_by_role('link', name=re.compile('前往繳交，網頁程式設計')).first
        first_task = task_link.locator('xpath=ancestor::li[1]')
        expected_href = await task_link.get_attribute('href')
        target = first_task.locator('span[aria-hidden="true"]').last
        await target.scroll_into_view_if_needed()
        rect = await target.bounding_box()
        assert rect is not None
        await page.mouse.click(rect['x'] + rect['width'] / 2, rect['y'] + rect['height'] / 2)
        actual = await snapshot()
        assert actual['navigations'][-1] == expected_href, actual['navigations']
        report['checks'].append('Task right-side text activates the existing stretched link' if baseline
                                else 'Task row link activates from the right-side action')
        report['finalLedger'] = actual
        assert not errors, errors
        assert not external, external
        assert not actual['unexpected'], actual['unexpected']
        report['status'] = 'passed'
    except Exception as failure:
        report.update({'status': 'failed', 'error': repr(failure)})
        try:
            await page.screenshot(path=str(output / f'{width}-{theme}-failure.png'), full_page=True, timeout=5000)
            (output / f'{width}-{theme}-failure.html').write_text(await page.content(), encoding='utf-8')
            report['finalLedger'] = await snapshot()
        except Exception as capture_error:
            report['captureError'] = repr(capture_error)
        raise
    finally:
        report.update({'pageErrors': errors, 'externalRequests': external})
        await page.close()


async def edge_scenarios(browser, origin, output, reports):
    for name in ['empty', 'read-error', 'school']:
        page = await browser.new_page(viewport={'width': 390, 'height': 900}, device_scale_factor=1)
        page.set_default_timeout(7000)
        await page.clock.set_fixed_time(datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc))
        errors, external = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        report = {'scenario': name, 'viewport': 390, 'theme': 'light', 'status': 'running', 'checks': [], 'screenshots': []}
        reports.append(report)

        async def local_only(route):
            if urlparse(route.request.url).netloc == urlparse(origin).netloc:
                await route.continue_()
            else:
                external.append(route.request.url)
                await route.abort()

        await page.route('**/*', local_only)
        try:
            query = '?scenario=' + name + ('&workspace=tasks' if name == 'school' else '')
            await page.goto(origin + query, wait_until='domcontentloaded')
            await expect(page.get_by_role('heading', name='課務', exact=True)).to_be_visible()
            if name == 'empty':
                await expect(page.get_by_role('heading', name='先加入你的第一門課')).to_be_visible()
                await page.get_by_role('button', name='輸入邀請碼', exact=True).click()
                code = page.get_by_role('textbox', name='邀請碼', exact=True)
                await expect(code).to_be_focused()
                await code.fill('ab-1234')
                await page.evaluate('window.__academicWorkspaceQA.failNextJoin()')
                await page.get_by_role('button', name='確認加入', exact=True).click()
                await expect(page.get_by_role('alert')).to_contain_text('邀請碼')
                await expect(code).to_have_value('ab-1234')
                await page.screenshot(path=str(output / '390-light-empty-join-error.png'), full_page=True)
                report['screenshots'].append('390-light-empty-join-error.png')
                await page.get_by_role('button', name='確認加入', exact=True).click()
                await expect(page.locator('[data-qa-destination]')).to_be_visible()
                ledger = await page.evaluate('window.__academicWorkspaceQA.snapshot()')
                joins = [r for r in ledger['requests'] if r['path'] == 'class-workspaces/join']
                assert len(joins) == 2 and all(r['input']['code'] == 'AB1234' for r in joins), joins
                assert all(re.fullmatch(r'[a-f0-9-]{36}', r['input']['idempotencyKey']) for r in joins), joins
                await page.get_by_role('button', name='回到課務', exact=True).click()
                await page.get_by_role('button', name='我要開課', exact=True).click()
                title = page.get_by_role('textbox', name='課程名稱', exact=True)
                await expect(title).to_be_focused()
                await title.fill('介面設計實作')
                await page.get_by_role('button', name='確認建立課程', exact=True).click()
                await expect(page.locator('[data-qa-destination]')).to_be_visible()
                ledger = await page.evaluate('window.__academicWorkspaceQA.snapshot()')
                writes = [r for r in ledger['requests'] if r['path'] == 'class-workspaces' and r.get('input')]
                assert len(writes) == 1 and writes[0]['input']['title'] == '介面設計實作', writes
                report['checks'].extend([
                    'Empty-state join action focuses the invitation field',
                    'Rejected invite retains the draft; retry sends normalized code with an idempotency key',
                    'Course creation uses the actual MutationForm and parsed transport response',
                ])
            elif name == 'read-error':
                await expect(page.get_by_role('alert')).to_contain_text('目前無法連線')
                await expect(page.get_by_role('heading', name='先加入你的第一門課')).to_have_count(0)
                await page.get_by_role('button', name='重試課程', exact=True).click()
                course = page.get_by_role('link', name=re.compile('^網頁程式設計，'))
                await expect(course).to_be_visible()
                await page.evaluate('window.__academicWorkspaceQA.failNextList()')
                await page.get_by_role('button', name='更新課程', exact=True).click()
                await expect(page.get_by_role('alert')).to_contain_text('已保留目前的課程清單')
                await expect(course).to_be_visible()
                await page.screenshot(path=str(output / '390-light-refresh-error.png'), full_page=True)
                report['screenshots'].append('390-light-refresh-error.png')
                await page.get_by_role('button', name='重試課程', exact=True).click()
                await expect(page.get_by_role('alert')).to_have_count(0)
                await expect(course).to_be_visible()
                report['checks'].extend([
                    'Initial source failure is not reported as an empty course list',
                    'Refresh failure retains known courses and a subsequent retry recovers',
                ])
            else:
                await expect(page.locator('[aria-labelledby="study-agenda-title"]')).to_have_attribute('aria-busy', 'false')
                await expect(page.get_by_role('link', name='查看作業，行動應用程式設計，行動介面實作', exact=True)).to_be_visible()
                await page.screenshot(path=str(output / '390-light-school-tasks.png'), full_page=True)
                report['screenshots'].append('390-light-school-tasks.png')
                for task_name in [re.compile('前往繳交，網頁程式設計'), '查看作業，行動應用程式設計，行動介面實作']:
                    for side in ['left', 'right']:
                        link = page.get_by_role('link', name=task_name).first
                        await expect(link).to_be_visible()
                        row = link.locator('xpath=ancestor::li[1]')
                        await row.scroll_into_view_if_needed()
                        rect = await row.bounding_box()
                        href = await link.get_attribute('href')
                        assert rect is not None
                        x = rect['x'] + (6 if side == 'left' else rect['width'] - 6)
                        await page.mouse.click(x, rect['y'] + rect['height'] / 2)
                        await expect(page.locator('[data-qa-destination]')).to_be_visible()
                        ledger = await page.evaluate('window.__academicWorkspaceQA.snapshot()')
                        assert ledger['navigations'][-1] == href, ledger['navigations']
                        await page.get_by_role('button', name='回到課務', exact=True).click()
                        await expect(page.locator('[aria-labelledby="study-agenda-title"]')).to_have_attribute('aria-busy', 'false')
                report['checks'].append('Direct task URL mounts immediately; native and school task rows activate at both horizontal edges')
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
            report['checks'].append('No horizontal overflow, page errors, or external requests')
            ledger = await page.evaluate('window.__academicWorkspaceQA.snapshot()')
            report['finalLedger'] = ledger
            assert not ledger['unexpected'], ledger['unexpected']
            assert not errors, errors
            assert not external, external
            report['status'] = 'passed'
        except Exception as failure:
            report.update({'status': 'failed', 'error': repr(failure)})
            await page.screenshot(path=str(output / f'390-light-{name}-failure.png'), full_page=True)
            (output / f'390-light-{name}-failure.html').write_text(await page.content(), encoding='utf-8')
            raise
        finally:
            report.update({'pageErrors': errors, 'externalRequests': external})
            await page.close()


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--baseline', action='store_true')
    parser.add_argument('--width', type=int, choices=[320, 390, 1280])
    args = parser.parse_args()
    output = ARTIFACTS / ('baseline' if args.baseline else 'after')
    manifest = json.loads((output / 'source-manifest.json').read_text())
    assert not changed_sources(manifest), 'Source changed since build; rebuild the fixture'
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(output)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    reports = []
    runtime = {'playwright': importlib.metadata.version('playwright'), 'browser': None}
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), args=['--no-sandbox', '--disable-dev-shm-usage'])
            runtime['browser'] = browser.version
            try:
                for width, theme in MATRIX:
                    if args.width and width != args.width:
                        continue
                    await scenario(browser, f'http://127.0.0.1:{server.server_port}/', output, width, theme, args.baseline, reports)
                if not args.baseline and not args.width:
                    await edge_scenarios(browser, f'http://127.0.0.1:{server.server_port}/', output, reports)
            finally:
                await browser.close()
        assert not changed_sources(manifest), 'Source changed during QA; rebuild the fixture'
        print(json.dumps({'scenarios': len(reports), 'checks': sum(len(row['checks']) for row in reports), 'status': 'passed', 'output': str(output)}))
    finally:
        server.shutdown()
        (output / 'report.json').write_text(json.dumps(redact_report({
            'sourceDigest': manifest['sourceDigest'],
            'scope': manifest['scope'],
            'runtime': runtime,
            'scenarios': reports,
        }), ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    asyncio.run(main())
