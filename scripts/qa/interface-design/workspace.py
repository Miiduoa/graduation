"""Exercise the real application shell and service search using browser input.

The fixture supplies synthetic identity and school data; AppFrame, AppHeader,
service links, focus behavior and styles are the actual product components.
"""

import asyncio
import re
import functools
import http.server
import json
import os
import threading
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.async_api import async_playwright, expect


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')


OUTPUT = Path(__file__).resolve().parents[3] / 'artifacts' / 'interface-design'
SCENARIOS = [
    {'name': 'workspace-desktop', 'width': 1440, 'height': 1000, 'theme': 'light'},
    {'name': 'workspace-tablet', 'width': 1024, 'height': 900, 'theme': 'light'},
    {'name': 'workspace-mobile-dark', 'width': 390, 'height': 844, 'theme': 'dark'},
    {'name': 'workspace-compact', 'width': 320, 'height': 740, 'theme': 'light'},
    {'name': 'workspace-desktop-large', 'width': 1440, 'height': 1000,
     'theme': 'dark', 'text': '200', 'font': 'large', 'motion': 'reduce'},
    {'name': 'workspace-compact-large', 'width': 320, 'height': 740,
     'theme': 'dark', 'text': '200', 'font': 'large', 'motion': 'reduce'},
    {'name': 'workspace-short-large', 'width': 1440, 'height': 480,
     'theme': 'dark', 'text': '200', 'font': 'large', 'motion': 'reduce'},
    {'name': 'workspace-guest', 'width': 390, 'height': 844, 'theme': 'light', 'role': 'guest'},
]


