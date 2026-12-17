"""Actual Web workspace UI with synthetic, network-isolated identity and replies."""
import asyncio
import functools
import hashlib
import http.server
import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse

from playwright.async_api import async_playwright, expect


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / 'artifacts' / 'ai-workspace'
SCENARIOS = [
    {'name': 'desktop-light', 'width': 1440, 'height': 1000, 'theme': 'light'},
    {'name': 'desktop-short', 'width': 1440, 'height': 480, 'theme': 'light'},
    {'name': 'phone-next-class-gap-saved', 'width': 390, 'height': 844, 'theme': 'light', 'nextClassGap': 'saved'},
    {'name': 'phone-next-class-gap-missing', 'width': 390, 'height': 844, 'theme': 'light', 'nextClassGap': True},
    {'name': 'phone-light', 'width': 390, 'height': 844, 'theme': 'light'},
    {'name': 'small-dark', 'width': 320, 'height': 740, 'theme': 'dark'},
    {'name': 'small-large-text', 'width': 320, 'height': 740, 'theme': 'light', 'text': '200'},
    {'name': 'small-large-text-smooth-scroll-control', 'width': 320, 'height': 740,
     'theme': 'light', 'text': '200', 'exploreSmoothScrollControl': True},
    {'name': 'phone-reduced-motion', 'width': 390, 'height': 844, 'theme': 'dark', 'motion': 'reduce'},
    {'name': 'phone-app-reduced-motion', 'width': 390, 'height': 844, 'theme': 'light', 'appMotion': 'reduce'},
    {'name': 'phone-library-borrow', 'width': 390, 'height': 844, 'theme': 'light',
     'libraryTask': '我要借書。教室在哪裡？', 'libraryTaskId': 'borrow', 'libraryTarget': '/library'},
    {'name': 'small-dark-library-renew', 'width': 320, 'height': 740, 'theme': 'dark',
     'libraryTask': '教室怎麼走？我要續借', 'libraryTaskId': 'renew', 'libraryTarget': '/map'},
    {'name': 'small-large-text-library-return', 'width': 320, 'height': 740, 'theme': 'light', 'text': '200',
     'libraryTask': '我要還書；教室在哪裡？', 'libraryTaskId': 'return', 'libraryTarget': '/library'},
    {'name': 'phone-english-library-borrow', 'width': 390, 'height': 844, 'theme': 'light',
     'libraryTask': 'Borrow a book; where are the classrooms?', 'libraryTaskId': 'english-borrow', 'libraryTarget': '/library'},
    {'name': 'small-dark-english-library-renew', 'width': 320, 'height': 740, 'theme': 'dark',
     'libraryTask': 'Where are the classrooms? Renew my books', 'libraryTaskId': 'english-renew', 'libraryTarget': '/map'},
    {'name': 'small-large-text-english-library-return', 'width': 320, 'height': 740, 'theme': 'light', 'text': '200',
     'libraryTask': 'Return the book; where are the classrooms?', 'libraryTaskId': 'english-return', 'libraryTarget': '/library'},
    {'name': 'phone-english-library-cancel', 'width': 390, 'height': 844, 'theme': 'light',
     'libraryTask': 'Where are the classrooms, borrow a book and never mind', 'libraryTaskId': 'english-cancel',
     'libraryTarget': '/map', 'libraryCancelled': True},
    {'name': 'small-dark-library-cancel', 'width': 320, 'height': 740, 'theme': 'dark', 'text': '200',
     'libraryTask': '教室在哪裡，借書以及算了', 'libraryTaskId': 'cancel',
     'libraryTarget': '/map', 'libraryCancelled': True},
    {'name': 'coursework-desktop', 'width': 1440, 'height': 1000, 'theme': 'light', 'coursework': 'normal'},
    {'name': 'coursework-phone-read-retry', 'width': 390, 'height': 844, 'theme': 'dark', 'coursework': 'read-failure'},
    {'name': 'workspace-confirm-desktop', 'width': 1440, 'height': 900, 'theme': 'light',
     'coursework': 'normal', 'workspaceConfirm': True},
    {'name': 'workspace-confirm-large-text', 'width': 320, 'height': 740, 'theme': 'light', 'text': '200',
     'coursework': 'normal', 'workspaceConfirm': True},
    {'name': 'awareness-settings-desktop', 'width': 1440, 'height': 1000, 'theme': 'light', 'awareness': True},
    {'name': 'awareness-settings-phone', 'width': 390, 'height': 844, 'theme': 'dark', 'awareness': True},
]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if not Path(urlparse(self.path).path).suffix:
            self.path = '/index.html'
        super().do_GET()


def validate_sources():
    evidence = json.loads((OUTPUT / 'source-sha256.json').read_text())
    changed = [item['path'] for item in evidence['files']
               if hashlib.sha256((ROOT / item['path']).read_bytes()).hexdigest() != item['sha256']]
    assert not changed, f'Rebuild fixture after source changes: {changed}'
    for runtime in evidence['runtime']:
        manifest = (ROOT / runtime['manifestPath']).read_bytes()
        assert hashlib.sha256(manifest).hexdigest() == runtime['manifestSha256'], runtime
        assert json.loads(manifest)['version'] == runtime['expected'], runtime
    for product in ('AssistantWorkspaceProvider.tsx', 'AppHeader.tsx', 'TodayCampusEntry.tsx',
                    'StudentToday.tsx', 'Assistant.tsx', 'AssistantThread.tsx',
                    'QuickCampusEntry.tsx', 'AssistantWorkspace.module.css',
                    'TodayAgent.tsx', 'TodayAgentPanel.tsx', 'assistantCourseworkTracking.ts',
                    'todayAgentFollowups.ts', 'assistantExecutionJournal.ts', 'assistantCalendarExecution.ts'):
        assert any(item['path'].endswith('/' + product) for item in evidence['files']), product
    required_contracts = {
        'apps/web/src/features/nuni/assistant/types.ts',
        'apps/web/src/lib/nuni/assistantV2/actions.ts',
        'apps/web/src/lib/nuni/assistantV2/contracts.ts',
        '.github/workflows/ai-workspace-browser.yml',
    }
    assert set(evidence['contractSources']) == required_contracts, evidence['contractSources']
    assert required_contracts | {'apps/web/src/features/nuni/assistant/execution.ts'} <= {
        item['path'] for item in evidence['files']}, 'Missing execution or contract source fingerprint'
    return evidence


