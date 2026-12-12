"""Local browser journey through production home, classroom, school work and calendar.

Run with the same TRONCLASS_BROWSER_NODE / TRONCLASS_BROWSER_CHROMIUM variables
as run.py. No backend, real school account or deployed Next router is exercised.
"""
import asyncio
import hashlib
import json
import os
import subprocess
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect
import run as native

OUT = Path(os.environ.get('TRONCLASS_BROWSER_OUTPUT', native.ROOT / 'tmp/tronclass-coursework-browser')).resolve()
ACCOUNT = 'pa_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'


class JourneyFixture(native.Fixture):
    def __init__(self):
        super().__init__()
        self.stamp = '2028-01-01T04:00:00.000Z'
        self.deadline = '2028-01-03T15:59:00.000Z'
        self.homework['deadline'] = self.deadline
        self.connection['expiresAt'] = '2028-01-02T04:00:00.000Z'
        self.failures = []

    async def route(self, route):
        request = route.request
        url = urlparse(request.url)
        if f'{url.scheme}://{url.netloc}' != native.ORIGIN:
            await super().route(route)
            return
        if url.path.startswith('/api/nuni/'):
            self.requests.append(dict(path=url.path, method=request.method))
            assert request.method == 'GET', f'Unexpected platform write: {request.method} {url.path}'
            if url.path == '/api/nuni/session':
                result = dict(authenticated=True, isPlatformOperator=False, platformAccountId=ACCOUNT,
                              context='b' * 43, courseworkRevision=native.REVISION)
            elif url.path in {'/api/nuni/class-workspaces', '/api/nuni/merchant-workspaces'}:
                assert request.headers.get('x-campus-session') == 'b' * 43
                result = dict(workspaces=[])
            elif url.path == '/api/nuni/merchant-applications':
                result = dict(applications=[])
            elif url.path == '/api/nuni/sign-in-options':
                result = dict(google=False, studentId=True, tronClassWorkspace=True, campusAccountLogin=True)
            else:
                raise AssertionError(f'Unexpected local platform read: {url.path}')
            await route.fulfill(json=result)
            return
        if url.path == '/api/tronclass' and request.post_data_json.get('action') == 'sync':
            payload = request.post_data_json
            assert request.headers.get('x-campus-session') == 'b' * 43
            assert payload.get('revision') == native.REVISION
            # A full overview must return the same course/work as its detail read.
            if payload.get('courseId') is None:
                self.requests.append(dict(path=url.path, action='sync', courseId=None))
                await route.fulfill(json=dict(revision=native.REVISION, fetchedAt=self.stamp,
                    courses=self.courses, homework=[self.homework], announcements=[], materials=[],
                    otherActivities=[], errors=[], partial=False))
                return
        await super().route(route)


def verify_sources():
    build = json.loads((OUT / 'build.json').read_text())
    for path, digest in build['sourceFiles'].items():
        assert hashlib.sha256((native.ROOT / path).read_bytes()).hexdigest() == digest, path
    return build


