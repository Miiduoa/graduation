"""Exercise the real Next App Router's local TronClass draft handoff.

Every API is fulfilled with synthetic data; no school or production writer is
contacted. Unlike the esbuild component fixtures, both pages and their route
transitions come from Next. Start an existing Next server and set
TRONCLASS_HANDOFF_ORIGIN, or run this script to start `next dev --turbopack`.
TRONCLASS_HANDOFF_BUNDLER=webpack explicitly selects the webpack dev compiler.

Example (Node 22 must be first on PATH):
  QA_CHROMIUM_EXECUTABLE=/tmp/chromium python scripts/tronclass/check-draft-handoff-browser.py
"""
import asyncio
import hashlib
import importlib.util
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.async_api import async_playwright, expect


ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get('TRONCLASS_HANDOFF_OUTPUT', ROOT / 'artifacts/tronclass-draft-handoff')).resolve()
OUT.mkdir(parents=True, exist_ok=True)
spec = importlib.util.spec_from_file_location('tronclass_browser_fixture', Path(__file__).with_name('check-browser.py'))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
base.OUT = OUT
REVISION = base.REVISION
OWNER = 'pa_00000000-0000-4000-8000-000000000001'
CONTENT = '這是從助理帶入的原始草稿。\n第二行保留換行與臺灣用語；附件必須保留原始 bytes。'
FILE_NAME = 'handoff-original.txt'
FILE_BYTES = '原始附件第一行\n第二行：學期專題\n'.encode('utf-8') + bytes(range(256))
FILE_SHA256 = hashlib.sha256(FILE_BYTES).hexdigest()
PRODUCT_FILES = [
    'apps/web/src/lib/tronClassDraftHandoff.ts',
    'apps/web/src/lib/tronClassWorkLanding.ts',
    'apps/web/src/features/nuni/Assistant.tsx',
    'apps/web/src/features/nuni/assistant/AssistantTronClassResult.tsx',
    'apps/web/src/features/tronclass/TronClassAssignment.tsx',
    'apps/web/src/features/tronclass/TronClassWorkspace.tsx',
    'apps/web/src/app/tronclass/page.tsx',
]


