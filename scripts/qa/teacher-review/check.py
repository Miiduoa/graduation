"""Real components/API parsers with synthetic private data; never contacts production."""
import asyncio
import functools
import http.server
import json
import os
import threading
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / 'artifacts' / 'teacher-review'
COURSE = 'cw_11111111-1111-4111-8111-111111111111'
ASSIGNMENT = 'cwa_11111111-1111-4111-8111-111111111111'
QUIZ = 'cwq_11111111-1111-4111-8111-111111111111'
STUDENT = 'pa_22222222-2222-4222-8222-222222222222'
PEER = 'pa_33333333-3333-4333-8333-333333333333'
WORKSPACE = {'id': COURSE, 'title': '資料庫系統與跨領域服務設計', 'state': 'active', 'memberRole': 'owner-teacher'}
ACTIVITY = {'workspaceId': COURSE, 'state': 'open', 'createdAt': '2026-12-01T00:00:00Z',
            'closedAt': None, 'dueAt': '2026-12-15T15:59:00Z', 'unitId': None, 'unitTitle': None}
RECEIPT = {'platformAccountId': STUDENT, 'displayName': '林同學', 'state': 'submitted',
           'submittedAt': '2026-12-11T08:00:00Z', 'teacherFeedback': None, 'reviewedAt': None}

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args): pass
    def do_GET(self):
        pathname = urlparse(self.path).path
        if pathname.startswith('/design/'):
            content = (ROOT / 'apps/web/public' / pathname.lstrip('/')).read_bytes()
            self.send_response(200); self.send_header('Content-Type', 'image/svg+xml'); self.end_headers(); self.wfile.write(content)
            return
        if pathname.startswith('/classroom'):
            self.path = '/index.html'
        super().do_GET()

async def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    reports = []
    try:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH', '/usr/bin/chromium'))
            for width, theme, text in [(1280, 'light', 100), (320, 'light', 100), (320, 'dark', 100), (640, 'light', 200)]:
                page = await browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce')
                failures, writes, external = [], [], []
                page.on('pageerror', lambda error: failures.append(str(error)))
                async def api(route):
                    request = route.request
                    pathname = urlparse(request.url).path
                    if not request.url.startswith(origin):
                        external.append(request.url); await route.abort(); return
                    if not pathname.startswith('/fixture-api/'):
                        await route.continue_(); return
                    if request.method != 'GET':
                        writes.append(pathname); await route.fulfill(status=405, json={'error': 'NO_WRITES'}); return
                    path = pathname.removeprefix('/fixture-api/')
                    replies = {
                        'class-workspaces': {'workspaces': [WORKSPACE]},
                        f'class-workspaces/{COURSE}': WORKSPACE,
                        f'class-workspaces/{COURSE}/assignments': {'assignments': [{**ACTIVITY, 'id': ASSIGNMENT, 'title': '校園資料庫期末專題', 'instructions': '請說明資料表關聯。', 'submissionCount': 2, 'mySubmission': None}]},
                        f'class-workspaces/{COURSE}/quizzes': {'quizzes': [{**ACTIVITY, 'id': QUIZ, 'title': '資料表關聯測驗', 'prompt': '說明關聯', 'responseCount': 1, 'myResponse': None}]},
                        f'class-workspaces/{COURSE}/assignments/{ASSIGNMENT}/submissions': {'submissions': [{**RECEIPT, 'assignmentId': ASSIGNMENT, 'body': '我的資料表與關聯'}, {**RECEIPT, 'platformAccountId': PEER, 'displayName': '陳同學', 'teacherFeedback': '請再補充', 'reviewedAt': '2026-12-10T08:00:00Z', 'assignmentId': ASSIGNMENT, 'body': '補充後的資料表'}]},
                        f'class-workspaces/{COURSE}/quizzes/{QUIZ}/responses': {'responses': [{**RECEIPT, 'quizId': QUIZ, 'answer': '一對多關聯', 'teacherFeedback': '已確認', 'reviewedAt': '2026-12-12T08:00:00Z'}]},
                    }
                    await route.fulfill(status=200 if path in replies else 404, json=replies.get(path, {'error': 'UNEXPECTED_PATH'}))
                await page.route('**/*', api)
                await page.goto(f'{origin}/classroom/review?campus=pu&theme={theme}&text={text}')
                await expect(page.get_by_role('button', name='更新工作台', exact=True)).to_be_enabled()
                target = page.get_by_role('link', name='資料庫系統與跨領域服務設計 · 校園資料庫期末專題 · 林同學', exact=True)
                await expect(target).to_be_visible()
                measurements = await page.evaluate('''() => ({width:innerWidth,scroll:document.documentElement.scrollWidth,
                  tooSmall:[...document.querySelectorAll('button,a,input,select')].filter(node=>node.getClientRects().length&&node.getBoundingClientRect().height<43.5).map(node=>node.textContent)})''')
                assert measurements['scroll'] <= width + 1, measurements
                assert not measurements['tooSmall'], measurements
                await page.screenshot(path=str(OUTPUT / f'{width}-{theme}-{text}-queue.png'), full_page=True, animations='disabled')
                await target.focus()
                await page.keyboard.press('Enter')
                await expect(page.get_by_label('給林同學的回饋')).to_be_focused()
                assert f'review={STUDENT}' in page.url and f'#assignment-{ASSIGNMENT}' in page.url
                await page.go_back()
                await expect(page.get_by_role('heading', name='批閱工作台', exact=True)).to_be_visible()
                await page.get_by_role('button', name='已回饋', exact=True).click()
                reviewed = page.get_by_role('link', name='資料庫系統與跨領域服務設計 · 資料表關聯測驗 · 林同學', exact=True)
                await reviewed.click()
                await expect(page.get_by_label('給 林同學 的回饋')).to_be_focused()
                assert f'review={STUDENT}' in page.url and f'#quiz-{QUIZ}' in page.url
                assert not failures and not writes and not external, (failures, writes, external)
                reports.append({'width': width, 'theme': theme, 'textPercent': text, 'status': 'passed',
                    'checks': ['no horizontal overflow', '44px controls', 'keyboard opens exact assignment recipient', 'browser Back restores workbench', 'reviewed quiz opens exact recipient', 'no writes or external requests']})
                await page.close()
            await browser.close()
        (OUTPUT / 'report.json').write_text(json.dumps({'status': 'passed', 'scenarios': reports}, ensure_ascii=False, indent=2))
        print(json.dumps({'scenarios': len(reports), 'checks': sum(len(report['checks']) for report in reports)}, ensure_ascii=False))
    finally:
        server.shutdown()

if __name__ == '__main__': asyncio.run(main())