async def inspect_layout(page, report, stage):
    geometry = await page.locator('[data-product="ai-workspace"]').evaluate('''root => {
      const visible=node=>node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
      const panel=document.getElementById('campus-assistant-workspace');
      const p=panel&&visible(panel)?panel.getBoundingClientRect():null;
      const composer=root.querySelector('form[aria-label="開始校園任務"]');
      const motionStyle=node=>{
        if(!node||!visible(node))return null;
        const s=getComputedStyle(node);
        return {animationName:s.animationName,animationDuration:s.animationDuration,
          transitionProperty:s.transitionProperty,transitionDuration:s.transitionDuration};
      };
      const animations=[...root.querySelectorAll('*')].filter(visible).flatMap(node=>{
        const s=getComputedStyle(node);
        const seconds=Math.max(...s.animationDuration.split(',').map(v=>parseFloat(v)*(v.trim().endsWith('ms')?.001:1)));
        return s.animationName!=='none'&&seconds>.01?[{name:s.animationName,seconds}]:[];
      });
      return {width:innerWidth,pageWidth:document.documentElement.scrollWidth,
        panel:p?{left:p.left,right:p.right,top:p.top,bottom:p.bottom}:null,
        rootFontSize:getComputedStyle(document.documentElement).fontSize,animations,
        osReducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
        appReducedMotion:document.documentElement.dataset.reducedMotion==='true',
        panelMotion:motionStyle(panel),composerMotion:motionStyle(composer)};
    }''')
    assert geometry['pageWidth'] <= geometry['width'] + 1, (stage, geometry)
    if geometry['panel']:
        assert geometry['panel']['left'] >= -1 and geometry['panel']['right'] <= geometry['width'] + 1, geometry
    if report['config'].get('text') == '200':
        assert geometry['rootFontSize'] == '32px', geometry
    os_reduced = report['config'].get('motion') == 'reduce'
    app_reduced = report['config'].get('appMotion') == 'reduce'
    assert geometry['osReducedMotion'] is os_reduced, geometry
    assert geometry['appReducedMotion'] is app_reduced, geometry
    if os_reduced or app_reduced:
        assert not geometry['animations'], geometry
        # Assert the two product surfaces independently: the panel has an
        # entrance animation; the home composer has focus transitions.
        for surface in ('panelMotion', 'composerMotion'):
            motion = geometry[surface]
            if motion:
                assert motion['animationName'] == 'none', (surface, motion)
                # App/global CSS caps durations at 0.01ms with !important,
                # even when this surface's animation/transition is none.
                assert all(float(duration.strip().removesuffix('s')) <= 0.00001
                           for duration in motion['transitionDuration'].split(',')), (surface, motion)
        if geometry['composerMotion']:
            assert geometry['composerMotion']['transitionProperty'] == 'none', geometry
    name = report['config']['name'] + '-' + stage + '.png'
    await page.screenshot(path=str(OUTPUT / name), full_page=True)
    report['screenshots'].append(name)
    report['geometry'].append({'stage': stage, **geometry})


