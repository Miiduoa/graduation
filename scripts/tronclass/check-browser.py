"""Check the actual built TronClass UI with synthetic, locally fulfilled APIs.

Run after `pnpm --filter web build`. This never authenticates a real account,
contacts a school or enables the production writer. See README.md for setup.
"""
import re
import asyncio
import hashlib
import importlib.util
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.async_api import async_playwright, expect


async def consenting_context(browser, **kwargs):
    """A returning visitor who already acknowledged the cookie notice, so fold checks see the page itself.

    Pages pin their clock to STAMP, so the acknowledgement is dated just before it.
    """
    context = await browser.new_context(**kwargs)
    saved_at = int(datetime.fromisoformat(STAMP.replace('Z', '+00:00')).timestamp() * 1000) - 60_000
    consent = dict(version='2026-12-03', necessary=True, analytics=False, advertising=False,
        savedAt=saved_at, expiresAt=saved_at + 180 * 24 * 60 * 60 * 1000)
    await context.add_init_script('if (!localStorage.getItem("nuni-cookie-preferences-v1")) '
        'localStorage.setItem("nuni-cookie-preferences-v1", ' + json.dumps(json.dumps(consent)) + ');')
    return context


def new_tab(label):
    """A new-tab link's name; browsers may put a space before the label when the link lays out its parts as boxes."""
    return re.compile('^' + re.escape(label) + r'\s?（另開分頁）$')

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / 'apps/web/.next/standalone/apps/web'
OUT = Path(os.environ.get('TRONCLASS_BROWSER_OUTPUT', ROOT / 'artifacts/tronclass-browser')).resolve()
OUT.mkdir(parents=True, exist_ok=True)
NODE = os.environ.get('TRONCLASS_BROWSER_NODE') or shutil.which('node')
MATERIAL_FILES = {
    '301': ('synthetic-material.pdf', 'application/pdf', ROOT/'scripts/document-import/fixtures/text-two-pages.pdf'),
    '302': ('synthetic-course-list.png', 'image/png', ROOT/'scripts/import-ai/fixtures/course-list.png'),
}
REVISION = 'a' * 32
STAMP = '2026-11-18T06:30:00.000Z'
CONNECTION = dict(schoolId='pu', connected=True, revision=REVISION, account='visual-only',
                  userName='合成驗收同學', expiresAt='2026-11-18T18:30:00.000Z', studentKey='d' * 64)
EMPTY = dict(schoolId='pu', connected=False, revision=None, account=None, userName=None, expiresAt=None)
COURSES = [dict(id=12, name='資訊管理專題：校園資料整合與服務設計', code='IM101', teachers=['合成教師'], semester='115-1',
                status='ongoing', courseRole='student', href='https://tronclass.pu.edu.tw/course/12/content'),
           dict(id=13, name='資料庫系統', code='DB101', teachers=['合成教師'], semester='115-1',
                status='ongoing', courseRole='student', href='https://tronclass.pu.edu.tw/course/13/content')]
HOMEWORK = [dict(id=51, courseId=12, courseName=COURSES[0]['name'], title='期末專題報告與設計反思',
                 deadline='2026-12-15T15:59:00.000Z', deadlineLabel='12/15 截止', submitted=False,
                 description='請提交專題報告，說明資料來源、使用流程與實作反思。這是合成介面驗收資料。',
                 href='https://tronclass.pu.edu.tw/course/12/learning-activity#/51'),
            dict(id=52, courseId=13, courseName=COURSES[1]['name'], title='資料庫正規化練習',
                 deadline=None, deadlineLabel='未提供截止時間', submitted=False, description='合成作業',
                 href='https://tronclass.pu.edu.tw/course/13/learning-activity#/52')]
CLARITY_COURSES = [dict(COURSES[0], name='資料庫系統', code='DB101', semester='115-1'),
                   dict(COURSES[1], code='DB201', semester='114-2')]
CLARITY_HOMEWORK = [
    dict(HOMEWORK[0], courseName='資料庫系統', title='近期作業：資料庫設計', deadline='2026-11-19T15:59:00.000Z'),
    dict(HOMEWORK[0], id=54, courseName='資料庫系統', title='先前未交作業', deadline='2026-11-17T15:59:00.000Z'),
    dict(HOMEWORK[0], id=55, courseName='資料庫系統', title='狀態尚待確認作業', deadline='2026-11-16T15:59:00.000Z', submitted=None),
    dict(HOMEWORK[0], id=56, courseName='資料庫系統', title='已繳交的舊作業', deadline='2026-11-15T15:59:00.000Z', submitted=True),
    dict(HOMEWORK[1], title='前一學期作業'),
]
OTHER_ACTIVITIES = [
    dict(id=91, courseId=12, title='專題進度課堂點名', type='attendance',
         href='https://tronclass.pu.edu.tw/course/12/content'),
    dict(id=92, courseId=12, title='本週學習回顧問卷', type='survey',
         href='https://tronclass.pu.edu.tw/course/12/content'),
    dict(id=93, courseId=12, title='期末報告交流討論', type='forum',
         href='https://tronclass.pu.edu.tw/course/12/content'),
    dict(id=94, courseId=12, title='專題線上課堂', type='live',
         href='https://tronclass.pu.edu.tw/course/12/content'),
]


class Fixture:
    def __init__(self, mode, origin):
        self.mode = mode
        self.origin = origin
        self.connected = mode != 'connect'
        self.connection = CONNECTION
        self.tabs = {}
        self.actions = []
        self.blocked_external = []
        self.unhandled = []
        self.last_operation = None
        self.exam_recorded = False
        self.homework_recorded = False
        self.first_overview = True
        self.session_reads = []
        self.school_session_reads = []
        self.courses = CLARITY_COURSES if mode == 'clarity' else COURSES
        self.homework = CLARITY_HOMEWORK if mode == 'clarity' else HOMEWORK
        # None models an older BFF that does not provide an activity index.
        # Per-course payloads also let boundary tests deliberately return an
        # invalid foreign-course row without the fixture silently fixing it.
        self.other_activity_payloads = {12: OTHER_ACTIVITIES, 13: []} if mode == 'clarity' else None
        self.other_activity_feed_failed = False
        self.read_plans = {'status': [], 'courses': [], 'sync': []}
        self.pending_reads = {}
        self.read_started = {}
        self.read_outcomes = []

    def plan_read(self, action, *, tag=None, status=200, tab=None, hold_concurrent=False):
        assert action in self.read_plans
        assert not hold_concurrent or tag
        self.read_plans[action].append(dict(tag=tag, status=status, tab=tab, hold_concurrent=hold_concurrent))
        if tag:
            assert tag not in self.read_started
            self.read_started[tag] = asyncio.Event()

    async def wait_for_read(self, tag):
        await asyncio.wait_for(self.read_started[tag].wait(), timeout=10)

    async def release_read(self, tag):
        pending = self.pending_reads.pop(tag)
        for plans in self.read_plans.values():
            plans[:] = [plan for plan in plans if plan['tag'] != tag]
        for route, result, status, action in pending:
            await self.respond_read(route, result, status)
            self.read_outcomes.append(dict(action=action, tag=tag, status=status, released=True))

    async def respond_read(self, route, result, status):
        if status != 200:
            await route.fulfill(status=status, json=dict(
                error='FORBIDDEN' if status == 401 else 'TRONCLASS_COURSE_ACCESS_DENIED',
                message=f'合成驗收：{status} 課務權限已失效。'))
        else:
            await route.fulfill(json=result)

    async def handle(self, route):
        req = route.request
        url = urlparse(req.url)
        if self.mode == 'clarity' and url.scheme == 'https' and url.netloc == 'tronclass.pu.edu.tw' and url.path in ('/course/12/content', '/course/12/score'):
            # Fulfill locally at the normal school origin. Exercise the second tab without school traffic.
            await route.fulfill(content_type='text/html; charset=utf-8', body='<h1>合成成績頁面</h1>' if url.path.endswith('/score') else '<h1>合成測驗表單</h1>')
            return
        if self.mode == 'blocked' and url.scheme == 'https' and url.netloc == 'tronclass.pu.edu.tw' and url.path == '/course/12/learning-activity':
            await route.fulfill(content_type='text/html; charset=utf-8', body='<h1>合成作業表單</h1>')
            return
        if f'{url.scheme}://{url.netloc}' != self.origin:
            self.blocked_external.append(url.hostname)
            await route.abort()
            return
        if url.path == '/api/nuni/session':
            self.session_reads.append(dict(at=time.monotonic(), method=req.method))
            await route.fulfill(json=dict(authenticated=self.mode != 'guest',
                **({} if self.mode == 'guest' else dict(platformAccountId='pa_00000000-0000-4000-8000-000000000001',
                    isPlatformOperator=False, context=self.tabs.get(req.frame.page, {}).get('context', 'b' * 43)))))
        elif url.path == '/api/schools':
            await route.fulfill(json={'schools': [dict(id='pu', name='靜宜大學', status='open')]})
        elif url.path == '/api/tronclass/school-session':
            tab = self.tabs.get(req.frame.page, {})
            assert self.mode != 'guest' and req.method == 'POST', 'school identity requires a platform session'
            assert req.headers.get('x-campus-session') == tab.get('context', 'b' * 43)
            body = req.post_data_json
            assert isinstance(body, dict) and set(body) == {'expectedRevision'}, body
            assert isinstance(body['expectedRevision'], str) and body['expectedRevision'], body
            # A course-level student role does not prove a campus-level role.
            # Model that explicit server outcome without issuing a fake Firebase
            # credential or letting this new endpoint fall through to a generic 503.
            status, code = 403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED'
            if not self.connected:
                status, code = 401, 'TRONCLASS_RECONNECT_REQUIRED'
            elif body['expectedRevision'] != self.connection['revision']:
                status, code = 409, 'TRONCLASS_BINDING_CHANGED'
            self.school_session_reads.append(dict(tab=tab.get('name'),
                revision=body['expectedRevision'], status=status, error=code))
            payload = dict(error=code)
            if status == 403 and code == 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED':
                payload['schoolVerified'] = True
            await route.fulfill(status=status, json=payload)
        elif url.path == '/api/tronclass/agent-permissions':
            await route.fulfill(json=dict(revision=self.connection['revision'], version=None, updatedAt=None,
                permissions=dict(readCourseData=False, downloadMaterials=False, prepareHomework=False)))
        elif url.path == '/api/tronclass/material-download':
            body = req.post_data_json
            assert body['courseId'] == 12 and body['activityId'] == 71 and body['revision'] == self.connection['revision']
            name, mime, path = MATERIAL_FILES[body['uploadKey']]
            self.actions.append(dict(action='downloadMaterial', uploadKey=body['uploadKey']))
            data = path.read_bytes()
            await route.fulfill(body=data, headers={'Content-Type': mime, 'Content-Length': str(len(data)),
                'Content-Disposition': f"attachment; filename*=UTF-8''{name}"})
        elif url.path == '/api/tronclass':
            if req.method == 'PUT':
                q = {k: v[0] for k, v in parse_qs(url.query).items()}
                data = req.post_data_buffer or b''
                self.actions.append(dict(action='upload', operationId=q['operationId'], fileId=q['fileId']))
                await route.fulfill(json=dict(status='uploaded', fileId=q['fileId'], name=q['name'],
                    size=len(data), contentType=req.headers['content-type'], sha256=hashlib.sha256(data).hexdigest()))
                return
            body = req.post_data_json
            action = body.get('action')
            course_index = self.courses if body.get('courseContextVersion') == 1 else [
                {key: value for key, value in course.items() if key != 'courseRole'}
                for course in self.courses
            ]
            tab = self.tabs.get(req.frame.page, {}).get('name')
            recorded = {k: body[k] for k in ('action', 'courseId', 'homeworkId', 'operationId') if k in body}
            if action == 'course-grades':
                recorded['revision'] = body.get('revision')
            if tab:
                recorded.update(tab=tab, revision=body.get('revision'))
            self.actions.append(recorded)
            if action == 'status':
                result = self.connection if self.connected else EMPTY
            elif action == 'connect':
                self.connected = True
                if self.mode == 'two-tabs':
                    self.connection = dict(CONNECTION, revision='c' * 32, account='visual-replacement',
                        userName='合成乙同學', studentKey='e' * 64)
                    self.courses = [dict(COURSES[0], name='乙帳號的程式設計', code='IT102')]
                    self.homework = [dict(HOMEWORK[0], courseName=self.courses[0]['name'], title='乙帳號的作業')]
                result = self.connection
            elif action == 'disconnect':
                self.connected = False
                result = EMPTY
            elif action == 'courses':
                result = dict(kind='course-index', revision=self.connection['revision'], fetchedAt=STAMP,
                    courses=course_index, errors=[], partial=False)
            elif action == 'exams':
                course = body['courseId']
                assert set(body) == {'action', 'courseId', 'revision'}
                assert body['revision'] == self.connection['revision'] and course in [row['id'] for row in self.courses]
                # One read returns the window, the student's own attempt and any published score.
                done = self.exam_recorded
                result = dict(kind='course-exams', revision=self.connection['revision'], fetchedAt=STAMP, courseId=course,
                    exams=[dict(id=81, courseId=12, courseName=self.courses[0]['name'], title='資料庫期末測驗', kind='exam',
                        opensAt='2026-12-10T01:00:00.000Z', closesAt='2026-12-10T03:00:00.000Z', window='open',
                        attempted=done, attempts=1 if done else 0, score=None,
                        scoreStatus='unpublished' if done else 'none',
                        href='https://tronclass.pu.edu.tw/course/12/content')] if course == 12 else [], partial=False)
            elif action == 'course-grades':
                course = body['courseId']
                assert body['revision'] == self.connection['revision'] and course in [row['id'] for row in self.courses]
                result = dict(source='tronclass', schoolId='pu', courseId=course,
                    revision=self.connection['revision'], fetchedAt=STAMP,
                    totalScore=dict(state='published', score=0), rawScore=dict(state='unpublished', score=None))
            elif action == 'sync':
                course = body.get('courseId')
                if self.mode == 'blocked' and course is None and self.first_overview:
                    self.first_overview = False
                    await route.fulfill(status=504, json=dict(error='TRONCLASS_SOURCE_TIMEOUT',
                        message='全部課程同步逾時，請選一門課程重試。'))
                    return
                result = dict(revision=self.connection['revision'], fetchedAt=STAMP, courses=course_index,
                    homework=[row for row in self.homework if course is None or row['courseId'] == course],
                    announcements=[] if course != 12 else [dict(id=61, courseId=12, courseName=self.courses[0]['name'],
                        title='專題進度說明', content='請在下次課堂分享實作進度。合成公告。', publishedAt=STAMP,
                        source='tronclass', href='https://tronclass.pu.edu.tw/course/12')],
                    materials=[] if course != 12 else [dict(id=71, courseId=12, courseName=self.courses[0]['name'],
                        title='專題報告範本', type='material', href='https://tronclass.pu.edu.tw/course/12/learning-activity#/71',
                        files=[dict(name=file[0], allowDownload=True,
                            downloadHref=f'https://tronclass.pu.edu.tw/api/uploads/{key}/blob') for key, file in MATERIAL_FILES.items()])],
                    errors=[], partial=False)
                if course is not None and self.other_activity_payloads is not None:
                    if self.other_activity_feed_failed:
                        result.update(partial=True, errors=[dict(courseId=course, area='materials',
                            message='合成驗收：校方活動來源暫時無法讀取。')])
                    else:
                        result['otherActivities'] = self.other_activity_payloads.get(course, [])
            elif action == 'announcements':
                # Today's read-only notice digest for the verified binding (shared decoder shape).
                result = dict(kind='announcements', revision=self.connection['revision'], fetchedAt=STAMP,
                    announcements=[dict(id='course:12:61', courseId=12, courseName=self.courses[0]['name'],
                        title='專題進度說明', content='請在下次課堂分享實作進度。合成公告。', publishedAt=STAMP,
                        href='https://tronclass.pu.edu.tw/course/12/content', source='course')],
                    errors=[], partial=False)
            elif action == 'prepare':
                row = next(item for item in self.homework if item['id'] == body['homeworkId'])
                result = dict(source='tronclass', schoolId='pu', courseId=row['courseId'], homeworkId=row['id'],
                    revision=self.connection['revision'], title=row['title'], description=row['description'], deadline=row['deadline'],
                    canSubmit=self.mode == 'flow', blockedReason=None if self.mode == 'flow' else '此學校目前尚未開放在 nuni 繳交，請使用 TronClass 作業頁。',
                    maxFiles=4, maxFileBytes=10485760, allowedContentTypes=['application/pdf', 'text/plain'],
                    rules=dict(status='confirmed', allowsText=True, allowsAttachments=True, maxTotalBytes=20971520), receipt=None)
                if self.homework_recorded and row['courseId'] == 12 and row['id'] == 51:
                    result['history'] = dict(source='tronclass', courseId=12, homeworkId=51, fetchedAt=STAMP,
                        state='available', latestId='902', entries=[dict(id='902', state='submitted', isLatest=True,
                            createdAt=STAMP, content='合成校方版本', contentTruncated=False, attachments=[], hasOtherResources=False)])
            elif action == 'submit':
                self.last_operation = body['operationId']
                result = dict(status='unknown', operationId=self.last_operation, receipt=None)
            elif action == 'recover-operation':
                result = dict(source='tronclass', schoolId='pu', courseId=body['courseId'], homeworkId=body['homeworkId'],
                    revision=self.connection['revision'], operationId=self.last_operation)
            elif action == 'reconcile':
                assert body['operationId'] == self.last_operation, 'must reconcile the original operation'
                result = dict(status='confirmed', operationId=self.last_operation, receipt=None,
                    confirmation=dict(kind='acknowledged-readback', source='tronclass', schoolId='pu',
                        operationId=self.last_operation, submissionId=901, courseId=12, homeworkId=51,
                        confirmedAt=STAMP, sourceRecordedAt=None))
            else:
                self.unhandled.append(url.path + ':' + str(action))
                await route.fulfill(status=501, json={'error': 'UNHANDLED_SYNTHETIC_REQUEST'})
                return
            plans = self.read_plans.get(action, [])
            if plans and (not plans[0]['tab'] or plans[0]['tab'] == tab):
                plan = plans[0]
                if not plan['hold_concurrent']:
                    plans.pop(0)
                if plan['tag']:
                    self.pending_reads.setdefault(plan['tag'], []).append((route, result, plan['status'], action))
                    self.read_started[plan['tag']].set()
                else:
                    await self.respond_read(route, result, plan['status'])
                    self.read_outcomes.append(dict(action=action, status=plan['status'], released=True))
                return
            await route.fulfill(json=result)
        elif url.path.startswith('/api/') or url.path.startswith('/auth/'):
            # Ancillary site chrome is isolated from real services as well.
            await route.fulfill(status=503, json={'error': 'VISUAL_FIXTURE_NOT_CONFIGURED'})
        else:
            await route.continue_()


