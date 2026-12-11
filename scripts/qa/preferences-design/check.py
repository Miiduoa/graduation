"""Run the isolated RN-web preference preview; the server shares this process."""

import functools
import http.server
import json
import os
from pathlib import Path
import threading

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / 'artifacts' / 'preferences-design'


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def main():
    if not (OUTPUT / 'preview.js').is_file():
        raise SystemExit('Build first: node scripts/qa/preferences-design/build.mjs')
    server = http.server.ThreadingHTTPServer(
        ('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_port}'
    checks = []
    try:
        with sync_playwright() as playwright:
            launch_options = {'headless': True, 'args': ['--no-sandbox']}
            if chrome_path := os.environ.get('CHROME_PATH'):
                launch_options['executable_path'] = chrome_path
            browser = playwright.chromium.launch(**launch_options)
            for width in (390, 320):
                context = browser.new_context(
                    viewport={'width': width, 'height': 844},
                    reduced_motion='reduce', color_scheme='light',
                    service_workers='block',
                )
                blocked_requests = []

                def isolate(route):
                    if route.request.url.startswith(base + '/') and route.request.method == 'GET':
                        route.continue_()
                    else:
                        blocked_requests.append(route.request.url)
                        route.abort()

                context.route('**/*', isolate)
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error, errors=errors: errors.append(str(error)))
                page.goto(base + '/')
                expect(page.get_by_role('radio', name='系統', exact=True)).to_be_checked()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow'
                for control in page.get_by_role('radio').all():
                    rect = control.bounding_box()
                    assert rect and rect['height'] >= 48 and rect['width'] >= 44
                    assert rect['x'] >= 0 and rect['x'] + rect['width'] <= width + 1
                page.screenshot(path=str(OUTPUT / f'preferences-{width}-light.png'), full_page=True)

                page.get_by_role('radio', name='深色', exact=True).click()
                page.get_by_role('radio', name='湖水藍', exact=True).click()
                page.get_by_role('radio', name='English', exact=True).click()
                expect(page.get_by_text('Appearance and language', exact=True)).to_be_visible()
                for label in ('Dark', 'Lake', 'English'):
                    expect(page.get_by_role('radio', name=label, exact=True)).to_be_checked()
                page.reload()
                for label in ('Dark', 'Lake', 'English'):
                    expect(page.get_by_role('radio', name=label, exact=True)).to_be_checked()
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow after language change'
                page.screenshot(path=str(OUTPUT / f'preferences-{width}-dark.png'), full_page=True)

                page.get_by_text('More languages', exact=True).click()
                expect(page.get_by_role('radio')).to_have_count(5)
                assert not errors, errors
                assert not blocked_requests, blocked_requests
                checks.append({
                    'width': width,
                    'checks': 'layout, 48px touch targets, light/dark, accent, English, persisted reload, 5 retained languages',
                    'pageErrors': errors,
                    'blockedRequests': blocked_requests,
                })
                context.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    (OUTPUT / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2))
    print(json.dumps(checks, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