class HandoffFixture(base.Fixture):
    def __init__(self, origin):
        super().__init__('flow', origin)
        self.read_plans['prepare'] = []
        self.agent_actions = []
        self.uploads = []
        self.submissions = []
        self.documents = []
        self.route_reads = []
        self.ancillary = []

    def preparation(self):
        row = self.homework[0]
        return dict(source='tronclass', schoolId='pu', courseId=12, homeworkId=51,
            revision=REVISION, title=row['title'], description=row['description'], deadline=row['deadline'],
            canSubmit=False, blockedReason='目前僅開放作業準備。', maxFiles=4,
            maxFileBytes=10485760, allowedContentTypes=['text/plain', 'application/pdf'],
            rules=dict(status='confirmed', allowsText=True, allowsAttachments=True, maxTotalBytes=20971520), receipt=None)

    def reply(self, prepare):
        row = self.homework[0]
        return dict(source='tronclass', requestId=f'handoff-browser-question-{len(self.agent_actions):04d}',
            intent='prepare' if prepare else 'homework', revision=REVISION, grantVersion='b' * 32,
            fetchedAt=base.STAMP, answer='已開啟作業準備區。' if prepare else '已讀取一份尚未繳交的作業。',
            selection=None, snapshot=dict(revision=REVISION, fetchedAt=base.STAMP,
                courses=[self.courses[0]], homework=[row], announcements=[], materials=[], errors=[], partial=False),
            preparation=self.preparation() if prepare else None,
            actions=[] if prepare else [dict(kind='prepare_homework', id='homework:12:51',
                courseId=12, homeworkId=51, title=row['title'], revision=REVISION)],
            capabilities=dict(readCourseData=True, downloadMaterials=False, prepareHomework=True,
                submitHomework=False, limitations=[]),
            steps=[dict(id='homework', tool='prepare_homework' if prepare else 'read_homework',
                status='completed', message='已完成這次合成資料查詢。')])

    async def respond_read(self, route, result, status):
        if status == 503:
            await route.fulfill(status=503, json=dict(error='TRONCLASS_SOURCE_TIMEOUT',
                message='合成驗收：暫時無法確認繳交條件，請重試。'))
        else:
            await super().respond_read(route, result, status)

    async def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        if f'{url.scheme}://{url.netloc}' != self.origin:
            return await super().handle(route)
        if req.resource_type == 'document':
            self.documents.append(url.path)
        if url.path in ('/ai-assistant', '/tronclass') and req.headers.get('rsc') == '1':
            self.route_reads.append(dict(path=url.path, rsc=True))
        if url.path == '/api/nuni/assistant/capability':
            await route.fulfill(json=dict(enabled=True, ready=True, version=2))
            return
        if url.path in ('/api/tronclass/agent', '/api/tronclass/agent-permissions', '/api/tronclass'):
            expected_context = self.tabs.get(req.frame.page, {}).get('context', 'b' * 43)
            assert req.headers.get('x-campus-session') == expected_context, 'request used a retired platform context'
        if url.path == '/api/tronclass/agent-permissions':
            assert req.post_data_json['action'] == 'status', 'browser check cannot grant new permissions'
            await route.fulfill(json=dict(revision=REVISION, version='b' * 32, updatedAt=base.STAMP,
                permissions=dict(readCourseData=True, downloadMaterials=False, prepareHomework=True)))
            return
        if url.path == '/api/tronclass/agent':
            body = req.post_data_json
            self.agent_actions.append(body)
            assert body['action'] in ('ask', 'prepare'), 'Agent cannot upload or submit'
            if body['action'] == 'prepare':
                assert (body['courseId'], body['homeworkId'], body['revision']) == (12, 51, REVISION)
                await route.fulfill(json=self.preparation())
            else:
                prepare = body['question'] == '幫我準備 TronClass 作業'
                assert prepare or body['question'] == '查 TronClass 作業', body
                if prepare:
                    assert (body['courseId'], body['homeworkId'], body['revision']) == (12, 51, REVISION)
                await route.fulfill(json=self.reply(prepare))
            return
        if url.path == '/api/tronclass' and req.method == 'PUT':
            query = {key: values[0] for key, values in parse_qs(url.query).items()}
            data = req.post_data_buffer or b''
            assert data == FILE_BYTES, 'handoff changed or reconstructed the original attachment bytes'
            assert query['name'] == FILE_NAME and req.headers['content-type'] == 'text/plain'
            self.uploads.append(dict(name=query['name'], bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                operationId=query['operationId'], fileId=query['fileId']))
        elif url.path == '/api/tronclass' and req.method == 'POST':
            body = req.post_data_json
            if body.get('action') == 'submit':
                assert body['content'] == CONTENT, 'formal submission did not preserve the original text'
                self.submissions.append(body)
        elif url.path.startswith('/api/') and url.path not in ('/api/nuni/session', '/api/schools', '/api/tronclass/school-session'):
            self.ancillary.append(url.path)
            assert url.path != '/api/nuni/assistant/ask', 'TronClass preparation unexpectedly used the cloud writer'
        await super().handle(route)

    def assert_no_writes(self):
        assert not self.uploads and not self.submissions
        assert not any(row['action'] in ('upload', 'submit') for row in self.actions), self.actions


async def assert_private_draft_absent(page):
    # The target editor can be mounted while its fresh prepare is pending, but
    # it must expose neither text nor the original File until that read succeeds.
    fields = page.get_by_label('作業內容', exact=True)
    for field in await fields.all():
        if await field.is_visible():
            await expect(field).to_have_value('')
            await expect(field).to_be_disabled()
    await expect(page.get_by_role('button', name='移除 ' + FILE_NAME, exact=True)).to_have_count(0)
    await expect(page.get_by_text('已取回本頁保留的文字與附件。', exact=False)).to_have_count(0)