async def capture(page, name, report, theme):
    await page.evaluate('document.fonts.ready')
    metrics = await page.evaluate('''() => ({
        width:innerWidth, scrollWidth:document.documentElement.scrollWidth,
        theme:document.documentElement.getAttribute('data-theme'),
        rootFontSize:parseFloat(getComputedStyle(document.documentElement).fontSize),
        horizontalOverflow:document.documentElement.scrollWidth > innerWidth + 1,
        overflowingElements:[...document.querySelectorAll('main input,main textarea,main button,main select,main article')]
          .filter(e=>{const b=e.getBoundingClientRect(); return b.width>0 && (b.left < -1 || b.right > innerWidth+1)})
          .map(e=>e.tagName+':'+(e.getAttribute('aria-label')||e.textContent||'').slice(0,80))
    })''')
    await page.screenshot(path=str(OUT / f'{name}.png'), full_page=True)
    report['captures'].append(dict(name=name, **metrics))
    assert metrics['theme'] == theme, f'{name}: theme was not applied'
    assert not metrics['horizontalOverflow'], f'{name}: horizontal overflow {metrics}'
    assert not metrics['overflowingElements'], f'{name}: clipped controls {metrics}'


async def expect_unverified_school_identity(page, fixture):
    alert = page.get_by_role('alert', name='校園身分同步', exact=True)
    await expect(alert).to_contain_text('學校帳號已連結，目前尚未取得學生或教師身分。')
    retry = alert.get_by_role('button', name='重新確認校園身分', exact=True)
    await expect(retry).to_be_enabled()
    placement = await alert.evaluate('''node => {
        const shell = node.closest('[data-workspace-shell="true"]');
        const header = shell?.querySelector(':scope > header');
        const box = node.getBoundingClientRect();
        const headerBox = header?.getBoundingClientRect();
        const navigation = shell?.querySelector('nav[aria-label="主要導覽"]')?.getBoundingClientRect();
        return {
            afterHeader: Boolean(header && (header.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)),
            position: getComputedStyle(node).position,
            belowHeader: Boolean(headerBox && box.top >= headerBox.bottom),
            clearOfRail: !navigation || navigation.width >= innerWidth / 2 || box.left >= navigation.right,
            left: box.left, right: box.right, width: innerWidth
        };
    }''')
    assert placement['afterHeader'] and placement['belowHeader'], ('School identity notice must follow the page header', placement)
    assert placement['position'] not in ('fixed', 'absolute'), placement
    assert placement['clearOfRail'] and placement['left'] >= 0 and placement['right'] <= placement['width'], placement
    assert (await retry.bounding_box())['height'] >= 44
    tab = fixture.tabs.get(page, {}).get('name')
    assert any(row['tab'] == tab and row['revision'] == fixture.connection['revision'] and
               row['status'] == 403 and row['error'] == 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED'
               for row in fixture.school_session_reads), fixture.school_session_reads


async def expect_narrow_school_identity_notice(page, fixture, prefix, report, theme):
    viewport = dict(page.viewport_size)
    screenshot = f'{prefix}-320-notice.png'
    try:
        await page.set_viewport_size(dict(viewport, width=320))
        await expect_unverified_school_identity(page, fixture)
        await page.evaluate('document.fonts.ready')
        notice = page.get_by_role('alert', name='校園身分同步', exact=True)
        metrics = await notice.evaluate('''node => {
            const text = node.querySelector('p');
            const button = node.querySelector('button');
            const box = node.getBoundingClientRect();
            const textBox = text.getBoundingClientRect();
            const buttonBox = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(text);
            const textRects = [...range.getClientRects()];
            const textStyle = getComputedStyle(text);
            return {
                width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
                notice: box.toJSON(), text: textBox.toJSON(), retry: buttonBox.toJSON(),
                textScrollWidth: text.scrollWidth, textClientWidth: text.clientWidth,
                textScrollHeight: text.scrollHeight, textClientHeight: text.clientHeight,
                textRects: textRects.map(rect => rect.toJSON()),
                textRectsInsideNotice: textRects.length > 0 && textRects.every(rect =>
                    rect.left >= box.left && rect.right <= box.right && rect.top >= box.top && rect.bottom <= box.bottom),
                textClearOfRetry: textRects.every(rect => rect.right <= buttonBox.left || rect.left >= buttonBox.right ||
                    rect.bottom <= buttonBox.top || rect.top >= buttonBox.bottom),
                textStyle: { fontFamily: textStyle.fontFamily, fontSize: textStyle.fontSize,
                    lineHeight: textStyle.lineHeight, overflowX: textStyle.overflowX, overflowY: textStyle.overflowY,
                    textOverflow: textStyle.textOverflow, lineClamp: textStyle.webkitLineClamp },
                fullMessageVisible: text.scrollWidth <= text.clientWidth && text.scrollHeight <= text.clientHeight,
                textInsideNotice: textBox.left >= box.left && textBox.right <= box.right &&
                    textBox.top >= box.top && textBox.bottom <= box.bottom,
                retryInsideNotice: buttonBox.left >= box.left && buttonBox.right <= box.right &&
                    buttonBox.top >= box.top && buttonBox.bottom <= box.bottom
            };
        }''')
        layout = dict(name=prefix, theme=theme, screenshot=screenshot, passed=False, **metrics)
        report.setdefault('schoolNoticeLayouts', []).append(layout)
        await page.screenshot(path=str(OUT / screenshot), full_page=True)
        assert metrics['width'] == 320 and metrics['scrollWidth'] <= metrics['width'] + 1, metrics
        assert metrics['fullMessageVisible'] and metrics['textInsideNotice'] and metrics['retryInsideNotice'], metrics
        assert metrics['retry']['height'] >= 44, metrics
        assert metrics['textRectsInsideNotice'] and metrics['textClearOfRetry'], metrics
        layout['passed'] = True
    except AssertionError as error:
        # Only these additional 320px checks collect failures. The final hard
        # gate still fails the run after all existing journeys have been tried.
        await page.screenshot(path=str(OUT / screenshot), full_page=True)
        report.setdefault('schoolNoticeFailures', []).append(dict(name=prefix, theme=theme,
            screenshot=screenshot, error=str(error)))
    finally:
        await page.set_viewport_size(viewport)


