import asyncio
import functools
import hashlib
import http.server
import json
import os
import re
import sys
import threading
from datetime import datetime, timezone
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from playwright.async_api import async_playwright, expect


ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/ui-workflow-clarity/course-proof'
CONFIGURATIONS = [
    {'width': width, 'theme': theme}
    for width in (320, 390, 1440)
    for theme in ('light', 'dark')
] + [
    {'width': 320, 'theme': theme, 'font': 'large', 'text': '200'}
    for theme in ('light', 'dark')
]


def verify_source_hashes():
    manifest_path = OUT / 'source-sha256.json'
    manifest = json.loads(manifest_path.read_text())
    required = {
        'apps/web/src/app/course/[courseId]/page.tsx',
        'apps/web/src/app/course/[courseId]/courseWorkspace.module.css',
        'apps/web/src/components/SiteShell.tsx',
        'apps/web/src/components/AppFrame.tsx',
        'scripts/qa/course-interface/fixture.tsx',
        'scripts/qa/course-interface/boundaries.tsx',
        'scripts/qa/course-interface/build.mjs',
        'scripts/qa/course-interface/check.py',
    }
    assert required.issubset({item['path'] for item in manifest['files']}), 'Required product or fixture source is missing from the manifest'
    for base, entries in ((ROOT, manifest['files']), (OUT, manifest['bundles'])):
        for item in entries:
            filename = (base / item['path']).resolve()
            assert not Path(item['path']).is_absolute() and filename.is_relative_to(base.resolve()), item
            actual = hashlib.sha256(filename.read_bytes()).hexdigest()
            assert actual == item['sha256'], f"Source or bundle changed; rebuild the fixture: {item['path']}"
    return {
        'passed': True,
        'sourceFiles': len(manifest['files']),
        'bundleFiles': len(manifest['bundles']),
        'manifestSha256': hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
        'gitHeadAtBuild': manifest['gitHead'],
    }


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if not Path(self.path.split('?', 1)[0]).suffix:
            self.path = '/index.html'
        super().do_GET()


def boxes_overlap(first, second):
    return (
        first['right'] > second['left'] + 1
        and first['left'] < second['right'] - 1
        and first['bottom'] > second['top'] + 1
        and first['top'] < second['bottom'] - 1
    )


