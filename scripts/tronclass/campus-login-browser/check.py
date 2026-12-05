"""Actual campus login components against an isolated loopback HTTP fixture.

The production BFF and the school are not contacted. Only the explicitly named
late-transport scenario substitutes fetch settlement; other scenarios use native
fetch, native Web Locks, actual browser storage, and real document navigation.
"""
import asyncio
from contextlib import asynccontextmanager, contextmanager
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import subprocess
import threading
from urllib.parse import urlencode, urlparse

from playwright.async_api import expect

DIRECTORY = Path(__file__).resolve().parent
ROOT = DIRECTORY.parents[2]
EXPECTED_SCENARIOS = 11
ENTRY = '/auth/platform/campus'
START = ENTRY + '/start'
COMPLETE = ENTRY + '/complete'
LOCK = 'nuni-campus-account-login'
FLOW_KEY = 'campus-one.nuni.campus-login.browser-flow'
CONTEXT = 'b' * 43
STATE = 's' * 43
ACCOUNT = 'synthetic-browser-account'
PASSWORD = 'synthetic-browser-password-not-a-real-credential'
PRIVATE_MARKER = 'SYNTHETIC_UPSTREAM_PRIVATE_DETAIL'
UNKNOWN = '目前無法確認這次操作結果。請先重新確認帳號狀態，再決定是否繼續。'
UNSUPPORTED = '目前瀏覽器無法安全協調校園登入，請改用支援的瀏覽器，或使用其他登入方式。'
BUSY_ELSEWHERE = '另一個視窗正在處理校園登入，請等候該操作完成後再試。'
CANCELLED = '已停止等待並清除輸入。伺服器可能已收到請求，請先重新確認帳號狀態。'


class Case:
    def __init__(self, name, *, authenticated=False, hold_start=False,
                 start_status=200, start_reply=None, complete_reply=None):
        self.name = name
        self.authenticated = authenticated
        self.hold_start = hold_start
        self.start_status = start_status
        self.start_reply = start_reply
        self.complete_reply = complete_reply
        self.started = threading.Event()
        self.released = threading.Event()
        self.responded = threading.Event()
        self.events = []
        self.flows = []  # In-memory equality checks only; never serialized.
        self.violations = []
        self.stage = 'setup'
        self.guard = threading.Lock()

    def counts(self):
        with self.guard:
            return {action: sum(item['action'] == action for item in self.events)
                    for action in ('session', 'start', 'complete')}

    def response(self, action):
        if action == 'start':
            if self.start_reply is not None:
                return self.start_status, self.start_reply
            if self.authenticated:
                return 200, dict(linked=True, returnUrl='/classroom/account', lms=dict(status='connected'))
            return 200, dict(next=COMPLETE, mode='sign-in', state=STATE)
        return 200, self.complete_reply if self.complete_reply is not None else dict(
            returnUrl='/classroom', lms=dict(status='connected'))


class FixtureServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, assets):
        super().__init__(('127.0.0.1', 0), FixtureHandler)
        self.assets = Path(assets)
        self.origin = f'http://127.0.0.1:{self.server_port}'
        self.cases = {}


class FixtureHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        # Neither request bodies nor credential-bearing request diagnostics belong in artifacts.
        return

    def respond(self, status, value, content_type='application/json; charset=utf-8'):
        body = value if isinstance(value, bytes) else json.dumps(value).encode()
        try:
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'self'; "
                             "style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; "
                             "font-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # A native fetch cancellation may close its real HTTP connection.

    def case(self):
        cookie = SimpleCookie()
        cookie.load(self.headers.get('Cookie', ''))
        selected = cookie.get('campus-fixture-case')
        return self.server.cases.get(selected.value) if selected else None

    def do_GET(self):
        path = urlparse(self.path).path
        case = self.case()
        if path == '/api/nuni/session' and case:
            with case.guard:
                case.events.append(dict(action='session', method='GET'))
            self.respond(200, dict(authenticated=False) if not case.authenticated else dict(
                authenticated=True, context=CONTEXT, isPlatformOperator=False,
                platformAccountId='pa_00000000-0000-4000-8000-000000000001'))
            return
        static = {'/fixture.js': ('fixture.js', 'text/javascript; charset=utf-8'),
                  '/fixture.css': ('fixture.css', 'text/css; charset=utf-8')}
        if path in (ENTRY, '/classroom', '/classroom/account'):
            filename, content_type = 'index.html', 'text/html; charset=utf-8'
        elif path in static:
            filename, content_type = static[path]
        else:
            if case:
                case.violations.append('unexpected-get-path')
            self.respond(404, dict(error='ISOLATED_FIXTURE_PATH_NOT_FOUND'))
            return
        self.respond(200, (self.server.assets / filename).read_bytes(), content_type)

    def do_POST(self):
        case = self.case()
        action = {START: 'start', COMPLETE: 'complete'}.get(self.path)
        if not case or not action or self.headers.get('Origin') != self.server.origin:
            if case:
                case.violations.append('unexpected-post-or-origin')
            self.respond(403, dict(error='ISOLATED_FIXTURE_REJECTED'))
            return
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 4096:
                raise ValueError('size')
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError('shape')
            context_matches = self.headers.get('X-Campus-Session') == CONTEXT if case.authenticated else (
                self.headers.get('X-Campus-Session') is None)
            if action == 'start':
                valid = set(body) == {'schoolId', 'account', 'password', 'consent', 'mode', 'returnUrl', 'browserFlow'}
                valid = valid and body.get('schoolId') == 'pu' and body.get('consent') is True
                valid = valid and body.get('account') == ACCOUNT and body.get('password') == PASSWORD
                valid = valid and body.get('mode') == ('link-existing' if case.authenticated else 'sign-in')
                valid = valid and isinstance(body.get('browserFlow'), str) and bool(re.fullmatch(r'[A-Za-z0-9_-]{43}', body['browserFlow']))
                valid = valid and body.get('returnUrl') in ('/classroom', '/classroom/account') and context_matches
            else:
                valid = body == {'state': STATE} and not case.authenticated and context_matches
            if not valid:
                raise ValueError('contract')
            with case.guard:
                case.events.append(dict(action=action, method='POST', currentContextMatches=context_matches))
                if action == 'start':
                    case.flows.append(body['browserFlow'])
                first_start = action == 'start' and len(case.flows) == 1
            # No request body or password is retained in the fixture ledger.
            body.clear()
            if action == 'start':
                case.started.set()
                if first_start and case.hold_start and not case.released.wait(timeout=20):
                    case.violations.append('held-response-not-released')
                    self.respond(504, dict(error='ISOLATED_FIXTURE_TIMEOUT'))
                    return
            status, value = case.response(action)
            self.respond(status, value)
            if action == 'start':
                case.responded.set()
        except (ValueError, TypeError, KeyError):
            case.violations.append('invalid-synthetic-request-contract')
            self.respond(400, dict(error='ISOLATED_FIXTURE_INVALID_REQUEST'))


@contextmanager
def serve_fixture(assets):
    server = FixtureServer(assets)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        yield server
    finally:
        for case in server.cases.values():
            case.released.set()
        server.shutdown()
        server.server_close()
        worker.join(timeout=3)


async def wait_event(event):
    assert await asyncio.to_thread(event.wait, 10), 'Synthetic HTTP fixture did not reach its expected phase'


async def fill(page, *, consent=True):
    await page.get_by_label('校園帳號', exact=True).fill(ACCOUNT)
    await page.get_by_label('密碼', exact=True).fill(PASSWORD)
    if consent:
        await page.get_by_role('checkbox').check()


async def submit(page):
    await page.locator('button[type=submit]').click()