async def assert_storage_excludes_draft(page):
    stored = await page.evaluate('''() => JSON.stringify({
      local: Object.fromEntries(Object.entries(localStorage)),
      session: Object.fromEntries(Object.entries(sessionStorage))
    })''')
    assert CONTENT not in stored and FILE_NAME not in stored, 'private draft escaped document memory'


async def start_handoff(page, fixture, report, name, theme, status=200):
    await page.goto(fixture.origin + '/ai-assistant?campus=pu&schoolId=pu', wait_until='domcontentloaded')
    question = page.get_by_label('問題', exact=True)
    await expect(question).to_be_visible(timeout=30000)
    await question.fill('查 TronClass 作業')
    await page.get_by_role('button', name='送出', exact=True).click()
    await page.get_by_role('button', name='準備 ' + base.HOMEWORK[0]['title'], exact=True).click()
    editor = page.get_by_label('作業內容', exact=True).filter(visible=True)
    await expect(editor).to_be_enabled()
    await editor.fill(CONTENT)
    # In the assistant the attachment input sits behind the conversation's
    # attachment picker (labelled 附件); it closes back to the composer.
    await page.get_by_role('button', name='選擇附件', exact=True).click()
    await expect(page.get_by_label('附件', exact=True)).to_be_enabled()
    await page.get_by_label('附件', exact=True).set_input_files(dict(
        name=FILE_NAME, mimeType='text/plain', buffer=FILE_BYTES))
    await expect(page.get_by_role('button', name='移除 ' + FILE_NAME, exact=True)).to_be_visible()
    await page.get_by_role('button', name='返回對話', exact=True).click()
    await expect(page.get_by_label('附件', exact=True)).to_have_count(0)
    await expect(page.get_by_role('button', name='確認繳交', exact=True)).to_have_count(0)
    fixture.assert_no_writes()
    await assert_storage_excludes_draft(page)
    await base.capture(page, name + '-source', report, theme)
    before = await page.evaluate('performance.timeOrigin')
    fixture.plan_read('prepare', tag='destination', status=status, hold_concurrent=True)
    before_actions = len(fixture.actions)
    await page.get_by_role('button', name='帶著草稿繼續處理', exact=True).click()
    await expect(page).to_have_url(re.compile(r'/tronclass\?.*draftHandoff='), timeout=30000)
    await fixture.wait_for_read('destination')
    after = await page.evaluate('performance.timeOrigin')
    assert before == after, 'handoff performed a hard navigation and lost document memory'
    query = parse_qs(urlparse(page.url).query)
    assert set(query) == {'campus', 'courseId', 'homeworkId', 'revision', 'draftHandoff'}, query
    assert query['campus'] == ['pu'] and query['courseId'] == ['12'] and query['homeworkId'] == ['51']
    assert query['revision'] == [REVISION]
    assert re.fullmatch(r'[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}', query['draftHandoff'][0])
    assert CONTENT not in page.url and FILE_NAME not in page.url
    fresh_reads = fixture.actions[before_actions:]
    assert any(row['action'] == 'status' for row in fresh_reads), fresh_reads
    assert any(row['action'] == 'sync' and row.get('courseId') == 12 for row in fresh_reads), fresh_reads
    await assert_private_draft_absent(page)
    fixture.assert_no_writes()
    await base.capture(page, name + '-waiting-for-prepare', report, theme)
    return before, query['draftHandoff'][0]


async def expect_restored(page, fixture, report, name, theme):
    editor = page.get_by_label('作業內容', exact=True).filter(visible=True)
    await expect(editor).to_have_value(CONTENT)
    await expect(editor).to_be_enabled()
    await expect(page.get_by_role('button', name='移除 ' + FILE_NAME, exact=True)).to_be_visible()
    await expect(page.get_by_text('已取回本頁保留的文字與附件。', exact=False)).to_be_visible()
    fixture.assert_no_writes()
    await assert_storage_excludes_draft(page)
    await base.capture(page, name + '-restored', report, theme)