async def check_configuration(browser, origin, config):
    errors = []
    network = {
        'allowedOrigin': origin,
        'serviceWorkers': 'blocked',
        'requests': [],
        'blockedExternalRequests': [],
        'blockedWebSockets': [],
        'unexpectedExternalResponses': [],
    }
    row = {'config': config, 'pageErrors': errors, 'network': network, 'passed': False}
    context = await browser.new_context(
        viewport={'width': config['width'], 'height': 1000 if config['width'] == 1440 else 844},
        color_scheme=config['theme'],
        service_workers='block',
    )
    allowed_origin = urlsplit(origin)

    def is_local(url):
        parsed = urlsplit(url)
        return parsed.scheme == allowed_origin.scheme and parsed.netloc == allowed_origin.netloc

    def record_request(request):
        network['requests'].append({
            'url': request.url,
            'method': request.method,
            'resourceType': request.resource_type,
            'local': is_local(request.url),
        })

    async def local_only(route):
        if is_local(route.request.url):
            await route.continue_()
        else:
            network['blockedExternalRequests'].append({
                'url': route.request.url,
                'method': route.request.method,
                'resourceType': route.request.resource_type,
            })
            await route.abort('blockedbyclient')

    async def block_websocket(socket):
        network['blockedWebSockets'].append(socket.url)
        await socket.close(code=1008, reason='Course fixture does not use WebSockets')

    def record_response(response):
        if not is_local(response.url):
            network['unexpectedExternalResponses'].append(response.url)

    context.on('request', record_request)
    context.on('response', record_response)
    await context.route('**/*', local_only)
    await context.route_web_socket('**/*', block_websocket)
    page = await context.new_page()
    page.set_default_timeout(10000)
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        query = urlencode({**config, 'path': '/course/synthetic-course', 'schoolId': 'pu', 'campus': 'pu'})
        await page.goto(f'{origin}/index.html?{query}', wait_until='networkidle')
        await expect(page.get_by_role('heading', level=1, name='資料結構與演算法')).to_be_visible()
        await expect(page.get_by_text('學生檢視', exact=True)).to_be_visible()
        assert await page.get_by_role('complementary', name='目前校園資料範圍', exact=True).count() == 0

        weekly = page.get_by_role('region', name='本週到期', exact=True).get_by_role('link', name='二元搜尋樹練習', exact=False)
        task = await weekly.evaluate("""a => {
          const box = e => { const r = e.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
          return {row:box(a),title:box(a.querySelector('strong')),date:box(a.querySelector('span')),fontSize:parseFloat(getComputedStyle(a.querySelector('strong')).fontSize)};
        }""")
        row['weeklyTaskGeometry'] = task
        assert task['title']['width'] >= task['fontSize'] * 4, task
        assert not boxes_overlap(task['title'], task['date']), task

        navigation = page.get_by_role('navigation', name='課程內容捷徑', exact=True)
        await expect(navigation.get_by_role('link')).to_have_count(3)
        for name, count in [('本週到期', '1 項'), ('課程教材', '2 項'), ('作業與評量', '2 項')]:
            link = navigation.get_by_role('link', name=re.compile('^' + re.escape(name)))
            await expect(link).to_be_visible()
            await expect(link).to_have_accessible_name(re.compile('^' + re.escape(name) + r'\s*' + re.escape(count) + '$'))

        geometry = await navigation.evaluate(r"""nav => {
          const box = e => { const r = e.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}; };
          return {
            viewport:innerWidth, document:document.documentElement.scrollWidth, nav:box(nav),
            links:[...nav.querySelectorAll('a')].map(a => ({name:a.textContent,box:box(a),overflow:a.scrollWidth-a.clientWidth,label:box(a.firstElementChild),count:box(a.lastElementChild)})),
            missing:[...nav.querySelectorAll('[aria-labelledby],[aria-describedby]')].flatMap(a => ['aria-labelledby','aria-describedby'].flatMap(attr => (a.getAttribute(attr)||'').split(/\s+/).filter(Boolean).filter(id => !document.getElementById(id))))
          };
        }""")
        row['navigationGeometry'] = geometry
        assert geometry['document'] <= geometry['viewport'] + 1, geometry
        assert not geometry['missing'], geometry
        for link in geometry['links']:
            box, label, count = link['box'], link['label'], link['count']
            assert box['height'] >= 43.5 and box['left'] >= -1 and box['right'] <= config['width'] + 1 and link['overflow'] <= 1, link
            assert label['width'] > 0 and label['left'] >= box['left'] - 1 and label['right'] <= box['right'] + 1, link
            assert count['left'] >= box['left'] - 1 and count['right'] <= box['right'] + 1, link
            assert not boxes_overlap(label, count), link

        if (config['width'] == 390 and config['theme'] == 'light') or (config['width'] == 1440 and config['theme'] == 'dark'):
            await page.mouse.move(1, 1)
            filename = 'course-mobile-light.png' if config['width'] == 390 else 'course-desktop-dark.png'
            await page.screenshot(path=str(OUT / filename))

        assignment = page.get_by_role('region', name='二元搜尋樹練習', exact=True)
        answer = assignment.get_by_role('textbox', name='文字作業內容', exact=True)
        draft = '只用於這次版面驗證的草稿，不送出。'
        await answer.fill(draft)
        for name, target in [('課程教材', 'course-materials-title'), ('作業與評量', 'assignments'), ('本週到期', 'week')]:
            link = navigation.get_by_role('link', name=re.compile('^' + re.escape(name)))
            await link.focus()
            await page.keyboard.press('Enter')
            await expect(page.locator('#' + target)).to_be_focused()
            assert page.url.endswith('#' + target), page.url
        week = page.get_by_role('region', name='本週到期', exact=True)
        await week.get_by_role('link', name='二元搜尋樹練習', exact=False).click()
        await expect(assignment).to_be_focused()
        await expect(answer).to_have_value(draft)
        await page.get_by_role('button', name='更新課程', exact=True).click()
        await expect(answer).to_have_value(draft)
        await expect(page.get_by_text('已繳交 · 等待老師評分', exact=False)).to_be_visible()
        assert await page.get_by_text('作業已收到；老師公布評分後，會顯示在這裡。', exact=True).count() == 0
        ledger = await page.evaluate('window.__courseProof.snapshot()')
        assert not ledger['writes'] and len(ledger['reads']) == 2, ledger
        boundary_requests = (await page.evaluate('window.__interfaceQA.snapshot()'))['requests']
        row['boundaryRequests'] = boundary_requests
        assert not boundary_requests, boundary_requests
        assert not errors, errors
        row.update({
            'passed': True,
            'keyboardHashNavigation': 'passed',
            'sameScopeDraftRetention': 'passed',
            'submittedStatusVisible': True,
            'writes': 0,
            'reads': 2,
        })
    except Exception as error:
        row.update({'passed': False, 'failure': str(error)})
        await page.screenshot(path=str(OUT / f"failure-{config['width']}-{config['theme']}-{config.get('text', 'normal')}.png"))
    finally:
        await context.close()
        network['externalRequestsAttempted'] = sum(not request['local'] for request in network['requests'])
        network['localRequests'] = sum(request['local'] for request in network['requests'])
        network['passed'] = not (
            network['externalRequestsAttempted']
            or network['blockedExternalRequests']
            or network['blockedWebSockets']
            or network['unexpectedExternalResponses']
        )
        if not network['passed']:
            row.update({'passed': False, 'failure': 'Unexpected request attempted outside the local fixture boundary'})
    return row


