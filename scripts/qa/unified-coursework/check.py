"""Real Chromium journey; actual production components and HTTP decoders, synthetic local APIs."""
import asyncio
import hashlib
import json
import mimetypes
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/unified-coursework'
ORIGIN = 'http://127.0.0.1:4131'
REVISION = 'a' * 32
ACCOUNT = 'pa_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
CONTEXT = 'b' * 43
STAMP = '2026-12-11T01:00:00.000Z'
COURSE = '資訊管理與校園資料整合專題'
HOMEWORK = '期末專題報告與成果展示資料整理'
WORK_HREF = f'/tronclass?campus=pu&courseId=12&homeworkId=51&revision={REVISION}'


class Fixture:
    def __init__(self):
        self.requests, self.external, self.writes, self.failures = [], [], [], []
        self.connection = dict(schoolId='pu', connected=True, revision=REVISION,
            account='fixture-student', userName='合成同學', studentKey='d' * 64,
            expiresAt='2026-12-12T01:00:00.000Z')
        self.courses = [dict(id=12, name=COURSE, code='IM101', teachers=['合成教師'],
            semester='115-1', status='ongoing', courseRole='student', schedule='每週三下午',
            href='https://tronclass.pu.edu.tw/course/12/content')]
        self.homework = dict(id=51, courseId=12, courseName=COURSE, title=HOMEWORK,
            deadline='2026-12-13T15:59:00.000Z', deadlineLabel='12/13 23:59', submitted=False,
            description='以本機合成資料檢查同一份課務在各入口的狀態。',
            href='https://tronclass.pu.edu.tw/course/12/learning-activity#/51')

    def overview_reads(self):
        return sum(r.get('action') == 'sync' and r.get('courseId') is None for r in self.requests)

    async def route(self, route):
        request = route.request
        url = urlparse(request.url)
        if f'{url.scheme}://{url.netloc}' != ORIGIN:
            self.external.append(request.url)
            await route.abort('blockedbyclient')
            return
        if url.path.startswith('/api/nuni/'):
            self.requests.append(dict(path=url.path, method=request.method))
            # Today's existing read-only preparation may run after the explicit
            # school read. No calendar confirmation or school write is allowed.
            if url.path == '/api/nuni/assistant/plan':
                payload = request.post_data_json or {}
                assert request.method == 'POST' and request.headers.get('x-campus-session') == CONTEXT
                assert payload.get('schoolId') == 'pu'
                assert payload.get('task') == dict(source='tronclass', kind='assignment',
                    courseId=12, homeworkId=51, revision=REVISION)
                self.requests[-1]['task'] = payload['task']
                if not payload.get('routeToken'):
                    result = dict(bootstrap=True, conversationId=payload['conversationId'], routeToken='synthetic-read-route')
                else:
                    assert payload['routeToken'] == 'synthetic-read-route'
                    result = dict(version=2, dataRead=True, modelCalls=0, simulation=False,
                        answer='目前未開啟新增個人行程權限。請到[助理權限](/settings?section=assistant)開啟後再試。',
                        cards=[], steps=[dict(name='propose_coursework_study', status='error',
                            summary='ASSISTANT_PERMISSION_DENIED')], stopReason='ASSISTANT_PERMISSION_DENIED')
                await route.fulfill(json=result)
                return
            assert request.method == 'GET', f'Unexpected platform mutation: {request.method} {url.path}'
            if url.path == '/api/nuni/session':
                result = dict(authenticated=True, isPlatformOperator=False, platformAccountId=ACCOUNT, context=CONTEXT)
            elif url.path in {'/api/nuni/class-workspaces', '/api/nuni/merchant-workspaces'}:
                assert request.headers.get('x-campus-session') == CONTEXT
                result = dict(workspaces=[])
            elif url.path == '/api/nuni/merchant-applications':
                result = dict(applications=[])
            elif url.path == '/api/nuni/sign-in-options':
                result = dict(google=False, studentId=True, tronClassWorkspace=True)
            else:
                raise AssertionError(f'Unexpected local platform read: {url.path}')
            await route.fulfill(json=result)
            return
        if url.path.startswith('/api/tronclass'):
            payload = request.post_data_json or {}
            action = payload.get('action', 'permissions')
            self.requests.append(dict(path=url.path, action=action, courseId=payload.get('courseId')))
            assert request.headers.get('x-campus-session') == CONTEXT
            if action in {'submit', 'connect', 'disconnect', 'upload', 'cancel-preparation'}:
                self.writes.append(action)
                raise AssertionError(f'Unexpected school mutation: {action}')
            if url.path == '/api/tronclass/agent-permissions':
                result = dict(revision=REVISION, version=None, updatedAt=None,
                    permissions=dict(readCourseData=False, downloadMaterials=False, prepareHomework=False))
            elif action == 'status':
                result = self.connection
            elif action == 'courses':
                assert payload.get('courseContextVersion') == 1
                result = dict(kind='course-index', revision=REVISION, fetchedAt=STAMP, courses=self.courses, errors=[], partial=False)
            elif action == 'sync':
                assert payload.get('revision') == REVISION and payload.get('courseContextVersion') == 1
                assert payload.get('courseId') in (None, 12)
                result = dict(revision=REVISION, fetchedAt=STAMP, courses=self.courses,
                    homework=[self.homework], announcements=[], materials=[], errors=[], partial=False)
            elif action == 'prepare':
                assert payload.get('courseId') == 12 and payload.get('homeworkId') == 51 and payload.get('revision') == REVISION
                result = dict(source='tronclass', schoolId='pu', revision=REVISION, courseId=12, homeworkId=51,
                    title=HOMEWORK, description=self.homework['description'], deadline=self.homework['deadline'],
                    canSubmit=False, blockedReason='本機介面驗收', maxFiles=4, maxFileBytes=10485760,
                    allowedContentTypes=['application/pdf', 'text/plain'], receipt=None,
                    rules=dict(status='confirmed', allowsText=True, allowsAttachments=True, maxTotalBytes=20971520))
            else:
                raise AssertionError(f'Unexpected local school request: {url.path} {action}')
            await route.fulfill(json=result)
            return
        if url.path.startswith('/api/'):
            raise AssertionError(f'Unexpected local API: {url.path}')
        filename = OUT / 'index.html' if request.is_navigation_request() else (OUT / url.path.lstrip('/')).resolve()
        assert filename.is_relative_to(OUT)
        if not filename.is_file():
            await route.fulfill(status=404, body='Not found')
            return
        await route.fulfill(body=filename.read_bytes(), content_type=mimetypes.guess_type(filename)[0] or 'application/octet-stream')