def assert_narrow_school_identity_notice_results(report):
    assert not report.get('schoolNoticeFailures'), report['schoolNoticeFailures']
    layouts = report.get('schoolNoticeLayouts', [])
    assert [(row['name'], row['theme']) for row in layouts] == [
        ('390-light-connect', 'light'), ('390-dark-connect', 'dark')], layouts
    assert all(row.get('passed') for row in layouts), layouts


async def read_material_previews(page):
    await page.get_by_role('button', name='閱讀 PDF 文字 synthetic-material.pdf', exact=True).click()
    preview = page.get_by_role('region', name='synthetic-material.pdf 文字預覽')
    await expect(preview).to_contain_text('English 3 A', timeout=30000)
    await preview.get_by_role('button', name='下一頁', exact=True).click()
    await expect(preview).to_contain_text('History')
    await expect(preview.get_by_role('button', name='下一頁', exact=True)).to_be_disabled()
    await preview.get_by_role('button', name='上一頁', exact=True).click()
    await expect(preview).to_contain_text('English 3 A')
    await page.get_by_role('button', name='關閉預覽 synthetic-material.pdf', exact=True).click()
    await expect(preview).to_have_count(0)
    await page.get_by_role('button', name='預覽圖片 synthetic-course-list.png', exact=True).click()
    image = page.get_by_role('img', name='synthetic-course-list.png', exact=True)
    await expect(image).to_be_visible()
    assert await image.evaluate('async node => { await node.decode(); return node.naturalWidth > 0; }')
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    await page.get_by_role('button', name='關閉預覽 synthetic-course-list.png', exact=True).click()
    await expect(image).to_have_count(0)


async def expect_recovered_draft(page, prefix, report):
    try:
        await expect(page.get_by_label('作業內容', exact=True)).to_have_value(
            '合成介面驗收：校園課程整合與個人學習反思。')
    except Exception as error:
        # These pages and API responses are entirely synthetic. Preserve the
        # failing state before Playwright closes the context, so a remount is
        # distinguishable from a slow or rejected assignment read.
        failure = dict(scenario=prefix, originalError=str(error), captureErrors=[])
        report['failedDraftRecovery'] = failure
        try:
            failure['url'] = page.url
        except Exception as capture_error:
            failure['captureErrors'].append('url: ' + str(capture_error))
        for key, read in [
            ('visibleText', lambda: page.locator('body').inner_text()),
            ('lifecycle', lambda: page.evaluate('window.__tronclassFixtureLifecycle || []')),
            ('domFile', page.content),
        ]:
            try:
                value = await asyncio.wait_for(read(), timeout=3)
                if key == 'domFile':
                    name = f'{prefix}-failed-draft.html'
                    (OUT / name).write_text(value, encoding='utf-8')
                    failure[key] = name
                else:
                    failure[key] = value
            except Exception as capture_error:
                failure['captureErrors'].append(key + ': ' + str(capture_error))
        try:
            name = f'{prefix}-failed-draft.png'
            await page.screenshot(path=str(OUT / name), full_page=True, timeout=3000)
            failure['screenshot'] = name
        except Exception as capture_error:
            failure['captureErrors'].append('screenshot: ' + str(capture_error))
        raise


async def expect_kept_coursework(page, status, release_pending=None):
    await expect(page.get_by_text(f'合成驗收：{status} 課務權限已失效。')).to_be_visible()
    await expand_course_switcher(page)
    await expect(page.locator('#tronclass-course')).to_be_visible()
    await page.locator('#tronclass-course').focus()
    await page.locator('#tronclass-course').press('Escape')
    await expect(page.get_by_text('切換課程', exact=True)).to_be_focused()
    await expect(page.locator('#tronclass-course')).to_be_hidden()
    await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
    if release_pending is not None:
        await expect(page.locator('#tronclass-homework-12-51')).to_be_disabled()
        await release_pending()
    await page.locator('#tronclass-homework-12-51').click()
    await expect(page.get_by_label('作業內容', exact=True)).to_have_value('合成草稿：保留已核對的作業')
    await expect(page.get_by_role('list', name='作業清單', exact=True)).to_be_hidden()
    await page.get_by_role('button', name='返回作業清單', exact=True).click()
    await expect(page.locator('#tronclass-homework-12-51')).to_be_focused()


async def run_clarity_scenario(browser, origin, report, width, theme, status, denied_action):
    prefix = f'{width}-{theme}-text200-clarity'
    context = await consenting_context(browser, viewport=dict(width=width, height=740),
        color_scheme=theme, reduced_motion='reduce', service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei')
    await context.add_init_script('localStorage.setItem("campus-web-preferences", JSON.stringify({appearance:{theme:'+json.dumps(theme)+',animations:false}}));')
    fixture = Fixture('clarity', origin)
    await context.route('**/*', fixture.handle)
    page = await context.new_page()
    await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
    page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
    page.on('console', lambda message: report['consoleErrors'].append(message.text)
        if message.type == 'error' else None)
    report['activeScenario'] = dict(name=prefix, actions=fixture.actions,
        sessionReads=fixture.session_reads, schoolSessionReads=fixture.school_session_reads,
        readOutcomes=fixture.read_outcomes, unhandled=fixture.unhandled)
    await page.goto(origin+'/tronclass', wait_until='networkidle')
    await expect_unverified_school_identity(page, fixture)
    # This exercises 200% root text, not a smaller viewport pretending to be zoom.
    await page.add_style_tag(content='html { font-size: 200% !important; }')
    await expect(page.locator('html')).to_have_css('font-size', '32px')
    await expect(page.get_by_role('heading', name='我的課程', exact=True)).to_be_visible()
    directory = page.get_by_role('list', name='課程清單', exact=True)
    current = page.get_by_role('button', name='開啟 資料庫系統 · 115-1 · DB101', exact=True)
    earlier = page.get_by_role('button', name='開啟 資料庫系統 · 114-2 · DB201', exact=True)
    await expect(directory.get_by_role('button')).to_have_count(2)
    await expect(current).to_contain_text('115-1 · DB101 · 合成教師')
    await expect(earlier).to_contain_text('114-2 · DB201 · 合成教師')
    await expect(page.locator('#tronclass-course option[value="12"]')).to_have_text('資料庫系統 · 115-1 · DB101')
    await expect(page.locator('#tronclass-course option[value="13"]')).to_have_text('資料庫系統 · 114-2 · DB201')
    assert not any(item['action'] == 'sync' for item in fixture.actions), fixture.actions
    await capture(page, prefix+'-directory', report, theme)

    # The wrapping label also contains option text. Match the browser's
    # accessible combobox name rather than the label element's full text.
    semester_filter = page.get_by_role('combobox', name='學期', exact=True)
    await semester_filter.select_option('114-2')
    await expect(directory.get_by_role('button')).to_have_count(1)
    await expect(earlier).to_be_visible()
    await expect(current).to_have_count(0)
    await semester_filter.select_option('all')
    await page.get_by_label('尋找課程', exact=True).fill('DB201')
    await expect(directory.get_by_role('button')).to_have_count(1)
    await earlier.click()
    await expect(page.locator('#tronclass-homework-13-52')).to_be_visible()
    await expect(directory).to_have_count(0)
    await expect(page.locator('#tronclass-courses-heading + p')).to_contain_text('114-2 · DB201 · 合成教師')
    await page.get_by_role('button', name='返回課程清單', exact=True).click()
    await expect(page.get_by_role('heading', name='我的課程', exact=True)).to_be_focused()
    await expect(directory).to_be_visible()
    await page.get_by_label('尋找課程', exact=True).fill('')
    await current.click()
    await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
    await expect(directory).to_have_count(0)
    await expect(page.locator('#tronclass-courses-heading + p')).to_contain_text('115-1 · DB101 · 合成教師')
    work = page.get_by_role('list', name='作業清單', exact=True)
    titles = await work.get_by_role('heading').all_text_contents()
    assert titles.index('近期作業：資料庫設計') < titles.index('先前未交作業'), titles
    await expect_homework_filter(page, 'overdue', '已過截止', 1)
    await expect_homework_filter(page, 'unknown', '狀態待確認', 1)
    await expect_homework_filter(page, 'submitted', '已繳交', 1)
    await expect(page.get_by_text('修課學生', exact=True)).to_be_visible()
    await expect_homework_filter(page, 'teaching', '授課作業', 0)
    await capture(page, prefix+'-course', report, theme)

    await page.get_by_role('button', name='測驗', exact=True).click()
    exam = page.get_by_role('list', name='測驗清單').get_by_role('listitem')
    await expect(exam.get_by_role('heading', name='資料庫期末測驗', exact=True)).to_be_visible()
    await expect(exam).to_contain_text('09:00')
    await expect(exam).to_contain_text('11:00')
    await expect(exam.get_by_text('尚未作答', exact=True)).to_be_visible()
    answer = exam.get_by_role('link', name='到 TronClass 作答')
    await expect(answer).to_have_attribute('href', 'https://tronclass.pu.edu.tw/course/12/content')
    assert parse_qs(urlparse(page.url).query).get('view') == ['exams']
    # Large text may wrap the row but each short navigation label stays on one line.
    assert await page.get_by_role('group', name='課程資料類型').get_by_role('button').evaluate_all(
        """buttons => buttons.every(button => {
            const range = document.createRange();
            range.selectNodeContents(button);
            return range.getClientRects().length === 1;
        })""")
    await capture(page, prefix+'-course-exams', report, theme)
    reads = sum(action['action'] == 'exams' for action in fixture.actions)
    async with context.expect_page() as opened:
        await answer.click()
    school_page = await opened.value
    await expect(school_page.get_by_role('heading', name='合成測驗表單')).to_be_visible()
    await expect(school_page).to_have_url('https://tronclass.pu.edu.tw/course/12/content')
    fixture.exam_recorded = True
    await school_page.close()
    await page.bring_to_front()
    # A finished attempt is never assumed: the student re-reads what the school recorded.
    await page.get_by_role('button', name='重新讀取測驗', exact=True).click()
    await expect(exam.get_by_text('已作答 · 成績尚未公布', exact=True)).to_be_visible()
    await expect(exam.get_by_role('link', name='在 TronClass 查看')).to_be_visible()
    assert sum(action['action'] == 'exams' for action in fixture.actions) == reads + 1
    assert not any(action['action'] in ('submit', 'upload') for action in fixture.actions)
    await capture(page, prefix+'-school-exam-return', report, theme)
    await page.get_by_role('button', name='成績與其他活動', exact=True).click()
    await expect(page).to_have_url(origin+'/tronclass?campus=pu&courseId=12&view=school')
    await expect(page.get_by_role('list', name='作業清單', exact=True)).to_have_count(0)
    sync_reads = sum(action['action'] == 'sync' for action in fixture.actions)
    grades = page.get_by_role('region', name='本人成績', exact=True)
    await expect(grades.get_by_text('課程總成績', exact=True).locator('..')).to_have_text('課程總成績0 分')
    await expect(grades.get_by_text('原始成績', exact=True).locator('..')).to_have_text('原始成績尚未公布')
    grade_reads = [row for row in fixture.actions if row['action'] == 'course-grades']
    assert len(grade_reads) == 1 and grade_reads[0]['courseId'] == 12
    assert grade_reads[0]['revision'] == REVISION
    await expect_activity_index(page)
    score_link = page.get_by_role('link', name='查看 資料庫系統 的課程成績（校方頁面，另開分頁）', exact=True)
    await expect(score_link).to_have_attribute('href', 'https://tronclass.pu.edu.tw/course/12/score#/')
    await capture(page, prefix+'-school-activities', report, theme)
    async with context.expect_page() as opened:
        await score_link.click()
    school_page = await opened.value
    await expect(school_page.get_by_role('heading', name='合成成績頁面')).to_be_visible()
    await page.evaluate("window.dispatchEvent(new Event('blur'))")
    await school_page.close()
    await page.bring_to_front()
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(page.get_by_text('已返回課程。', exact=True)).to_be_visible()
    await expect(grades.get_by_text('課程總成績', exact=True).locator('..')).to_have_text('課程總成績0 分')
    assert len([row for row in fixture.actions if row['action'] == 'course-grades']) == len(grade_reads) + 1
    await expect(page.get_by_role('button', name='成績與其他活動', exact=True)).to_have_attribute('aria-pressed', 'true')
    assert sum(action['action'] == 'sync' for action in fixture.actions) == sync_reads + 1
    assert not any(action['action'] in ('submit', 'upload') for action in fixture.actions)
    await page.get_by_role('button', name='作業', exact=True).click()

    await select_homework_filter(page, 'overdue', '已過截止', 1)
    await expect(work.get_by_role('listitem')).to_have_count(1)
    await expect(work.get_by_role('heading', name='先前未交作業', exact=True)).to_be_visible()
    await expect(work.get_by_text('已過截止・未繳交', exact=True)).to_be_visible()
    await page.get_by_text('作業狀態說明', exact=True).focus()
    await page.get_by_text('作業狀態說明', exact=True).press('Enter')
    await expect(page.get_by_text('修課待繳交優先；授課作業另外標示。課程身分或繳交狀態未確認時，請開啟作業核對。是否仍可補交，請開啟作業確認。', exact=True)).to_be_visible()
    await capture(page, prefix+'-past-deadline', report, theme)
    await page.locator('#tronclass-search').fill('不屬於下一門課的搜尋詞')
    await select_course(page, '13')
    await expect(page.locator('#tronclass-homework-13-52')).to_be_visible()
    await expect(page.locator('#tronclass-search')).to_have_value('')
    await expect_homework_filter(page, 'all', '全部作業', 1, selected=True)
    await expect(page.get_by_role('button', name='作業', exact=True)).to_have_attribute('aria-pressed', 'true')
    await expect(work.get_by_role('listitem')).to_have_count(1)
    await capture(page, prefix+'-switched-course', report, theme)

    await select_course(page, '12')
    await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
    await page.locator('#tronclass-search').fill('近期作業')
    await page.get_by_role('button', name='公告', exact=True).click()
    await expect(page.locator('#tronclass-search')).to_have_value('')
    await expect(page.get_by_role('heading', name='專題進度說明', exact=True)).to_be_visible()
    await page.get_by_role('button', name='作業', exact=True).click()
    await page.locator('#tronclass-homework-12-51').click()
    await page.get_by_label('作業內容', exact=True).fill('合成草稿：保留已核對的作業')
    await page.get_by_role('button', name='返回作業清單', exact=True).click()
    fixture.plan_read('sync', status=status)
    await page.get_by_role('button', name='重新讀取這門課', exact=True).click()
    await expect_kept_coursework(page, status)
    await capture(page, prefix+f'-denied-{status}', report, theme)

    # Restore a verified directory and course before exercising concurrent reads.
    await page.get_by_role('button', name='返回課程清單', exact=True).click()
    await page.get_by_role('button', name='重新讀取課程清單', exact=True).click()
    await expect(current).to_be_visible()
    await current.click()
    await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
    if denied_action == 'sync':
        fixture.plan_read('courses', tag='late-directory')
        fixture.plan_read('sync', status=status)
        await expand_course_switcher(page)
        await page.get_by_role('button', name='重新讀取課程清單', exact=True).click()
        await fixture.wait_for_read('late-directory')
        await page.get_by_role('button', name='重新讀取這門課', exact=True).click()
        await expect_kept_coursework(page, status)
        await fixture.release_read('late-directory')
    else:
        fixture.plan_read('courses', tag='denied-directory', status=status)
        fixture.plan_read('sync', tag='late-course')
        await expand_course_switcher(page)
        await page.get_by_role('button', name='重新讀取課程清單', exact=True).click()
        await fixture.wait_for_read('denied-directory')
        await page.get_by_role('button', name='重新讀取這門課', exact=True).click()
        await fixture.wait_for_read('late-course')
        await fixture.release_read('denied-directory')
        await expect_kept_coursework(page, status, lambda: fixture.release_read('late-course'))
    # Give the late route and any resulting rendering two actual animation frames.
    await page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
    await capture(page, prefix+f'-late-read-after-{status}', report, theme)
    assert not fixture.pending_reads, fixture.pending_reads
    assert not any(fixture.read_plans.values()), fixture.read_plans
    assert not fixture.unhandled, fixture.unhandled
    assert not any(item['action'] in ('connect', 'disconnect', 'upload', 'submit') for item in fixture.actions), fixture.actions
    report['scenarios'].append(dict(name=prefix, textScale='200% root text', actions=fixture.actions,
        sessionReads=fixture.session_reads, schoolSessionReads=fixture.school_session_reads, readOutcomes=fixture.read_outcomes,
        checks=['same-name courses expose semester and code', 'directory is replaced by the selected course and restored on return',
            'course and tab changes reset task search and submission filters', 'past deadlines remain distinct from unknown and submitted states',
            f'{status} keeps the last-good list and the original draft on reopening', f'late successful reads can restore content after a {denied_action} denial'],
        externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external)), passed=True))
    await context.close()
    report.pop('activeScenario', None)