async def check_workspace_navigation(page, config, report, capture):
    """A reusable focused check for the existing interface scenario runner."""
    await page.evaluate('''async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }''')
    shell = page.locator('[data-workspace-shell="true"]')
    await expect(shell).to_have_count(1)
    header = shell.locator(':scope > header[data-campus-navigation="true"]')
    trigger = header.locator('summary[aria-label="搜尋服務、搜尋與所有服務"]')
    assistant = header.get_by_role('button', name='問 nuni', exact=True)
    await expect(trigger).to_have_count(1)
    await expect(assistant).to_have_count(1)
    await expect(trigger).to_be_visible()
    await expect(assistant).to_be_visible()
    await expect(header.get_by_role("link", name=link_name('搜尋服務與語音輸入'))).to_have_count(0)
    # The standalone header keeps one assistant opener. Its scoped full-page
    # fallback belongs inside that disclosure, so it does not duplicate the
    # persistent workspace or compete with the main navigation.
    await expect(header.locator('nav[aria-label="工作工具"] > a[href^="/ai-assistant"]')).to_have_count(0)
    report['checks'].append('One services search and one assistant opener remain, without a duplicate sidebar destination')
    if config.get('role') == 'guest':
        # Exercise the public disclosure without asking the layout fixture to
        # impersonate authenticated assistant data. That engine has its own
        # integration suite with explicit request/response boundaries.
        await assistant.click()
        panel = page.get_by_role('dialog', name='問 nuni', exact=True)
        await expect(panel).to_be_visible()
        fallback = panel.get_by_role("link", name=link_name('展開對話'))
        await expect(fallback).to_have_count(1)
        fallback_scope = parse_qs(urlsplit(await fallback.get_attribute('href')).query)
        assert fallback_scope.get('campus') == ['pu'], fallback_scope
        await panel.get_by_role('button', name='關閉 nuni', exact=True).click()
        await expect(panel).not_to_be_visible()
        await expect(assistant).to_be_focused()
        report['checks'].append('The standalone disclosure retains its campus-scoped full-page fallback and restores focus')

    geometry = await shell.evaluate('''shell => {
      const rect = node => {
        const r = node.getBoundingClientRect();
        return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height};
      };
      const header = shell.querySelector(':scope > header');
      const nav = header.querySelector('nav[aria-label="主要導覽"]');
      const trigger = header.querySelector('summary[aria-label="搜尋服務、搜尋與所有服務"]');
      const assistant = header.querySelector('button[aria-label="問 nuni"]');
      return {
        viewport:{width:innerWidth,height:innerHeight}, documentWidth:document.documentElement.scrollWidth,
        header:rect(header), nav:rect(nav), rail:rect(nav.parentElement),
        main:rect(shell.querySelector(':scope > main')),
        navPosition:getComputedStyle(nav).position, railPosition:getComputedStyle(nav.parentElement).position,
        search:rect(trigger), assistant:rect(assistant),
        links:[...nav.querySelectorAll(':scope > a')].map(link=>({name:link.textContent, ...rect(link)})),
      };
    }''')
    report['workspaceGeometry'] = geometry
    assert geometry['documentWidth'] <= config['width'] + 1, geometry
    for control in ('search', 'assistant'):
        box = geometry[control]
        assert box['left'] >= -1 and box['right'] <= config['width'] + 1, (control, geometry)
        assert box['width'] >= 43.5 and box['height'] >= 43.5, (control, geometry)
    if config['width'] >= 1140:
        assert geometry['railPosition'] == 'fixed', geometry
        assert geometry['rail']['left'] >= -1, geometry
        assert geometry['main']['left'] >= geometry['rail']['right'] - 1, geometry
        assert geometry['header']['left'] >= geometry['rail']['right'] - 1, geometry
        assert geometry['rail']['bottom'] <= config['height'] + 1, geometry
        for link in geometry['links']:
            assert link['left'] >= geometry['rail']['left'] - 1, (link, geometry)
            assert link['right'] <= geometry['rail']['right'] + 1, (link, geometry)
        report['checks'].append('Desktop rail stays inside the viewport and does not cover header or page content')
    elif config['width'] > 760:
        assert geometry['navPosition'] != 'fixed', geometry
        report['checks'].append('Intermediate width retains the normal header navigation without a desktop rail')
    else:
        assert geometry['navPosition'] == 'fixed', geometry
        assert geometry['nav']['bottom'] <= config['height'] + 1, geometry
        report['checks'].append('Mobile navigation and both header controls fit the viewport with usable target sizes')
    await capture('shell')

    if config['width'] >= 1140:
        # The rail is the scroller; all destinations must remain reachable in a
        # short window instead of hiding the lower tools or clipping focus.
        rail_links = header.locator('nav[aria-label="主要導覽"] > a, nav[aria-label="工作工具"] > a')
        await rail_links.first.focus()
        for index in range(await rail_links.count()):
            link = rail_links.nth(index)
            await expect(link).to_be_focused()
            bounds = await link.bounding_box()
            rail = geometry['rail']
            assert bounds['y'] >= rail['top'] - 1, (index, bounds, rail)
            assert bounds['y'] + bounds['height'] <= rail['bottom'] + 1, (index, bounds, rail)
            if index + 1 < await rail_links.count():
                await link.press('Tab')
        report['checks'].append('Native Tab reaches every rail destination, including lower tools in a short window with large text')

    menu = trigger.locator('..')
    search = menu.get_by_role('searchbox', name='搜尋服務', exact=True)
    await page.locator('main').first.focus()
    await page.keyboard.press('Control+k')
    await expect(search).to_be_focused()
    await expect(menu).to_have_attribute('open', '')
    await search.press('Escape')
    await expect(trigger).to_be_focused()
    await expect(menu).not_to_have_attribute('open', '')
    await page.locator('main').first.focus()
    await page.keyboard.press('Meta+k')
    await expect(search).to_be_focused()
    await expect(menu).to_have_attribute('open', '')
    report['checks'].append('Control+K and Meta+K focus service search; Escape closes it and restores the opener')

    hidden_children = menu.locator('details:not([open]) [data-service-link]')
    assert await hidden_children.count() > 0, 'This case must contain collapsed related services'
    # Playwright determines visibility from browser layout. Do not repeat the
    # application's ancestor-filter implementation to manufacture the oracle.
    visible_links = menu.locator('[data-service-link]:visible')
    count = await visible_links.count()
    assert count > 1
    await search.press('ArrowDown')
    await expect(visible_links.nth(0)).to_be_focused()
    visited = []
    for index in range(count):
        link = visible_links.nth(index)
        await expect(link).to_be_visible()
        await expect(link).to_be_focused()
        visited.append(await link.get_attribute('href'))
        if index + 1 < count:
            await link.press('ArrowDown')
    await visible_links.nth(count - 1).press('Home')
    await expect(visible_links.nth(0)).to_be_focused()
    await visible_links.nth(0).press('End')
    await expect(visible_links.nth(count - 1)).to_be_focused()
    await visible_links.nth(count - 1).press('ArrowUp')
    await expect(visible_links.nth(count - 2)).to_be_focused()
    await visible_links.nth(count - 2).press('Home')
    await visible_links.nth(0).press('ArrowUp')
    await expect(search).to_be_focused()
    report['workspaceKeyboardDestinations'] = visited
    report['checks'].append('Arrow keys traverse visible service links, skip collapsed children, and return to search; Home/End reach the endpoints')

    await search.fill('圖書館')
    library = menu.get_by_role("link", name=link_name('圖書館'))
    await expect(library).to_be_visible()
    target = await library.get_attribute('href')
    params = parse_qs(urlsplit(target).query)
    assert params.get('schoolId') == ['pu'] and params.get('campus') == ['pu'], target
    await search.press('ArrowDown')
    await expect(library).to_be_focused()
    await capture('service-search')
    await library.press('Escape')
    await expect(trigger).to_be_focused()
    await expect(menu).not_to_have_attribute('open', '')
    await trigger.click()
    await expect(search).to_be_focused()
    await expect(search).to_have_value('')
    await search.fill('圖書館')
    destination_url = await library.evaluate('link => link.href')
    await library.click()
    await expect(page).to_have_url(destination_url)
    destination = parse_qs(urlsplit(page.url).query)
    assert destination.get('schoolId') == ['pu'] and destination.get('campus') == ['pu'], page.url
    report['checks'].append('Opening the library from search preserves the selected school in the actual navigation URL')
    # Leave the reusable scenario at its original page for the other interface
    # checks. This is the fixture's real router control, not a DOM state patch.
    await page.get_by_role('button', name='返回今天', exact=True).click()
    await expect(page.get_by_role('heading', name='今天', exact=True)).to_be_visible()
    if await menu.get_attribute('open') is not None:
        await menu.get_by_role('searchbox', name='搜尋服務', exact=True).press('Escape')


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if not Path(self.path.split('?', 1)[0]).suffix:
            self.path = '/index.html'
        super().do_GET()



