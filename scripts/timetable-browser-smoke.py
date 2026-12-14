"""Exercise guest timetable interactions against a local production build only."""
import asyncio
import json
import os
import re
import traceback
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, expect


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')

BASE = os.environ.get('TIMETABLE_TEST_URL', 'http://127.0.0.1:3100')
if urlparse(BASE).hostname not in ('127.0.0.1', 'localhost'):
    raise RuntimeError('Timetable smoke tests must not run against a deployed service')
OUT = Path('artifacts/timetable-browser')
OUT.mkdir(parents=True, exist_ok=True)
SEED = {'courses': [{'id': 'browser-database', 'name': '資料庫管理', 'day': 1, 'start': 3, 'end': 4,
                     'teacher': '測試教師', 'room': '主顧303'}],
        'meta': {'title': '測試課表'}, 'schoolId': 'pu', 'shareWithFriends': False, 'updatedAt': '2026-10-12T00:00:00Z'}
NTHU_SEED = {'courses': [{'id': 'browser-nthu', 'name': '清大測試課程', 'day': 3, 'start': 2, 'end': 3,
                          'teacher': '測試教師', 'room': '測試教室'}],
             'meta': {'title': '清大測試課表'}, 'schoolId': 'nthu', 'shareWithFriends': False,
             'updatedAt': '2026-10-12T00:00:00Z'}

async def native_timetable_drag(page, source, target):
    # Playwright 1.57 can wait indefinitely for Input.dragIntercepted after a
    # browser-cancelled dragstart. Send only native mouse input, with deadlines;
    # Chromium must create the DragEvent/DataTransfer and reach the real drop.
    async with asyncio.timeout(20):
        await target.scroll_into_view_if_needed()
        await source.hover()
        before = await source.bounding_box()
        assert before is not None
        x, y = before['x'] + before['width'] / 2, before['y'] + before['height'] / 2
        client = await page.context.new_cdp_session(page)

        async def mouse(event_type, mouse_x, mouse_y, buttons):
            await asyncio.wait_for(client.send('Input.dispatchMouseEvent', {
                'type': event_type, 'x': mouse_x, 'y': mouse_y,
                'button': 'left', 'buttons': buttons, 'clickCount': 1,
            }), timeout=5)

        try:
            await mouse('mousePressed', x, y, 1)
            await mouse('mouseMoved', x + 12, y, 1)
            after = await source.bounding_box()
            (OUT / 'drag-source-bounds.json').write_text(json.dumps({'before': before, 'after': after}, indent=2))
            assert after is not None and all(abs(before[key] - after[key]) <= 1 for key in before), \
                'Starting a native drag moved its course; status messages must not shift the timetable'
            await expect(page.get_by_role('status').filter(has_text='正在移動「資料庫管理」')).to_be_visible()
            await target.scroll_into_view_if_needed()
            bounds = await target.bounding_box()
            assert bounds is not None
            target_x, target_y = bounds['x'] + bounds['width'] / 2, bounds['y'] + bounds['height'] / 2
            await mouse('mouseMoved', target_x, target_y, 1)
            await mouse('mouseMoved', target_x, target_y, 1)
            await mouse('mouseReleased', target_x, target_y, 0)
        finally:
            await asyncio.wait_for(client.detach(), timeout=5)