async def main():
    report = {
        'scope': 'Actual CoursePage/SiteShell/AppFrame and CSS; synthetic school/student/course data; browser requests restricted to the local fixture origin and submissions blocked. This does not verify production permissions or API responses.',
        'synthetic': True,
        'startedAt': datetime.now(timezone.utc).isoformat(),
        'runtime': {'python': sys.version.split()[0], 'playwright': version('playwright')},
        'expectedScenarios': len(CONFIGURATIONS),
        'scenarios': [],
        'passed': False,
    }
    server = None
    try:
        report['sourceHashesBefore'] = verify_source_hashes()
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(OUT)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{server.server_port}'
        async with async_playwright() as playwright:
            options = {'headless': True, 'args': ['--no-sandbox']}
            if os.environ.get('PLAYWRIGHT_EXECUTABLE_PATH'):
                options['executable_path'] = os.environ['PLAYWRIGHT_EXECUTABLE_PATH']
            browser = await playwright.chromium.launch(**options)
            report['runtime']['chromium'] = browser.version
            try:
                for config in CONFIGURATIONS:
                    row = await check_configuration(browser, origin, config)
                    report['scenarios'].append(row)
                    print(json.dumps({'config': config, 'passed': row['passed'], 'failure': row.get('failure')}, ensure_ascii=False), flush=True)
            finally:
                await browser.close()
    except Exception as error:
        report['failure'] = str(error)
    finally:
        if server:
            server.shutdown()
            server.server_close()
        try:
            report['sourceHashesAfter'] = verify_source_hashes()
            assert report.get('sourceHashesBefore') == report['sourceHashesAfter'], 'Source manifest changed during verification'
        except Exception as error:
            report['sourceHashFailure'] = str(error)
        report['passed'] = (
            not report.get('failure') and not report.get('sourceHashFailure')
            and len(report['scenarios']) == len(CONFIGURATIONS)
            and all(row['passed'] for row in report['scenarios'])
        )
        report['finishedAt'] = datetime.now(timezone.utc).isoformat()
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / 'visual-check.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    if not report['passed']:
        print(json.dumps({'passed': False, 'failure': report.get('failure'), 'sourceHashFailure': report.get('sourceHashFailure')}, ensure_ascii=False), flush=True)
        raise SystemExit(1)
    print(f"PASS: {len(report['scenarios'])} configurations; source and bundle hashes unchanged; no external browser requests or submission writes.", flush=True)


if __name__ == '__main__':
    asyncio.run(main())