async def check_coursework(page, report):
    home = page.get_by_role('region', name='首頁安排工作', exact=True)
    await expect(home.get_by_role('button', name='確認', exact=True)).to_be_visible()
    await expect(home.get_by_role('list', name='代辦步驟', exact=True)).to_be_visible()
    # The initial Today proposal is real and remains unconfirmed. The chat's
    # different signed proposal must become the only durable arrangement.
    await page.evaluate('''() => {
      window.__courseworkMountedHome = document.querySelector('[data-coursework-home]').firstElementChild;
      window.__courseworkTimeOrigin = performance.timeOrigin;
    }''')
    report['courseworkStages'] = []

    async def snapshot(stage):
        value = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
        report['courseworkStages'].append({'stage': stage, 'snapshot': value})
        return value

    def actions(value):
        return [row['path'].rsplit('/', 1)[-1] for row in value['requests']]

    before = await snapshot('mounted-home-preview')
    assert actions(before).count('plan') == 2, before
    assert not before['coursework']['writes'] and not before['coursework']['proofs'], before
    assert not before['coursework']['journal'] and before['coursework']['nativeLocks'], before
    report['checks'].append('Actual Today is already mounted with an unsent preview and native Web Locks')

    journey = {'id': 'coursework-confirm-to-today', 'measurement': 'fixture automation, not human task time',
               'variant': report['config']['coursework'], 'steps': [], 'completed': False}
    report.setdefault('journeys', []).append(journey)
    started = time.perf_counter()
    await page.get_by_role('textbox', name='想完成的事', exact=True).fill('幫我規劃資料模型的準備時間')
    journey['steps'].append('enter task')
    await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
    journey['steps'].append('open task')
    panel = page.get_by_role('region', name='nuni 對話', exact=True)
    await expect(panel.get_by_role('textbox', name='問題', exact=True)).to_have_value('幫我規劃資料模型的準備時間')
    unconsented = await snapshot('draft-before-consent')
    assert actions(unconsented).count('ask') == 0 and not unconsented['coursework']['writes'], unconsented
    await panel.get_by_role('checkbox').check()
    journey['steps'].append('grant consent')
    await panel.get_by_role('button', name='送出', exact=True).click()
    journey['steps'].append('send task')
    confirm = panel.get_by_role('button', name='確認', exact=True)
    await expect(confirm).to_be_visible()
    preview = await snapshot('chat-preview')
    assert actions(preview).count('ask') == 2 and actions(preview).count('confirm') == 0, preview
    assert not preview['coursework']['writes'] and not preview['coursework']['proofs'], preview
    report['checks'].append('Home draft and explicit consent reach the actual chat; previews do not write records or tracking proofs')
    await confirm.click()
    journey['steps'].append('confirm arrangement')

    failed = report['config']['coursework'] == 'read-failure'
    if failed:
        await expect(panel.get_by_text(re.compile('行程已核對，但安排追蹤尚未接續'))).to_be_visible()
        stalled = await snapshot('classification-read-failed')
        proof = stalled['coursework']
        assert len(proof['writes']) == len(proof['records']) == len(proof['imports']) == 1, stalled
        assert len(proof['journal']) == 1 and not proof['proofs'] and not proof['journalRemovals'], stalled
        assert actions(stalled).count('confirm') == 1 and actions(stalled).count('followup') == 1, stalled
        await expect(confirm).to_have_count(0)
        await inspect_layout(page, report, 'tracking-read-failed')
        report['checks'].append('A failed tracking read retains the verified event and recovery journal without claiming completion or offering confirmation again')
        await page.evaluate('window.__aiWorkspaceQA.setFollowupFailure(false)')
        await panel.get_by_role('button', name='重新核對結果', exact=True).click()
        journey['steps'].append('retry verification')

    tracked = home.get_by_role('group', name='「合成資料模型作業」的安排追蹤', exact=True)
    await expect(tracked).to_contain_text('已安排')
    expected_reads = 3 if failed else 2
    await page.wait_for_function('''expected => {
      const value = window.__aiWorkspaceQA.snapshot();
      return value.coursework.journal.length === 0 && value.coursework.proofs.length === 1 &&
        value.requests.filter(row => row.path.endsWith('/followup')).length >= expected;
    }''', arg=expected_reads)
    verified = await snapshot('chat-to-mounted-today')
    data = verified['coursework']
    assert actions(verified).count('confirm') == 1 and actions(verified).count('plan') == 2, verified
    assert actions(verified).count('ask') == 2 and actions(verified).count('followup') == expected_reads, verified
    assert actions(verified).count('reconcile') == int(failed), verified
    assert len(data['writes']) == len(data['records']) == len(data['imports']) == len(data['proofs']) == 1, verified
    assert data['writes'][0] == data['records'][0], verified
    assert data['records'][0]['id'] == data['imports'][0]['id'] == 'qa-chat-coursework-001', verified
    assert data['readbacks'] == 1 + int(failed) and not data['journal'], verified
    await expect(panel.get_by_text(re.compile('行程已核對，但安排追蹤尚未接續'))).to_have_count(0)
    assert not data['otherAccountProofs'] and not data['otherSchoolProofs'], verified
    proof = data['proofs'][0]
    assert proof['issuedContext'] == 'a' * 43 and proof['conversationId'] == 'qa-chat-coursework-conversation', proof
    assert proof['card']['mutationId'] == 'qa-chat-coursework-001', proof
    assert len(data['journalAtConfirm']) == 1 and data['journalAtConfirm'][0]['card']['coursework'] is True, data
    assert data['journalRemovals'] and all(row['proofs'] == data['proofs'] for row in data['journalRemovals']), data
    reads = [row for row in verified['requests'] if row['path'].endswith('/followup')]
    assert [row['proofPhase'] for row in reads] == (['journal', 'journal', 'durable'] if failed else ['journal', 'durable']), reads
    assert all(row['body']['issuedContext'] == 'a' * 43 and
               row['body']['token'] == proof['card']['token'] and
               row['body']['args'] == proof['card']['args'] and
               row['body']['conversationId'] == proof['conversationId'] for row in reads), reads
    assert await page.evaluate('''() => window.__courseworkMountedHome.isConnected &&
      document.querySelector('[data-coursework-home]').firstElementChild === window.__courseworkMountedHome &&
      performance.timeOrigin === window.__courseworkTimeOrigin'''), 'Today was remounted or the document reloaded'
    await expect(home.get_by_role('button', name='確認', exact=True)).to_have_count(0)
    await expect(home.get_by_role('button', name='替「合成資料模型作業」找 30 分鐘準備時間', exact=True)).to_have_count(0)
    await expect(home.get_by_role('list', name='代辦步驟', exact=True)).to_have_count(0)
    report['checks'].append('One explicit chat confirmation produces one verified record; a durable scoped proof precedes journal removal')
    report['checks'].append('The already mounted Today reads the same signed proof immediately and retires its unsent duplicate preview without reload')
    if failed:
        report['checks'].append('Chat recovery issues reconcile and followup reads only, with no second ask, plan or confirmation')
    # Stop before optional navigation/screenshots; count only explicit user actions.
    assert len(journey['steps']) == (6 if failed else 5), journey
    journey.update({'completed': True, 'stepCount': len(journey['steps']),
                    'elapsedMs': round((time.perf_counter() - started) * 1000, 1),
                    'confirmRequests': actions(verified).count('confirm'),
                    'verifiedRecords': len(data['records'])})

    await panel.get_by_role('button', name='收合', exact=True).click()
    await expect(panel).not_to_be_visible()
    await tracked.scroll_into_view_if_needed()
    await expect(tracked.get_by_role("link", name=link_name('查看「合成資料模型作業」的作業'))).to_have_attribute(
        'href', '/classroom/course/qa-course#assignment-qa-work')
    await expect(tracked.get_by_role("link", name=link_name('查看「合成資料模型作業」的行程'))).to_have_attribute(
        'href', '/calendar?schoolId=pu&eventId=qa-chat-coursework-001')
    await inspect_layout(page, report, 'today-tracking')
    report['checks'].append('Minimizing exposes the actual Today tracking card with source-bound coursework and calendar links')

    if failed:
        await page.evaluate('window.__aiWorkspaceQA.setFollowupFailure(true)')
        await home.get_by_role('button', name='更新安排狀態', exact=True).click()
        await expect(home.get_by_role('alert')).to_contain_text('原紀錄仍保留')
        await expect(home.get_by_role('button', name='重新確認資料', exact=True)).to_be_enabled()
        unavailable = await snapshot('today-read-failed')
        assert unavailable['coursework']['proofs'] == data['proofs'], unavailable
        await page.evaluate('window.__aiWorkspaceQA.setFollowupFailure(false)')
        await home.get_by_role('button', name='重新確認資料', exact=True).click()
        await expect(tracked).to_contain_text('已安排')
        await expect(home.get_by_role('alert')).to_have_count(0)
        retried = await snapshot('today-read-only-retry')
        assert [row for row in retried['requests'] if not row['path'].endswith('/followup')] == [
            row for row in verified['requests'] if not row['path'].endswith('/followup')], retried
        for key in ('records', 'writes', 'imports', 'proofs', 'journal', 'readbacks'):
            assert retried['coursework'][key] == data[key], (key, retried)
        assert actions(retried).count('followup') == expected_reads + 2, retried
        await inspect_layout(page, report, 'today-read-recovered')
        report['checks'].append('Today retry re-reads the original proof after failure while records, imports, proof and mutation counts remain unchanged')