async def expect_activity_index(page):
    region = page.get_by_role('region', name='活動清單', exact=True)
    activities = region.get_by_role('list', name='其他活動清單', exact=True)
    await expect(activities.get_by_role('listitem')).to_have_count(len(OTHER_ACTIVITIES))
    for row in OTHER_ACTIVITIES:
        item = activities.get_by_role('listitem').filter(has=page.get_by_text(row['title'], exact=True))
        await expect(item).to_be_visible()
        link = item.get_by_role('link', name=new_tab(f"到校方課程查看：{row['title']}"))
        await expect(link).to_have_attribute('href', row['href'])
        await expect(link).to_have_attribute('target', '_blank')
    for label in ['點名', '問卷', '討論']:
        await expect(activities.get_by_text(label, exact=True)).to_be_visible()
    await expect(region.get_by_text('請在校方課程中選擇要操作的活動。', exact=True)).to_be_visible()
    await expect(region.get_by_text('已完成', exact=True)).to_have_count(0)
    await expect(region.get_by_text('已送出', exact=True)).to_have_count(0)
    return region


async def run_activity_index_scenario(browser, origin, report, width, theme):
    name = f'{width}-{theme}-activity-index'
    context = await consenting_context(browser, viewport=dict(width=width, height=844),
        color_scheme=theme, reduced_motion='reduce', service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei')
    await context.add_init_script('localStorage.setItem("campus-web-preferences", JSON.stringify({appearance:{theme:'+json.dumps(theme)+',animations:false}}));')
    fixture = Fixture('clarity', origin)
    await context.route('**/*', fixture.handle)
    page = await context.new_page()
    await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
    page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
    page.on('console', lambda message: report['consoleErrors'].append(message.text)
        if message.type == 'error' else None)
    report['activeScenario'] = dict(name=name, actions=fixture.actions,
        schoolSessionReads=fixture.school_session_reads, readOutcomes=fixture.read_outcomes, unhandled=fixture.unhandled)
    try:
        # A direct activity-tab entry must request this course's snapshot too.
        await page.goto(origin+'/tronclass?campus=pu&courseId=12&view=school', wait_until='networkidle')
        await expect_unverified_school_identity(page, fixture)
        region = await expect_activity_index(page)
        grades = page.get_by_role('region', name='本人成績', exact=True)
        await expect(grades.get_by_text('課程總成績', exact=True).locator('..')).to_have_text('課程總成績0 分')
        assert [row.get('courseId') for row in fixture.actions if row['action'] == 'sync'] == [12]
        await capture(page, name+'-available', report, theme)

        # Opening the generic same-course source and returning cannot mark an
        # activity as completed or trigger a school writer.
        async with context.expect_page() as opened:
            await region.get_by_role('link', name=new_tab(f"到校方課程查看：{OTHER_ACTIVITIES[0]['title']}")).click()
        school_page = await opened.value
        await expect(school_page).to_have_url('https://tronclass.pu.edu.tw/course/12/content')
        await page.evaluate("window.dispatchEvent(new Event('blur'))")
        await school_page.close()
        await page.bring_to_front()
        await page.evaluate("window.dispatchEvent(new Event('focus'))")
        await expect(page.get_by_text('已返回課程。', exact=True)).to_be_visible()
        await expect_activity_index(page)

        refresh = region.get_by_role('button', name='重新讀取活動清單', exact=True)
        fixture.other_activity_payloads = None
        await refresh.click()
        await expect(region.get_by_text('目前無法確認這門課的其他活動。可重新讀取，或到校方課程查看。', exact=True)).to_be_visible()
        await expect(region.get_by_role('list', name='其他活動清單', exact=True)).to_have_count(0)
        await expect(region.get_by_text('這次同步沒有列出其他活動。完整內容請到校方課程查看。', exact=True)).to_have_count(0)
        await capture(page, name+'-legacy-unavailable', report, theme)

        fixture.other_activity_payloads = {12: [], 13: []}
        await refresh.click()
        await expect(region.get_by_text('這次同步沒有列出其他活動。完整內容請到校方課程查看。', exact=True)).to_be_visible()
        await capture(page, name+'-known-empty', report, theme)

        fixture.other_activity_payloads = {12: OTHER_ACTIVITIES, 13: []}
        fixture.other_activity_feed_failed = True
        await refresh.click()
        await expect(region.get_by_role('alert')).to_contain_text('部分課程來源未完整讀取，活動清單仍無法確認。')
        await expect(region.get_by_text('合成驗收：校方活動來源暫時無法讀取。', exact=True)).to_be_visible()
        await expect(region.get_by_text('這次同步沒有列出其他活動。完整內容請到校方課程查看。', exact=True)).to_have_count(0)
        await expect(region.get_by_role('list', name='其他活動清單', exact=True)).to_have_count(0)
        await expect(grades.get_by_text('課程總成績', exact=True).locator('..')).to_have_text('課程總成績0 分')
        await capture(page, name+'-feed-unavailable', report, theme)

        fixture.other_activity_feed_failed = False
        fixture.other_activity_payloads = {12: [dict(OTHER_ACTIVITIES[0], courseId=13,
            href='https://tronclass.pu.edu.tw/course/13/content')], 13: []}
        await refresh.click()
        await expect(region.get_by_role('alert')).to_be_visible()
        await expect(region.get_by_role('list', name='其他活動清單', exact=True)).to_have_count(0)
        await expect(grades.get_by_text('課程總成績', exact=True).locator('..')).to_have_text('課程總成績0 分')
        await capture(page, name+'-foreign-course-rejected', report, theme)

        fixture.other_activity_payloads = {12: OTHER_ACTIVITIES, 13: []}
        await refresh.click()
        await expect_activity_index(page)
        fixture.plan_read('sync', tag='late-activity-course')
        await refresh.click()
        await fixture.wait_for_read('late-activity-course')
        await select_course(page, '13')
        await expect(page.locator('#tronclass-homework-13-52')).to_be_visible()
        await page.get_by_role('button', name='成績與其他活動', exact=True).click()
        await expect(region.get_by_text('這次同步沒有列出其他活動。完整內容請到校方課程查看。', exact=True)).to_be_visible()
        await fixture.release_read('late-activity-course')
        await page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        await expect(region.get_by_role('list', name='其他活動清單', exact=True)).to_have_count(0)
        await expect(region.get_by_text(OTHER_ACTIVITIES[0]['title'], exact=True)).to_have_count(0)
        await capture(page, name+'-late-course-read', report, theme)
        assert not fixture.pending_reads and not any(fixture.read_plans.values())
        assert not fixture.unhandled, fixture.unhandled
        assert not any(row['action'] in ('connect', 'disconnect', 'upload', 'submit') for row in fixture.actions)
        report['scenarios'].append(dict(name=name, actions=fixture.actions,
            schoolSessionReads=fixture.school_session_reads, readOutcomes=fixture.read_outcomes,
            checks=['direct school tab reads the selected course snapshot', 'known activities retain type and same-course source',
                'return is not a completion receipt', 'legacy missing field is not a known empty list',
                'feed failure hides old activities while preserving independently read grades',
                'foreign-course payload is rejected', 'late old-course response cannot restore its activity list'],
            externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external)), passed=True))
    finally:
        await context.close()
    report.pop('activeScenario', None)