async def confirm_once(page, fixture, report, name, theme):
    await page.get_by_role('button', name='預覽繳交內容', exact=True).click()
    await expect(page.get_by_role('heading', name='確認繳交', exact=True)).to_be_visible()
    submit = page.get_by_role('button', name='確認繳交', exact=True)
    await expect(submit).to_be_disabled()
    fixture.assert_no_writes()
    await page.get_by_label('我已確認課程、作業內容與附件正確', exact=True).check()
    await expect(submit).to_be_enabled()
    fixture.assert_no_writes()
    await submit.click()
    await expect(page.get_by_role('heading', name='核對繳交結果', exact=True)).to_be_visible()
    assert len(fixture.uploads) == len(fixture.submissions) == 1
    assert fixture.uploads[0]['sha256'] == FILE_SHA256
    assert fixture.submissions[0]['operationId'] == fixture.uploads[0]['operationId']
    await page.get_by_role('button', name='核對結果', exact=True).click()
    await expect(page.get_by_role('heading', name='已確認校方版本', exact=True)).to_be_visible()
    assert len(fixture.uploads) == len(fixture.submissions) == 1, 'reconciliation repeated a write'
    await base.capture(page, name + '-confirmed', report, theme)


async def scenario(browser, origin, report, width, theme, variant):
    name = f'{width}-{theme}-{variant}'
    context = await browser.new_context(viewport=dict(width=width, height=900),
        color_scheme=theme, reduced_motion='reduce', service_workers='block',
        locale='zh-TW', timezone_id='Asia/Taipei')
    await context.add_init_script('localStorage.setItem("campus-web-preferences", JSON.stringify({appearance:{theme:'
        + json.dumps(theme) + ',animations:false}}));')
    fixture = HandoffFixture(origin)
    await context.route('**/*', fixture.handle)
    page = await context.new_page()
    fixture.tabs[page] = dict(name=name, context='b' * 43)
    if variant == 'pending-operation':
        fixture.last_operation = 'previous-operation-123456'
        await page.add_init_script('sessionStorage.setItem(' + json.dumps(
            'nuni.tronclass.pending:platform:' + OWNER + ':12:51') + ','
            + json.dumps(fixture.last_operation) + ');')
    await page.clock.set_fixed_time(datetime.fromisoformat(base.STAMP.replace('Z', '+00:00')))
    page.on('pageerror', lambda error: report['pageErrors'].append(dict(scenario=name, error=str(error))))
    page.on('console', lambda message: report['consoleErrors'].append(dict(scenario=name, error=message.text))
        if message.type == 'error' else None)
    report['activeScenario'] = dict(name=name, actions=fixture.actions, agentActions=fixture.agent_actions,
        documents=fixture.documents, readOutcomes=fixture.read_outcomes, sessionReads=fixture.session_reads)
    try:
        initial_time, nonce = await start_handoff(page, fixture, report, name, theme,
            status=503 if variant == 'prepare-retry' else 200)
        if variant == 'session-changed':
            reads_before = len(fixture.session_reads)
            fixture.tabs[page]['context'] = 'c' * 43
            await page.evaluate('window.dispatchEvent(new Event("pageshow"))')
            await expect(page.get_by_label('作業內容', exact=True).filter(visible=True)).to_have_count(0)
            await expect(page.get_by_text('這份草稿交接已失效，請返回助理重新帶入。', exact=True)).to_be_visible()
            assert len(fixture.session_reads) > reads_before, 'platform identity was not revalidated'
            await fixture.release_read('destination')
            await expect(page.get_by_label('作業內容', exact=True).filter(visible=True)).to_have_count(0)
            await expect(page.get_by_role('button', name='移除 ' + FILE_NAME, exact=True)).to_have_count(0)
            fixture.assert_no_writes()
            await assert_storage_excludes_draft(page)
            await base.capture(page, name + '-rejected-after-session-change', report, theme)
        else:
            await fixture.release_read('destination')
            if variant == 'pending-operation':
                await expect(page.get_by_text('帶入的草稿尚未接手', exact=False)).to_be_visible()
                await expect(page.get_by_role('heading', name='核對繳交結果', exact=True)).to_be_visible()
                await assert_private_draft_absent(page)
                fixture.assert_no_writes()
                await page.get_by_role('button', name='核對結果', exact=True).click()
                await expect(page.get_by_role('heading', name='已確認校方版本', exact=True)).to_be_visible()
                fixture.assert_no_writes()
                await expect(page.get_by_text('已取回本頁保留的文字與附件。', exact=False)).to_have_count(0)
                await page.get_by_role('button', name='返回作業清單', exact=True).click()
                reopen = page.get_by_role('button', name='重新開啟作業', exact=True)
                await expect(reopen).to_be_enabled()
                fixture.plan_read('prepare', tag='after-original-operation', hold_concurrent=True)
                before_retry = len(fixture.actions)
                await reopen.click()
                await fixture.wait_for_read('after-original-operation')
                await assert_private_draft_absent(page)
                fixture.assert_no_writes()
                assert any(row['action'] == 'sync' and row.get('courseId') == 12
                    for row in fixture.actions[before_retry:])
                await fixture.release_read('after-original-operation')
            if variant == 'prepare-retry':
                retry = page.get_by_role('button', name='重新確認繳交條件', exact=True)
                await expect(retry).to_be_enabled()
                await assert_private_draft_absent(page)
                fixture.assert_no_writes()
                assert parse_qs(urlparse(page.url).query)['draftHandoff'] == [nonce]
                await base.capture(page, name + '-failed-prepare', report, theme)
                fixture.plan_read('prepare', tag='retry', hold_concurrent=True)
                await retry.click()
                await fixture.wait_for_read('retry')
                await assert_private_draft_absent(page)
                fixture.assert_no_writes()
                await fixture.release_read('retry')
            await expect_restored(page, fixture, report, name, theme)
            await confirm_once(page, fixture, report, name, theme)
        final_time = await page.evaluate('performance.timeOrigin')
        assert final_time == initial_time
        assert fixture.documents == ['/ai-assistant'], fixture.documents
        assert any(row['path'] == '/tronclass' for row in fixture.route_reads), 'destination was not served by Next RSC'
        assert not fixture.unhandled and not fixture.pending_reads and not any(fixture.read_plans.values())
        assert not fixture.blocked_external, fixture.blocked_external
        report['scenarios'].append(dict(name=name, passed=True, sameDocument=True,
            sourceTimeOrigin=initial_time, destinationTimeOrigin=final_time,
            documents=fixture.documents, nextRouteReads=fixture.route_reads,
            agentActions=fixture.agent_actions, actions=fixture.actions, uploads=fixture.uploads,
            submissionCount=len(fixture.submissions), expectedFileSha256=FILE_SHA256,
            readOutcomes=fixture.read_outcomes, sessionReads=len(fixture.session_reads),
            ancillaryEndpoints=sorted(set(fixture.ancillary)), realSchoolRequests=False))
        print(json.dumps(dict(scenario=name, passed=True, uploads=len(fixture.uploads),
            submissions=len(fixture.submissions)), ensure_ascii=False), flush=True)
    except Exception:
        await page.screenshot(path=str(OUT / (name + '-failure.png')), full_page=True)
        report['failureText'] = await page.locator('body').inner_text()
        raise
    finally:
        await context.close()
    report.pop('activeScenario', None)