async def check_workspace_confirmation(page, report):
    """The real pending card survives expansion; its confirm remains reachable."""
    await page.get_by_role('textbox', name='想完成的事', exact=True).fill('幫我規劃資料模型的準備時間')
    await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
    panel = page.get_by_role('region', name='nuni 對話', exact=True)
    await panel.get_by_role('checkbox').check()
    await panel.get_by_role('button', name='送出', exact=True).click()
    confirm = panel.get_by_role('button', name='確認', exact=True)
    await expect(confirm).to_be_visible()
    await page.evaluate('''() => {
      window.__pendingWorkspacePanel = document.getElementById('campus-assistant-workspace');
    }''')
    before = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert not before['coursework']['writes'], before
    await panel.get_by_role("link", name=link_name('展開對話')).click()
    await expect(panel).to_have_attribute('data-assistant-presentation', 'workspace')
    await expect(confirm).to_be_enabled()
    assert await page.evaluate('window.__pendingWorkspacePanel === document.getElementById("campus-assistant-workspace")')
    expanded = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert expanded['requests'] == before['requests'], 'Expanding must not replay the question or plan'
    assert not expanded['coursework']['writes'], expanded
    # Playwright's real hit-test must reach the control; a sticky composer may
    # not cover it even with 200% text in the smallest supported viewport.
    await confirm.scroll_into_view_if_needed()
    await confirm.click(trial=True)
    await inspect_layout(page, report, 'workspace-pending-confirmation')
    await confirm.click()
    await page.wait_for_function('''() => {
      const value = window.__aiWorkspaceQA.snapshot();
      return value.coursework.journal.length === 0 && value.coursework.proofs.length === 1;
    }''')
    verified = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    data = verified['coursework']
    assert len(data['writes']) == len(data['records']) == len(data['imports']) == len(data['proofs']) == 1, verified
    assert data['writes'][0] == data['records'][0], verified
    assert len([row for row in verified['requests'] if row['path'].endswith('/confirm')]) == 1, verified
    assert len(data['journalAtConfirm']) == 1 and data['journalRemovals'], verified
    assert all(row['proofs'] == data['proofs'] for row in data['journalRemovals']), verified
    await expect(confirm).to_have_count(0)
    await panel.get_by_role("link", name=link_name('回到剛才頁面')).click()
    tracked = page.get_by_role('group', name='「合成資料模型作業」的安排追蹤', exact=True)
    await expect(tracked).to_contain_text('已安排')
    await page.locator('header[data-campus-navigation="true"]').get_by_role('button', name='問 nuni', exact=True).click()
    # Home answers in place: the same panel opens inline under the home composer.
    await expect(panel).to_have_attribute('data-assistant-presentation', 'inline')
    await expect(panel.get_by_role('button', name='確認', exact=True)).to_have_count(0)
    after = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert after['coursework']['writes'] == data['writes'], after
    assert len([row for row in after['requests'] if row['path'].endswith('/confirm')]) == 1, after
    report['checks'].append('A real pending confirmation survives expansion without replay; actual pointer hit-test reaches it at 200% text')
    report['checks'].append('One explicit confirmation persists one verified synthetic event and scoped proof; returning home and reopening never writes twice')


async def check_explore_return(page, report):
    # Start at the real Explore component, with the existing guest/NTU scope.
    # Fixture navigation is setup, not a user step; the service itself remains
    # synthetic. Measure the same three explicit actions across all guest configurations.
    await page.evaluate("window.__aiWorkspaceQA.navigate('/explore?school=NTU&schoolId=ntu&campus=ntu')")
    search = page.get_by_role('searchbox', name='尋找想做的事', exact=True)
    await expect(search).to_be_visible()
    before = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    journey = {'id': 'guest-explore-map-return', 'measurement': 'fixture automation, not human task time',
               'steps': [], 'completed': False}
    report.setdefault('journeys', []).append(journey)
    started = time.perf_counter()
    phase_started = started
    journey['phaseTimingsMs'] = {}

    def record_phase(name):
        nonlocal phase_started
        now = time.perf_counter()
        journey['phaseTimingsMs'][name] = round((now - phase_started) * 1000, 1)
        phase_started = now

    await search.fill('地圖')
    # Example rows open the assistant; the public map itself is listed under 服務.
    card = page.get_by_role('region', name='服務', exact=True).locator('a[data-experience-return="/map"]')
    await expect(card).to_be_visible()
    # Scope to Explore's results summary: QuickCampusEntry also exposes a
    # role=status that contains「找到」（srOnly「找到 N 個服務入口。」）.
    await expect(
        page.get_by_role('region', name='搜尋探索內容', exact=True)
        .get_by_role('status')
        .filter(has_text='找到')
    ).to_be_visible()
    journey['steps'].append('filter experiences')
    record_phase('filter')

    await card.click()
    await expect(page.get_by_role('region', name='合成目的地頁面')).to_be_visible()
    await expect(page.get_by_test_id('fixture-route')).to_have_text('/map')
    destination = urlparse(page.url)
    assert dict(parse_qsl(destination.query)).get('schoolId') == 'ntu', destination
    journey['steps'].append('open public map')
    record_phase('open_map')

    await page.get_by_role("link", name=link_name('返回探索')).click()
    record_phase('return_click')
    await expect(search).to_have_value('地圖')
    await expect(card).to_be_focused()
    returned = urlparse(page.url)
    params = dict(parse_qsl(returned.query))
    assert returned.path == '/explore' and params.get('schoolId') == 'ntu' and params.get('q') == '地圖', returned
    journey['steps'].append('return to filtered card')
    record_phase('restore_filter_and_focus')
    after = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert after['requests'] == before['requests'], 'Public discovery must not send a model request'
    record_phase('verify_no_model_request')
    journey.update({'completed': True, 'stepCount': len(journey['steps']),
                    'elapsedMs': round((time.perf_counter() - started) * 1000, 1)})
    report['checks'].append('Guest Explore opens the public map and returns to the same filtered card, campus and keyboard focus without a model request')


def guest_guide_page_link(panel, path):
    return panel.locator(f'a[href^="{path}?"]')


async def check_guest_mixed_shortcuts(page, report, config):
    # Exercise the visitor guide for already merged local intent handling.
    # Destination pages are synthetic; only routing is verified.
    before = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    home = page.get_by_role('textbox', name='想完成的事', exact=True)
    library_task = config.get('libraryTask')
    target_path = config.get('libraryTarget', '/bus')
    task_id = ('guest-mixed-wayfinding-library-' + config['libraryTaskId']
               if library_task else 'guest-mixed-wayfinding-bus')
    journey = {'id': task_id, 'measurement': 'fixture automation, not human task time',
               'steps': [], 'completed': False}
    report.setdefault('journeys', []).append(journey)
    started = time.perf_counter()

    prompt = library_task or '圖書館怎麼走？公車何時到？'
    await home.fill(prompt)
    journey['steps'].append('enter mixed task')
    # The guest workspace has already been opened and minimized above, so
    # The same home action reopens the existing conversation.
    composer = page.get_by_role('form', name='開始校園任務', exact=True)
    await composer.get_by_role('button', name='送出', exact=True).click()
    journey['steps'].append('open campus guide answer')
    panel = page.get_by_role('region', name='nuni 對話', exact=True)
    field = panel.get_by_role('textbox', name='問 nuni', exact=True)
    await expect(field).to_have_value('')
    # The panel keeps earlier guest turns (the library-catalog handoff above).
    # Only this sentence's answer may decide which service pages are offered.
    latest = panel.locator('[data-guide-turn]').last
    await expect(latest.get_by_text(prompt, exact=True)).to_be_visible()
    await expect(latest.get_by_text('正在查…', exact=True)).to_have_count(0)
    cancelled = bool(config.get('libraryCancelled'))
    expected = ('/map',) if cancelled else (
        ('/map', '/library') if library_task else ('/map', '/bus', '/library'))
    links = {path: guest_guide_page_link(latest, path) for path in ('/map', '/bus', '/library')}
    for path in expected:
        link = links[path]
        await expect(link.first).to_be_visible()
        target = urlparse(await link.first.get_attribute('href'))
        assert target.path == path and dict(parse_qsl(target.query)).get('schoolId') == 'ntu', target
    if cancelled:
        await expect(links['/library']).to_have_count(0)
    assert urlparse(page.url).path == '/', 'Typing a mixed query must not navigate automatically'
    pending = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert pending['requests'] == before['requests'], 'Guest shortcuts must not send a model request'

    await links[target_path].first.click()
    journey['steps'].append('open selected service ' + target_path)
    await expect(page.get_by_test_id('fixture-route')).to_have_text(target_path)
    destination = urlparse(page.url)
    assert destination.path == target_path and dict(parse_qsl(destination.query)).get('schoolId') == 'ntu', destination
    after = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert after['requests'] == before['requests'], 'Guest navigation must not send a model request'
    journey.update({'completed': True, 'stepCount': len(journey['steps']),
                    'elapsedMs': round((time.perf_counter() - started) * 1000, 1)})
    report['checks'].append(
        'Mixed guest wayfinding and library request (' + config['libraryTaskId'] +
        ') shows expected campus guide links; explicit navigation preserves campus without a model request'
        if library_task else
        'Mixed guest wayfinding and bus request shows map, bus and library guide links; explicit bus navigation preserves campus without a model request')


