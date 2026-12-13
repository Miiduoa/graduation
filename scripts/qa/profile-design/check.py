"""Isolated browser checks for the real profile UI; no production network."""

import re
import asyncio
import functools
import http.server
import json
import os
import threading
from pathlib import Path
from urllib.parse import urlencode, urlparse
from xml.etree import ElementTree

from playwright.async_api import async_playwright, expect


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / 'artifacts/profile-design'
SCENARIOS = [
    {'name': 'desktop', 'width': 1440, 'height': 1000},
    {'name': 'phone', 'width': 390, 'height': 844},
    {'name': 'compact-dark', 'width': 320, 'height': 740, 'theme': 'dark'},
    {'name': 'large-text', 'width': 320, 'height': 740, 'text': '200', 'motion': 'reduce'},
    {'name': 'guest', 'width': 390, 'height': 844, 'role': 'guest'},
    {'name': 'platform', 'width': 390, 'height': 844, 'role': 'platform'},
    {'name': 'loading', 'width': 320, 'height': 740, 'profileState': 'loading'},
    {'name': 'empty', 'width': 390, 'height': 844, 'profileState': 'empty'},
    {'name': 'profile-error', 'width': 320, 'height': 740, 'profileState': 'profile-error'},
    {'name': 'identity-error', 'width': 320, 'height': 740, 'profileState': 'identity-error'},
    {'name': 'long-name', 'width': 320, 'height': 740, 'text': '200', 'profileState': 'long-name'},
]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def run_scenario(browser, base, scenario):
    context = await browser.new_context(
        viewport={'width': scenario['width'], 'height': scenario['height']},
        service_workers='block',
    )
    blocked = []

    async def isolate(route):
        if route.request.url.startswith(base + '/') and route.request.method == 'GET':
            await route.continue_()
        else:
            blocked.append(route.request.url)
            await route.abort()

    await context.route('**/*', isolate)
    page = await context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    params = {'path': '/profile', 'schoolId': 'pu', 'campus': 'pu'}
    params.update({key: value for key, value in scenario.items() if key not in ['name', 'width', 'height']})
    checks = []
    try:
        await page.goto(base + '/index.html?' + urlencode(params))
        await expect(page.get_by_role('heading', name='我的', exact=True)).to_be_visible()
        await expect(page.get_by_role('heading', name='連結', exact=True)).to_be_visible()
        await expect(page.get_by_role('heading', name='偏好與權限', exact=True)).to_be_visible()
        checks.append('real profile sections render')

        state = scenario.get('profileState', 'ready')
        if state == 'profile-error':
            await expect(page.get_by_role('heading', name='暫時無法讀取個人資料')).to_be_visible()
        elif state == 'identity-error':
            await expect(page.get_by_role('heading', name='暫時無法確認 TronClass 帳號')).to_be_visible()
            await expect(page.locator('#profile-personal')).not_to_contain_text('TEST-0001')
        elif state == 'empty':
            await expect(page.get_by_text('尚未填寫個人資料', exact=True)).to_be_visible()
        elif state == 'loading':
            await expect(page.locator('#profile-personal')).to_contain_text('正在確認帳號')
        elif scenario.get('role') == 'guest':
            await expect(page.get_by_role("link", name=link_name('登入帳號'))).to_be_visible()
            await expect(page.get_by_role("link", name=link_name('記憶'))).to_have_count(0)
        elif scenario.get('role') != 'platform':
            await expect(page.locator('#profile-personal')).to_contain_text('資訊管理學系')
        checks.append('identity/loading/error/empty boundary matches fixture state')

        geometry = await page.evaluate('''() => ({
          viewport: innerWidth,
          document: document.documentElement.scrollWidth,
          main: document.querySelector('main').getBoundingClientRect().width,
          links: [...document.querySelectorAll('main a')].filter(el =>
            el.querySelector('[style*="--profile-icon"]')).map(el => ({
              text: el.innerText.trim(), width: el.getBoundingClientRect().width,
              height: el.getBoundingClientRect().height,
              icons: [...el.querySelectorAll('span[aria-hidden="true"]')].map(icon => ({
                width: icon.getBoundingClientRect().width, height: icon.getBoundingClientRect().height,
                mask: getComputedStyle(icon).maskImage,
              })),
            })),
          images: [...document.images].filter(el => el.getClientRects().length).map(el => ({
            src: el.getAttribute('src'), loaded: el.complete && el.naturalWidth > 0,
            width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height,
          })),
        })''')
        assert geometry['document'] <= geometry['viewport'] + 1, geometry
        assert all(link['height'] >= 44 and link['width'] > 0 for link in geometry['links']), geometry
        assert all(image['loaded'] for image in geometry['images']), geometry
        assets = {}
        for link in geometry['links']:
            for icon in link['icons']:
                assert icon['width'] == 24 and icon['height'] == 24, icon
                asset_url = icon['mask'].removeprefix('url("').removesuffix('")')
                asset = OUTPUT / urlparse(asset_url).path.lstrip('/')
                assert asset.is_file() and asset.stat().st_size > 0, asset
                root = ElementTree.parse(asset).getroot()
                assets[str(asset.relative_to(OUTPUT))] = {
                    'sourceWidth': root.get('width'), 'sourceHeight': root.get('height'),
                    'renderedWidth': icon['width'], 'renderedHeight': icon['height'],
                }
        checks.append('no horizontal overflow; rows >=44px; local SVGs and rendered slots verified')

        if scenario['name'] in ['desktop', 'phone', 'large-text']:
            disclosure = page.locator('#profile-personal details')
            await expect(disclosure).not_to_have_attribute('open', '')
            await disclosure.locator('summary').press('Enter')
            await expect(disclosure).to_have_attribute('open', '')
            await expect(page.get_by_text('TEST-0001', exact=True)).to_be_visible()
            await disclosure.locator('summary').press('Enter')
            checks.append('personal details remain accessible by keyboard')

        if scenario['name'] in ['desktop', 'phone']:
            for label, path, section, fragment in [
                ('宿舍服務', '/dormitory', None, ''),
                ('記憶', '/settings', 'assistant', '#agent-memory-settings'),
                ('持續留意', '/settings', 'assistant', '#agent-perception-settings'),
            ]:
                link = page.get_by_role("link", name=link_name(label))
                href = await link.get_attribute('href')
                parsed = urlparse(href)
                assert parsed.path == path and ('#' + parsed.fragment if parsed.fragment else '') == fragment, href
                assert (ROOT / 'apps/web/src/app' / path.lstrip('/') / 'page.tsx').is_file(), path
                assert 'schoolId=pu' in parsed.query and 'campus=pu' in parsed.query, href
                if section:
                    assert 'section=' + section in parsed.query, href
            memory = page.get_by_role("link", name=link_name('記憶'))
            await memory.click()
            await expect(page.get_by_role('heading', name='已開啟目的地')).to_be_visible()
            assert '#agent-memory-settings' in page.url, page.url
            await page.get_by_role('link', name='返回我的').click()
            await expect(page.get_by_role('heading', name='我的', exact=True)).to_be_visible()
            checks.append('service URLs preserve school context and memory hash; local navigation returns')

        assert not errors, errors
        assert not blocked, blocked
        await page.screenshot(path=str(OUTPUT / (scenario['name'] + '.png')), full_page=True)
        if scenario['name'] in ['desktop', 'phone', 'compact-dark']:
            await page.evaluate('window.scrollTo(0, 0)')
            await page.screenshot(path=str(OUTPUT / (scenario['name'] + '-viewport.png')))
        return {**scenario, 'passed': True, 'checks': checks, 'geometry': geometry, 'assets': assets,
                'pageErrors': errors, 'blockedRequests': blocked}
    finally:
        await context.close()


async def main():
    server = http.server.ThreadingHTTPServer(
        ('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT)),
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = 'http://127.0.0.1:' + str(server.server_port)
    reports = []
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), headless=True)
            try:
                for scenario in SCENARIOS:
                    report = await run_scenario(browser, base, scenario)
                    reports.append(report)
                    print(scenario['name'] + ': passed', flush=True)
            finally:
                await browser.close()
    finally:
        server.shutdown()
        (OUTPUT / 'validation.json').write_text(json.dumps({
            'synthetic': True, 'scenarios': reports,
            'scope': 'Isolated actual profile UI. Destination receipts verify URL continuity only. No production or native-device validation.',
        }, ensure_ascii=False, indent=2))
    print(str(len(reports)) + ' isolated profile scenarios passed.')


if __name__ == '__main__':
    asyncio.run(main())