async def run_browser(origin, runtime):
    report = dict(passed=False, runtime=runtime, sourceHead=subprocess.check_output(
        ['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        sourceHashes={name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in PRODUCT_FILES},
        scenarios=[], captures=[], pageErrors=[], consoleErrors=[])
    try:
        async with async_playwright() as playwright:
            executable = os.environ.get('QA_CHROMIUM_EXECUTABLE') or os.environ.get('TRONCLASS_BROWSER_CHROMIUM')
            browser = await playwright.chromium.launch(headless=True,
                **({'executable_path': executable} if executable else {}))
            report['chromiumVersion'] = browser.version
            for width, theme in [(320, 'light'), (320, 'dark'), (1280, 'light'), (1280, 'dark')]:
                await scenario(browser, origin, report, width, theme, 'handoff-submit')
            await scenario(browser, origin, report, 320, 'dark', 'prepare-retry')
            await scenario(browser, origin, report, 1280, 'light', 'session-changed')
            await scenario(browser, origin, report, 320, 'light', 'pending-operation')
            await browser.close()
        assert not report['pageErrors'], report['pageErrors']
        assert len(report['scenarios']) == 7
        assert report['sourceHashes'] == {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
            for name in PRODUCT_FILES}, 'product sources changed during browser verification'
        report['passed'] = True
    finally:
        (OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    return report


def runtime_env(port):
    return dict(PATH=os.environ['PATH'], NODE_ENV='development', PORT=str(port), HOSTNAME='127.0.0.1',
        NODE_OPTIONS='--max-old-space-size=3072', NEXT_TELEMETRY_DISABLED='1',
        NUNI_CLASSROOM_ENABLED='true', CAMPUS_ASSISTANT_ENABLED='true', TRONCLASS_INTEGRATION_ENABLED='true')


def main():
    origin = os.environ.get('TRONCLASS_HANDOFF_ORIGIN')
    if origin:
        report = asyncio.run(run_browser(origin.rstrip('/'), dict(kind='existing-next-server', origin=origin)))
    else:
        node = shutil.which('node')
        corepack = shutil.which('corepack')
        if not node or not corepack:
            raise RuntimeError('Put Node 22 and Corepack on PATH before running this check')
        node_version = subprocess.check_output([node, '--version'], text=True).strip()
        if not node_version.startswith('v22.'):
            raise RuntimeError('This project browser check requires Node 22; found ' + node_version)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        bundler = os.environ.get('TRONCLASS_HANDOFF_BUNDLER', 'turbopack')
        if bundler not in ('webpack', 'turbopack'):
            raise RuntimeError('TRONCLASS_HANDOFF_BUNDLER must be webpack or turbopack')
        with (OUT / 'runtime.log').open('w') as log:
            server = subprocess.Popen([corepack, 'pnpm', '--filter', 'web', 'dev', '--' + bundler,
                '--hostname', '127.0.0.1', '--port', str(port)], cwd=ROOT, env=runtime_env(port),
                stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                deadline = time.monotonic() + 180
                while time.monotonic() < deadline:
                    if server.poll() is not None:
                        raise RuntimeError('Next exited before becoming ready; see runtime.log')
                    try:
                        with opener.open(origin + '/health/live', timeout=2) as response:
                            if response.status == 200:
                                break
                    except Exception:
                        time.sleep(.2)
                else:
                    raise RuntimeError('Next did not become ready; see runtime.log')
                # Compile only these real routes; never perform a full build or
                # replace Next navigation with a component-fixture router.
                for route in ['/ai-assistant?campus=pu&schoolId=pu', '/tronclass?campus=pu']:
                    with opener.open(origin + route, timeout=180) as response:
                        assert response.status == 200
                print(json.dumps(dict(runtime='next-dev-' + bundler, origin=origin, node=node_version)), flush=True)
                report = asyncio.run(run_browser(origin, dict(kind='next-dev-' + bundler, origin=origin, node=node_version)))
            finally:
                try:
                    os.killpg(server.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    server.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(server.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    server.wait()
    print(json.dumps(dict(passed=report['passed'], scenarios=len(report['scenarios']),
        captures=len(report['captures']), pageErrors=report['pageErrors'], report=str(OUT / 'report.json'))))


if __name__ == '__main__':
    main()