async def main():
    results = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get('TIMETABLE_CHROMIUM'))
        page = await browser.new_page(viewport={'width': 1440, 'height': 1000})
        await page.context.tracing.start(screenshots=True, snapshots=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.add_init_script('if (!localStorage.getItem("campus-one-personal-timetable:local")) localStorage.setItem("campus-one-personal-timetable:local", ' + json.dumps(json.dumps(SEED, ensure_ascii=False)) + ');')
        await page.add_init_script('if (!localStorage.getItem("campus-one-personal-timetable:local:nthu")) localStorage.setItem("campus-one-personal-timetable:local:nthu", ' + json.dumps(json.dumps(NTHU_SEED, ensure_ascii=False)) + ');')
        # This local browser smoke owns its directory fixture. Never depend on a
        # deployed campus gateway or silently treat the guest as a PU student.
        async def local_school_directory(route):
            await route.fulfill(status=200, content_type='application/json', body=json.dumps({
                'schools': [{'id': 'pu', 'name': '靜宜大學', 'status': 'not-open'},
                            {'id': 'nthu', 'name': '國立清華大學', 'status': 'not-open'}]
            }, ensure_ascii=False))
        await page.route('**/api/schools', local_school_directory)
        try:
            await page.goto(BASE + '/timetable?campus=all', wait_until='networkidle')
            await expect(page.get_by_role('status').filter(has_text='請先選擇一所學校')).to_be_visible()
            assert await page.get_by_role('button', name='移動課程', exact=True).count() == 0
            results.append('no private timetable is loaded before explicitly selecting a campus')
            await page.locator('header summary[aria-label="切換校園：不限校園"]').click()
            await page.get_by_role('combobox', name='瀏覽校園').select_option('pu')
            await expect(page.get_by_role('button', name='移動課程', exact=True)).to_be_visible()
            await expect(page.get_by_role('button', name=re.compile(r'^編輯 資料庫管理')).first).to_be_visible()
            assert await page.evaluate('localStorage.getItem("campus-one-personal-timetable:local:pu")') is None, 'Reading a legacy timetable must not silently rewrite it'
            # A second university has its own scoped copy; neither copy may leak
            # when navigating back and forth in the same browser session.
            await page.locator('header summary[aria-label^="切換校園："]').click()
            await page.get_by_role('combobox', name='瀏覽校園').select_option('nthu')
            # NTHU has no verified period profile, so its scoped courses remain
            # readable without borrowing PU's editable grid or clock times.
            nthu_timetable = page.get_by_role('region', name='個人課表', exact=True)
            await expect(nthu_timetable.get_by_text('清大測試課程', exact=True)).to_be_visible()
            await expect(nthu_timetable.get_by_role('status')).to_contain_text('尚未取得這所學校的節次時間')
            await expect(nthu_timetable.get_by_text('星期三 · 第 2–3 節（時間未確認） · 測試教室', exact=True)).to_be_visible()
            assert await nthu_timetable.get_by_role('table').count() == 0, 'NTHU borrowed another school\'s period grid'
            await expect(nthu_timetable.get_by_role('link', name='整理個人紀錄')).to_have_attribute(
                'href', '/import?kind=timetable&campus=nthu'
            )
            assert await page.get_by_text('08:10').count() == 0, 'Unsupported school must not reuse the PU clock'
            assert await page.get_by_role('button', name='格子', exact=True).count() == 0
            assert await page.get_by_role('button', name='移動課程', exact=True).count() == 0, 'Unverified NTHU periods allowed course movement'
            assert await page.get_by_role('button', name=re.compile(r'^編輯 ')).count() == 0
            assert await page.get_by_role('button', name='新增課程', exact=True).count() == 0, 'Unverified NTHU periods allowed grid editing'
            assert await page.get_by_text('資料庫管理', exact=True).count() == 0, 'PU courses leaked into NTHU'
            assert await page.get_by_role('button', name='今天空堂', exact=True).count() == 0
            assert await page.get_by_role('button', name='排讀書時間', exact=True).count() == 0
            await page.screenshot(path=str(OUT / 'nthu-scoped.png'), full_page=True, animations='disabled')
            await page.locator('header summary[aria-label^="切換校園："]').click()
            await page.get_by_role('combobox', name='瀏覽校園').select_option('')
            await expect(page.get_by_role('status').filter(has_text='請先選擇一所學校')).to_be_visible()
            assert await page.get_by_text('清大測試課程', exact=True).count() == 0, 'NTHU content leaked into campus=all'
            assert await page.get_by_text('資料庫管理', exact=True).count() == 0, 'PU content leaked into campus=all'
            assert await page.get_by_role('button', name='移動課程', exact=True).count() == 0, 'Private timetable leaked into campus=all'
            assert await page.get_by_role('button', name='格子', exact=True).count() == 0
            assert await page.get_by_role('button', name=re.compile(r'^編輯 ')).count() == 0
            assert await page.get_by_role('button', name='新增課程', exact=True).count() == 0
            assert await page.get_by_role('button', name='今天空堂', exact=True).count() == 0
            assert await page.get_by_role('button', name='排讀書時間', exact=True).count() == 0
            await page.locator('header summary[aria-label^="切換校園："]').click()
            await page.get_by_role('combobox', name='瀏覽校園').select_option('pu')
            await expect(page.get_by_role('button', name='移動課程', exact=True)).to_be_visible()
            await expect(page.get_by_role('button', name='格子', exact=True)).to_be_visible()
            await expect(page.get_by_role('button', name=re.compile(r'^編輯 資料庫管理')).first).to_be_visible()
            assert await page.get_by_text('清大測試課程', exact=True).count() == 0, 'NTHU courses leaked into PU'
            assert await page.get_by_role('button', name=re.compile(r'^編輯 清大測試課程')).count() == 0, 'NTHU courses leaked into PU'
            legacy = await page.evaluate('JSON.parse(localStorage.getItem("campus-one-personal-timetable:local"))')
            nthu = await page.evaluate('JSON.parse(localStorage.getItem("campus-one-personal-timetable:local:nthu"))')
            assert legacy['schoolId'] == 'pu' and legacy['courses'][0]['id'] == 'browser-database'
            assert nthu['schoolId'] == 'nthu' and nthu['courses'][0]['id'] == 'browser-nthu'
            results.append('PU legacy and NTHU scoped copies are isolated through PU → NTHU → all → PU')
            async def choose():
                await page.get_by_role('button', name='移動課程', exact=True).click()
                await page.get_by_role('combobox', name='要移動的課程', exact=True).select_option('browser-database')
            await choose()
            await page.get_by_role('button', name='移到星期二第 13 節', exact=True).click()
            await expect(page.get_by_role('status').filter(has_text='放不下')).to_be_visible()
            assert await page.get_by_role('dialog').count() == 0
            results.append('out-of-bounds movement rejected')
            await page.get_by_role('button', name='移到星期二第 5 節', exact=True).focus()
            await page.keyboard.press('Enter')
            dialog = page.get_by_role('dialog', name='編輯課程', exact=True)
            await expect(dialog.get_by_role('combobox', name='開始節次', exact=True)).to_have_value('5')
            await expect(dialog.get_by_role('combobox', name='結束節次', exact=True)).to_have_value('6')
            await dialog.get_by_role('button', name='取消', exact=True).click()
            confirm = page.get_by_role('dialog', name='放棄這次修改？', exact=True)
            await expect(confirm.get_by_role('button', name='繼續編輯')).to_be_focused()
            await confirm.get_by_role('button', name='放棄修改', exact=True).click()
            saved = await page.evaluate('JSON.parse(localStorage.getItem("campus-one-personal-timetable:local"))')
            assert saved['courses'][0]['day'] == 1
            await expect(page.get_by_role('status').filter(has_text='確認儲存後才會移動')).to_have_count(0)
            results.append('keyboard move, cancel and draft protection')
            await expect(dialog).to_have_count(0)
            # A new import link never grants movement privileges to a private manual timetable.
            await expect(page.get_by_role('button', name='移動課程', exact=True)).to_be_visible()
            await page.evaluate('''() => {
                window.dragEvents = [];
                for (const type of ['mousedown', 'dragstart', 'dragover', 'drop', 'dragend']) {
                    document.addEventListener(type, (event) => {
                        if (window.dragEvents.length < 300) window.dragEvents.push({
                            type, trusted: event.isTrusted, target: event.target.closest('button,td')?.outerHTML.slice(0, 350),
                            x: event.clientX, y: event.clientY,
                            courseId: event.dataTransfer?.getData('text/plain') || '',
                            day: event.target.closest('td')?.dataset.day,
                            period: event.target.closest('td')?.dataset.period,
                        });
                    });
                }
            }''')
            source = page.get_by_role('button', name='編輯 資料庫管理，星期一第 4 節，續堂', exact=True)
            target = page.locator('td[data-day="2"][data-period="7"]')
            await expect(source).to_have_attribute('draggable', 'true')
            await native_timetable_drag(page, source, target)
            drag_events = await page.evaluate('window.dragEvents')
            (OUT / 'drag-events.json').write_text(json.dumps(drag_events, ensure_ascii=False, indent=2))
            for event_type in ['dragstart', 'dragover', 'drop', 'dragend']:
                assert any(event['type'] == event_type and event['trusted'] for event in drag_events), \
                    f'No native {event_type} event reached the timetable'
            for event_type in ['dragstart', 'drop']:
                assert any(event['type'] == event_type and event['trusted'] and event['courseId'] == 'browser-database'
                           for event in drag_events), f'Native {event_type} lost the source course id'
            assert any(event['type'] == 'drop' and event['trusted'] and event['day'] == '2' and event['period'] == '7'
                       for event in drag_events), 'Native drop missed the requested continuation destination'
            await expect(dialog.get_by_role('combobox', name='開始節次', exact=True)).to_have_value('6')
            await expect(dialog.get_by_role('combobox', name='結束節次', exact=True)).to_have_value('7')
            await dialog.get_by_role('button', name='儲存', exact=True).click()
            await expect(dialog).to_have_count(0)
            moved_course = page.get_by_role('button', name='編輯 資料庫管理，星期二第 6 節', exact=True)
            await expect(moved_course).to_be_focused()
            await expect(moved_course).to_be_in_viewport()
            await page.reload(wait_until='networkidle')
            await expect(moved_course).to_be_visible()
            saved = await page.evaluate('JSON.parse(localStorage.getItem("campus-one-personal-timetable:local:pu"))')
            moved = next(course for course in saved['courses'] if course['id'] == 'browser-database')
            assert (moved['day'], moved['start'], moved['end']) == (2, 6, 7), 'Reload lost the saved native movement'
            results.append('real drag with continuation offset, focus on the saved course and reload')
            await page.screenshot(path=str(OUT / 'desktop.png'), full_page=True, animations='disabled')
            await page.set_viewport_size({'width': 390, 'height': 844})
            await page.reload(wait_until='networkidle')
            assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'mobile page overflows horizontally'
            await expect(page.get_by_role('button', name='一週', exact=True)).to_have_attribute('aria-pressed', 'true')
            weekly = page.get_by_role('region', name='一週課程', exact=True)
            await expect(weekly.get_by_role('button', name=re.compile('資料庫管理'))).to_be_visible()
            assert await weekly.evaluate('el => getComputedStyle(el).gridTemplateColumns.split(" ").length') == 1, 'Mobile weekly courses are not a single readable column'
            await expect(page.get_by_role('region', name='課表捲動區')).to_have_count(0)
            await expect(page.get_by_role('combobox', name='上課日', exact=True)).to_have_count(0)
            await expect(page.get_by_role("link", name=link_name('匯入截圖或檔案'))).to_have_attribute(
                'href', '/import?kind=timetable&campus=pu'
            )
            await page.screenshot(path=str(OUT / 'mobile-week.png'), full_page=True, animations='disabled')
            results.append('fresh mobile timetable starts with readable weekly courses and campus-scoped import')
            await page.get_by_role('button', name='格子', exact=True).click()
            for width in [768, 390]:
                await page.set_viewport_size({'width': width, 'height': 844})
                await expect(page.get_by_role('button', name='格子', exact=True)).to_have_attribute('aria-pressed', 'true')
            await choose()
            await page.get_by_role('button', name='移到星期三第 2 節', exact=True).click()
            await expect(dialog.get_by_role('combobox', name='開始節次', exact=True)).to_have_value('2')
            assert await dialog.evaluate('(el) => el.getBoundingClientRect().width <= innerWidth'), 'editor wider than viewport'
            await page.screenshot(path=str(OUT / 'mobile-editor.png'), animations='disabled')
            assert await dialog.evaluate('(el) => getComputedStyle(el).opacity') == '1', 'dialog animation did not settle'
            await dialog.get_by_role('button', name='儲存', exact=True).scroll_into_view_if_needed()
            await expect(dialog.get_by_role('button', name='儲存', exact=True)).to_be_in_viewport()
            await page.screenshot(path=str(OUT / 'mobile-editor-actions.png'), animations='disabled')
            await dialog.get_by_role('button', name='取消', exact=True).click()
            await page.get_by_role('button', name='放棄修改', exact=True).click()
            await expect(page.get_by_role('status').filter(has_text='確認儲存後才會移動')).to_have_count(0)
            await page.screenshot(path=str(OUT / 'mobile.png'), full_page=True, animations='disabled')
            results.append('390px layout, reachable editor actions and non-dragging movement')
            friend_availability = page.get_by_role('region', name='共同空堂', exact=True)
            await expect(friend_availability.get_by_text('這個功能還沒接通', exact=True)).to_have_count(0)
            await friend_availability.get_by_role('button', name='查看自己的空堂', exact=True).click()
            await expect(page.get_by_role('region', name='幫我安排', exact=True)).to_be_focused()
            await expect(page.get_by_role('region', name='幫我安排', exact=True).get_by_role(
                'heading', name='今天空堂', exact=True
            )).to_be_visible()
            results.append('guest friend-availability notice leads to usable local free-time results')
            await page.evaluate('''() => {
                // Saving creates the campus-scoped copy, which must take precedence over legacy.
                const key = 'campus-one-personal-timetable:local:pu';
                const data = JSON.parse(localStorage.getItem(key));
                if (!data || !data.courses.length) throw new Error('Scoped timetable was not saved');
                data.courses.push({...data.courses[0],id:'pending',name:'時間未定',day:0,start:0,end:0});
                localStorage.setItem(key, JSON.stringify(data));
            }''')
            await page.reload(wait_until='networkidle')
            await expect(page.get_by_role('button', name='今天空堂', exact=True)).to_be_disabled()
            await expect(page.get_by_role('button', name='排讀書時間', exact=True)).to_be_disabled()
            await expect(friend_availability.get_by_role("link", name=link_name('匯入自己的課表'))).to_have_attribute(
                'href', '/import?kind=timetable&campus=pu'
            )
            results.append('incomplete schedules do not produce planning suggestions')
            assert not errors, errors
        except Exception:
            print('::error::timetable-browser-smoke failed: '
                  + traceback.format_exc().replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')[-3000:])
            (OUT / 'failure.txt').write_text(traceback.format_exc(), encoding='utf-8')
            artifact_errors = []
            try:
                events = await asyncio.wait_for(page.evaluate('window.dragEvents || []'), timeout=5)
                (OUT / 'drag-events.json').write_text(json.dumps(events, ensure_ascii=False, indent=2))
                (OUT / 'accessibility.yml').write_text(await asyncio.wait_for(page.locator('body').aria_snapshot(), timeout=5), encoding='utf-8')
            except Exception as error:
                artifact_errors.append(str(error))
            try:
                await asyncio.wait_for(page.screenshot(path=str(OUT / 'failure.png'), full_page=True, animations='disabled'), timeout=5)
            except Exception as error:
                artifact_errors.append(str(error))
            if artifact_errors:
                (OUT / 'artifact-errors.json').write_text(json.dumps(artifact_errors, ensure_ascii=False, indent=2))
            raise
        finally:
            (OUT / 'results.json').write_text(json.dumps({'completed': results, 'pageErrors': errors}, ensure_ascii=False, indent=2))
            try:
                await asyncio.wait_for(page.context.tracing.stop(path=str(OUT / 'trace.zip')), timeout=15)
            finally:
                await asyncio.wait_for(browser.close(), timeout=5)
    print(json.dumps({'passed': len(results), 'checks': results}, ensure_ascii=False))

asyncio.run(main())