async def wait_lock_free(page, *, timeout=10, interval=0.05):
    # Playwright 1.57 tests predicate truthiness before awaiting its result. An
    # async predicate returning false would therefore finish after one Promise.
    # Await the actual browser query on every bounded Python-side iteration.
    async with asyncio.timeout(timeout):
        while True:
            released = await page.evaluate('''async name => {
              const snapshot = await navigator.locks.query();
              return snapshot.held.every(lock => lock.name !== name);
            }''', LOCK)
            if released is True:
                return
            await asyncio.sleep(interval)


def failure_record(case, error):
    message = str(error)
    reason = 'unclassified'
    for marker, category in (
        ('Content Security Policy', 'blocked-script-evaluation'),
        ('unsafe-eval', 'blocked-script-evaluation'),
        ('Cannot read properties of undefined', 'missing-fixture-object'),
        ('Execution context was destroyed', 'document-context-replaced'),
    ):
        if marker in message:
            reason = category
            break
    return dict(scenario=case.name, exceptionType=type(error).__name__,
                counts=case.counts(), stage=case.stage, reason=reason)


async def assert_unknown(page):
    await expect(page.get_by_role('alert')).to_have_text(UNKNOWN)
    await expect(page.get_by_role('button', name='重新確認帳號', exact=True)).to_be_visible()
    await expect(page.locator('form')).to_have_count(0)
    text = await page.locator('body').inner_text()
    assert PASSWORD not in text and PRIVATE_MARKER not in text, 'UI exposed synthetic private response content'
    assert urlparse(page.url).path == ENTRY, 'An uncertain outcome navigated away'


async def capture(page, name, theme, report, output):
    await page.evaluate('document.fonts.ready')
    metrics = await page.evaluate('''() => ({
      width:innerWidth, scrollWidth:document.documentElement.scrollWidth,
      theme:document.documentElement.dataset.theme,
      rootFontSize:parseFloat(getComputedStyle(document.documentElement).fontSize),
      horizontalOverflow:document.documentElement.scrollWidth > innerWidth + 1,
      clippedControls:[...document.querySelectorAll('main input,main button,main a')]
        .filter(e => {const r=e.getBoundingClientRect(); return r.width>0 && (r.left < -1 || r.right > innerWidth+1)})
        .map(e => e.tagName)
    })''')
    assert metrics['theme'] == theme, 'Requested theme was not applied'
    assert not metrics['horizontalOverflow'] and not metrics['clippedControls'], 'Campus login controls overflowed the viewport'
    # Captures occur only with an empty password field or after the form was removed.
    assert await page.locator('input[type=password]').evaluate_all('(els) => els.every(e => !e.value)'), 'Capture requires cleared inputs'
    await page.screenshot(path=str(output / f'{name}.png'), full_page=True)
    report['captures'].append(dict(name=name, kind='component-fixture', **metrics))


# Only this named scenario changes fetch's abort/settlement semantics. The request
# still uses native fetch to loopback; no credential or body is copied into a hook.
LATE_TRANSPORT = '''(() => {
  const nativeFetch = window.fetch.bind(window);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const state = { waiting:false, aborted:false, settled:false, release:() => release() };
  window.__campusLateTransport = state;
  window.fetch = (input, options) => {
    if (new URL(String(input), location.href).pathname !== '/auth/platform/campus/start')
      return nativeFetch(input, options);
    options.signal.addEventListener('abort', () => { state.aborted = true; }, { once:true });
    return nativeFetch(input, { ...options, signal:undefined }).then(async response => {
      state.waiting = true;
      await gate;
      state.settled = true;
      return response;
    });
  };
})();'''