async def check_awareness_settings(page, report):
    await expect(page.get_by_role('textbox', name='想完成的事', exact=True)).to_be_visible()
    initial = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert all(row['method'] == 'GET' for row in initial['requests']), initial
    await page.get_by_role('textbox', name='想完成的事', exact=True).fill('記住偏好：我喜歡早上讀書')
    await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
    panel = page.get_by_role('region', name='nuni 對話', exact=True)
    field = panel.get_by_role('textbox', name='問題', exact=True)
    await expect(panel.get_by_role('checkbox')).not_to_be_checked()
    # A memory phrase needs no consent, so the home question is sent once by itself.
    await expect(panel.get_by_text(re.compile('^已記住：我喜歡早上讀書'))).to_be_visible()
    await field.fill('你記得我什麼')
    await panel.get_by_role('button', name='送出', exact=True).click()
    await expect(panel.get_by_text(re.compile('^你明確保存的記憶：'))).to_be_visible()
    await expect(panel.get_by_role('checkbox')).not_to_be_checked()
    conversational = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert not [row for row in conversational['requests'] if row['path'].endswith('/ask')], conversational
    assert conversational['awareness'][0]['memories'][0]['text'] == '我喜歡早上讀書', conversational
    await panel.get_by_role('button', name='收合', exact=True).click()
    report['checks'].append('The real composer saves an explicit memory and reads it back before cloud consent, using confirmed account receipts without any model request')

    await page.evaluate("window.__aiWorkspaceQA.navigate('/settings?section=assistant&schoolId=pu')")
    settings = page.get_by_role('region', name='記憶與持續留意設定', exact=True)
    enabled = settings.get_by_role('switch', name='在伺服器持續留意', exact=True)
    await expect(enabled).to_be_enabled()
    await expect(enabled).not_to_be_checked()
    assert await settings.locator('details').evaluate_all('nodes => nodes.every(node => !node.open)')
    report['checks'].append('Real account memory settings start collapsed and disabled; mounting performs snapshot reads only')

    await enabled.check()
    await settings.locator('summary').filter(has_text='資料來源與提醒方式').click()
    await settings.get_by_role('combobox', name='提醒頻率', exact=True).select_option('hourly')
    await page.evaluate('''() => {
      const value = window.__aiWorkspaceQA.snapshot().awareness[0];
      window.__aiWorkspaceQA.changeAwarenessFromOtherDevice({type:'preferences.update',
        preferences:{...value.preferences,quietHours:{...value.preferences.quietHours,end:'09:00'}}});
    }''')
    await settings.get_by_role('button', name='儲存記憶與提醒設定', exact=True).click()
    await expect(settings.get_by_role('alert')).to_contain_text('變更仍保留')
    await expect(enabled).to_be_checked()
    await settings.get_by_role('button', name='讀取最新版本並保留變更', exact=True).click()
    await expect(enabled).to_be_enabled()
    await expect(settings.get_by_role('combobox', name='提醒頻率', exact=True)).to_have_value('hourly')
    await expect(settings.get_by_label('勿擾結束', exact=True)).to_have_value('09:00')
    await settings.get_by_role('button', name='儲存記憶與提醒設定', exact=True).click()
    await expect(settings.get_by_text('記憶與提醒設定已同步至帳號。', exact=True)).to_be_visible()
    await expect(enabled).to_be_enabled()
    await settings.get_by_role('button', name='重新檢查來源', exact=True).click()
    await expect(settings.get_by_text('已連線', exact=True).first).to_be_visible()
    report['checks'].append('CAS conflict preserves the draft and merges only changed fields; source scanning requires its own explicit click')

    await settings.locator('summary').filter(has_text='記住的事').click()
    await settings.get_by_role('button', name='新增記憶', exact=True).click()
    await settings.get_by_role('textbox', name='記憶內容', exact=True).fill('合成偏好：週三下午有社團活動')
    await settings.get_by_role('button', name='儲存記憶', exact=True).click()
    await expect(settings.get_by_text('記憶已儲存，其他裝置可讀取。', exact=True)).to_be_visible()
    await expect(enabled).to_be_enabled()
    before = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    alpha = next(item for item in before['awareness'] if item['schoolId'] == 'pu' and item['memories'])
    memory_id = next(item['id'] for item in alpha['memories'] if item['text'] == '合成偏好：週三下午有社團活動')
    await settings.get_by_role('button', name='修改記憶：合成偏好：週三下午有社團活動', exact=True).click()
    await settings.get_by_role('textbox', name='記憶內容', exact=True).fill('合成偏好：週三下午先保留給社團')
    await settings.get_by_role('button', name='儲存記憶', exact=True).click()
    await expect(settings.get_by_text('合成偏好：週三下午先保留給社團', exact=True)).to_be_visible()
    await expect(enabled).to_be_enabled()
    await inspect_layout(page, report, 'memory-settings')

    await page.evaluate('window.__aiWorkspaceQA.switchAccount()')
    await expect(enabled).to_be_enabled()
    await expect(enabled).not_to_be_checked()
    await expect(settings.get_by_text('合成偏好：週三下午先保留給社團', exact=True)).to_have_count(0)
    await page.evaluate('window.__aiWorkspaceQA.switchAccount()')
    await expect(enabled).to_be_enabled()
    await expect(enabled).to_be_checked()
    await settings.locator('summary').filter(has_text='記住的事').click()
    await expect(settings.get_by_text('合成偏好：週三下午先保留給社團', exact=True)).to_be_visible()
    await page.evaluate("window.__aiWorkspaceQA.selectCampus('ntu')")
    await expect(enabled).to_be_enabled()
    await expect(enabled).not_to_be_checked()
    await expect(settings.get_by_text('合成偏好：週三下午先保留給社團', exact=True)).to_have_count(0)
    await page.evaluate("window.__aiWorkspaceQA.selectCampus('pu')")
    await expect(enabled).to_be_enabled()
    await settings.locator('summary').filter(has_text='記住的事').click()
    await settings.get_by_role('button', name='清除全部記憶', exact=True).click()
    before_clear = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert any(item['id'] == memory_id for item in next(value for value in before_clear['awareness'] if value['accountId'] == alpha['accountId'] and value['schoolId'] == 'pu')['memories'])
    await settings.get_by_role('button', name='確認清除全部記憶', exact=True).click()
    await expect(settings.get_by_text('帳號中的記憶已清除。', exact=True)).to_be_visible()
    final = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
    assert all(not item['memories'] for item in final['awareness']), final
    writes = [row for row in final['requests'] if row['path'] == '/api/nuni/agent-awareness' and row['method'] == 'POST']
    upserts = [row for row in writes if row['body']['command']['type'] == 'memory.upsert' and row['body']['command']['memory']['text'].startswith('合成偏好：')]
    assert len(upserts) == 2 and all(row['body']['command']['memory']['id'] == memory_id for row in upserts), writes
    assert all(row['body']['schoolId'] == 'pu' and row['session'] == 'a' * 43 for row in writes), writes
    assert len([row for row in final['requests'] if row['path'].endswith('/agent-awareness/refresh')]) == 1, final
    assert not [row for row in final['requests'] if row['path'].endswith(('/ask', '/plan', '/confirm'))], final
    report['checks'].append('Memory create/edit retain the same id; switching account/campus hides data and returning restores only that server scope')
    report['checks'].append('Clearing requires explicit confirmation, is scoped to the original account/campus, and makes no model or source-write request')