async def run_two_tab_scenario(browser, origin, report, width, theme):
    prefix = f'{width}-{theme}-two-tabs-binding'
    context = await consenting_context(browser, viewport=dict(width=width, height=1000 if width > 500 else 844),
        color_scheme=theme, reduced_motion='reduce', service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei')
    await context.add_init_script('localStorage.setItem("campus-web-preferences", JSON.stringify({appearance:{theme:'+json.dumps(theme)+',animations:false}}));')
    # Observe native messages without replacing their transport or injecting events.
    await context.add_init_script('''(() => {
        const messages = [];
        window.__tronclassBroadcasts = messages;
        const send = BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage = function(data) {
            messages.push({name:this.name, data:structuredClone(data)});
            return send.call(this, data);
        };
    })();''')
    fixture = Fixture('two-tabs', origin)
    await context.route('**/*', fixture.handle)
    mutator = await context.new_page()
    observer = await context.new_page()
    fixture.tabs = {mutator: dict(name='mutator', context='b' * 43),
                    observer: dict(name='observer', context='c' * 43)}
    report['activeScenario'] = dict(name=prefix, actions=fixture.actions,
        sessionReads=fixture.session_reads, schoolSessionReads=fixture.school_session_reads,
        readOutcomes=fixture.read_outcomes, unhandled=fixture.unhandled)
    try:
        for page in [mutator, observer]:
            await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
            page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
            page.on('console', lambda message: report['consoleErrors'].append(message.text)
                if message.type == 'error' else None)
            await page.goto(origin+'/tronclass', wait_until='networkidle')
            await expect_unverified_school_identity(page, fixture)
            await select_course(page, '12')
            await expect(page.get_by_role('heading', name=HOMEWORK[0]['title'], exact=True)).to_be_visible()
        await observer.locator('#tronclass-homework-12-51').click()
        await expect(observer.get_by_label('作業內容', exact=True)).to_be_visible()
        await observer.get_by_label('作業內容', exact=True).fill('甲帳號的合成草稿，換成乙帳號後須清除。')
        await capture(observer, prefix+'-original-editor', report, theme)

        # Pause only the receiving tab's status read. The previous course and
        # editor must disappear while the server's next response is still held.
        # Both the coursework provider and the school identity bridge read
        # status. Hold every concurrent read until the explicit release.
        fixture.plan_read('status', tag='remote-disconnect', tab='observer', hold_concurrent=True)
        await mutator.get_by_text('連線設定', exact=True).click()
        await mutator.get_by_role('button', name='解除連接', exact=True).click()
        await mutator.get_by_role('button', name='確認解除連接', exact=True).click()
        await fixture.wait_for_read('remote-disconnect')
        await expect(observer.locator('#tronclass-course')).to_have_count(0)
        await expect(observer.get_by_role('list', name='作業清單', exact=True)).to_have_count(0)
        await expect(observer.get_by_label('作業內容', exact=True)).to_have_count(0)
        await capture(observer, prefix+'-cleared-before-status', report, theme)
        await fixture.release_read('remote-disconnect')
        await expect(observer.get_by_label('學校密碼')).to_be_visible()

        fixture.plan_read('status', tag='remote-reconnect', tab='observer', hold_concurrent=True)
        await mutator.get_by_label('學校帳號').fill('visual-replacement')
        await mutator.get_by_label('學校密碼').fill('synthetic-not-a-real-password')
        await mutator.get_by_role('button', name='連接 TronClass', exact=True).click()
        await fixture.wait_for_read('remote-reconnect')
        await expect(observer.locator('#tronclass-course')).to_have_count(0)
        before_consent = [row for row in fixture.actions if row.get('tab') == 'observer' and row['action'] in ('courses', 'sync')]
        await fixture.release_read('remote-reconnect')
        confirmation = observer.get_by_role('button', name='繼續讀取目前帳號的課程', exact=True)
        await expect(confirmation).to_be_visible()
        await expect(observer.get_by_text('合成乙同學 · visual-replacement', exact=True)).to_be_visible()
        await expect(observer.locator('#tronclass-course')).to_have_count(0)
        await expect(observer.get_by_role('heading', name=HOMEWORK[0]['title'], exact=True)).to_have_count(0)
        assert [row for row in fixture.actions if row.get('tab') == 'observer' and row['action'] in ('courses', 'sync')] == before_consent
        await capture(observer, prefix+'-replacement-consent', report, theme)

        await confirmation.click()
        await expect(observer.get_by_role('button', name='開啟 乙帳號的程式設計 · 115-1 · IT102', exact=True)).to_be_visible()
        await select_course(observer, '12')
        await expect(observer.get_by_role('heading', name='乙帳號的作業', exact=True)).to_be_visible()
        await expect_unverified_school_identity(observer, fixture)
        await expect(observer.get_by_role('heading', name=HOMEWORK[0]['title'], exact=True)).to_have_count(0)
        await expect(observer.get_by_label('作業內容', exact=True)).to_have_count(0)
        await expect(observer.get_by_role('heading', name='本頁保留的作業草稿', exact=True)).to_have_count(0)
        reads = [row for row in fixture.actions if row.get('tab') == 'observer' and row['action'] in ('courses', 'sync')]
        accepted = reads[len(before_consent):]
        assert [row['action'] for row in accepted] == ['courses', 'sync'], accepted
        assert all(row['revision'] == fixture.connection['revision'] for row in accepted), accepted
        await capture(observer, prefix+'-confirmed-replacement', report, theme)

        broadcasts = [row for row in await mutator.evaluate('window.__tronclassBroadcasts')
            if row['name'].startswith('["nuni-tronclass-connection",')]
        assert len(broadcasts) >= 2, broadcasts
        expected_channel = json.dumps(['nuni-tronclass-connection', 'platform',
            'pa_00000000-0000-4000-8000-000000000001', 'pu'], separators=(',', ':'))
        assert all(row == dict(name=expected_channel, data='connection-settled') for row in broadcasts), broadcasts
        assert not fixture.pending_reads, fixture.pending_reads
        assert not any(fixture.read_plans.values()), fixture.read_plans
        assert not fixture.unhandled, fixture.unhandled
        assert not any(row['action'] in ('upload', 'submit') for row in fixture.actions), fixture.actions
        report['scenarios'].append(dict(name=prefix, tabs=2, distinctPlatformSessionContexts=True,
            actions=fixture.actions, schoolSessionReads=fixture.school_session_reads,
            readOutcomes=fixture.read_outcomes, broadcastCount=len(broadcasts),
            checks=['native cross-tab messages trigger a fresh server status read',
                'old coursework and editor clear before the receiving status resolves',
                'replacement binding requires explicit confirmation before courses or homework are read',
                'replacement rows cannot retain the original account draft',
                'channel contains only owner and school; payload is a literal signal'],
            externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external)), passed=True))
    finally:
        await context.close()
    report.pop('activeScenario', None)


