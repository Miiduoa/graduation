"""Exercise the actual mobile components through a local, isolated RN-web build."""
import functools
import http.server
import json
import os
from pathlib import Path
import re
import threading

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / 'artifacts' / 'native-account-design'


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def no_overflow(page, width):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow'
    for target in page.get_by_role('button').all() + page.get_by_role('radio').all() + page.get_by_role('switch').all():
        rect = target.bounding_box()
        assert rect and rect['height'] >= 44 and rect['width'] >= 44, f'small target: {target.get_attribute("aria-label")}: {rect}'
        assert rect['x'] >= -1 and rect['x'] + rect['width'] <= width + 1, f'clipped target: {rect}'


def main():
    if not (OUTPUT / 'preview.js').is_file():
        raise SystemExit('Build first: node scripts/qa/native-account-design/build.mjs')
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_port}'
    checks = []
    try:
        with sync_playwright() as playwright:
            options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage']}
            if chrome := os.environ.get('CHROME_PATH'):
                options['executable_path'] = chrome
            browser = playwright.chromium.launch(**options)
            for width, theme in [(390, 'light'), (320, 'dark')]:
                for screen in ['me', 'permissions', 'awareness', 'device']:
                    context = browser.new_context(viewport={'width': width, 'height': 844}, reduced_motion='reduce', service_workers='block')
                    blocked, errors = [], []

                    def isolate(route):
                        if route.request.url.startswith(base + '/') and route.request.method == 'GET':
                            route.continue_()
                        else:
                            blocked.append(route.request.url)
                            route.abort()

                    context.route('**/*', isolate)
                    page = context.new_page()
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    page.goto(f'{base}/?page={screen}&theme={theme}')
                    title = {'me': '我的', 'permissions': '助理權限', 'awareness': '持續留意', 'device': '留意與通知設定'}[screen]
                    expect(page.get_by_role('heading', name=title, exact=True)).to_be_visible()

                    if screen == 'me':
                        page.wait_for_function('document.querySelectorAll("svg").length >= 30')
                        for svg in page.locator('svg').all():
                            rect = svg.bounding_box()
                            assert rect and rect['width'] == 24 and rect['height'] == 24
                        page.get_by_role('button', name='好友與邀約', exact=True).click()
                        page.get_by_role('button', name='助理權限', exact=True).click()
                        events = page.evaluate('globalThis.__nativeAccountPreview.events')
                        assert {'navigate': ['我的', '訊息', 'FriendsManage']} in events
                        assert {'navigate': ['AssistantPermissions']} in events
                        # Scroll back to the identity card for its screenshot.
                        page.get_by_role('heading', name='我的', exact=True).scroll_into_view_if_needed()
                    elif screen == 'permissions':
                        expect(page.get_by_role('switch')).to_have_count(15)
                        expect(page.get_by_role('switch', name='預約座位', exact=True)).to_be_enabled()
                    elif screen == 'awareness':
                        expect(page.get_by_label('助理提醒時區', exact=True)).to_have_value('Asia/Taipei')
                        page.get_by_label('助理提醒時區', exact=True).fill('Not/A_Time_Zone')
                        page.get_by_role('button', name='儲存助理設定', exact=True).click()
                        expect(page.get_by_role('alert')).to_contain_text('請核對時區')
                        assert page.evaluate('globalThis.__nativeAccountPreview.events.length') == 0
                        page.get_by_label('助理提醒時區', exact=True).fill('Asia/Tokyo')
                        page.get_by_role('radio', name='每天早上整理', exact=True).click()
                        expect(page.get_by_role('radio', name='每天早上整理', exact=True)).to_be_checked()
                        page.get_by_role('button', name='儲存助理設定', exact=True).click()
                        expect(page.get_by_role('alert')).to_contain_text('尚未確認這次變更已完成')
                        expect(page.get_by_text('已儲存。', exact=True)).to_have_count(0)
                        page.get_by_role('heading', name='來源', exact=True).scroll_into_view_if_needed()
                    else:
                        enabled = page.get_by_role('switch', name='持續留意', exact=True)
                        if enabled.get_attribute('aria-checked') != 'true':
                            enabled.click()
                        page.get_by_role('button', name=re.compile('^提前提醒，')).click()
                        page.get_by_role('button', name='30 分鐘', exact=True).click()
                        expect(page.get_by_role('button', name='提前提醒，30 分鐘', exact=True)).to_be_visible()
                        for label in ['提醒內容', '學習與紀錄']:
                            page.get_by_role('button', name=re.compile('^' + label)).click()
                        enabled.scroll_into_view_if_needed()

                    no_overflow(page, width)
                    page.screenshot(path=str(OUTPUT / f'{screen}-{width}-{theme}.png'), full_page=True)
                    assert not errors, errors
                    assert not blocked, blocked
                    checks.append({'page': screen, 'width': width, 'theme': theme, 'checks': 'layout, 44px targets, no external requests, real component interactions', 'pageErrors': errors})
                    context.close()

            # A failed server read and a rejected write must retain their recovery path.
            context = browser.new_context(viewport={'width': 390, 'height': 844})
            blocked, errors = [], []
            context.route('**/*', isolate)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(f'{base}/?page=permissions&scenario=load-error')
            toggle = page.get_by_role('switch', name='預約座位', exact=True)
            expect(toggle).to_be_disabled()
            page.get_by_role('button', name='重新讀取權限', exact=True).first.click()
            expect(toggle).to_be_enabled()
            toggle.click()
            page.get_by_role('button', name='儲存助理權限', exact=True).click()
            expect(page.get_by_role('alert')).to_contain_text('尚未確認設定已儲存')
            expect(toggle).to_be_disabled()
            page.get_by_role('button', name='重新讀取權限', exact=True).first.click()
            expect(toggle).to_be_enabled()
            expect(page.get_by_text('助理權限已儲存。', exact=True)).to_have_count(0)
            assert not errors, errors
            assert not blocked, blocked
            checks.append({'page': 'school-recovery', 'checks': 'read retry, uncertain save lock, readback without fake success'})
            context.close()
            browser.close()
    finally:
        server.shutdown()
        (OUTPUT / 'checks.json').write_text(json.dumps({'synthetic': True, 'checks': checks}, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'passed': len(checks), 'output': str(OUTPUT)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