async def run_scenario(browser, origin, config):
    report = {'config': config, 'status': 'running', 'checks': [], 'screenshots': [], 'geometry': []}
    context = await browser.new_context(viewport={'width': config['width'], 'height': config['height']},
                                        color_scheme=config['theme'], reduced_motion=config.get('motion', 'no-preference'))
    page = await context.new_page()
    # Source records and Today use this synthetic instant. Keep native timers
    # running while preventing a scheduled fixture event from aging into the past.
    await page.clock.set_fixed_time('2026-11-24T00:30:00.000Z')
    errors, console_messages, external, unexpected_assets = [], [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda message: console_messages.append({'type': message.type, 'text': message.text})
            if message.type in ('error', 'warning') else None)

    async def isolate(route):
        url = urlparse(route.request.url)
        if url.scheme not in ('http', 'https'):
            return await route.continue_()
        if not route.request.url.startswith(origin + '/'):
            external.append(route.request.url)
            return await route.abort()
        local_design_assets = {
            '/' + asset.relative_to(OUTPUT).as_posix()
            for asset in (OUTPUT / 'design').rglob('*.svg')
        }
        if url.path not in ('/', '/index.html', '/fixture.js', '/fixture.css', '/icons/mark.svg') and url.path not in local_design_assets:
            unexpected_assets.append(url.path)
            return await route.abort()
        await route.continue_()

    await context.route('**/*', isolate)
    try:
        query = urlencode({key: config[key] for key in ('theme', 'text', 'motion', 'appMotion', 'coursework') if key in config})
        await page.goto(origin + '/?' + query)
        if config.get('nextClassGap'):
            saved = config['nextClassGap'] == 'saved'
            if saved:
                await page.evaluate('''() => {
                    const owner = 'platform:pa_11111111-1111-4111-8111-111111111111';
                    const key = 'campus.personal-imports.v1:' + encodeURIComponent(owner) + ':pu';
                    localStorage.setItem(key, JSON.stringify({ version: 1, records: [{
                        id: 'qa-expo-timetable', kind: 'timetable', title: '驗收課表：資料庫管理', schoolId: 'pu',
                        academicYear: '115', semester: '1', dayOfWeek: 2, startTime: '10:10', endTime: '11:00',
                        courseCode: 'QA101', location: '驗收教室', importedAt: '2026-11-24T00:30:00.000Z',
                        batchId: 'qa-expo-batch', source: { type: 'paste', line: 1, rawText: '驗收課程資料' },
                    }] }));
                }''')
            prompt = '請看我的課表，找出下一節課開始前的空檔，告訴我有多久、可以拿來做什麼。'
            home_input = page.get_by_role('textbox', name='想完成的事', exact=True)
            await home_input.fill(prompt)
            await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
            panel = page.get_by_role('region', name='nuni 對話', exact=True)
            field = panel.get_by_role('textbox', name='問題', exact=True)
            pattern = r'驗收課表：資料庫管理.*100 分鐘' if saved else r'還沒讀到這個帳號在此瀏覽器保存的課表'
            answer = panel.get_by_text(re.compile(pattern, re.S))
            await expect(field).to_be_visible()
            # A local, read-only intent may be dispatched from the home composer.
            # Only submit again if the assistant is still showing that exact draft.
            if await field.input_value() == prompt:
                await panel.get_by_role('button', name='送出', exact=True).click()
            await expect(answer).to_be_visible()
            await expect(panel.get_by_role('checkbox')).not_to_be_checked()
            ledger = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
            assert not any(row['path'].endswith('/ask') for row in ledger['requests']), ledger
            assert not ledger['unexpected'], ledger
            assert not errors and not console_messages and not external and not unexpected_assets, (errors, console_messages, external, unexpected_assets)
            report['checks'].append('Exact exhibit prompt calculates 100 minutes without asking a model at phone width' if saved else
                                    'Exact exhibit prompt states missing timetable without a model call at phone width')
            report.update({'status': 'passed', 'ledger': ledger})
            return report
        if config.get('awareness'):
            await check_awareness_settings(page, report)
            ledger = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
            assert not ledger['unexpected'], ledger
            assert not errors and not console_messages and not external and not unexpected_assets, (errors, console_messages, external, unexpected_assets)
            report.update({'status': 'passed', 'ledger': ledger})
            return report
        if config.get('coursework'):
            if config.get('workspaceConfirm'):
                await check_workspace_confirmation(page, report)
            else:
                await check_coursework(page, report)
            ledger = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
            assert not ledger['unexpected'], ledger
            if not config.get('workspaceConfirm'):
                assert not ledger['navigations'], ledger
            assert not errors and not console_messages and not external and not unexpected_assets, (errors, console_messages, external, unexpected_assets)
            report.update({'status': 'passed', 'ledger': ledger})
            return report
        home_input = page.get_by_role('textbox', name='想完成的事', exact=True)
        await expect(home_input).to_be_visible()
        # Large type may increase the header; the composer must remain reachable
        # without horizontal scrolling. Default text has a strict first-screen check.
        if config.get('text') != '200':
            for control in (home_input, page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True)):
                box = await control.bounding_box()
                assert box and box['height'] >= 44, box
                assert box['y'] >= 0 and box['y'] + box['height'] <= config['height'], box
                assert box['x'] >= 0 and box['x'] + box['width'] <= config['width'], box
                # A viewport-sized box can still be partly covered by the fixed
                # primary navigation or another overlay. Check the entire nav
                # intersection and sample the control's interior in five places.
                visibility = await control.evaluate('''node => {
                    const rect = node.getBoundingClientRect();
                    const nav = document.querySelector('nav[aria-label="主要導覽"]');
                    const navRect = nav?.getBoundingClientRect();
                    const navOverlap = Boolean(navRect && getComputedStyle(nav).position === 'fixed'
                        && rect.left < navRect.right && rect.right > navRect.left
                        && rect.top < navRect.bottom && rect.bottom > navRect.top);
                    const x = rect.left + rect.width / 2;
                    const y = rect.top + rect.height / 2;
                    const dx = Math.min(4, rect.width / 4);
                    const dy = Math.min(4, rect.height / 4);
                    const points = [[x, y], [x, rect.top + dy], [x, rect.bottom - dy],
                        [rect.left + dx, y], [rect.right - dx, y]];
                    const hits = points.map(([px, py]) => {
                        const hit = document.elementFromPoint(px, py);
                        return hit !== null && node.contains(hit);
                    });
                    return {navOverlap, hits, navTop: navRect?.top ?? null};
                }''')
                assert not visibility['navOverlap'] and all(visibility['hits']), (box, visibility)
        report['checks'].append('Actual home composer is available before opening the assistant')
        await inspect_layout(page, report, 'home')

        prompt = '幫我整理讀書方法'
        await home_input.fill(prompt)
        await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
        panel = page.get_by_role('region', name='nuni 對話', exact=True)
        field = panel.get_by_role('textbox', name='問題', exact=True)
        await expect(field).to_have_value(prompt)
        await expect(panel.get_by_role('button', name='送出', exact=True)).to_be_disabled()
        ledger = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
        assert not any(row['path'].endswith('/ask') for row in ledger['requests']), ledger
        report['checks'].append('Home handoff carries the draft without automatically asking or granting consent')
        await inspect_layout(page, report, 'draft')
        await panel.get_by_role('checkbox').check()
        await panel.get_by_role('button', name='送出', exact=True).click()
        answer = '合成回覆：已為 qa-alpha 整理「' + prompt + '」。'
        await expect(panel.get_by_text(answer, exact=True)).to_be_visible()
        await field.fill('接著保留這個草稿')
        await inspect_layout(page, report, 'answer')

        # Expand the real, already-mounted conversation into the actual route
        # component. A different portal target would reset consent and history.
        await page.evaluate('''() => {
          window.__workspacePanel = document.getElementById('campus-assistant-workspace');
          window.__workspaceField = window.__workspacePanel.querySelector('form[aria-label="傳送問題"] textarea');
        }''')
        await panel.get_by_role("link", name=link_name('展開對話')).click()
        await expect(panel).to_have_attribute('data-assistant-presentation', 'workspace')
        await expect(page.locator('[data-assistant-workspace-stage] #campus-assistant-workspace')).to_be_visible()
        await expect(page.get_by_role('heading', level=1, name='問 nuni', exact=True)).to_have_count(1)
        await expect(page.get_by_role('button', name=re.compile('^(開始|繼續)對話$'))).to_have_count(0)
        await expect(field).to_have_value('接著保留這個草稿')
        await expect(panel.get_by_role('checkbox')).to_be_checked()
        assert await page.evaluate('''() => window.__workspacePanel === document.getElementById('campus-assistant-workspace') &&
          window.__workspaceField === document.querySelector('#campus-assistant-workspace form[aria-label="傳送問題"] textarea')''')
        scroll = await panel.evaluate('''panel => {
          const root = panel.querySelector('[data-assistant-scroll-root]');
          const log = panel.querySelector('[role="log"]');
          return {rootOverflow: getComputedStyle(root).overflowY,
            logOverflow: getComputedStyle(log).overflowY, logMaxHeight: getComputedStyle(log).maxHeight,
            logTabStop: log.hasAttribute('tabindex')};
        }''')
        assert scroll == {'rootOverflow': 'auto', 'logOverflow': 'visible', 'logMaxHeight': 'none', 'logTabStop': False}, scroll
        draft_geometry = await field.evaluate('''node => ({
          charactersPerLine: node.clientWidth / parseFloat(getComputedStyle(node).fontSize),
          height: node.clientHeight, contentHeight: node.scrollHeight
        })''')
        assert draft_geometry['charactersPerLine'] >= 6, draft_geometry
        assert draft_geometry['height'] >= draft_geometry['contentHeight'] - 1, draft_geometry
        await inspect_layout(page, report, 'full-workspace')
        await panel.get_by_role("link", name=link_name('回到剛才頁面')).click()
        await expect(home_input).to_have_value('接著保留這個草稿')
        await page.locator('header[data-campus-navigation="true"]').get_by_role('button', name='問 nuni', exact=True).click()
        # Home answers in place: the same panel opens inline under the home composer.
        await expect(panel).to_have_attribute('data-assistant-presentation', 'inline')
        await expect(field).to_have_value('接著保留這個草稿')
        await expect(panel.get_by_text(answer, exact=True)).to_be_visible()
        assert await page.evaluate('window.__workspacePanel === document.getElementById("campus-assistant-workspace")')
        report['checks'].append('Full workspace and the home inline panel share the same mounted panel, input, consent and response; one scroll owner and no replay')

        await panel.get_by_role('button', name='收合', exact=True).click()
        await expect(panel).not_to_be_visible()
        await expect(home_input).to_have_value('接著保留這個草稿')
        await page.get_by_role('link').filter(has_text='合成課務待辦').first.click()
        await expect(page.get_by_role('region', name='合成目的地頁面')).to_be_visible()
        await page.locator('header[data-campus-navigation="true"]').get_by_role('button', name='問 nuni', exact=True).click()
        await expect(panel.get_by_text(answer, exact=True)).to_be_visible()
        await expect(field).to_have_value('接著保留這個草稿')
        await panel.get_by_role('button', name='收合', exact=True).click()
        await page.get_by_role("link", name=link_name('前往校園地圖')).click()
        await page.locator('header[data-campus-navigation="true"]').get_by_role('button', name='問 nuni', exact=True).click()
        await expect(panel.get_by_text(answer, exact=True)).to_be_visible()
        await expect(field).to_have_value('接著保留這個草稿')
        await inspect_layout(page, report, 'map-resume')
        await panel.get_by_role('button', name='收合', exact=True).click()
        await page.get_by_role("link", name=link_name('回到今天')).click()
        await expect(home_input).to_have_value('接著保留這個草稿')
        report['checks'].append('Minimize, coursework navigation, map header reopen and home return preserve one conversation and draft')

        await page.locator('header[data-campus-navigation="true"]').get_by_role('button', name='問 nuni', exact=True).click()
        await page.evaluate('window.__aiWorkspaceQA.setChecking(true)')
        await expect(panel.get_by_text('正在確認登入與校園狀態，完成後會接續原本的任務。', exact=True)).to_be_visible()
        await expect(field).not_to_be_visible()
        await page.evaluate('window.__aiWorkspaceQA.setChecking(false)')
        await expect(field).to_have_value('接著保留這個草稿')
        await expect(panel.get_by_text(answer, exact=True)).to_be_visible()
        report['checks'].append('Same-session verification hides private UI and restores the same confirmed conversation')

        await page.evaluate('window.__aiWorkspaceQA.switchAccount()')
        await expect(panel).to_have_count(0)
        await expect(home_input).to_have_value('')
        await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
        await expect(field).to_have_value('')
        await expect(panel.get_by_text(answer, exact=True)).to_have_count(0)
        await field.fill('第二個身分的私人草稿')
        await page.evaluate("window.__aiWorkspaceQA.selectCampus('ntu')")
        await expect(panel).to_have_count(0)
        await expect(home_input).to_have_value('')
        report['checks'].append('Account and campus changes synchronously discard private conversation and drafts')

        await page.evaluate('window.__aiWorkspaceQA.setGuest(true)')
        await home_input.fill('library catalog')
        await page.get_by_role('form', name='開始校園任務', exact=True).get_by_role('button', name='送出', exact=True).click()
        guide = panel.get_by_role('textbox', name='問 nuni', exact=True)
        await expect(guide).to_have_value('')
        await expect(panel.get_by_role('link').filter(has_text='圖書館').first).to_be_visible()
        await inspect_layout(page, report, 'guest-search')
        await guide.press('Escape')
        await expect(panel).not_to_be_visible()
        report['checks'].append('Guest handoff asks the campus guide from public data and Escape closes without a model call')

        await check_guest_mixed_shortcuts(page, report, config)
        # Verify actual product CSS before any diagnostic override. Keep the
        # old smooth behavior as a separate control, not the default scenario.
        expected_scroll = 'auto' if (
            config['width'] <= 760 or config.get('motion') == 'reduce'
            or config.get('appMotion') == 'reduce'
        ) else 'smooth'
        actual_scroll = await page.evaluate("getComputedStyle(document.documentElement).scrollBehavior")
        assert actual_scroll == expected_scroll, (config['name'], actual_scroll, expected_scroll)
        if config.get('exploreSmoothScrollControl'):
            assert config['text'] == '200' and expected_scroll == 'auto'
            assert config.get('motion') != 'reduce' and config.get('appMotion') != 'reduce'
            await page.evaluate("document.documentElement.style.setProperty('scroll-behavior', 'smooth', 'important')")
            assert await page.evaluate("getComputedStyle(document.documentElement).scrollBehavior") == 'smooth'
        await check_explore_return(page, report)
        await inspect_layout(page, report, 'explore-return')

        ledger = await page.evaluate('window.__aiWorkspaceQA.snapshot()')
        asks = [row for row in ledger['requests'] if row['path'].endswith('/ask')]
        assert len(asks) == 1 and asks[0]['body']['question'] == prompt and asks[0]['body']['consent'] is True, asks
        assert not ledger['unexpected'], ledger
        assert not errors and not console_messages and not external and not unexpected_assets, (errors, console_messages, external, unexpected_assets)
        report.update({'status': 'passed', 'ledger': ledger})
    except Exception as error:
        report.update({'status': 'failed', 'error': repr(error)})
        prefix = config['name'] + '-failure'
        await page.screenshot(path=str(OUTPUT / (prefix + '.png')), full_page=True)
        (OUTPUT / (prefix + '.html')).write_text(await page.content())
        (OUTPUT / (prefix + '-aria.yml')).write_text(await page.locator('body').aria_snapshot())
        report['failureArtifacts'] = [prefix + suffix for suffix in ('.png', '.html', '-aria.yml')]
        report['ledger'] = await page.evaluate('window.__aiWorkspaceQA?.snapshot()')
    finally:
        report.update({'pageErrors': errors, 'consoleMessages': console_messages, 'externalRequests': external, 'unexpectedAssets': unexpected_assets})
        await context.close()
    return report