async def run_today_homework_scenario(browser, origin, report):
    name = '390-today-to-homework'
    context = await consenting_context(browser, viewport=dict(width=390, height=844), service_workers='block',
        reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei')
    fixture = Fixture('today', origin)
    report['activeScenario'] = dict(name=name, actions=fixture.actions,
        schoolSessionReads=fixture.school_session_reads, unhandled=fixture.unhandled)
    try:
        await context.route('**/*', fixture.handle)
        page = await context.new_page()
        extra_pages = []
        context.on('page', lambda opened: extra_pages.append(opened))
        page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
        await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
        home = origin + '/?campus=pu'
        target = '/tronclass?campus=pu&courseId=12&homeworkId=51'
        await page.goto(home)
        await expect_unverified_school_identity(page, fixture)
        # A verified connection is the consent to read: Today loads the school's tasks without a press.
        await expect(page.get_by_role('button', name='重新讀取校方待辦', exact=True)).to_be_enabled()
        await expect(page.get_by_role('button', name='讀取校方待辦', exact=True)).to_have_count(0)
        link = page.get_by_role('link', name='查看作業：' + HOMEWORK[0]['title'], exact=True)
        await expect(link).to_have_attribute('href', target)
        await link.focus()
        await link.press('Enter')
        await expect(page).to_have_url(origin + target)
        workspace_link = page.get_by_role('navigation', name='主要導覽').get_by_role('link', name='課務', exact=True)
        await expect(workspace_link).to_have_attribute('href', '/classroom?schoolId=pu&campus=pu&school=PU')
        await expect(workspace_link).to_have_attribute('aria-current', 'page')
        await expect(page.get_by_role('navigation', name='課務導覽')).to_have_count(0)
        await expect(page.get_by_role('heading', level=2, name=HOMEWORK[0]['title'], exact=True)).to_be_focused()
        await expect(page.get_by_label('作業內容', exact=True)).to_be_visible()
        prepared = {(row.get('courseId'), row.get('homeworkId')) for row in fixture.actions if row['action'] == 'prepare'}
        assert prepared == {(12, 51)}, fixture.actions
        await page.get_by_role('button', name='返回作業清單', exact=True).click()
        course = origin + '/tronclass?campus=pu&courseId=12'
        await expect(page).to_have_url(course)
        prepare_count = sum(row['action'] == 'prepare' for row in fixture.actions)
        # History restores Next's cached route tree. Reopening a closed editor
        # here would read an assignment that is no longer in the URL.
        await page.go_back()
        await expect(page.get_by_role('region', name='靜宜玩課雲待辦')).to_be_visible()
        await page.go_forward()
        await expect(page).to_have_url(course)
        await expect(page.get_by_role('heading', level=3, name=HOMEWORK[0]['title'], exact=True)).to_be_visible()
        await expect(page.get_by_label('作業內容', exact=True)).to_have_count(0)
        await page.reload()
        await expect(page.get_by_role('heading', level=3, name=HOMEWORK[0]['title'], exact=True)).to_be_visible()
        await expect(page.get_by_label('作業內容', exact=True)).to_have_count(0)
        await select_course(page, '13')
        await expect(page).to_have_url(origin + '/tronclass?campus=pu&courseId=13')
        await page.reload()
        await expect(page.get_by_role('heading', level=3, name=HOMEWORK[1]['title'], exact=True)).to_be_visible()
        await page.go_back()
        await expect(page).to_have_url(home)
        await expect(page.get_by_role('region', name='靜宜玩課雲待辦')).to_be_visible()
        assert not extra_pages, 'Opening a homework from Today must stay in the same tab'
        assert sum(row['action'] == 'prepare' for row in fixture.actions) == prepare_count, fixture.actions
        assert all(row['action'] in ('status', 'courses', 'sync', 'announcements', 'prepare') for row in fixture.actions), fixture.actions
        assert not fixture.unhandled and 'tronclass.pu.edu.tw' not in fixture.blocked_external
        report['scenarios'].append(dict(name=name, actions=fixture.actions,
            schoolSessionReads=fixture.school_session_reads, passed=True))
    finally:
        await context.close()
    report.pop('activeScenario', None)


async def expand_course_switcher(page):
    selector = page.locator('#tronclass-course')
    if not await selector.is_visible():
        course_switcher = page.get_by_text('切換課程', exact=True)
        summary = course_switcher if await course_switcher.count() else page.get_by_text('快速切換課程', exact=True)
        await summary.focus()
        await summary.press('Enter')
    await expect(selector).to_be_visible()
    return selector


async def select_course(page, course_id):
    selector = await expand_course_switcher(page)
    await selector.select_option(course_id)


async def expect_homework_filter(page, value, label, count, selected=False):
    selector = page.get_by_role('combobox', name='作業狀態', exact=True)
    if await selector.is_visible():
        await expect(selector.locator(f'option[value="{value}"]')).to_have_text(f'{label} {count}')
        if selected:
            await expect(selector).to_have_value(value)
    else:
        button = page.get_by_role('button', name=f'{label}，{count} 份', exact=True)
        await expect(button).to_be_visible()
        if selected:
            await expect(button).to_have_attribute('aria-pressed', 'true')


async def select_homework_filter(page, value, label, count):
    await expect_homework_filter(page, value, label, count)
    selector = page.get_by_role('combobox', name='作業狀態', exact=True)
    if await selector.is_visible():
        await selector.select_option(value)
    else:
        await page.get_by_role('button', name=f'{label}，{count} 份', exact=True).click()
    await expect_homework_filter(page, value, label, count, selected=True)


async def expect_course_tasks_first(page, prefix, report):
    # Inside a course the course tabs lead; the academic strip stays on the course list.
    await expect(page.get_by_role('navigation', name='課務導覽')).to_have_count(0)
    study = page.get_by_role('navigation', name='主要導覽').get_by_role('link', name='課務', exact=True)
    await expect(study).to_have_attribute('aria-current', 'page')
    assert urlparse(await study.get_attribute('href')).path == '/classroom'
    switcher = page.get_by_text('切換課程', exact=True)
    await expect(switcher.locator('..')).to_have_js_property('open', False)
    await expect(page.locator('#tronclass-course')).to_be_hidden()
    await expect(page.get_by_role('button', name='重新讀取課程清單', exact=True)).to_be_hidden()
    await expect(page.get_by_role('button', name='重新讀取這門課', exact=True)).to_be_visible()
    await expect(page.get_by_role('searchbox', name='搜尋', exact=True)).to_be_visible()
    help = page.get_by_text('作業狀態說明', exact=True).locator('..')
    await expect(help).to_have_js_property('open', False)
    assert await help.evaluate('''node => Boolean(document.querySelector('ul[aria-label="作業清單"]')
        .compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)'''), \
        'Optional status explanations must follow the actual assignments'
    selector = await expand_course_switcher(page)
    await expect(page.get_by_role('button', name='重新讀取課程清單', exact=True)).to_be_visible()
    await selector.focus()
    await selector.press('Escape')
    await expect(switcher).to_be_focused()
    await expect(switcher.locator('..')).to_have_js_property('open', False)
    await expect(selector).to_be_hidden()
    state_selector = page.get_by_role('combobox', name='作業狀態', exact=True)
    if page.viewport_size['width'] == 390:
        await expect(state_selector).to_be_visible()
        assert await state_selector.locator('option').evaluate_all(
            'options => options.map(option => option.value)') == [
                'all', 'pending', 'overdue', 'unknown', 'submitted', 'teaching']
        await expect_homework_filter(page, 'all', '全部作業', 1, selected=True)
        await state_selector.focus()
        await state_selector.press('ArrowDown')
        await expect(state_selector).to_have_value('pending')
        await state_selector.press('Home')
        await expect(state_selector).to_have_value('all')
        assert (await state_selector.bounding_box())['height'] >= 44
        await expect(page.get_by_role('button', name='全部作業，1 份', exact=True)).to_be_hidden()
    else:
        await expect(state_selector).to_be_hidden()
        await expect_homework_filter(page, 'all', '全部作業', 1, selected=True)
    await page.locator('#tronclass-courses-heading').focus()
    await page.evaluate('window.scrollTo(0, 0)')
    first_task = await page.get_by_role('list', name='作業清單', exact=True).get_by_role('heading').first.bounding_box()
    primary_action = await page.locator('#tronclass-homework-12-51').bounding_box()
    navigation = await page.get_by_role('navigation', name='主要導覽', exact=True).bounding_box()
    await check_course_layout(page, prefix, report, first_task, primary_action, navigation)


async def check_directory_layout(page, prefix, report, first_course, navigation):
    layout = dict(name=prefix, firstCourse=first_course, navigation=navigation,
        viewport=page.viewport_size, scrollY=await page.evaluate('window.scrollY'))
    report.setdefault('directoryLayouts', []).append(layout)
    try:
        if page.viewport_size['width'] == 390:
            assert layout['scrollY'] == 0, layout
            assert first_course and navigation
            assert first_course['y'] + first_course['height'] <= navigation['y'], \
                'The first course card must fit above the fixed mobile navigation without scrolling'
    except AssertionError:
        layout['failureScreenshot'] = f'{prefix}-directory-layout-failure.png'
        layout['failureHtml'] = f'{prefix}-directory-layout-failure.html'
        await page.screenshot(path=str(OUT / layout['failureScreenshot']), full_page=True)
        (OUT / layout['failureHtml']).write_text(await page.content())
        raise


async def check_course_layout(page, prefix, report, first_task, primary_action, navigation):
    layout = dict(name=prefix,
        firstTask=first_task, primaryAction=primary_action, navigation=navigation,
        viewport=page.viewport_size, secondaryNavigationCollapsed=True,
        inlineSearchAndScopedRefresh=True, keyboardEscapeRestoresSwitcher=True)
    report.setdefault('courseLayouts', []).append(layout)
    try:
        if page.viewport_size['width'] == 390:
            assert first_task and primary_action and navigation
            assert first_task['y'] >= 0 and first_task['y'] + first_task['height'] <= navigation['y'], \
                ('The first assignment must be visible above mobile navigation without scrolling', first_task, navigation)
            assert primary_action['y'] >= 0 and primary_action['y'] + primary_action['height'] <= navigation['y'], \
                ('The first assignment action must be visible above mobile navigation without scrolling', primary_action, navigation)
            assert primary_action['height'] >= 44
    except AssertionError:
        layout['failureScreenshot'] = f'{prefix}-course-layout-failure.png'
        layout['failureHtml'] = f'{prefix}-course-layout-failure.html'
        await page.screenshot(path=str(OUT / layout['failureScreenshot']), full_page=True)
        (OUT / layout['failureHtml']).write_text(await page.content())
        raise


async def run_public_classroom_scenario(browser, origin, report):
    name = '390-public-coursework-entry'
    context = await consenting_context(browser, viewport=dict(width=390, height=844),
        color_scheme='light', service_workers='block', reduced_motion='reduce',
        locale='zh-TW', timezone_id='Asia/Taipei')
    fixture = Fixture('guest', origin)
    private_requests = []
    report['activeScenario'] = dict(name=name, actions=fixture.actions,
        privateRequests=private_requests, unhandled=fixture.unhandled)

    async def route_public(route):
        parsed = urlparse(route.request.url)
        local = f'{parsed.scheme}://{parsed.netloc}' == origin
        if local and parsed.path == '/api/schools':
            await route.fulfill(json={'schools': [
                dict(id='pu', name='靜宜大學', code='PU', status='open'),
                dict(id='nthu', name='國立清華大學', code='NTHU', status='open')]})
            return
        if local and parsed.path.startswith('/api/nuni/class-workspaces'):
            private_requests.append(parsed.path)
        await fixture.handle(route)

    try:
        await context.add_init_script(
            'localStorage.setItem("campus-web-preferences", '
            'JSON.stringify({appearance:{theme:"light",animations:false}}));'
            'localStorage.setItem("campus.browse-school.v1:guest", JSON.stringify({schoolId:"nthu"}));')
        await context.route('**/*', route_public)
        page = await context.new_page()
        page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
        page.on('console', lambda message: report['consoleErrors'].append(message.text)
            if message.type == 'error' else None)
        await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
        await page.goto(origin + '/classroom?campus=pu', wait_until='networkidle')
        await expect(page.get_by_role('heading', name='課程與作業', level=1, exact=True)).to_be_visible()
        school = page.get_by_role('link', name='開啟玩課雲課程與作業', exact=True)
        await expect(school).to_have_attribute('href', '/tronclass?schoolId=pu&campus=pu&school=PU')
        await expect(page.get_by_role('link', name='開啟課表', exact=True)).to_have_attribute(
            'href', '/timetable?schoolId=pu&campus=pu&school=PU')
        await expect(page.get_by_role('button', name='使用 Google 帳號繼續', exact=True)).to_have_count(0)
        await expect(page.get_by_text('先加入你的第一門課', exact=True)).to_have_count(0)
        await expect(page.get_by_label('邀請碼', exact=True)).to_have_count(0)
        login = page.get_by_role('link', name='登入 nuni 課程', exact=True)
        target = urlparse(await login.get_attribute('href'))
        assert not target.scheme and not target.netloc and not target.fragment
        assert target.path == '/classroom/login'
        login_query = parse_qs(target.query, keep_blank_values=True)
        assert set(login_query) == {'returnUrl'} and len(login_query['returnUrl']) == 1
        return_target = urlparse(login_query['returnUrl'][0])
        assert not return_target.scheme and not return_target.netloc and not return_target.fragment
        assert return_target.path == '/classroom'
        assert parse_qs(return_target.query, keep_blank_values=True) == {
            'schoolId': ['pu'], 'campus': ['pu'], 'school': ['PU']}
        assert await school.evaluate('''node => Boolean(node.compareDocumentPosition(
            document.getElementById('public-nuni-course-title')) & Node.DOCUMENT_POSITION_FOLLOWING)''')
        assert not fixture.actions and not fixture.school_session_reads and not private_requests and not fixture.unhandled
        await capture(page, name, report, 'light')
        await school.focus()
        await school.press('Enter')
        await expect(page).to_have_url(origin + '/tronclass?schoolId=pu&campus=pu&school=PU')
        await expect(page.get_by_role('heading', name='連接你的學校課程', exact=True)).to_be_visible()
        await expect(page.get_by_role('link', name='登入 nuni', exact=True)).to_have_attribute(
            'href', '/classroom/login?returnUrl=%2Ftronclass%3Fcampus%3Dpu')
        # Coursework is part of the academic navigation; the page has no separate back link.
        await expect(page.get_by_role('link', name='返回課程空間', exact=True)).to_have_count(0)
        await page.go_back()
        await expect(page).to_have_url(origin + '/classroom?campus=pu')
        await expect(school).to_have_attribute('href', '/tronclass?schoolId=pu&campus=pu&school=PU')
        assert not fixture.actions and not fixture.school_session_reads and not private_requests and not fixture.unhandled
        report['scenarios'].append(dict(name=name, passed=True, actions=fixture.actions,
            privateRequests=private_requests, assertions=[
                'public coursework and timetable precede optional platform sign-in',
                'no invented invitation requirement or anonymous private coursework reads',
                'school task, explicit login return and course overview return retain Providence despite saved NTHU preference'],
            externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external))))
    finally:
        await context.close()
    report.pop('activeScenario', None)


async def expect_classroom_navigation(page, *, selection_ready):
    # campusNavigationLinks preserves the current URL while school selection is
    # loading; only a ready selection adds the canonical school ID and code.
    search = 'schoolId=pu&campus=pu&school=PU' if selection_ready else 'campus=pu'
    study = page.get_by_role('navigation', name='主要導覽').get_by_role('link', name='課務', exact=True)
    await expect(study).to_have_attribute('href', '/classroom?' + search)
    await expect(study).to_have_attribute('aria-current', 'page')
    await expect(page.get_by_role('navigation', name='課務導覽').get_by_role('link', name='課表', exact=True)).to_have_attribute(
        'href', '/timetable?' + search)
    return study