def verify_sources():
    manifest = json.loads((OUT / 'source-manifest.json').read_text())
    for name, digest in manifest['files'].items():
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == digest, f'Source changed after build: {name}'
    return manifest


async def exercise(browser, width, theme):
    context = await browser.new_context(viewport={'width': width, 'height': 900}, color_scheme=theme,
        timezone_id='Asia/Taipei', locale='zh-TW', reduced_motion='reduce', service_workers='block')
    page = await context.new_page()
    fixture = Fixture()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    async def guarded_route(route):
        try:
            await fixture.route(route)
        except Exception as error:
            fixture.failures.append(str(error))
            await route.abort('failed')
    await page.route('**/*', guarded_route)
    result = dict(width=width, theme=theme, checks=[], layouts={})
    async def capture(stage):
        size = await page.evaluate('''() => ({viewport:document.documentElement.clientWidth,
            document:document.documentElement.scrollWidth,body:document.body.scrollWidth})''')
        assert max(size['document'], size['body']) <= size['viewport'] + 1, size
        result['layouts'][stage] = size
        await page.screenshot(path=str(OUT / f'{width}-{theme}-{stage}.png'), full_page=True, animations='disabled')
    try:
        await page.clock.set_fixed_time(datetime.fromisoformat('2026-12-11T01:00:00+00:00'))
        await page.goto(ORIGIN + '/?campus=pu')
        refresh = page.get_by_role('button', name='讀取學校課程', exact=True)
        await expect(refresh).to_be_visible()
        assert fixture.overview_reads() == 0
        result['checks'].append('Mounting home does not automatically read private school coursework')
        await refresh.click()
        target = page.locator(f'a[href="{WORK_HREF}"]')
        await expect(target.first).to_be_visible()
        assert fixture.overview_reads() == 1
        await capture('home')
        result['checks'].append('One explicit read places the bound school assignment in the real home task list')
        await target.first.focus()
        await page.keyboard.press('Enter')
        await expect(page.get_by_role('heading', name=HOMEWORK, exact=True).first).to_be_visible()
        await expect(page.get_by_label('作業內容')).to_be_visible()
        await capture('homework')
        assert not fixture.writes
        result['checks'].append('Keyboard navigation opens that exact assignment through current status and source revalidation')
        await page.get_by_role('navigation', name='合成網站導覽').get_by_role('link', name='課堂', exact=True).click()
        await expect(page.locator(f'a[href="{WORK_HREF}"]').first).to_be_visible()
        await expect(page.get_by_text(COURSE, exact=True).first).to_be_visible()
        assert fixture.overview_reads() == 1
        await capture('classroom')
        result['checks'].append('Returning to classroom reuses the unchanged original overview without another all-course read')
        await page.get_by_text('安排讀書時間', exact=True).click()
        await expect(page.get_by_role('checkbox', name=re.compile(HOMEWORK))).to_be_visible()
        assert fixture.overview_reads() == 1
        result['checks'].append('Workload picker receives the same verified parent source without a second reader or school sync')
        await page.get_by_role('navigation', name='合成網站導覽').get_by_role('link', name='行事曆', exact=True).click()
        due = page.get_by_test_id('calendar-due')
        await expect(due.get_by_role('heading', name=HOMEWORK, exact=True)).to_be_visible()
        await expect(due).to_contain_text('尚未繳交')
        await expect(due.locator(f'a[href="{WORK_HREF}"]')).to_be_visible()
        assert fixture.overview_reads() == 1
        await capture('calendar')
        result['checks'].append('Calendar shows the same pending deadline and source-bound destination without another all-course read')
        await due.locator(f'a[href="{WORK_HREF}"]').click()
        await expect(page.get_by_label('作業內容')).to_be_visible()
        result['checks'].append('Calendar returns to the same assignment without school submission')
        assert fixture.external == [] and fixture.writes == [] and fixture.failures == [] and errors == [], (fixture.failures, errors)
        result.update(success=True)
    except Exception as error:
        result.update(success=False, error=str(error))
        await page.screenshot(path=str(OUT / f'{width}-{theme}-failure.png'), full_page=True, animations='disabled')
        raise
    finally:
        result.update(requests=fixture.requests, externalRequests=fixture.external, writes=fixture.writes,
            boundaryErrors=fixture.failures, pageErrors=errors)
        (OUT / f'{width}-{theme}.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
        await context.close()
    return result


async def main():
    node = os.environ.get('NUNI_BROWSER_NODE', 'node')
    subprocess.run([node, str(Path(__file__).with_name('build.mjs'))], cwd=ROOT, check=True)
    manifest = verify_sources()
    results = []
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get('NUNI_BROWSER_CHROMIUM'),
            args=['--no-sandbox', '--disable-dev-shm-usage'])
        try:
            for width, theme in [(1280, 'light'), (320, 'light'), (320, 'dark'), (390, 'dark')]:
                results.append(await exercise(browser, width, theme))
            verify_sources()
        finally:
            report = dict(sourceHead=manifest['sourceHead'], sourceDigest=manifest['sourceDigest'], scope=manifest['scope'],
                browserVersion=browser.version, expectedJourneys=4, completedJourneys=len(results),
                passed=len(results) == 4 and all(item['success'] for item in results), syntheticFixtures=True,
                productionBackendValidated=False, results=results)
            (OUT / 'browser-check.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            print(json.dumps({key: report[key] for key in ['sourceDigest', 'browserVersion', 'completedJourneys', 'passed']}))
            await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