async def exercise(browser, width, theme):
    context = await browser.new_context(viewport={'width': width, 'height': 900}, color_scheme=theme,
        locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce', service_workers='block')
    fixture = JourneyFixture()
    page = await context.new_page()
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
        result['layouts'][stage] = await native.no_overflow(page)
        await page.screenshot(path=str(OUT / f'journey-{width}-{theme}-{stage}.png'), full_page=True)
    try:
        await page.clock.set_fixed_time(datetime.fromisoformat('2028-01-01T04:00:00+00:00'))
        await page.goto(native.ORIGIN + '/?campus=pu')
        school_work = page.locator('a[href="/classroom/school/12?campus=pu&homework=51"]')
        await expect(school_work.first).to_be_visible()
        await capture('home')
        await school_work.first.focus()
        await page.keyboard.press('Enter')
        await expect(page.get_by_role('heading', level=1, name=native.COURSE, exact=True)).to_be_visible()
        await expect(page.get_by_role('heading', level=2, name=native.HOMEWORK, exact=True)).to_be_visible()
        await capture('homework')
        result['checks'].append('Actual home snapshot creates a native homework link; Enter opens the same course and assignment')
        await page.get_by_role('link', name='我的課程', exact=True).click()
        await expect(page).to_have_url(native.ORIGIN + '/classroom?campus=pu')
        await expect(page.locator('a[href="/classroom/school/12?campus=pu"]').first).to_be_visible()
        await expect(page.get_by_text(native.HOMEWORK, exact=True)).to_be_visible()
        await capture('classroom')
        result['checks'].append('The real native back link opens the unified classroom containing the same verified course and pending work')
        overview_reads = sum(request.get('action') == 'sync' and request.get('courseId') is None
                             for request in fixture.requests)
        await page.get_by_role('navigation', name='合成網站導覽').get_by_role('link', name='行事曆', exact=True).click()
        await expect(page.get_by_test_id('calendar-due').get_by_role('heading', name=native.HOMEWORK, exact=True)).to_be_visible()
        await expect(page.get_by_role('region', name='學校課務狀態', exact=True)).to_have_count(0)
        await expect(page.get_by_test_id('calendar-due')).to_contain_text('尚未繳交')
        assert sum(request.get('action') == 'sync' and request.get('courseId') is None
                   for request in fixture.requests) == overview_reads, fixture.requests
        await capture('calendar')
        await page.get_by_test_id('calendar-due').get_by_role('link', name='查看作業：' + native.HOMEWORK, exact=True).click()
        await expect(page.get_by_role('heading', level=1, name=native.COURSE, exact=True)).to_be_visible()
        await expect(page.get_by_role('heading', level=2, name=native.HOMEWORK, exact=True)).to_be_visible()
        result['checks'].append('The calendar shows that same pending work and returns to its native assignment')
        result['checks'].append('After a fresh binding check, calendar reuses the classroom overview without another all-course sync')
        assert fixture.external == [], fixture.external
        assert fixture.writes == [], fixture.writes
        assert fixture.failures == [], fixture.failures
        assert errors == [], errors
        result.update(success=True, requests=fixture.requests, externalRequests=fixture.external,
                      writes=fixture.writes, boundaryErrors=fixture.failures, pageErrors=errors)
    except Exception as error:
        result.update(success=False, error=str(error), requests=fixture.requests,
                      boundaryErrors=fixture.failures, pageErrors=errors)
        try:
            await page.screenshot(path=str(OUT / f'journey-{width}-{theme}-failure.png'), full_page=True)
        except Exception:
            pass
        raise
    finally:
        (OUT / f'journey-{width}-{theme}.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
        await context.close()
    return result


async def main():
    node = os.environ.get('TRONCLASS_BROWSER_NODE', 'node')
    env = {**os.environ, 'TRONCLASS_BROWSER_JOURNEY': '1', 'TRONCLASS_BROWSER_OUTPUT': str(OUT)}
    subprocess.run([node, str(Path(__file__).with_name('build.mjs'))], cwd=native.ROOT, env=env, check=True)
    native.DIST = OUT / 'dist'
    build = verify_sources()
    results = []
    sources_verified = False
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get('TRONCLASS_BROWSER_CHROMIUM'),
            args=['--no-sandbox', '--disable-dev-shm-usage'])
        try:
            for width, theme in [(1280, 'light'), (320, 'dark')]:
                results.append(await exercise(browser, width, theme))
            verify_sources()
            sources_verified = True
        finally:
            await browser.close()
            report = dict(sourceHead=build['sourceHead'], sourceDigest=build['sourceDigest'],
                scope=build['scope'], browserVersion=browser.version, expected=2,
                browserValidated=sources_verified and len(results) == 2 and all(result['success'] for result in results),
                sourcesVerified=sources_verified, syntheticFixtures=True, productionBackendValidated=False,
                results=results)
            (OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    asyncio.run(main())