async def run_classroom_entry_scenario(browser, origin, report):
    name = '390-classroom-school-first'
    theme = 'light'
    context = await consenting_context(browser, 
        viewport=dict(width=390, height=844), color_scheme=theme,
        service_workers='block', reduced_motion='reduce', locale='zh-TW',
        timezone_id='Asia/Taipei')
    fixture = Fixture('classroom', origin)
    native_requests = []
    fixture.plan_read('status', tag='classroom-identity-status', hold_concurrent=True)
    fixture.plan_read('status', tag='classroom-school-status', hold_concurrent=True)
    report['activeScenario'] = dict(name=name, actions=fixture.actions,
        schoolSessionReads=fixture.school_session_reads, nativeRequests=native_requests,
        readOutcomes=fixture.read_outcomes, stage='setup', unhandled=fixture.unhandled)
    page = None

    async def route_classroom(route):
        request = route.request
        url = urlparse(request.url)
        # Check origin before the path; an external API-shaped URL is never allowed.
        if f'{url.scheme}://{url.netloc}' == origin and url.path == '/api/nuni/class-workspaces':
            native_requests.append(dict(path=url.path, method=request.method))
            if request.method == 'GET':
                await route.fulfill(json=dict(workspaces=[]))
            else:
                fixture.unhandled.append(url.path + ':' + request.method)
                await route.fulfill(status=501, json=dict(error='UNHANDLED_SYNTHETIC_REQUEST'))
            return
        # Base Fixture fulfills local session/school/course APIs, blocks external
        # origins, and answers every other API/auth path with a local 503.
        await fixture.handle(route)

    try:
        await context.add_init_script(
            'localStorage.setItem("campus-web-preferences", '
            'JSON.stringify({appearance:{theme:"light",animations:false}}));')
        await context.route('**/*', route_classroom)
        page = await context.new_page()
        extra_pages = []
        context.on('page', lambda opened: extra_pages.append(opened))
        page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
        await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
        report['activeScenario']['stage'] = 'identity-pending'
        await page.goto(origin + '/classroom?campus=pu', wait_until='domcontentloaded')
        await fixture.wait_for_read('classroom-identity-status')
        await expect(page.get_by_role('heading', name='我的課程', level=1, exact=True)).to_be_visible()
        study = await expect_classroom_navigation(page, selection_ready=False)
        await expect(page.get_by_text('正在確認所選校園…', exact=True)).to_be_visible()
        await expect(page.get_by_text('正在確認校方課程連線…', exact=True)).to_have_count(0)
        native_summary = page.get_by_text('加入或建立 nuni 課程', exact=True)
        native_details = native_summary.locator('..')
        await expect(native_summary).to_be_visible()
        await expect(native_details).to_have_js_property('open', False)
        await expect(page.get_by_text('先加入你的第一門課', exact=True)).to_have_count(0)
        await expect(page.get_by_role('button', name='加入課程', exact=True)).to_be_hidden()
        assert not fixture.school_session_reads, fixture.school_session_reads

        # The bridge resolves identity before the Providence-specific entry can
        # mount. Keep that entry's own status request behind a separate barrier.
        report['activeScenario']['stage'] = 'identity-resolution'
        await fixture.release_read('classroom-identity-status')
        await expect_unverified_school_identity(page, fixture)
        report['activeScenario']['stage'] = 'school-status-pending'
        await fixture.wait_for_read('classroom-school-status')
        await expect_classroom_navigation(page, selection_ready=True)
        await expect(page.get_by_text('正在確認所選校園…', exact=True)).to_have_count(0)
        await expect(page.get_by_text('正在確認校方課程連線…', exact=True)).to_be_visible()
        await expect(native_summary).to_be_visible()
        await expect(native_details).to_have_js_property('open', False)
        await expect(page.get_by_role('button', name='加入課程', exact=True)).to_be_hidden()
        await expect(page.get_by_text('先加入你的第一門課', exact=True)).to_have_count(0)

        report['activeScenario']['stage'] = 'connected'
        await fixture.release_read('classroom-school-status')
        school = page.get_by_role('link', name='開啟玩課雲課務', exact=True)
        await expect(school).to_be_visible()
        await expect(school).to_have_attribute('href', '/tronclass?campus=pu')
        await expect(page.get_by_text('正在確認校方課程連線…', exact=True)).to_have_count(0)
        await expect(native_summary).to_be_visible()
        await expect(native_details).to_have_js_property('open', False)
        await expect(page.get_by_role('button', name='加入課程', exact=True)).to_be_hidden()
        await expect(page.get_by_role('heading', level=1)).to_have_count(1)
        assert await school.evaluate('''node => Boolean(node.compareDocumentPosition(
            document.getElementById('course-entry')) & Node.DOCUMENT_POSITION_FOLLOWING)'''), \
            'The connected school entry must precede optional native onboarding'
        assert not any(row['action'] in ('courses', 'sync', 'prepare') for row in fixture.actions), fixture.actions
        await capture(page, name + '-collapsed', report, theme)

        # Native join/create remains keyboard reachable. Expanding, collapsing,
        # and reopening must preserve the same invitation input and its draft.
        report['activeScenario']['stage'] = 'native-keyboard'
        await native_summary.focus()
        await native_summary.press('Enter')
        await expect(native_details).to_have_js_property('open', True)
        await expect(page.get_by_role('button', name='我要開課', exact=True)).to_be_visible()
        await page.get_by_role('button', name='加入課程', exact=True).click()
        invitation = page.get_by_label('邀請碼', exact=True)
        await invitation.fill('ABCDEF')
        await expect(invitation).to_be_focused()
        await expect(page.get_by_role('button', name='確認加入', exact=True)).to_be_enabled()
        await expect(page.get_by_role('link', name='查看收藏的教材', exact=True)).to_have_attribute(
            'href', '/classroom/material-bookmarks?campus=pu')
        await capture(page, name + '-native-join', report, theme)
        await native_summary.focus()
        await native_summary.press('Enter')
        await expect(native_details).to_have_js_property('open', False)
        await expect(invitation).to_be_hidden()
        await native_summary.press('Enter')
        await expect(invitation).to_have_value('ABCDEF')
        await expect(invitation).to_be_visible()
        assert all(row['method'] == 'GET' for row in native_requests), native_requests

        report['activeScenario']['stage'] = 'school-directory'
        await school.focus()
        await school.press('Enter')
        await expect(page).to_have_url(origin + '/tronclass?campus=pu')
        directory = page.get_by_role('list', name='課程清單', exact=True)
        await expect(directory).to_be_visible()
        settings = page.get_by_text('連線設定', exact=True).locator('..')
        await expect(settings).to_have_js_property('open', False)
        reconnect = settings.get_by_role('button', name='重新連接／更換帳號', exact=True, include_hidden=True)
        await expect(reconnect).to_have_count(1)
        await expect(reconnect).to_be_hidden()
        assert await page.locator('#tronclass-courses-heading').evaluate('''node => Boolean(
            node.compareDocumentPosition(document.getElementById('tronclass-connection-heading'))
                & Node.DOCUMENT_POSITION_FOLLOWING)'''), \
            'Course tasks must precede connection settings'
        assert not any(row['action'] == 'sync' for row in fixture.actions), fixture.actions
        report['activeScenario']['stage'] = 'school-course'
        await directory.get_by_role('button', name='開啟 ' + COURSES[0]['name']).click()
        await expect(page.get_by_role('list', name='作業清單', exact=True)).to_be_visible()
        await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
        await expect(settings).to_have_js_property('open', False)
        await capture(page, name + '-school-course', report, theme)
        # The primary study destination returns to the course overview, preserving campus.
        report['activeScenario']['stage'] = 'classroom-return'
        await study.focus()
        await study.press('Enter')
        await expect(page).to_have_url(origin + '/classroom?schoolId=pu&campus=pu&school=PU')
        await expect(school).to_be_visible()
        await expect(page.get_by_text('先加入你的第一門課', exact=True)).to_have_count(0)
        assert not extra_pages, 'The classroom school entry must stay in the same tab'
        assert all(row['action'] in ('status', 'courses', 'sync') for row in fixture.actions), fixture.actions
        assert native_requests and not fixture.unhandled, fixture.unhandled
        assert 'tronclass.pu.edu.tw' not in fixture.blocked_external
        assert not fixture.pending_reads and not any(fixture.read_plans.values())
        report['scenarios'].append(dict(name=name, actions=fixture.actions,
            schoolSessionReads=fixture.school_session_reads, nativeRequests=native_requests,
            readOutcomes=fixture.read_outcomes,
            assertions=['school entry stays primary while school status resolves',
                'pending navigation preserves the explicit campus, then ready navigation includes the canonical school ID and code',
                'identity selection and the subsequent classroom connection each show their own loading state',
                'one page title; no false first-course invitation',
                'native join/create defaults closed and works from the keyboard',
                'native invitation draft survives explicit disclosure toggles',
                'school course opens in the same tab with connection settings collapsed',
                'primary study navigation returns to the course overview and leaves the timetable one click away',
                'no actual school requests or native-course writes'],
            externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external)), passed=True))
    except Exception as error:
        failure = report['activeScenario']
        failure['failure'] = str(error)
        if page is not None:
            failure['failureScreenshot'] = f'{name}-{failure["stage"]}-failure.png'
            failure['failureHtml'] = f'{name}-{failure["stage"]}-failure.html'
            try:
                await page.screenshot(path=str(OUT / failure['failureScreenshot']), full_page=True)
                (OUT / failure['failureHtml']).write_text(await page.content())
            except Exception as capture_error:
                failure['captureError'] = str(capture_error)
        raise
    finally:
        await context.close()
    report.pop('activeScenario', None)