async def main():
    evidence = validate_sources()
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    reports = []
    try:
        async with async_playwright() as playwright:
            options = {'headless': True}
            if os.environ.get('PLAYWRIGHT_EXECUTABLE_PATH'):
                options['executable_path'] = os.environ['PLAYWRIGHT_EXECUTABLE_PATH']
            browser = await playwright.chromium.launch(**options)
            for config in SCENARIOS:
                report = await run_scenario(browser, origin, config)
                reports.append(report)
                print(config['name'] + ': ' + report['status'], flush=True)
                if report['status'] != 'passed':
                    # Synthetic fixture data only; the locator text is what a fix needs.
                    print('error: ' + str(report.get('error', ''))[:800], flush=True)
                for journey in report.get('journeys', []):
                    # Report only test metadata, never account identifiers or task contents.
                    print('fixture journey: ' + json.dumps({
                        'scenario': config['name'], 'id': journey['id'],
                        'completed': journey['completed'],
                        'steps': journey.get('stepCount', len(journey['steps'])),
                        'elapsedMs': journey.get('elapsedMs'),
                        'measurement': journey['measurement'],
                        **({'phaseTimingsMs': journey['phaseTimingsMs']}
                           if 'phaseTimingsMs' in journey else {}),
                    }, ensure_ascii=False), flush=True)
                if report['status'] != 'passed':
                    break
            await browser.close()
        validate_sources()
    finally:
        server.shutdown()
        (OUTPUT / 'results.json').write_text(json.dumps({'sourceEvidence': evidence, 'reports': reports}, ensure_ascii=False, indent=2))
    assert len(reports) == len(SCENARIOS) and all(report['status'] == 'passed' for report in reports), 'See artifacts/ai-workspace/results.json'
    print(f'{len(reports)} scenarios passed; {sum(len(report["checks"]) for report in reports)} workflow checks.', flush=True)


if __name__ == '__main__':
    asyncio.run(main())