def pending_workspace_reports():
    return [{**config, 'status': 'pending', 'checks': [], 'screenshots': []}
            for config in SCENARIOS]


def block_pending_workspace_reports(reports, failure):
    for report in reports:
        if report['status'] == 'pending':
            report.update({'status': 'blocked', 'phase': 'browser-startup', 'error': repr(failure)})


def write_workspace_reports(reports):
    (OUTPUT / 'workspace-checks.json').write_text(
        json.dumps(reports, ensure_ascii=False, indent=2), encoding='utf-8',
    )


def assert_workspace_passed(reports):
    assert len(reports) == len(SCENARIOS) and all(row['status'] == 'passed' for row in reports), (
        'Workspace browser checks did not all pass; see workspace-checks.json'
    )


async def run_workspace_scenarios(browser, origin, reports):
    """Reuse the existing headless browser; each viewport gets an isolated context."""
    for config, report in zip(SCENARIOS, reports):
        report['browserVersion'] = browser.version
        context = None
        page = None
        errors = []
        external = []

        async def route(request):
            if request.request.url.startswith(origin + '/'):
                await request.continue_()
            else:
                external.append(request.request.url)
                await request.abort()

        async def capture(label):
            filename = f"{config['name']}-{label}.png"
            await page.screenshot(path=str(OUTPUT / filename), animations='disabled')
            report['screenshots'].append(filename)

        try:
            context = await browser.new_context(
                viewport={'width': config['width'], 'height': config['height']},
                color_scheme=config['theme'], reduced_motion='reduce',
            )
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.route('**/*', route)
            query = {key: value for key, value in config.items()
                     if key in ('theme', 'text', 'font', 'motion')}
            query['role'] = config.get('role', 'student')
            await page.goto(origin + '/?' + urlencode(query))
            await expect(page.get_by_role('heading', name='今天', exact=True)).to_be_visible()
            await check_workspace_navigation(page, config, report, capture)
            ledger = await page.evaluate('window.__interfaceQA.snapshot()')
            report['ledger'] = ledger
            assert not ledger['requests'] and ledger['logouts'] == 0, ledger
            assert not errors, errors
            assert not external, external
            report['status'] = 'passed'
        except Exception as error:
            report.update({'status': 'failed', 'error': repr(error)})
            if page:
                try:
                    await capture('failure')
                except Exception as capture_error:
                    report['captureError'] = repr(capture_error)
        finally:
            report.update({'pageErrors': errors, 'externalRequests': external})
            if context:
                try:
                    await context.close()
                except Exception as cleanup_error:
                    report['status'] = 'failed'
                    report.setdefault('error', repr(cleanup_error))
                    report['cleanupError'] = repr(cleanup_error)


async def main():
    reports = pending_workspace_reports()
    server = None
    try:
        server = http.server.ThreadingHTTPServer(
            ('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT)),
        )
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{server.server_port}'
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'))
            try:
                await run_workspace_scenarios(browser, origin, reports)
            finally:
                await browser.close()
    except Exception as error:
        block_pending_workspace_reports(reports, error)
        # A cleanup exception after assertions still prevents a green result.
        if all(report['status'] == 'passed' for report in reports):
            reports[0].update({'status': 'failed', 'error': repr(error), 'phase': 'browser-cleanup'})
    finally:
        if server:
            server.shutdown()
        write_workspace_reports(reports)
    assert_workspace_passed(reports)
    print(json.dumps({'scenarios': len(reports), 'checks': sum(len(row['checks']) for row in reports)}))


if __name__ == '__main__':
    asyncio.run(main())