async def run_browser(origin):
    report = dict(sourceHead=subprocess.check_output(['git','rev-parse','HEAD'], cwd=ROOT, text=True).strip(),
        harnessSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        trackedWorkingTreeModified=bool(subprocess.check_output(
            ['git','status','--porcelain','--untracked-files=no'], cwd=ROOT, text=True).strip()),
        sourceTree=subprocess.check_output(['git','rev-parse','HEAD^{tree}'], cwd=ROOT, text=True).strip(),
        sourceParents=subprocess.check_output(['git','show','-s','--format=%P','HEAD'], cwd=ROOT, text=True).strip().split(),
        prHead=os.environ.get('TRONCLASS_PR_HEAD_SHA'),
        buildId=(ROOT/'apps/web/.next/BUILD_ID').read_text().strip(),
        kind='actual Next standalone workspace and isolated campus login components; synthetic APIs',
        realSchoolRequests=False, syntheticClock=STAMP, captures=[], scenarios=[], pageErrors=[], consoleErrors=[], passed=False)
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(**({'executable_path': os.environ['TRONCLASS_BROWSER_CHROMIUM']}
                if os.environ.get('TRONCLASS_BROWSER_CHROMIUM') else {}))
            report['browserVersion'] = browser.version
            for width, theme in [(1440, 'light'), (1440, 'dark'), (390, 'light'), (390, 'dark')]:
                for mode in ['guest', 'connect', 'blocked', 'flow']:
                    context = await consenting_context(browser, viewport=dict(width=width, height=1000 if width>500 else 844),
                        color_scheme=theme, reduced_motion='reduce', service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei')
                    await context.add_init_script('localStorage.setItem("campus-web-preferences", JSON.stringify({appearance:{theme:'+json.dumps(theme)+',animations:false}}));')
                    await context.add_init_script('''(() => {
                        const events = [];
                        window.__tronclassFixtureLifecycle = events;
                        const record = event => events.push({type:event.type,
                            at:performance.now(), visibility:document.visibilityState,
                            persisted:event.persisted === true});
                        window.addEventListener('pageshow', record);
                        window.addEventListener('pagehide', record);
                        document.addEventListener('visibilitychange', record);
                    })();''')
                    fixture = Fixture(mode, origin)
                    await context.route('**/*', fixture.handle)
                    page = await context.new_page()
                    # Keep dated synthetic binding and deadline assertions independent of the day CI runs.
                    await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
                    page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
                    page.on('console', lambda message: report['consoleErrors'].append(message.text)
                        if message.type == 'error' else None)
                    await page.goto(origin+'/tronclass', wait_until='networkidle')
                    prefix = f'{width}-{theme}-{mode}'
                    report['activeScenario'] = dict(name=prefix, actions=fixture.actions,
                        sessionReads=fixture.session_reads, schoolSessionReads=fixture.school_session_reads,
                        unhandled=fixture.unhandled)
                    if mode == 'guest':
                        await expect(page.get_by_role('heading', name='連接你的學校課程')).to_be_visible()
                        await expect(page.get_by_role('alert', name='校園身分同步', exact=True)).to_have_count(0)
                        assert not fixture.school_session_reads
                        await capture(page, prefix, report, theme)
                    else:
                        if mode == 'connect':
                            await expect(page.get_by_label('學校密碼')).to_be_visible()
                            assert not fixture.school_session_reads
                            await capture(page, prefix+'-form', report, theme)
                            await page.get_by_label('學校帳號').fill('synthetic-visual-user')
                            await page.get_by_label('學校密碼').fill('synthetic-not-a-real-password')
                            await page.get_by_role('button', name='連接 TronClass', exact=True).click()
                        await expect_unverified_school_identity(page, fixture)
                        await expect(page.get_by_role('heading', name='我的課程', exact=True)).to_be_visible()
                        await expect(page.get_by_text('快速切換課程', exact=True)).to_be_visible()
                        await expect(page.locator('#tronclass-course')).to_be_hidden()
                        await expect(page.get_by_role('button', name='解除連接', exact=True)).to_be_hidden()
                        first_course = page.get_by_role('list', name='課程清單', exact=True).get_by_role(
                            'button', name='開啟 ' + COURSES[0]['name'])
                        await expect(first_course).to_have_count(1)
                        assert await first_course.evaluate('''node => Boolean(node.compareDocumentPosition(
                            document.getElementById('tronclass-course')) & Node.DOCUMENT_POSITION_FOLLOWING)'''), \
                            'Course cards must precede the optional quick course selector'
                        await page.evaluate('document.fonts.ready')
                        await page.evaluate('window.scrollTo({top:0,left:0,behavior:"instant"})')
                        first_course_box = await first_course.bounding_box()
                        navigation_box = await page.get_by_role('navigation', name='主要導覽', exact=True).bounding_box()
                        await check_directory_layout(page, prefix, report, first_course_box, navigation_box)
                        assert not any(item['action'] == 'sync' for item in fixture.actions), fixture.actions
                        await capture(page, prefix+'-workspace', report, theme)
                        if mode == 'blocked':
                            await page.get_by_role('button', name='讀取跨課程作業', exact=True).click()
                            await expect(page.get_by_text('全部課程同步逾時，請選一門課程重試。', exact=True)).to_be_visible()
                        await select_course(page, '12')
                        await expect(page.locator('#tronclass-homework-12-51')).to_be_visible()
                        await expect(page.locator('#tronclass-homework-13-52')).to_have_count(0)
                        reads = [item.get('courseId') for item in fixture.actions if item['action'] == 'sync']
                        assert reads == ([None, 12] if mode == 'blocked' else [12]), reads
                        await expect_course_tasks_first(page, prefix, report)
                        await capture(page, prefix+'-course', report, theme)
                        if width == 390 and mode == 'connect':
                            await expect_narrow_school_identity_notice(page, fixture, prefix, report, theme)
                        await page.get_by_role('button', name='公告', exact=True).click()
                        await expect(page.get_by_role('heading', name='專題進度說明')).to_be_visible()
                        await page.get_by_role('button', name='教材', exact=True).click()
                        await expect(page.get_by_role('heading', name='專題報告範本')).to_be_visible()
                        await capture(page, prefix+'-materials', report, theme)
                        await read_material_previews(page)
                        async with page.expect_download() as pending_download:
                            await page.get_by_role('button', name='下載 synthetic-material.pdf', exact=True).click()
                        download = await pending_download.value
                        assert download.suggested_filename == 'synthetic-material.pdf'
                        assert await download.failure() is None
                        assert (await download.path()).read_bytes() == MATERIAL_FILES['301'][2].read_bytes()
                        await page.get_by_role('button', name='作業', exact=True).click()
                        await page.locator('#tronclass-homework-12-51').click()
                        await expect(page.get_by_label('作業內容', exact=True)).to_be_visible()
                        await expect(page.get_by_role('list', name='作業清單', exact=True)).to_be_hidden()
                        await expect(page.locator('#tronclass-course')).to_be_hidden()
                        await page.get_by_label('作業內容', exact=True).fill('合成介面驗收：校園課程整合與個人學習反思。')
                        await page.get_by_label('作業附件', exact=True).set_input_files(dict(name='synthetic-report.txt', mimeType='text/plain', buffer=b'synthetic visual verification only'))
                        await page.get_by_role('button', name='返回作業清單', exact=True).click()
                        await expect(page.get_by_role('heading', name='本頁保留的作業草稿')).to_be_visible()
                        await expect(page.locator('#tronclass-homework-12-51')).to_be_focused()
                        await page.get_by_role('button', name='繼續編輯保留的草稿', exact=True).click()
                        await expect_recovered_draft(page, prefix, report)
                        await expect(page.get_by_text('synthetic-report.txt', exact=True)).to_be_visible()
                        await capture(page, prefix+'-editing', report, theme)
                        await page.get_by_role('button', name='預覽繳交內容', exact=True).click()
                        preview_title = '確認繳交內容' if mode == 'flow' else '作業草稿預覽'
                        await expect(page.get_by_role('heading', name=preview_title, exact=True)).to_be_visible()
                        await capture(page, prefix+'-preview', report, theme)
                        if mode != 'flow':
                            await expect(page.get_by_label('我已確認課程、作業內容與附件正確')).to_have_count(0)
                            await expect(page.get_by_role('button', name='確認送出到 TronClass', exact=True)).to_have_count(0)
                            await expect(page.get_by_role('link', name=new_tab('在 TronClass 查看原作業'))).to_be_visible()
                            if mode == 'blocked':
                                async with context.expect_page() as opened:
                                    await page.get_by_role('link', name=new_tab('在 TronClass 查看原作業')).click()
                                school_page = await opened.value
                                await expect(school_page.get_by_role('heading', name='合成作業表單')).to_be_visible()
                                await expect(school_page).to_have_url(HOMEWORK[0]['href'])
                                await page.evaluate("window.dispatchEvent(new Event('blur'))")
                                fixture.homework_recorded = True
                                await school_page.close()
                                await page.bring_to_front()
                                await page.evaluate("window.dispatchEvent(new Event('focus'))")
                                await expect(page.get_by_text('校方目前版本已繳交 · 紀錄 902', exact=True)).to_be_visible()
                                await expect(page.get_by_text('請在原作業重新選取要繳交的附件。', exact=True)).to_be_hidden()
                                await expect(page.get_by_text('此學校目前尚未開放在 nuni 繳交，請使用 TronClass 作業頁。', exact=True)).to_be_hidden()
                                await capture(page, prefix+'-school-homework-return', report, theme)
                                await page.get_by_role('button', name='返回作業清單', exact=True).click()
                                row = page.get_by_role('list', name='作業清單', exact=True).get_by_role('listitem').filter(
                                    has=page.get_by_role('heading', name=HOMEWORK[0]['title'], exact=True))
                                await expect(row).to_contain_text('已繳交')
                                await expect(page.get_by_role('button', name='繼續編輯保留的草稿', exact=True)).to_be_focused()
                            assert not any(item['action'] in ('upload', 'submit') for item in fixture.actions)
                        else:
                            await page.get_by_label('我已確認課程、作業內容與附件正確').check()
                            await page.get_by_role('button', name='確認送出到 TronClass', exact=True).click()
                            await expect(page.get_by_role('heading', name='繳交結果待確認', exact=True)).to_be_visible()
                            await capture(page, prefix+'-unknown', report, theme)
                            retained = await page.evaluate('Object.entries(sessionStorage).filter(([key])=>key.startsWith("nuni.tronclass.pending:"))')
                            assert len(retained) == 1 and retained[0][1] == fixture.last_operation
                            assert [item['action'] for item in fixture.actions].count('submit') == 1
                            if width == 1440 and theme == 'light':
                                # Start a separate tab after closing the original. Its sessionStorage is empty.
                                await page.close()
                                page = await context.new_page()
                                page.on('pageerror', lambda error: report['pageErrors'].append(str(error)))
                                await page.clock.set_fixed_time(datetime.fromisoformat(STAMP.replace('Z', '+00:00')))
                                await page.goto(origin + '/tronclass?campus=pu&courseId=12&homeworkId=51')
                                await expect(page.get_by_role('heading', name='繳交結果待確認', exact=True)).to_be_visible()
                                assert not any(item['action'] == 'reconcile' for item in fixture.actions)
                                # Losing both local ID copies must still allow an explicit server-side lookup.
                                await page.evaluate('key => {sessionStorage.removeItem(key);localStorage.removeItem(key)}', retained[0][0])
                                await page.reload()
                                await page.get_by_role('button', name='找回先前的繳交操作', exact=True).click()
                                await expect(page.get_by_role('heading', name='繳交結果待確認', exact=True)).to_be_visible()
                                assert [item['action'] for item in fixture.actions].count('recover-operation') == 1
                                assert await page.evaluate('key => sessionStorage.getItem(key)', retained[0][0]) == fixture.last_operation
                            await page.get_by_role('button', name='查證繳交結果', exact=True).click()
                            await expect(page.get_by_role('heading', name='已確認校方版本', exact=True)).to_be_visible()
                            await capture(page, prefix+'-confirmed', report, theme)
                            assert [item['action'] for item in fixture.actions].count('submit') == 1
                            assert not await page.evaluate('Object.keys(sessionStorage).some(key=>key.startsWith("nuni.tronclass.pending:"))')
                    assert not fixture.unhandled, fixture.unhandled
                    report['scenarios'].append(dict(name=prefix, actions=fixture.actions,
                        sessionReads=fixture.session_reads, schoolSessionReads=fixture.school_session_reads,
                        externalRequestAttemptsBlocked=sorted(set(fixture.blocked_external)), passed=True))
                    await context.close()
                    report.pop('activeScenario', None)
            for width, theme, status, denied_action in [(320, 'light', 403, 'sync'), (390, 'dark', 401, 'courses')]:
                await run_clarity_scenario(browser, origin, report, width, theme, status, denied_action)
            for width, theme in [(1440, 'light'), (390, 'dark')]:
                await run_two_tab_scenario(browser, origin, report, width, theme)
            await run_today_homework_scenario(browser, origin, report)
            await run_classroom_entry_scenario(browser, origin, report)
            await run_public_classroom_scenario(browser, origin, report)
            for width, theme in [(390, 'light'), (1440, 'dark')]:
                await run_activity_index_scenario(browser, origin, report, width, theme)
            # Keep the reviewed CI entry point. The login harness uses the actual components
            # without enabling the production capability or replacing the standalone checks.
            spec = importlib.util.spec_from_file_location('campus_login_browser',
                ROOT/'scripts/tronclass/campus-login-browser/check.py')
            if spec is None or spec.loader is None:
                raise RuntimeError('Campus login browser checks could not be loaded')
            campus_login = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(campus_login)
            report['campusLogin'] = await campus_login.run_campus_login_checks(browser, report, OUT, NODE)
            await browser.close()
        expected_scenarios = [
            f'{width}-{theme}-{mode}'
            for width, theme in [(1440, 'light'), (1440, 'dark'), (390, 'light'), (390, 'dark')]
            for mode in ['guest', 'connect', 'blocked', 'flow']
        ] + [
            '320-light-text200-clarity', '390-dark-text200-clarity',
            '1440-light-two-tabs-binding', '390-dark-two-tabs-binding',
            '390-today-to-homework', '390-classroom-school-first',
            '390-public-coursework-entry',
            '390-light-activity-index', '1440-dark-activity-index',
        ]
        tronclass_scenarios = [row for row in report['scenarios'] if row.get('kind') != 'component-fixture']
        assert [scenario['name'] for scenario in tronclass_scenarios] == expected_scenarios, \
            'Preserve all 23 existing scenarios in order, then verify both activity-index scenarios'
        # The campus login harness appends its own eleven component scenarios after these.
        login_scenarios = [row['name'] for row in report['scenarios'] if row.get('kind') == 'component-fixture']
        assert len(login_scenarios) == report['campusLogin']['scenarios'] == 11 and \
            all(name.startswith('campus-login-') for name in login_scenarios), login_scenarios
        assert report['scenarios'] == tronclass_scenarios + [row for row in report['scenarios']
            if row.get('kind') == 'component-fixture'], 'Campus login scenarios run after the TronClass scenarios'
        assert not report['pageErrors'], report['pageErrors']
        assert_narrow_school_identity_notice_results(report)
        report['passed'] = True
        return report
    except Exception as error:
        report['failure'] = str(error)
        raise
    finally:
        (OUT/'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')


def main():
    if not NODE or not (RUNTIME/'server.js').is_file():
        raise RuntimeError('Build the Web standalone artifact before running this check')
    # Match the deployment recipe: standalone omits public and static assets.
    shutil.copytree(ROOT/'apps/web/public', RUNTIME/'public', dirs_exist_ok=True)
    shutil.copytree(ROOT/'apps/web/.next/static', RUNTIME/'.next/static', dirs_exist_ok=True)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    env = {'PATH':os.environ['PATH'], 'NODE_ENV':'production', 'PORT':str(port), 'HOSTNAME':'127.0.0.1',
           'NEXT_TELEMETRY_DISABLED':'1', 'TRONCLASS_INTEGRATION_ENABLED':'true'}
    with (OUT/'runtime.log').open('w') as log:
        server = subprocess.Popen([NODE,'server.js'],cwd=RUNTIME,env=env,stdout=log,stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic()+30
            while time.monotonic()<deadline:
                try:
                    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(origin+'/health/live',timeout=2) as response:
                        if response.status==200: break
                except Exception: time.sleep(.2)
            else: raise RuntimeError('Standalone did not become ready')
            report = asyncio.run(run_browser(origin))
            print(json.dumps(dict(passed=report['passed'], scenarios=len(report['scenarios']),
                captures=len(report['captures']), pageErrors=report['pageErrors'], report=str(OUT/'report.json'))))
        finally:
            server.terminate()
            try: server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()


if __name__=='__main__': main()