async def run_campus_login_checks(browser, report, output, node):
    """Append eleven named scenarios; raise on a missing case or any failed check."""
    output = Path(output)
    assets = output / 'campus-login-fixture'
    result = await asyncio.to_thread(subprocess.run, [str(node), str(DIRECTORY / 'build.mjs'), str(assets)],
                                    cwd=ROOT, text=True, capture_output=True, timeout=90)
    if result.returncode:
        raise RuntimeError('Campus login fixture build failed: ' + result.stderr[-2000:])
    source = json.loads((assets / 'source-sha256.json').read_text())
    report['campusLoginSource'] = source
    names = []
    first_capture = len(report['captures'])

    with serve_fixture(assets) as server:
        @asynccontextmanager
        async def scenario(name, *, width=1440, theme='light', init=None, **options):
            full_name = 'campus-login-' + name
            case = Case(full_name, **options)
            assert full_name not in server.cases, 'Duplicate campus login scenario'
            server.cases[full_name] = case
            context = await browser.new_context(viewport=dict(width=width, height=900), color_scheme=theme,
                                                reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei',
                                                service_workers='block')
            blocked = []
            errors = []

            async def isolate(route):
                url = urlparse(route.request.url)
                if f'{url.scheme}://{url.netloc}' == server.origin:
                    await route.continue_()
                else:
                    blocked.append(url.hostname or 'non-http')
                    await route.abort()

            await context.route('**/*', isolate)
            async def block_socket(route):
                blocked.append('websocket')
                await route.close()

            await context.route_web_socket('**/*', block_socket)
            await context.add_cookies([
                dict(name='campus-fixture-case', value=full_name, url=server.origin),
                dict(name='campus-fixture-session', value='synthetic-original-session', url=server.origin, httpOnly=True),
            ])
            if init:
                await context.add_init_script(init)
            context.on('page', lambda page: page.on('pageerror', lambda _error: errors.append('browser-page-error')))
            report['activeScenario'] = full_name

            async def open_page(**query):
                case.stage = 'open-page-and-session'
                page = await context.new_page()
                params = dict(theme=theme, **query)
                await page.goto(server.origin + ENTRY + '?' + urlencode(params))
                await expect(page.get_by_role('form')).to_be_visible()
                return page

            try:
                yield case, context, open_page, full_name
                assert not case.violations, f'{full_name}: synthetic HTTP contract violation'
                assert not errors, f'{full_name}: browser page error'
                assert not blocked, f'{full_name}: external network attempt was blocked'
                names.append(full_name)
                report['scenarios'].append(dict(name=full_name, kind='component-fixture',
                    backend='synthetic-loopback-http', transport=('controlled-late-fetch' if init == LATE_TRANSPORT else 'native-fetch'),
                    lifecycle=('synthetic-pagehide-event' if name == 'pagehide-clears-input' else 'browser'),
                    counts=case.counts(), passed=True, externalRequestAttemptsBlocked=blocked))
            except Exception as error:
                # Playwright diagnostics can include an input's actual value. Keep
                # fixed phase/type/count evidence, never the raw exception message.
                report.setdefault('campusLoginFailures', []).append(failure_record(case, error))
                raise AssertionError(f'{full_name}: acceptance failed during {case.stage} ({type(error).__name__})') from None
            finally:
                case.released.set()
                await context.close()
                report.pop('activeScenario', None)

        async with scenario('consent-sign-in-desktop-light', hold_start=True) as (case, _ctx, open_page, name):
            page = await open_page(returnUrl='https://outside.invalid/untrusted')
            case.stage = 'keyboard-focus-and-desktop-capture'
            await page.keyboard.press('Tab')
            await expect(page.get_by_label('校園帳號', exact=True)).to_be_focused()
            assert await page.locator(':focus').evaluate("e => getComputedStyle(e).outlineStyle !== 'none' && parseFloat(getComputedStyle(e).outlineWidth) >= 2"), 'Keyboard focus ring missing'
            await page.keyboard.press('Tab')
            await expect(page.get_by_label('密碼', exact=True)).to_be_focused()
            await page.keyboard.press('Tab')
            await expect(page.get_by_role('checkbox')).to_be_focused()
            await capture(page, name, 'light', report, output)
            case.stage = 'consent-required-before-request'
            await fill(page, consent=False)
            await expect(page.locator('button[type=submit]')).to_be_disabled()
            await page.locator('form').evaluate("form => form.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true }))")
            assert case.counts()['start'] == 0, 'Unconsented input was sent'
            await page.get_by_role('checkbox').check()
            case.stage = 'submitted-input-clearing'
            await submit(page)
            await wait_event(case.started)
            await expect(page.get_by_label('密碼', exact=True)).to_have_value('')
            await expect(page.get_by_role('checkbox')).not_to_be_checked()
            case.released.set()
            case.stage = 'complete-and-safe-navigation'
            await page.wait_for_url(server.origin + '/classroom')
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 1

        async with scenario('link-existing-mobile-dark', authenticated=True, width=390, theme='dark') as (case, context, open_page, name):
            page = await open_page(returnUrl='/classroom/account')
            case.stage = 'linked-session-and-mobile-capture'
            await expect(page.get_by_role('heading', name='將校園帳號連到目前 nuni 帳號', exact=True)).to_be_visible()
            await capture(page, name, 'dark', report, output)
            before = await context.cookies()
            await fill(page)
            case.stage = 'link-preserves-current-session'
            await submit(page)
            await page.wait_for_url(server.origin + '/classroom/account')
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 0
            assert (await context.cookies()) == before, 'Linking changed the synthetic session cookie'
            assert all(item.get('currentContextMatches', True) for item in case.events)

        async with scenario('two-pages-native-lock', hold_start=True, start_status=401,
                            start_reply=dict(error='AUTH_INVALID_CREDENTIALS')) as (case, _ctx, open_page, _name):
            first, second = await open_page(), await open_page()
            case.stage = 'native-lock-first-request'
            await fill(first)
            await submit(first)
            await wait_event(case.started)
            case.stage = 'native-lock-blocks-second-page'
            await fill(second)
            await submit(second)
            await expect(second.get_by_role('alert')).to_have_text(BUSY_ELSEWHERE)
            assert case.counts()['start'] == 1, 'A second page sent credentials while the native lock was held'
            assert await first.evaluate('key => localStorage.getItem(key)', FLOW_KEY) == await second.evaluate('key => localStorage.getItem(key)', FLOW_KEY)
            case.released.set()
            case.stage = 'native-lock-release-and-shared-flow'
            await expect(first.get_by_role('alert')).to_contain_text('無法確認校園帳號')
            await wait_lock_free(first)
            await fill(second)
            await submit(second)
            await expect(second.get_by_role('alert')).to_contain_text('無法確認校園帳號')
            assert case.counts()['start'] == 2 and len(set(case.flows)) == 1

        async with scenario('cancel-native-fetch', hold_start=True) as (case, _ctx, open_page, _name):
            page = await open_page()
            case.stage = 'native-fetch-start'
            await fill(page)
            await submit(page)
            await wait_event(case.started)
            case.stage = 'native-fetch-cancel-and-late-response'
            await page.get_by_role('button', name='取消等待', exact=True).click()
            await expect(page.get_by_role('alert')).to_have_text(CANCELLED)
            await expect(page.locator('form')).to_have_count(0)
            await wait_lock_free(page)
            case.released.set()
            await wait_event(case.responded)
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 0
            assert urlparse(page.url).path == ENTRY

        async with scenario('late-transport-keeps-native-lock', init=LATE_TRANSPORT) as (case, _ctx, open_page, _name):
            first, second = await open_page(), await open_page()
            case.stage = 'controlled-transport-start'
            await fill(first)
            await submit(first)
            # Cache one predicate function in Playwright 1.57. A bare expression
            # would eval again on later animation frames and violate this
            # fixture's strict CSP; do not relax the CSP to accommodate polling.
            await first.wait_for_function('() => window.__campusLateTransport.waiting')
            case.stage = 'cancel-keeps-lock-until-settlement'
            await first.get_by_role('button', name='取消等待', exact=True).click()
            await expect(first.get_by_role('alert')).to_have_text(CANCELLED)
            assert await first.evaluate('window.__campusLateTransport.aborted && !window.__campusLateTransport.settled')
            await fill(second)
            await submit(second)
            await expect(second.get_by_role('alert')).to_have_text(BUSY_ELSEWHERE)
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 0
            await first.evaluate('window.__campusLateTransport.release()')
            case.stage = 'late-settlement-cannot-navigate'
            await wait_lock_free(first)
            assert await first.evaluate('window.__campusLateTransport.settled')
            await expect(first.get_by_role('alert')).to_have_text(CANCELLED)
            assert urlparse(first.url).path == ENTRY and case.counts()['complete'] == 0
            # No second submit occurs automatically after the old transport settles.
            assert case.counts()['start'] == 1

        async with scenario('pagehide-clears-input') as (case, _ctx, open_page, _name):
            page = await open_page()
            case.stage = 'synthetic-pagehide-clears-input'
            await fill(page)
            await page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted:true }))")
            await expect(page.get_by_label('校園帳號', exact=True)).to_have_value('')
            await expect(page.get_by_label('密碼', exact=True)).to_have_value('')
            await expect(page.get_by_role('checkbox')).not_to_be_checked()
            await expect(page.locator('button[type=submit]')).to_be_disabled()
            assert case.counts()['start'] == 0

        for name, init in [
            ('missing-web-locks', "Object.defineProperty(navigator, 'locks', { value:undefined, configurable:true })"),
            ('blocked-local-storage', "Object.defineProperty(window, 'localStorage', { get(){ throw new DOMException('Fixture storage unavailable', 'SecurityError'); }, configurable:true })"),
        ]:
            async with scenario(name, init=init) as (case, _ctx, open_page, _name):
                page = await open_page()
                case.stage = 'unsupported-browser-fails-closed'
                await fill(page)
                await submit(page)
                await expect(page.get_by_role('alert')).to_have_text(UNSUPPORTED)
                await expect(page.locator('form')).to_have_count(0)
                assert case.counts()['start'] == 0 and case.counts()['complete'] == 0

        async with scenario('unknown-error-redaction', start_status=503,
                            start_reply=dict(error='SYNTHETIC_UNKNOWN', message=PRIVATE_MARKER, private=PASSWORD)) as (case, _ctx, open_page, name):
            page = await open_page()
            case.stage = 'unknown-error-fixed-message'
            await fill(page)
            await submit(page)
            await assert_unknown(page)
            await capture(page, name, 'light', report, output)
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 0

        async with scenario('unsafe-completion-redaction', complete_reply=dict(
                returnUrl='https://outside.invalid/' + PRIVATE_MARKER, lms=dict(status='connected'))) as (case, _ctx, open_page, _name):
            page = await open_page()
            case.stage = 'unsafe-completion-fixed-message'
            await fill(page)
            await submit(page)
            await assert_unknown(page)
            assert case.counts()['start'] == 1 and case.counts()['complete'] == 1

        async with scenario('responsive-and-theme') as (case, context, open_page, name):
            case.stage = 'responsive-theme-captures'
            for width, theme, text in [(320, 'light', '200'), (1440, 'dark', '100')]:
                page = await context.new_page()
                await page.set_viewport_size(dict(width=width, height=900))
                await page.emulate_media(color_scheme=theme, reduced_motion='reduce')
                await page.goto(server.origin + ENTRY + '?' + urlencode(dict(theme=theme, text=text)))
                await expect(page.get_by_role('form')).to_be_visible()
                await capture(page, f'{name}-{width}-{theme}', theme, report, output)
                await page.close()
            assert case.counts()['start'] == 0

    assert len(names) == EXPECTED_SCENARIOS and len(set(names)) == EXPECTED_SCENARIOS, 'Campus login scenario coverage is incomplete'
    return dict(scenarios=len(names), captures=len(report['captures']) - first_capture,
                kind='component-fixture', backend='synthetic-loopback-http', realSchoolRequests=False)
