"""Real Chromium interactions on production Assistant with fixed fake API data.

No model, school system, deployed backend or real account is used. Normal cases
use native UI actions. Explicit controlled faults alter only fixture API replies.
Build with build.mjs first. Artifacts include screenshots, requests and fake writes.
"""
import argparse
import asyncio
import functools
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/assistant-plan-revision'
CHANGE = '第二筆改到21:00至21:30，第一筆保持不變'
ORIGINAL = [
    {'title': '測試微積分複習', 'date': '2026-11-12', 'allDay': False, 'startTime': '19:00', 'endTime': '19:30'},
    {'title': '測試英文閱讀', 'date': '2026-11-12', 'allDay': False, 'startTime': '20:00', 'endTime': '20:30'},
]
PICKUP_QUESTION = '把最近訂單的取餐時間加入行事曆'
PICKUP_EVENT = {
    'title': '取餐：測試學生餐廳', 'date': '2099-11-18', 'allDay': False,
    'startTime': '12:00', 'endTime': '12:15',
}


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def card_list(page):
    return page.get_by_role('article', name='行程確認卡', exact=True)


async def snapshot(page):
    return await page.evaluate('window.__agentQA.snapshot()')


def actions(state):
    return [row['action'] for row in state['requests'] if row['action'] != 'capability']


async def no_writes(page):
    state = await snapshot(page)
    assert state['writes'] == [], state
    assert 'confirm' not in actions(state), state
    local_key = f"campus.personal-imports.v1:platform%3A{state['account']}:{state['school']}"
    assert await page.evaluate('key => localStorage.getItem(key)', local_key) is None, state


async def idle(page):
    await expect(page.get_by_role('log')).not_to_have_attribute('aria-busy', 'true')


async def start_plan(page, events=None):
    events = ORIGINAL if events is None else events
    consent = page.get_by_role('checkbox', name=re.compile('同意在本次對話'))
    await expect(consent).to_be_enabled()
    await consent.check()
    question = page.get_by_role('textbox', name='問題', exact=True)
    await question.fill('請幫我安排兩段讀書時間')
    await question.press('Enter')
    await expect(card_list(page)).to_have_count(len(events))
    for index, event in enumerate(events):
        await expect(card_list(page).nth(index)).to_contain_text(event['title'])
        await expect(card_list(page).nth(index)).to_contain_text(event['startTime'] + '–' + event['endTime'])
    await expect(card_list(page).nth(0).get_by_role('button', name='確認', exact=True)).to_be_enabled()
    await expect(card_list(page).nth(1).get_by_role('button', name='確認', exact=True)).to_be_disabled()
    await no_writes(page)


async def open_revision(page, keyboard=False, instruction=CHANGE):
    entry = page.get_by_role('button', name='修改時間或條件', exact=True).first
    if keyboard:
        await entry.focus()
        await page.keyboard.press('Enter')
    else:
        await entry.click()
    field = page.get_by_role('textbox', name='修改條件', exact=True)
    await expect(field).to_be_focused()
    await field.fill(instruction)
    if keyboard:
        await page.keyboard.press('Tab')
        await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_focused()
    return field


async def assert_preview(page, expected_asks=2):
    await expect(card_list(page)).to_have_count(4)
    await idle(page)
    for index in range(2):
        old = card_list(page).nth(index)
        await expect(old).to_contain_text('已撤銷未執行提議')
        await expect(old.get_by_role('button', name='確認', exact=True)).to_have_count(0)
    await expect(card_list(page).nth(2)).to_contain_text('測試微積分複習')
    await expect(card_list(page).nth(2)).to_contain_text('19:00–19:30')
    await expect(card_list(page).nth(3)).to_contain_text('測試英文閱讀')
    await expect(card_list(page).nth(3)).to_contain_text('21:00–21:30')
    await expect(card_list(page).nth(3).get_by_role('button', name='確認', exact=True)).to_be_disabled()
    await no_writes(page)
    state = await snapshot(page)
    asks = [row for row in state['requests'] if row['action'] == 'ask']
    assert len(asks) == expected_asks, state
    body = asks[-1]['body']
    assert body['consent'] is True and body['schoolId'] == 'fixture-campus-a', body
    assert body['history'] == [], body
    assert CHANGE in body['question'], body
    # Decode the allowlisted snapshot independently, and check every event field.
    payload = body['question'].split('原安排：', 1)[1].split('\n修改條件：', 1)[0]
    assert json.loads(payload) == ORIGINAL, payload
    assert 'token' not in body['question'] and 'mutationId' not in body['question'], body
    for row in state['requests']:
        if row['action'] == 'cancel':
            assert row['body']['token'] not in body['question'], body
    assert state['revoked'] == ['qa-original-1', 'qa-original-2'], state
    await basic_comparison(page)


def comparison(page):
    return page.get_by_role('region', name='這次提議改了什麼', exact=True)


async def changed_field(row, label, before, after):
    term = row.get_by_text(label, exact=True)
    await expect(term).to_have_count(1)
    values = term.locator('xpath=following-sibling::dd').locator(':scope > div')
    await expect(values).to_have_count(2)
    await expect(values.nth(0)).to_have_text('原提議：' + before)
    await expect(values.nth(1)).to_have_text('新提議：' + after)


async def comparison_before_cards(page):
    panel = comparison(page)
    await expect(panel).to_be_visible()
    assert await panel.evaluate('''node => {
      const firstNewCard = document.querySelectorAll('article[aria-label="行程確認卡"]')[2];
      return !!firstNewCard && Boolean(node.compareDocumentPosition(firstNewCard) & Node.DOCUMENT_POSITION_FOLLOWING);
    }'''), 'Comparison must precede the revised confirmation cards'
    return panel


async def basic_comparison(page):
    panel = await comparison_before_cards(page)
    ledger = await snapshot(page)
    await expect(panel.get_by_text('內容未變更：1 項。', exact=True)).to_be_visible()
    changed = panel.get_by_role('list', name='內容變更的提議', exact=True)
    await expect(changed.get_by_role('listitem')).to_have_count(1)
    row = changed.get_by_role('listitem', name='測試英文閱讀', exact=True)
    assert sorted(await row.locator('dt').all_text_contents()) == ['結束時間', '開始時間']
    await changed_field(row, '開始時間', '2026-11-12 20:00（台灣時間）', '2026-11-12 21:00（台灣時間）')
    await changed_field(row, '結束時間', '2026-11-12 20:30（台灣時間）', '2026-11-12 21:30（台灣時間）')
    for label in ['新提議新增', '新提議不再列入', '原提議行程', '新提議行程']:
        await expect(panel.get_by_role('list', name=label, exact=True)).to_have_count(0)
    assert await snapshot(page) == ledger, 'Reading the comparison caused an API call or write'


GEOMETRY_AGAINST_COMPOSER = '''(node, dock) => {
      const box = element => {const r=element.getBoundingClientRect();
        return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
      const style=getComputedStyle(node), visual=window.visualViewport, scrolling=document.scrollingElement;
      return {target:box(node),dock:box(dock),viewport:{width:innerWidth,height:innerHeight},
        dockPosition:getComputedStyle(dock).position,scroll:{x:scrollX,y:scrollY},
        documentScrollingElement:scrolling?{scrollHeight:scrolling.scrollHeight,clientHeight:scrolling.clientHeight,scrollTop:scrolling.scrollTop}:null,
        computedMargins:{marginBlockStart:style.marginBlockStart,marginBlockEnd:style.marginBlockEnd,
          scrollMarginBlockStart:style.scrollMarginBlockStart,scrollMarginBlockEnd:style.scrollMarginBlockEnd},
        visualViewport:visual?{width:visual.width,height:visual.height,offsetLeft:visual.offsetLeft,
          offsetTop:visual.offsetTop,pageLeft:visual.pageLeft,pageTop:visual.pageTop,scale:visual.scale}:null};
    }'''


async def geometry_against_composer(target, dock_element):
    # Read target and the entire composer dock in one layout snapshot.
    return await target.evaluate(GEOMETRY_AGAINST_COMPOSER, dock_element)


async def observe_next_forward_tab(button, dock_element):
    # Previous native focus may still be scrolling between Playwright commands.
    # Observe the real keydown before product handlers, without changing focus or scrolling.
    await button.evaluate('''(node, dock) => {
      const geometry = ''' + GEOMETRY_AGAINST_COMPOSER + ''';
      node.__qaFocusProbe?.stop();
      const original=node.scrollIntoView;
      const probe={requests:[],keydown:null,timeline:[],maxFrames:30,maxDurationMs:750};
      const active=()=>({tag:document.activeElement?.tagName ?? null,id:document.activeElement?.id ?? null});
      const sample=phase=>({phase,time:performance.now(),active:active(),geometry:geometry(node,dock)});
      const scrollSample=()=>{const value=geometry(node,dock);
        return {button:value.target,scroll:value.scroll,documentScrollingElement:value.documentScrollingElement,
          time:performance.now(),active:active()};};
      let frame=0,timer=0,frames=0,stopped=false,started=0;
      const onKeydown=event=>{
        if(event.key!=='Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)return;
        document.removeEventListener('keydown',onKeydown,true);
        started=performance.now();
        probe.keydown={key:event.key,shiftKey:event.shiftKey,isTrusted:event.isTrusted,
          defaultPreventedAtCapture:event.defaultPrevented,defaultPreventedAfterDispatch:null,
          target:{tag:event.target?.tagName ?? null,id:event.target?.id ?? null},
          before:geometry(node,dock)};
        probe.timeline.push(sample('keydown capture'));
        const tick=()=>{
          if(stopped)return;
          frames+=1;
          // The event has finished dispatching by the first animation frame.
          probe.keydown.defaultPreventedAfterDispatch=event.defaultPrevented;
          probe.timeline.push(sample('animation frame'));
          if(frames>=probe.maxFrames || performance.now()-started>=probe.maxDurationMs)probe.stop();
          else frame=requestAnimationFrame(tick);
        };
        frame=requestAnimationFrame(tick);
        timer=setTimeout(probe.stop,probe.maxDurationMs);
      };
      const observedScroll=function(options){
        const request={options:options ?? null,before:scrollSample()};
        probe.requests.push(request);
        try{return original.call(this,options);}
        finally{request.after=scrollSample();}
      };
      probe.stop=()=>{
        if(stopped)return;
        stopped=true;clearTimeout(timer);cancelAnimationFrame(frame);
        document.removeEventListener('keydown',onKeydown,true);
        if(node.scrollIntoView===observedScroll)node.scrollIntoView=original;
      };
      node.__qaFocusProbe=probe;
      node.scrollIntoView=observedScroll;
      // The listener is consumed by the next forward Tab or removed with this
      // page context. The recording deadline begins at keydown, not installation.
      document.addEventListener('keydown',onKeydown,true);
    }''', dock_element)


async def focused_action_readability(page, button, name, before_tab_observation=None, require_no_scroll=False):
    # Observe native Tab scrolling only. Do not repair visibility with scrollIntoView/focus.
    await expect(button).to_be_focused()
    await page.evaluate('''() => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    })''')
    dock = page.get_by_role('form', name='傳送問題', exact=True).locator('..')
    await expect(dock).to_be_visible()
    evidence = await geometry_against_composer(button, await dock.element_handle())
    evidence['focused'] = await button.evaluate('node => document.activeElement === node')
    evidence['action'] = await button.inner_text()
    probe = await button.evaluate('''node => {
      const probe=node.__qaFocusProbe;
      probe?.stop();
      return {installed:!!probe,requests:probe?.requests ?? [],keydown:probe?.keydown ?? null,
        timeline:probe?.timeline ?? [],maxFrames:probe?.maxFrames,maxDurationMs:probe?.maxDurationMs};
    }''')
    evidence['scrollRequests'] = probe['requests']
    evidence['scrollProbe'] = 'Single-element observer delegates the original native scrollIntoView' if probe['installed'] else None
    if before_tab_observation is not None:
        evidence['beforeTabObservation'] = before_tab_observation
        evidence['beforeTabSampleTiming'] = 'Document capture listener during the real Tab keydown, before product handlers and native focus'
        evidence['tabEvent'] = probe['keydown']
        evidence['focusTimeline'] = probe['timeline']
        evidence['focusTimelineLimits'] = {key: probe.get(key) for key in ['maxFrames', 'maxDurationMs']}
    before_tab = probe['keydown']['before'] if probe['keydown'] is not None else None
    if before_tab is not None:
        evidence['beforeTab'] = before_tab
        previous, previous_dock, previous_viewport = before_tab['target'], before_tab['dock'], before_tab['viewport']
        evidence['noScrollExpected'] = (previous['width'] > 0 and previous['height'] > 0
            and previous['top'] >= 12 and previous['bottom'] + 12 <= min(previous_dock['top'], previous_viewport['height'])
            and previous['left'] >= 0 and previous['right'] <= previous_viewport['width'])
        evidence['scrollDelta'] = {axis: evidence['scroll'][axis] - before_tab['scroll'][axis] for axis in ['x', 'y']}
    evidence['viewportScreenshot'] = f'{name}-viewport.png'
    (OUT / f'{name}.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
    await page.screenshot(path=str(OUT / evidence['viewportScreenshot']), full_page=False)
    if before_tab_observation is not None:
        assert probe['installed'] and probe['keydown'] is not None, f'Missing real Tab keydown capture: {evidence}'
        assert (probe['keydown']['isTrusted'] and probe['keydown']['key'] == 'Tab'
                and not probe['keydown']['shiftKey'] and probe['keydown']['defaultPreventedAfterDispatch'] is not None), evidence
    if require_no_scroll:
        assert evidence.get('noScrollExpected') is True, f'Visible forward Tab did not exercise the no-scroll precondition: {evidence}'
    target, dock_box, viewport = evidence['target'], evidence['dock'], evidence['viewport']
    assert (evidence['focused'] and target['width'] > 0 and target['height'] > 0
            and target['top'] >= 0 and target['bottom'] <= min(dock_box['top'], viewport['height'])
            and target['left'] >= 0 and target['right'] <= viewport['width']), (
                f'Native Tab leaves the focused action obscured: {evidence}')
    if evidence.get('noScrollExpected'):
        assert all(abs(delta) <= 1 for delta in evidence['scrollDelta'].values()), (
            f'Tab scrolled an action that already had 12px clearance: {evidence}')
    return evidence


async def completed_revision_preview(page):
    # Pending=false does not imply the original revision editor has finished closing.
    await expect(page.get_by_role('form', name='修改安排再預覽', exact=True)).to_have_count(0, timeout=5000)
    original = page.get_by_role('region', name='修改行程提議', exact=True).first
    await expect(original.get_by_role('status')).to_contain_text('這次重新預覽沒有寫入行程', timeout=5000)


async def settled_comparison_geometry(panel):
    # Read only: observe completion of native smooth scrolling and layout changes.
    # The independent timer also bounds waiting if animation frames stop arriving.
    return await panel.evaluate('''node => new Promise(resolve => {
      const timeoutMs=5000, requiredStableFrames=8, requiredStableMs=100;
      const sample=()=>{const r=node.getBoundingClientRect(), scrolling=document.scrollingElement;
        return {connected:node.isConnected,scrollX,scrollY,scrollHeight:scrolling?.scrollHeight ?? 0,
          comparison:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}};};
      const started=performance.now(), first=sample();
      let last=first, lastKey=JSON.stringify(first), frames=0, changedFrames=0;
      let stableFrames=0, stableSince=started, finished=false, frame=0;
      const finish=(settled,reason)=>{
        if(finished)return;
        finished=true;clearTimeout(timer);cancelAnimationFrame(frame);
        const ended=performance.now();
        resolve({settled,reason,timeoutMs,requiredStableFrames,requiredStableMs,
          waitMs:ended-started,frames,changedFrames,stableFrames,stableMs:ended-stableSince,first,last});
      };
      const timer=setTimeout(()=>finish(false,'timeout'),timeoutMs);
      const tick=now=>{
        last=sample();frames+=1;
        const key=JSON.stringify(last);
        if(key===lastKey)stableFrames+=1;
        else{stableFrames=0;stableSince=now;changedFrames+=1;lastKey=key;}
        if(!last.connected){finish(false,'comparison detached');return;}
        if(stableFrames>=requiredStableFrames && now-stableSince>=requiredStableMs){
          finish(true,'native scroll and layout stable');return;
        }
        frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
    })''')


async def comparison_readability(page, name):
    """Read the actual scrollable UI; never hide the sticky composer for evidence."""
    panel = comparison(page)
    dock = page.get_by_role('form', name='傳送問題', exact=True).locator('..')
    await expect(dock).to_be_visible()
    dock_element = await dock.element_handle()
    ledger = await snapshot(page)
    evidence = {'viewportScreenshots': [], 'fields': []}
    evidence_path = OUT / f'{name}-readability.json'

    def save():
        evidence_path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')

    async def scroll(target, block):
        await target.evaluate('''(node, block) => new Promise(resolve => {
          node.scrollIntoView({block, inline:'nearest', behavior:'instant'});
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        })''', block)

    async def geometry(target):
        return await geometry_against_composer(target, dock_element)

    def readable(value):
        target, dock_box, viewport = value['target'], value['dock'], value['viewport']
        return (target['width'] > 0 and target['height'] > 0 and target['top'] >= 0
                and target['bottom'] < min(dock_box['top'], viewport['height'])
                and target['left'] >= 0 and target['right'] <= viewport['width'])

    await completed_revision_preview(page)
    evidence['settling'] = await settled_comparison_geometry(panel)
    save()
    assert evidence['settling']['settled'], f'Native comparison layout did not settle: {evidence["settling"]}'
    await scroll(panel, 'start')
    evidence['panelAtStart'] = await geometry(panel)
    evidence['headingAtStart'] = await geometry(panel.get_by_role('heading', name='這次提議改了什麼', exact=True))
    save()
    assert readable(evidence['headingAtStart']), evidence
    start_image = f'{name}-viewport-start.png'
    await page.screenshot(path=str(OUT / start_image), full_page=False)
    evidence['viewportScreenshots'].append(start_image)
    element_image = OUT / f'{name}.png'
    if readable(evidence['panelAtStart']):
        # Only an already unobscured element may be captured; no screenshot-only styling.
        await panel.screenshot(path=str(element_image))
        evidence['panelAfterElementScreenshot'] = await geometry(panel)
        save()
        assert readable(evidence['panelAfterElementScreenshot']), evidence
        evidence['elementScreenshot'] = element_image.name
    else:
        # Avoid retaining a stale, previously obscured element shot on local reruns.
        element_image.unlink(missing_ok=True)
        evidence['elementScreenshot'] = None
        evidence['elementScreenshotNote'] = 'Panel does not fit above the composer; use real start/end viewport evidence.'
    save()

    terms = panel.locator('dt')
    for index in range(await terms.count()):
        term = terms.nth(index)
        field = term.locator('..')  # The actual grid row includes dt and both old/new dd values.
        await scroll(field, 'center')
        value = await geometry(field)
        value.update({'label': await term.inner_text(), 'text': await field.inner_text()})
        value['readable'] = readable(value)
        evidence['fields'].append(value)
        save()
        assert value['readable'], f'Comparison field is obscured after native scrolling: {value}'
    if evidence['fields']:
        end_image = f'{name}-viewport-end.png'
        await page.screenshot(path=str(OUT / end_image), full_page=False)
        evidence['viewportScreenshots'].append(end_image)
        evidence['panelAtLastField'] = await geometry(panel)
    evidence['ledgerUnchangedWhileScrolling'] = await snapshot(page) == ledger
    save()
    assert evidence['ledgerUnchangedWhileScrolling'], 'Scrolling the comparison caused an API call or write'
    return evidence


async def comparison_case(page, name):
    # Independent fixed scenarios: no production comparison helper is used as an oracle.
    before = [dict(event) for event in ORIGINAL]
    after = [dict(event) for event in ORIGINAL]
    scenario = name.removesuffix('-320')
    if scenario == 'cross-day-rename':
        after[0].update(date='2026-11-13', endDate='2026-11-14', startTime='23:30', endTime='00:30')
        after[1]['title'] = '測試英文精讀'
        instruction = '第一筆改到11月13日23:30至11月14日00:30，第二筆改名為測試英文精讀，時間不變'
    elif scenario == 'reordered':
        after.reverse()
        instruction = '交換兩筆安排的順序，日期與時間不變'
    elif scenario == 'added':
        after.append({**ORIGINAL[1], 'title': '測試整理筆記', 'startTime': '22:00', 'endTime': '22:30'})
        instruction = '新增11月12日22:00至22:30的測試整理筆記，原安排保持不變'
    elif scenario == 'removed':
        after = after[:1]
        instruction = '新版只列出第一筆提議'
    elif scenario == 'same-name-ambiguous':
        for event in before + after:
            event['title'] = '測試讀書'
        after[0].update(startTime='21:00', endTime='21:30')
        after[1].update(startTime='22:00', endTime='22:30')
        instruction = '把兩段測試讀書改為21:00與22:00，各30分鐘'
    else:
        assert scenario == 'unchanged', scenario
        instruction = '保留兩筆安排的日期、時間與名稱'
    await page.evaluate('value => window.__agentQA.configurePlan(value)', {'originalEvents': before, 'revisedEvents': after})
    await start_plan(page, before)
    await expect(comparison(page)).to_have_count(0)
    await open_revision(page, keyboard=True, instruction=instruction)
    await page.keyboard.press('Enter')
    await expect(card_list(page)).to_have_count(len(before) + len(after))
    await idle(page)
    for index in range(len(before)):
        await expect(card_list(page).nth(index)).to_contain_text('已撤銷未執行提議')
        await expect(card_list(page).nth(index).get_by_role('button', name='確認', exact=True)).to_have_count(0)
    for index, event in enumerate(after):
        card = card_list(page).nth(len(before) + index)
        await expect(card.get_by_role('heading', name=event['title'], exact=True)).to_be_visible()
        await expect(card).to_contain_text(event['startTime'] + '–' + event['endTime'])
        button = card.get_by_role('button', name='確認', exact=True)
        if index == 0:
            await expect(button).to_be_enabled()
        else:
            await expect(button).to_be_disabled()
    await no_writes(page)
    ledger = await snapshot(page)
    assert actions(ledger) == ['ask', 'cancel', 'cancel', 'ask'], ledger
    request = [row for row in ledger['requests'] if row['action'] == 'ask'][-1]['body']
    assert request['history'] == [] and request['consent'] is True, request
    assert instruction in request['question'], request
    payload = request['question'].split('原安排：', 1)[1].split('\n修改條件：', 1)[0]
    assert json.loads(payload) == before, payload
    assert 'token' not in request['question'] and 'mutationId' not in request['question'], request
    panel = await comparison_before_cards(page)
    changed = panel.get_by_role('list', name='內容變更的提議', exact=True)
    if scenario == 'cross-day-rename':
        await expect(changed.get_by_role('listitem')).to_have_count(2)
        row = changed.get_by_role('listitem', name='測試微積分複習', exact=True)
        assert set(await row.locator('dt').all_text_contents()) == {'開始日期', '結束日期', '開始時間', '結束時間'}
        for label, old, new in [
            ('開始日期', '2026-11-12', '2026-11-13'),
            ('結束日期', '2026-11-12', '2026-11-14'),
            ('開始時間', '2026-11-12 19:00（台灣時間）', '2026-11-13 23:30（台灣時間）'),
            ('結束時間', '2026-11-12 19:30（台灣時間）', '2026-11-14 00:30（台灣時間）'),
        ]:
            await changed_field(row, label, old, new)
        rename = changed.get_by_role('listitem', name='測試英文精讀', exact=True)
        assert await rename.locator('dt').all_text_contents() == ['名稱']
        await changed_field(rename, '名稱', '測試英文閱讀', '測試英文精讀')
    else:
        await expect(changed).to_have_count(0)
    unchanged_count = {'cross-day-rename': 0, 'reordered': 2, 'added': 2, 'removed': 1, 'same-name-ambiguous': 0, 'unchanged': 2}[scenario]
    unchanged_note = panel.locator('p').filter(has_text='內容未變更：')
    await expect(unchanged_note).to_have_count(1 if unchanged_count else 0)
    if unchanged_count:
        await expect(unchanged_note).to_have_text(f'內容未變更：{unchanged_count} 項。')
    await expect(panel.get_by_text('兩份提議的安排內容相同。', exact=True)).to_have_count(
        1 if scenario in ['reordered', 'unchanged'] else 0)
    order_note = panel.get_by_text('顯示順序與原提議不同，請依新版確認卡的順序核對。', exact=True)
    await expect(order_note).to_have_count(1 if scenario == 'reordered' else 0)
    for label, expected in [('新提議新增', [after[-1]] if scenario == 'added' else []),
                            ('新提議不再列入', [before[-1]] if scenario == 'removed' else [])]:
        listing = panel.get_by_role('list', name=label, exact=True)
        if expected:
            await expect(listing.get_by_role('listitem')).to_have_count(1)
            event = expected[0]
            await expect(listing).to_contain_text(event['title'])
            await expect(listing).to_contain_text(f"{event['date']} {event['startTime']} – {event['date']} {event['endTime']}（台灣時間）")
        else:
            await expect(listing).to_have_count(0)
    if scenario == 'removed':
        await expect(panel.get_by_text('只表示新版提議未列入這些項目，不代表刪除既有行程。', exact=True)).to_be_visible()
    await expect(panel.get_by_role('heading', name='無法可靠逐筆對照', exact=True)).to_have_count(1 if scenario == 'same-name-ambiguous' else 0)
    for label, events in [('原提議行程', before), ('新提議行程', after)]:
        listing = panel.get_by_role('list', name=label, exact=True)
        if scenario == 'same-name-ambiguous':
            await expect(listing.get_by_role('listitem')).to_have_count(2)
            for index, event in enumerate(events):
                item = listing.get_by_role('listitem').nth(index)
                await expect(item).to_contain_text(event['title'])
                await expect(item).to_contain_text(
                    f"{event['date']} {event['startTime']} – {event['date']} {event['endTime']}（台灣時間）")
        else:
            await expect(listing).to_have_count(0)
    overflow = await no_overflow(page)
    panel_size = await panel.evaluate('node => ({client:node.clientWidth,scroll:node.scrollWidth})')
    assert panel_size['scroll'] <= panel_size['client'] + 1, panel_size
    readability = await comparison_readability(page, f'comparison-{name}-summary')
    await capture(page, f'comparison-{name}-zero-writes')
    assert await snapshot(page) == ledger, 'Comparison rendering or reading caused another API call or write'
    assert await page.evaluate("localStorage.getItem('campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a')") is None
    return {'mode': 'native UI with configured fixed comparison data; no model or backend',
            'fixtureOriginal': before, 'fixtureRevised': after, 'summaryText': await panel.inner_text(),
            'overflow': overflow, 'panelSize': panel_size, 'ledgerUnchangedWhileReading': True,
            'readability': readability}


async def capture(page, name):
    await page.screenshot(path=str(OUT / f'{name}.png'), full_page=True)


async def no_overflow(page):
    dimensions = await page.evaluate('''() => ({ viewport: innerWidth,
      document: document.documentElement.scrollWidth, body: document.body.scrollWidth })''')
    assert dimensions['document'] <= dimensions['viewport'] + 1, dimensions
    assert dimensions['body'] <= dimensions['viewport'] + 1, dimensions
    return dimensions


async def no_pickup_revision(page):
    for name in ['精確時間調整', '修改行程提議', '整組時間調整', '選擇待建立的提議項目']:
        await expect(page.get_by_role('region', name=name, exact=True)).to_have_count(0)
    for name in ['修改時間或條件', '重新預覽']:
        await expect(page.get_by_role('button', name=name, exact=True)).to_have_count(0)


async def start_pickup(page, name):
    consent = page.get_by_role('checkbox', name=re.compile('同意在本次對話'))
    await expect(consent).to_be_enabled()
    await expect(consent).not_to_be_checked()
    await expect(page.get_by_role('status').filter(has_text='雲端回答暫時無法使用')).to_be_visible()
    question = page.get_by_role('textbox', name='問題', exact=True)
    send = page.get_by_role('button', name='送出', exact=True)
    await question.fill('請幫我寫社團介紹稿')
    await expect(send).to_be_disabled()
    await question.press('Enter')
    assert actions(await snapshot(page)) == [], 'An unrelated prompt bypassed the model/consent gate'
    await question.fill('')
    await page.get_by_role('button', name=PICKUP_QUESTION, exact=True).click()
    await expect(question).to_have_value(PICKUP_QUESTION)
    await expect(question).to_be_focused()
    await expect(send).to_be_enabled()
    await expect(consent).not_to_be_checked()
    await no_writes(page)
    drafted = await snapshot(page)
    assert actions(drafted) == [], 'A suggestion sent a question instead of filling the draft'
    draft_overflow = await no_overflow(page)
    await capture(page, name + '-suggestion')
    await send.click()
    await expect(card_list(page)).to_have_count(1)
    await idle(page)
    card = card_list(page)
    await expect(card).to_contain_text(PICKUP_EVENT['title'])
    await expect(card).to_contain_text('12:00–12:15')
    await expect(card.get_by_role('button', name='確認', exact=True)).to_be_enabled()
    await expect(consent).not_to_be_checked()
    await no_pickup_revision(page)
    await no_writes(page)
    state = await snapshot(page)
    assert state['pickupScenario'] is True and actions(state) == ['ask'], state
    body = state['requests'][-1]['body']
    assert body['question'] == PICKUP_QUESTION and body['consent'] is False, body
    assert body['history'] == [] and body['schoolId'] == 'fixture-campus-a', body
    assert 'planProtection' not in body, body
    preview_card = state['previews'][0]['cards'][0]
    assert preview_card['sourceBound'] == 'food-pickup' and preview_card['args'] == PICKUP_EVENT, state
    preview_overflow = await no_overflow(page)
    await capture(page, name + '-preview-zero-writes')
    return {'suggestionOnlyActions': actions(drafted), 'suggestionOnlyWrites': len(drafted['writes']),
            'previewActions': actions(state), 'previewWrites': len(state['writes']),
            'overflowBeforeConfirm': {'draft': draft_overflow, 'preview': preview_overflow}}


async def verified_pickup(page, expected_actions):
    await expect(card_list(page)).to_have_count(1)
    receipt = card_list(page).get_by_label('行程執行回執', exact=True)
    await expect(receipt).to_contain_text('已核對並加入個人行事曆')
    await expect(receipt.get_by_role('link', name='開啟這筆行程', exact=True)).to_be_visible()
    await idle(page)
    await no_pickup_revision(page)
    state = await snapshot(page)
    assert actions(state) == expected_actions, state
    assert len(state['writes']) == 1 and len(state['records']) == 1, state
    assert all(state['writes'][0]['record'][key] == value for key, value in PICKUP_EVENT.items()), state
    confirm = [row for row in state['requests'] if row['action'] == 'confirm']
    assert len(confirm) == 1, state
    original_card = state['previews'][0]['cards'][0]
    for row in state['requests']:
        if row['action'] in ['confirm', 'reconcile']:
            assert row['body']['token'] == original_card['token'] and row['body']['args'] == PICKUP_EVENT, row
            assert row['body']['schoolId'] == 'fixture-campus-a' and row['account'] == 'qa-agent', row
    local = await page.evaluate("JSON.parse(localStorage.getItem('campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a'))")
    assert local['records'] == state['records'] and len(local['records']) == 1, local
    await expect(page.get_by_role('checkbox', name=re.compile('同意在本次對話'))).not_to_be_checked()
    return {'overflowAfterConfirm': await no_overflow(page), 'confirmedWrites': len(state['writes']),
            'receipt': await receipt.inner_text(), 'localRecordMatchesReadback': True}


async def pickup_case(page, width):
    name = f'pickup-{width}'
    result = await start_pickup(page, name)
    await card_list(page).get_by_role('button', name='確認', exact=True).click()
    result.update(await verified_pickup(page, ['ask', 'confirm']))
    await card_list(page).get_by_role('button', name='重新核對結果', exact=True).click()
    result.update(await verified_pickup(page, ['ask', 'confirm', 'reconcile']))
    await capture(page, name + '-verified')
    return {**result, 'mode': 'source-bound pickup; native suggestion, no-model/no-consent send, explicit confirm, readback; exactly one fake write'}


async def pickup_reload_case(page):
    name = 'pickup-reload-390'
    result = await start_pickup(page, name)
    await page.evaluate('window.__agentQA.configure({holdConfirmAfterWrite:true})')
    await card_list(page).get_by_role('button', name='確認', exact=True).click()
    await page.wait_for_function('window.__agentQA.snapshot().waiting')
    before = await snapshot(page)
    assert actions(before) == ['ask', 'confirm'] and len(before['writes']) == 1, before
    result['reload'] = await true_reload(page, name, ['reconcile'])
    result.update(await verified_pickup(page, ['ask', 'confirm', 'reconcile']))
    after = await snapshot(page)
    assert after['writes'] == before['writes'], 'Reload repeated the confirmed write'
    assert after['requests'][-1]['body']['conversationId'] == before['requests'][-1]['body']['conversationId'], after
    await capture(page, name + '-verified')
    return {**result, 'mode': 'lost confirm response across actual reload; original source-bound journal reconciles without another ask or write'}


async def native_case(page, width):
    await start_plan(page)
    await capture(page, f'native-{width}-initial')
    await open_revision(page, keyboard=True)
    overflow = await no_overflow(page)
    await capture(page, f'native-{width}-editor')
    await page.keyboard.press('Enter')
    await assert_preview(page)
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'cancel', 'ask']
    await no_overflow(page)
    readability = await comparison_readability(page, f'native-{width}-comparison')
    await capture(page, f'native-{width}-preview-zero-writes')
    first = card_list(page).nth(2)
    second = card_list(page).nth(3)
    await first.get_by_role('button', name='確認', exact=True).click()
    await expect(first.get_by_label('行程執行回執', exact=True)).to_contain_text('已核對並加入個人行事曆')
    state = await snapshot(page)
    assert len(state['writes']) == 1, state
    await expect(second.get_by_role('button', name='確認', exact=True)).to_be_enabled()
    await second.get_by_role('button', name='確認', exact=True).click()
    await expect(second.get_by_label('行程執行回執', exact=True)).to_contain_text('已核對並加入個人行事曆')
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'cancel', 'ask', 'confirm', 'confirm'], state
    assert len(state['writes']) == 2 and len({w['mutationId'] for w in state['writes']}) == 2, state
    for index, write in enumerate(state['writes']):
        expected = {**ORIGINAL[index], **({'startTime': '21:00', 'endTime': '21:30'} if index else {})}
        assert {key: write['record'][key] for key in expected} == expected, write
        assert write['mutationId'].startswith('qa-revised-'), write
    local = await page.evaluate('''() => JSON.parse(localStorage.getItem(
      'campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a'))''')
    assert len(local['records']) == 2 and local['records'] == state['records'], local
    assert local['sync']['enabled'] is False, local
    journal = await page.evaluate('''() => sessionStorage.getItem(
      'campus.assistant-execution.v1:platform%3Aqa-agent:fixture-campus-a:' + 'a'.repeat(43))''')
    assert journal is None, journal
    await no_overflow(page)
    await capture(page, f'native-{width}-confirmed')
    return {'mode': 'native UI with fixed fake API', 'keyboard': 'Enter opens editor; focus moves to textarea; Tab/Enter submits',
            'overflow': overflow, 'readability': readability}


async def ask_error_case(page, fault):
    await start_plan(page)
    await open_revision(page)
    await page.evaluate('fault => window.__agentQA.configure({revisionAsk:fault})', fault)
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(page.get_by_role('alert').first).to_be_visible()
    await idle(page)
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(CHANGE)
    await expect(card_list(page)).to_have_count(2)
    for index in range(2):
        await expect(card_list(page).nth(index)).to_contain_text('已撤銷未執行提議')
        await expect(card_list(page).nth(index).get_by_role('button', name='確認', exact=True)).to_have_count(0)
    await no_writes(page)
    await expect(comparison(page)).to_have_count(0)
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'cancel', 'ask']
    await capture(page, f'controlled-{fault}-retained-draft')
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await assert_preview(page, expected_asks=3)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'cancel', 'ask', 'ask'], state
    await no_writes(page)
    return {'mode': f'controlled fake API revision {fault}; successful retry does not recancel or confirm'}


async def unknown_case(page):
    await start_plan(page)
    await open_revision(page)
    await page.evaluate('window.__agentQA.configure({unknownCancellation:true})')
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True)).to_be_enabled()
    await idle(page)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'reconcile'], state
    await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(CHANGE)
    await no_writes(page)
    await capture(page, 'controlled-unknown-paused')
    await page.evaluate('window.__agentQA.configure({unknownCancellation:false})')
    await card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True).click()
    await expect(card_list(page).nth(0)).to_contain_text('已撤銷未執行提議')
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'reconcile', 'reconcile']
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await assert_preview(page)
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'reconcile', 'reconcile', 'cancel', 'ask']
    await capture(page, 'controlled-unknown-recovered')
    return {'mode': 'controlled cancellation response loss + failed readback; explicit reconcile then resume'}


async def submit_role_example(page, profile, question):
    await page.get_by_label('目前要處理', exact=True).select_option(profile)
    await page.get_by_role('button', name=question, exact=True).click()
    await expect(page.get_by_role('textbox', name='問題', exact=True)).to_have_value(question)
    assert actions(await snapshot(page)) == []
    await page.get_by_role('checkbox', name=re.compile('同意在本次對話')).check()
    await page.get_by_role('button', name='送出', exact=True).click()
    await expect(card_list(page).first).to_be_visible()
    ledger = await snapshot(page)
    assert actions(ledger) == ['ask'], ledger
    request = next(row['body'] for row in ledger['requests'] if row['action'] == 'ask')
    assert (request['taskProfile'], request['question'], request['consent']) == (profile, question, True)
    await no_writes(page)
    return {'result': 'passed', 'profile': profile, 'question': question}


async def role_context_case(page, unknown=False):
    await start_plan(page)
    if unknown:
        await open_revision(page)
        await page.evaluate('window.__agentQA.configure({unknownCancellation:true})')
        await page.get_by_role('button', name='重新預覽', exact=True).click()
        await expect(card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True)).to_be_enabled()
        await idle(page)
        await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
    question = page.get_by_role('textbox', name='問題', exact=True)
    draft = ' 尚未送出的原問題\n第二行補充內容 '
    await question.fill(draft)
    choice = page.get_by_role('combobox', name='目前處理的工作', exact=True)
    task_profile = page.get_by_role('combobox', name='目前要處理', exact=True)
    await expect(choice).to_have_value('student')
    await expect(task_profile).to_have_value('student')
    await expect(choice).to_be_disabled()
    await expect(task_profile).to_be_disabled()
    # Retain real DOM handles: matching replacement cards or a remounted
    # conversation must not satisfy the preservation assertions.
    retained = [(question, await question.element_handle()),
                (choice, await choice.element_handle()),
                (task_profile, await task_profile.element_handle()),
                (page.get_by_role('log'), await page.get_by_role('log').element_handle())]
    for index in range(2):
        card = card_list(page).nth(index)
        retained.append((card, await card.element_handle()))
    if unknown:
        revision = page.get_by_role('textbox', name='修改條件', exact=True)
        recovery = card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True)
        retained.extend([(revision, await revision.element_handle()), (recovery, await recovery.element_handle())])
    else:
        confirmation = card_list(page).nth(0).get_by_role('button', name='確認', exact=True)
        retained.append((confirmation, await confirmation.element_handle()))
    ledger = await snapshot(page)
    expected_actions = ['ask', 'cancel', 'reconcile'] if unknown else ['ask']
    assert actions(ledger) == expected_actions, ledger
    card_text = await card_list(page).all_text_contents()
    name = 'role-unknown-390' if unknown else 'role-pending-390'

    async def assert_retained():
        await expect(card_list(page)).to_have_count(2)
        assert await card_list(page).all_text_contents() == card_text, 'Locked work context altered an existing card'
        for locator, original in retained:
            assert await locator.evaluate('(node, original) => node === original && original.isConnected', original), (
                'Locked work context remounted the conversation, composer or existing action')
        await expect(choice).to_be_disabled()
        await expect(task_profile).to_be_disabled()
        await expect(choice).to_have_value('student')
        await expect(task_profile).to_have_value('student')
        await expect(question).to_have_value(draft)
        if unknown:
            await expect(revision).to_have_value(CHANGE)
            await expect(recovery).to_be_enabled()
            await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
        else:
            await expect(confirmation).to_be_enabled()
            await expect(card_list(page).nth(1).get_by_role('button', name='確認', exact=True)).to_be_disabled()
        assert await snapshot(page) == ledger, 'Retaining a locked context or draft caused an API call or write'
        await no_writes(page)

    # Both visible context controls describe the pending operation. Native users
    # cannot change either until every existing action has been resolved.
    await assert_retained()
    await no_overflow(page)
    await capture(page, name + '-preserved')
    await assert_retained()
    if unknown:
        await page.evaluate('window.__agentQA.configure({unknownCancellation:false})')
        await recovery.click()
        await expect(card_list(page).nth(0)).to_contain_text('已撤銷未執行提議')
        state = await snapshot(page)
        assert actions(state) == expected_actions + ['reconcile'], state
        assert state['requests'][-1]['body']['token'] == ledger['requests'][-1]['body']['token'], state
        await expect(question).to_have_value(draft)
        await expect(revision).to_have_value(CHANGE)
        # The second proposal is still unresolved after recovering the first.
        await expect(choice).to_be_disabled()
        await expect(task_profile).to_be_disabled()
        await no_writes(page)
    return {'mode': 'both work-context controls stay locked while drafts and existing actions remain intact',
            'existingAction': 'unknown cancellation with explicit recovery' if unknown else 'unconfirmed plan',
            'noRequestsWhileContextLocked': True, 'sameConversationAndCardNodes': True, 'lockedContextControls': 2}


async def role_context_drafts_case(page):
    """Role selection is available before any proposal, without losing either draft."""
    question = page.get_by_role('textbox', name='問題', exact=True)
    choice = page.get_by_role('combobox', name='目前處理的工作', exact=True)
    task_profile = page.get_by_role('combobox', name='目前要處理', exact=True)
    draft = ' 尚未送出的原問題\n第二行補充內容 '
    await question.fill(draft)
    retained = [(node, await node.element_handle()) for node in
                [question, choice, task_profile, page.get_by_role('log')]]
    ledger = await snapshot(page)
    assert actions(ledger) == [], ledger
    evidence = []

    async def assert_retained():
        await expect(card_list(page)).to_have_count(0)
        await expect(choice).to_be_enabled()
        await expect(task_profile).to_be_enabled()
        for locator, original in retained:
            assert await locator.evaluate('(node, original) => node === original && original.isConnected', original), (
                'Changing work context remounted the conversation or composer')
        assert await snapshot(page) == ledger, 'Changing context or filling an example caused an API call or write'
        await no_writes(page)

    for context, example in [('teacher', '查我的授課概況，查近期活動'),
                             ('merchant', '查我的門市營運概況，查近期活動')]:
        await choice.select_option(context)
        await expect(choice).to_have_value(context)
        await expect(task_profile).to_have_value(context)
        await expect(question).to_have_value(draft)
        await expect(page.get_by_role('button', name='幫我排今晚寫作業', exact=True)).to_have_count(0)
        await assert_retained()
        await page.get_by_role('button', name=example, exact=True).click()
        await expect(question).to_have_value(example)
        await expect(question).to_be_focused()
        await assert_retained()
        await page.get_by_role('button', name='切換保留草稿', exact=True).click()
        await expect(question).to_have_value(draft)
        await assert_retained()
        # Observe native select focus; do not repair the viewport after it.
        await choice.focus()
        readability = await focused_action_readability(page, choice, 'role-drafts-390-' + context)
        evidence.append({'context': context, 'readability': readability, 'overflow': await no_overflow(page)})
    await capture(page, 'role-drafts-390-preserved')
    return {'mode': 'unlocked role selection and example filling preserve the original draft without submitting',
            'noRequestsDuringContextChanges': True, 'sameConversationAndComposerNodes': True, 'readability': evidence}


async def late_school_case(page):
    await start_plan(page)
    await open_revision(page)
    await page.evaluate('window.__agentQA.configure({holdAsk:true})')
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await page.wait_for_function('window.__agentQA.snapshot().waiting')
    await page.get_by_role('combobox', name='QA 校園', exact=True).select_option('fixture-campus-b')
    await expect(card_list(page)).to_have_count(0)
    await page.evaluate('window.__agentQA.release()')
    await page.wait_for_function("window.__agentQA.requests.filter(row=>row.action==='ask').every(row=>row.outcome)")
    await idle(page)
    await expect(card_list(page)).to_have_count(0)
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_count(0)
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'cancel', 'ask'], state
    assert state['school'] == 'fixture-campus-b', state
    await capture(page, 'controlled-late-preview-school-switch')
    return {'mode': 'controlled delayed preview ignores AbortSignal; old response must not enter new school UI'}


async def double_case(page):
    await start_plan(page)
    await open_revision(page)
    await page.evaluate('window.__agentQA.configure({holdCancel:true})')
    # Two native mouse clicks while the first cancellation remains unresolved.
    await page.get_by_role('button', name='重新預覽', exact=True).dblclick()
    await page.wait_for_function('window.__agentQA.snapshot().waiting')
    assert actions(await snapshot(page)) == ['ask', 'cancel']
    await expect(page.get_by_role('button', name='正在重新預覽…', exact=True)).to_be_disabled()
    await page.evaluate('window.__agentQA.release()')
    await assert_preview(page)
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'cancel', 'ask']
    return {'mode': 'native double click with controlled delayed first cancellation; exactly one chain'}


def protection_checkbox(page, index):
    return page.get_by_role('form', name='修改安排再預覽', exact=True).get_by_role(
        'checkbox', name=re.compile(rf'^保留原樣\s+第\s+{index + 1}\s+項(?:\s|$)'))


async def select_protection(page, events, indices, keyboard=False):
    for index, event in enumerate(events):
        checkbox = protection_checkbox(page, index)
        await expect(checkbox).to_have_accessible_name(re.compile(
            re.escape(event['title']) + r'.*' + event['date'] + r'.*' + event['startTime'] + r'.*' + event['endTime']))
    if keyboard:
        # Native Space toggles the first checkbox; Tab visits the next checkbox and textarea.
        assert indices == [0] and len(events) == 2
        await protection_checkbox(page, 0).focus()
        await page.keyboard.press('Space')
        await expect(protection_checkbox(page, 0)).to_be_checked()
        await page.keyboard.press('Tab')
        await expect(protection_checkbox(page, 1)).to_be_focused()
        await page.keyboard.press('Tab')
        await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_be_focused()
    else:
        for index in indices:
            await protection_checkbox(page, index).check()
    for index in range(len(events)):
        await expect(protection_checkbox(page, index)).to_be_checked(checked=index in indices)


async def protected_preview(page, before, after, indices, instruction, expected_actions):
    await expect(card_list(page)).to_have_count(len(before) + len(after))
    await idle(page)
    await completed_revision_preview(page)
    for index in range(len(before)):
        old = card_list(page).nth(index)
        await expect(old).to_contain_text('已撤銷未執行提議')
        await expect(old.get_by_role('button', name='確認', exact=True)).to_have_count(0)
    for index, event in enumerate(after):
        card = card_list(page).nth(len(before) + index)
        await expect(card.get_by_role('heading', name=event['title'], exact=True)).to_be_visible()
        await expect(card).to_contain_text(event['startTime'] + '–' + event['endTime'])
        button = card.get_by_role('button', name='確認', exact=True)
        if index == 0:
            await expect(button).to_be_enabled()
        else:
            await expect(button).to_be_disabled()
    await expect(comparison(page)).to_be_visible()
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == expected_actions, state
    asks = [row for row in state['requests'] if row['action'] == 'ask']
    body = asks[-1]['body']
    assert body['planProtection'] == {'originalEvents': before, 'protectedIndices': indices}, body
    assert body['history'] == [] and body['consent'] is True, body
    assert instruction in body['question'], body
    payload = body['question'].split('原安排：', 1)[1].split('\n修改條件：', 1)[0]
    assert json.loads(payload) == before, payload
    assert 'token' not in body['question'] and 'mutationId' not in body['question'], body
    for row in state['requests']:
        if row['action'] == 'cancel':
            assert row['body']['token'] not in body['question'], body
    assert state['revoked'] == [f'qa-original-{index + 1}' for index in range(len(before))], state
    fresh = state['previews'][-1]['cards']
    previous_ids = {card['mutationId'] for preview in state['previews'][:-1] for card in preview['cards']}
    previous_tokens = {card['token'] for preview in state['previews'][:-1] for card in preview['cards']}
    assert len({card['mutationId'] for card in fresh}) == len(after), fresh
    assert all(card['mutationId'] not in previous_ids and card['token'] not in previous_tokens for card in fresh), state
    assert [card['args'] for card in fresh] == after, fresh
    return state


async def confirm_protected_preview(page, before, after, request_prefix):
    for index in range(len(after)):
        card = card_list(page).nth(len(before) + index)
        await card.get_by_role('button', name='確認', exact=True).click()
        await expect(card.get_by_label('行程執行回執', exact=True)).to_contain_text('已核對並加入個人行事曆')
        assert len((await snapshot(page))['writes']) == index + 1
    state = await snapshot(page)
    assert actions(state) == request_prefix + ['confirm'] * len(after), state
    assert len({write['mutationId'] for write in state['writes']}) == len(after), state
    for write, event in zip(state['writes'], after):
        assert write['mutationId'].startswith('qa-revised-2-'), write
        assert {key: write['record'][key] for key in event} == event, write
    local = await page.evaluate("JSON.parse(localStorage.getItem('campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a'))")
    assert local['records'] == state['records'] and local['sync']['enabled'] is False, local
    journal = await page.evaluate("sessionStorage.getItem('campus.assistant-execution.v1:platform%3Aqa-agent:fixture-campus-a:'+'a'.repeat(43))")
    assert journal is None, journal


async def protected_good_case(page, name):
    before = [dict(event) for event in ORIGINAL]
    indices, instruction = [0], CHANGE
    after = [dict(before[0]), {**before[1], 'startTime': '21:00', 'endTime': '21:30'}]
    if name == 'multiple-reordered':
        before.append({**before[1], 'title': '測試整理筆記', 'startTime': '22:00', 'endTime': '22:30'})
        indices = [0, 2]
        after = [dict(before[2]), after[1], dict(before[0])]
        instruction = '第一及第三筆保留原樣，第二筆改到21:00至21:30，新版順序為第三、第二、第一筆'
    await page.evaluate('value => window.__agentQA.configurePlan(value)', {'originalEvents': before, 'revisedEvents': after})
    await start_plan(page, before)
    await open_revision(page, keyboard=True, instruction=instruction)
    await select_protection(page, before, indices, keyboard=len(before) == 2)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / f'protected-{name}-selection-viewport.png'), full_page=False)
    focused_action = None
    visible_forward_tab = None
    if len(before) == 2:
        button = page.get_by_role('button', name='重新預覽', exact=True)
        dock = page.get_by_role('form', name='傳送問題', exact=True).locator('..')
        dock_element = await dock.element_handle()
        # The previous native Tab may still be scrolling the textarea into view.
        # Observe both elements settling before measuring this Tab's baseline;
        # never move focus, scroll the page, or change motion/CSS for the check.
        settling = {
            'button': await settled_comparison_geometry(button),
            'dock': await settled_comparison_geometry(dock),
        }
        before_tab = await geometry_against_composer(button, await dock.element_handle())
        before_tab['settling'] = settling
        (OUT / f'protected-{name}-preview-before-tab.json').write_text(
            json.dumps(before_tab, ensure_ascii=False, indent=2), encoding='utf-8')
        assert all(value['settled'] for value in settling.values()), (
            f'Native focus layout did not settle before Tab: {settling}')
        await observe_next_forward_tab(button, dock_element)
        await page.keyboard.press('Tab')
        focused_action = await focused_action_readability(page, button, f'protected-{name}-preview-focus', before_tab)
        # A native keyboard roundtrip now exercises an already visible target;
        # the strict no-scroll branch must run even if the first Tab needed reveal.
        await page.keyboard.press('Shift+Tab')
        await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_be_focused()
        before_visible_tab = await geometry_against_composer(button, dock_element)
        await observe_next_forward_tab(button, dock_element)
        await page.keyboard.press('Tab')
        visible_forward_tab = await focused_action_readability(
            page, button, f'protected-{name}-visible-forward-tab-focus', before_visible_tab, require_no_scroll=True)
        await page.keyboard.press('Enter')
    else:
        await page.get_by_role('button', name='重新預覽', exact=True).click()
    prefix = ['ask'] + ['cancel'] * len(before) + ['ask']
    await protected_preview(page, before, after, indices, instruction, prefix)
    readability = await comparison_readability(page, f'protected-{name}-comparison')
    await capture(page, f'protected-{name}-zero-writes')
    await confirm_protected_preview(page, before, after, prefix)
    await capture(page, f'protected-{name}-confirmed')
    return {'mode': 'native protection selection and manual confirmations against fixed fake API',
            'protectedIndices': indices, 'fixtureOriginal': before, 'fixtureRevised': after,
            'readability': readability, 'focusedPreview': focused_action, 'visibleForwardTab': visible_forward_tab}


async def begin_controlled_native_smooth_scroll(button, dock_element):
    # Only setup uses standard scroll APIs. Once motion starts, this observer
    # reads geometry and the real keydown; it never repairs focus or scrolling.
    return await button.evaluate('''(node, dock) => new Promise(resolveReady => {
      const geometry = ''' + GEOMETRY_AGAINST_COMPOSER + ''';
      const initial=geometry(node,dock), scrolling=document.scrollingElement;
      const maximumY=Math.max(0,(scrolling?.scrollHeight ?? 0)-innerHeight);
      const requestedStart={x:initial.scroll.x,y:Math.max(0,Math.min(maximumY,Math.round(
        initial.scroll.y+initial.target.bottom-(Math.min(initial.dock.top,innerHeight)-24))))};
      const originalScrollTo=window.scrollTo, windowScrollToRequests=[];
      // Delegate unchanged arguments and receiver. Read only offsets/time here;
      // additional geometry reads could disturb the event-to-compositor timing.
      const scrollSample=()=>({time:performance.now(),x:window.scrollX,y:window.scrollY});
      const observedScrollTo=function(...args){
        const value=args[0];
        const options=value && typeof value==='object'
          ? {left:value.left,top:value.top,behavior:value.behavior} : args;
        const request={options,before:scrollSample()};
        windowScrollToRequests.push(request);
        try{return originalScrollTo.apply(this,args);}
        finally{request.after=scrollSample();}
      };
      window.scrollTo=observedScrollTo;
      window.scrollTo({left:requestedStart.x,top:requestedStart.y,behavior:'instant'});
      const start=geometry(node,dock);
      const destination={x:start.scroll.x,y:Math.min(maximumY,Math.floor(start.scroll.y+start.target.top-24))};
      const evidence={mode:'controlled native smooth scroll, followed by a trusted forward Tab',
        requestedStart,start,destination,timeoutMs:1000,maxFrames:120,minimumProgress:2,minimumRemaining:8,
        ready:false,readySample:null,keydown:null,timeline:[],finished:false,finishReason:null,
        windowScrollToRequests,windowScrollToObserver:'Delegates original scrollTo with unchanged arguments and receiver; records only offsets/time'};
      const active=()=>({tag:document.activeElement?.tagName ?? null,id:document.activeElement?.id ?? null});
      const sample=phase=>({phase,time:performance.now(),active:active(),focused:document.activeElement===node,
        geometry:geometry(node,dock)});
      const readable=value=>value.target.width>0 && value.target.height>0 && value.target.top>=12 &&
        value.target.bottom+12<=Math.min(value.dock.top,value.viewport.height) &&
        value.target.left>=0 && value.target.right<=value.viewport.width;
      let frame=0,timer=0,frames=0,readyResolved=false,resolveDone,keydownEvent=null;
      const done=new Promise(resolve=>{resolveDone=resolve;});
      const stop=reason=>{
        if(evidence.finished)return;
        evidence.finished=true;evidence.finishReason=reason;
        clearTimeout(timer);cancelAnimationFrame(frame);
        document.removeEventListener('keydown',onKeydown,true);
        if(window.scrollTo===observedScrollTo)window.scrollTo=originalScrollTo;
        if(!readyResolved){readyResolved=true;resolveReady({ready:false,reason,start,destination});}
        resolveDone();
      };
      const onKeydown=event=>{
        if(event.key!=='Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)return;
        document.removeEventListener('keydown',onKeydown,true);
        keydownEvent=event;
        const captured=sample('keydown capture'), current=captured.geometry;
        evidence.keydown={key:event.key,shiftKey:event.shiftKey,isTrusted:event.isTrusted,
          defaultPreventedAtCapture:event.defaultPrevented,defaultPreventedAfterDispatch:null,
          target:{tag:event.target?.tagName ?? null,id:event.target?.id ?? null},
          ...captured,readable:readable(current),
          progressSinceStart:current.scroll.y-start.scroll.y,
          remainingToDestination:destination.y-current.scroll.y};
        evidence.timeline.push(captured);
      };
      const tick=()=>{
        if(evidence.finished)return;
        frames+=1;
        if(keydownEvent)evidence.keydown.defaultPreventedAfterDispatch=keydownEvent.defaultPrevented;
        const value=sample(evidence.keydown?'post-Tab animation frame':'native smooth animation frame');
        evidence.timeline.push(value);
        if(!readyResolved){
          const progress=value.geometry.scroll.y-start.scroll.y;
          const remaining=destination.y-value.geometry.scroll.y;
          if(progress>=evidence.minimumProgress && remaining>=evidence.minimumRemaining && readable(value.geometry)){
            evidence.ready=true;evidence.readySample=value;readyResolved=true;
            resolveReady({ready:true,start,destination,atFirstMovement:value});
          }else if(remaining<=1){stop('native destination reached before a pending-scroll sample');return;}
        }
        if(frames>=evidence.maxFrames){stop('frame limit');return;}
        frame=requestAnimationFrame(tick);
      };
      node.__qaNativeSmoothScroll={evidence,done,stop};
      if(!readable(start) || destination.y-start.scroll.y<120){
        stop('insufficient visible native scroll range');return;
      }
      document.addEventListener('keydown',onKeydown,true);
      evidence.timeline.push(sample('before controlled native smooth scroll'));
      evidence.nativeScrollRequest={left:destination.x,top:destination.y,behavior:'smooth'};
      window.scrollTo(evidence.nativeScrollRequest);
      timer=setTimeout(()=>stop('sampling deadline'),evidence.timeoutMs);
      frame=requestAnimationFrame(tick);
    })''', dock_element)


async def controlled_native_smooth_tab_case(page):
    name = 'controlled-native-smooth-scroll-320'
    failing = False
    await start_plan(page)
    await open_revision(page, keyboard=True)
    await select_protection(page, ORIGINAL, [0], keyboard=True)
    field = page.get_by_role('textbox', name='修改條件', exact=True)
    await expect(field).to_be_focused()
    button = page.get_by_role('button', name='重新預覽', exact=True)
    await expect(button).to_be_enabled()
    # Let pending focus handlers finish before the explicit controlled setup.
    await page.evaluate('''() => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    })''')
    ledger = await snapshot(page)
    dock = page.get_by_role('form', name='傳送問題', exact=True).locator('..')
    dock_element = await dock.element_handle()
    await observe_next_forward_tab(button, dock_element)
    evidence = {'mode': 'controlled browser-native smooth scroll; no fixture API faults or post-Tab geometry repair'}
    try:
        ready = await begin_controlled_native_smooth_scroll(button, dock_element)
        evidence['setup'] = ready
        assert ready['ready'], f'Pending native smooth-scroll precondition was not reached: {ready}'
        # No intervening locator action or screenshot may finish the animation.
        await page.keyboard.press('Tab')
        evidence['nativeSmoothScroll'] = await button.evaluate('''async node => {
          const probe=node.__qaNativeSmoothScroll;
          await probe.done;
          return probe.evidence;
        }''')
        focus = await focused_action_readability(
            page, button, name + '-tab-focus', ready['atFirstMovement']['geometry'], require_no_scroll=True)
        evidence['focusedPreview'] = focus
        native = evidence['nativeSmoothScroll']
        keydown = native['keydown']
        assert keydown is not None, f'Missing controlled real Tab capture: {native}'
        assert (keydown['isTrusted'] and keydown['key'] == 'Tab' and not keydown['shiftKey']
                and keydown['target']['tag'] == 'TEXTAREA' and keydown['readable']
                and keydown['defaultPreventedAtCapture'] is False
                and keydown['defaultPreventedAfterDispatch'] is True), native
        assert (keydown['progressSinceStart'] >= native['minimumProgress']
                and keydown['remainingToDestination'] >= native['minimumRemaining']), (
                    f'Real Tab missed the pending native smooth-scroll interval: {native}')
        assert keydown['geometry']['scroll'] == focus['beforeTab']['scroll'], (native, focus)
        post_tab = [value for value in native['timeline'] if value['phase'] == 'post-Tab animation frame']
        assert len(post_tab) >= 4 and post_tab[-1]['time'] - keydown['time'] >= 500, (
            f'Insufficient read-only observation after real Tab: {native}')
        original_scroll = keydown['geometry']['scroll']
        assert all(abs(value['geometry']['scroll'][axis] - original_scroll[axis]) <= 1
                   for value in post_tab for axis in ['x', 'y']), (
                       f'Pending native smooth scroll continued after visible Tab: {native}')
        assert all(value['focused'] and value['geometry']['target']['top'] >= 0
                   and value['geometry']['target']['bottom'] <= min(
                       value['geometry']['dock']['top'], value['geometry']['viewport']['height'])
                   for value in post_tab), f'Focused preview became obscured after real Tab: {native}'
        assert focus['scrollRequests'] == [], f'Visible Tab required a corrective scrollIntoView: {focus}'
        assert await snapshot(page) == ledger, 'Controlled focus case caused an API request or write'
        await no_writes(page)
        await no_overflow(page)
        return evidence
    except Exception:
        failing = True
        record_failure()
        raise
    finally:
        # Bounded only while a failure propagates. A passing run reads unbounded, so a stall is retried.
        native_read = button.evaluate('''node => {
          const probe=node.__qaNativeSmoothScroll;
          probe?.stop('case ended');
          return probe?.evidence ?? null;
        }''')
        native = await (bounded_cleanup(native_read) if failing else native_read)
        if native is CLEANUP_UNAVAILABLE:
            evidence['nativeSmoothScrollUnavailable'] = f'no answer within {CLEANUP_SECONDS}s'
        elif native is not None:
            evidence['nativeSmoothScroll'] = native
        (OUT / f'{name}-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')


async def observe_revision_scroll_policy(page):
    # Record actual product scroll requests without adding a scroll/focus call.
    await page.evaluate('''() => {
      const original=Element.prototype.scrollIntoView;
      const inRevision=()=>Boolean(document.activeElement?.closest('[data-assistant-plan-revision="true"]'));
      const offsets=()=>({time:performance.now(),x:scrollX,y:scrollY,inRevision:inRevision()});
      const probe={requests:[],checkpoints:[]};
      const observed=function(...args){
        const value=args[0];
        const options=value && typeof value==='object'
          ? {behavior:value.behavior,block:value.block,inline:value.inline} : value ?? null;
        const request={options,target:{tag:this.tagName,id:this.id,
          inAssistantLog:Boolean(this.closest('[role="log"]')),
          isThreadEnd:this.parentElement?.getAttribute('role')==='log' && this===this.parentElement.lastElementChild},before:offsets()};
        probe.requests.push(request);
        try{return original.apply(this,args);}
        finally{request.after=offsets();}
      };
      probe.checkpoint=name=>{
        const value={name,...offsets(),rootScrollBehavior:getComputedStyle(document.documentElement).scrollBehavior,
          reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
          active:{tag:document.activeElement?.tagName ?? null,id:document.activeElement?.id ?? null}};
        probe.checkpoints.push(value);return value;
      };
      probe.stop=()=>{if(Element.prototype.scrollIntoView===observed)Element.prototype.scrollIntoView=original;};
      Element.prototype.scrollIntoView=observed;
      window.__qaRevisionScrollPolicy=probe;
    }''')


async def observe_revision_focus_stability(button, dock_element):
    # A bounded read-only observation after the real keydown. The existing
    # keydown probe independently records the first frames of the transition.
    return await button.evaluate('''(node,dock) => new Promise(resolve => {
      const geometry = ''' + GEOMETRY_AGAINST_COMPOSER + ''';
      const timeoutMs=750,maxFrames=240,started=performance.now();
      const evidence={timeoutMs,maxFrames,started,keydown:node.__qaFocusProbe?.keydown ?? null,timeline:[]};
      let frame=0,frames=0,finished=false;
      const sample=phase=>({phase,time:performance.now(),focused:document.activeElement===node,
        rootScrollBehavior:getComputedStyle(document.documentElement).scrollBehavior,geometry:geometry(node,dock)});
      const finish=reason=>{
        if(finished)return;
        finished=true;clearTimeout(timer);cancelAnimationFrame(frame);
        evidence.finishReason=reason;evidence.timeline.push(sample('observation end'));resolve(evidence);
      };
      const tick=()=>{
        if(finished)return;
        frames+=1;evidence.timeline.push(sample('animation frame'));
        if(frames>=maxFrames){finish('frame limit');return;}
        frame=requestAnimationFrame(tick);
      };
      const timer=setTimeout(()=>finish('sampling deadline'),timeoutMs);
      evidence.timeline.push(sample('after real keyboard command'));
      frame=requestAnimationFrame(tick);
    })''', dock_element)


async def revision_native_focus_policy_case(page):
    name = 'revision-native-focus-policy-320'
    failing = False
    evidence = {'mode': 'real product auto-follow, editor and native keyboard focus; no test scroll or focus repair',
                'checkpoints': []}
    await observe_revision_scroll_policy(page)
    # The mobile root is now instant even outside the editor. Keep the real
    # focus/geometry and explicit auto-follow assertions below unchanged.
    assert await page.evaluate("matchMedia('(max-width: 760px)').matches")

    async def checkpoint(label, expected, in_revision):
        value = await page.evaluate('name => window.__qaRevisionScrollPolicy.checkpoint(name)', label)
        evidence['checkpoints'].append(value)
        assert value['rootScrollBehavior'] == expected and value['inRevision'] is in_revision, value
        assert value['reducedMotion'] is False, value
        return value

    try:
        await checkpoint('before plan: mobile instant policy', 'auto', False)
        await start_plan(page)
        ledger = await snapshot(page)
        automatic = await page.evaluate('window.__qaRevisionScrollPolicy.requests.filter(request=>request.target.isThreadEnd)')
        evidence['automaticFollowRequests'] = automatic
        assert automatic and all(isinstance(request['options'], dict)
                                 and request['options'].get('behavior') == 'instant'
                                 for request in automatic), (
                                     f'Actual product auto-follow did not use instant scrolling: {automatic}')
        await checkpoint('before opening revision', 'auto', False)
        await page.get_by_role('button', name='修改時間或條件', exact=True).first.click()
        field = page.get_by_role('textbox', name='修改條件', exact=True)
        await expect(field).to_be_focused()
        await checkpoint('revision opened with native click', 'auto', True)
        await field.fill(CHANGE)
        await page.keyboard.press('Shift+Tab')
        await expect(protection_checkbox(page, 1)).to_be_focused()
        await checkpoint('native backward Tab to second checkbox', 'auto', True)
        await page.keyboard.press('Shift+Tab')
        await expect(protection_checkbox(page, 0)).to_be_focused()
        await checkpoint('native backward Tab to first checkbox', 'auto', True)
        await page.keyboard.press('Space')
        await expect(protection_checkbox(page, 0)).to_be_checked()
        await expect(protection_checkbox(page, 1)).not_to_be_checked()
        await page.keyboard.press('Tab')
        await expect(protection_checkbox(page, 1)).to_be_focused()
        await checkpoint('native forward Tab to second checkbox', 'auto', True)
        await page.keyboard.press('Tab')
        await expect(field).to_be_focused()
        await expect(field).to_have_value(CHANGE)
        await checkpoint('native forward Tab to textarea', 'auto', True)
        button = page.get_by_role('button', name='重新預覽', exact=True)
        dock = page.get_by_role('form', name='傳送問題', exact=True).locator('..')
        dock_element = await dock.element_handle()
        before_first_tab = await geometry_against_composer(button, dock_element)
        await observe_next_forward_tab(button, dock_element)
        await page.keyboard.press('Tab')
        evidence['firstPreviewFocus'] = await focused_action_readability(
            page, button, name + '-first-preview', before_first_tab)
        # The real first Tab can reveal the button. The native roundtrip then
        # requires the visible/no-scroll branch, without any setup scroll call.
        await page.keyboard.press('Shift+Tab')
        await expect(field).to_be_focused()
        await checkpoint('native roundtrip before visible preview', 'auto', True)
        before_visible_tab = await geometry_against_composer(button, dock_element)
        await observe_next_forward_tab(button, dock_element)
        await page.keyboard.press('Tab')
        stability = await observe_revision_focus_stability(button, dock_element)
        evidence['stability'] = stability
        focus = await focused_action_readability(
            page, button, name + '-visible-preview', before_visible_tab, require_no_scroll=True)
        evidence['visiblePreviewFocus'] = focus
        keydown = focus['tabEvent']
        assert keydown['defaultPreventedAtCapture'] is False and keydown['defaultPreventedAfterDispatch'] is True, focus
        expected_scroll = focus['beforeTab']['scroll']
        frames = [value for value in stability['timeline'] if value['phase'] == 'animation frame']
        assert len(frames) >= 4 and frames[-1]['time'] - stability['started'] >= 500, stability
        assert all(value['focused'] and value['rootScrollBehavior'] == 'auto'
                   and value['geometry']['target']['top'] >= 0
                   and value['geometry']['target']['bottom'] <= min(
                       value['geometry']['dock']['top'], value['geometry']['viewport']['height'])
                   for value in stability['timeline']), stability
        observed_geometry = [value['geometry'] for value in stability['timeline']]
        observed_geometry.extend(value['geometry'] for value in focus['focusTimeline'])
        assert all(abs(value['scroll'][axis] - expected_scroll[axis]) <= 1
                   for value in observed_geometry for axis in ['x', 'y']), (
                       f'Visible native Tab changed position during continuous observation: {evidence}')
        assert focus['scrollRequests'] == [], f'Visible preview needed a corrective scrollIntoView: {focus}'
        requests = await page.evaluate('window.__qaRevisionScrollPolicy.requests')
        tab_time = next(value['time'] for value in focus['focusTimeline'] if value['phase'] == 'keydown capture')
        assert not any(request['before']['time'] >= tab_time for request in requests), (
            f'Visible native Tab triggered a product scrollIntoView: {requests}')
        assert not any(request['options'] and isinstance(request['options'], dict)
                       and request['options'].get('behavior') == 'smooth' and request['before']['inRevision']
                       for request in requests), requests
        await checkpoint('visible preview after continuous observation', 'auto', True)
        # Walk out with actual keyboard input; never move focus with evaluate.
        for index in range(16):
            await page.keyboard.press('Tab')
            value = await page.evaluate('name => window.__qaRevisionScrollPolicy.checkpoint(name)', f'exit Tab {index + 1}')
            evidence['checkpoints'].append(value)
            if not value['inRevision']:
                assert value['rootScrollBehavior'] == 'auto', value
                break
            assert value['rootScrollBehavior'] == 'auto', value
        else:
            raise AssertionError('Native Tab did not leave the revision panel within 16 controls')
        await expect(page.get_by_role('form', name='修改安排再預覽', exact=True)).to_have_count(1)
        await expect(field).to_have_value(CHANGE)
        await expect(protection_checkbox(page, 0)).to_be_checked()
        assert await snapshot(page) == ledger, 'Editor keyboard flow caused an API request or write'
        await no_writes(page)
        await no_overflow(page)
        await page.screenshot(path=str(OUT / f'{name}-restored-global-policy.png'), full_page=False)
        return evidence
    except Exception:
        failing = True
        record_failure()
        raise
    finally:
        # Bounded only while a failure propagates. A passing run reads unbounded, so a stall is retried.
        probe_read = page.evaluate('''() => {
          const probe=window.__qaRevisionScrollPolicy;probe?.stop();
          return probe?{requests:probe.requests,checkpoints:probe.checkpoints}:null;
        }''')
        probe = await (bounded_cleanup(probe_read) if failing else probe_read)
        evidence['scrollPolicyProbe'] = {'unavailable': CLEANUP_SECONDS} if probe is CLEANUP_UNAVAILABLE else probe
        (OUT / f'{name}-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')


async def protected_all_case(page):
    await start_plan(page)
    await open_revision(page, keyboard=True)
    await protection_checkbox(page, 0).focus()
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await expect(protection_checkbox(page, 1)).to_be_focused()
    await page.keyboard.press('Space')
    for index in range(2):
        await expect(protection_checkbox(page, index)).to_be_checked()
    await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
    await expect(page.get_by_text('全部項目已勾選保留原樣，不需重新預覽；原提議保持不變。', exact=True)).to_be_visible()
    await page.keyboard.press('Tab')
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_be_focused()
    await page.keyboard.press('Tab')
    focused_return = await focused_action_readability(
        page, page.get_by_role('button', name='回到原提議', exact=True), 'protected-all-320-return-focus')
    await page.keyboard.press('Enter')
    await expect(page.get_by_role('form', name='修改安排再預覽', exact=True)).to_have_count(0)
    await expect(page.get_by_role('button', name='修改時間或條件', exact=True)).to_be_focused()
    await expect(card_list(page).nth(0).get_by_role('button', name='確認', exact=True)).to_be_enabled()
    await expect(card_list(page).nth(1).get_by_role('button', name='確認', exact=True)).to_be_disabled()
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask'] and state['revoked'] == [], state
    await expect(comparison(page)).to_have_count(0)
    await no_overflow(page)
    await capture(page, 'protected-all-original-cards-retained')
    return {'mode': 'native Tab/Space selects every item; disabled preview and Enter returns to original cards',
            'extraAsk': 0, 'cancel': 0, 'writes': 0, 'focusedReturn': focused_return}


async def protected_bad_case(page, fault):
    # Deliberately bypass the real server guard with valid fake card metadata.
    # This verifies client defense only; real server 422/retirement has separate tests.
    before = [dict(event) for event in ORIGINAL]
    good = [dict(before[0]), {**before[1], 'startTime': '21:00', 'endTime': '21:30'}]
    if fault == 'missing':
        bad = [dict(good[1])]
    elif fault == 'changed-time':
        bad = [{**before[0], 'startTime': '19:15', 'endTime': '19:45'}, dict(good[1])]
    elif fault == 'duplicate':
        bad = [dict(before[0]), dict(before[0]), dict(good[1])]
    else:
        assert fault == 'same-name-ambiguous', fault
        for event in before + good:
            event['title'] = '測試讀書'
        bad = [dict(event) for event in good]
        good = [dict(before[1]), dict(before[0])]  # Exact same-name events may be reordered.
    await page.evaluate('value => window.__agentQA.configurePlan(value)', {'originalEvents': before, 'revisedEvents': bad})
    await start_plan(page, before)
    await open_revision(page, instruction=CHANGE)
    await select_protection(page, before, [0])
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(page.get_by_role('alert').first).to_contain_text('新預覽不符合保留條件')
    await idle(page)
    await expect(card_list(page)).to_have_count(2)
    for index in range(2):
        await expect(card_list(page).nth(index)).to_contain_text('已撤銷未執行提議')
        await expect(card_list(page).nth(index).get_by_role('button', name='確認', exact=True)).to_have_count(0)
    await expect(comparison(page)).to_have_count(0)
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(CHANGE)
    await expect(protection_checkbox(page, 0)).to_be_checked()
    await expect(protection_checkbox(page, 1)).not_to_be_checked()
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'cancel', 'ask'], state
    assert state['requests'][-1]['outcome'] == '200', 'This case must exercise the client, not a fake server 422'
    await capture(page, f'controlled-protection-{fault}-rejected')
    await page.evaluate('events => window.__agentQA.configurePlan({revisedEvents:events})', good)
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    state = await protected_preview(page, before, good, [0], CHANGE, ['ask', 'cancel', 'cancel', 'ask', 'ask'])
    for row in state['requests']:
        if row['action'] == 'ask' and 'planProtection' in row['body']:
            assert row['body']['planProtection'] == {'originalEvents': before, 'protectedIndices': [0]}, row
    await no_overflow(page)
    await capture(page, f'controlled-protection-{fault}-fresh-retry')
    return {'mode': 'controlled bad API response bypasses server protection; client rejects whole candidate and keeps selections',
            'fault': fault, 'fixtureRejected': bad, 'fixtureRetry': good, 'protectedIndices': [0], 'writes': 0}


async def protected_partial_duplicate_case(page):
    before = [dict(ORIGINAL[0]), dict(ORIGINAL[0]), dict(ORIGINAL[1])]
    await page.evaluate('events => window.__agentQA.configurePlan({originalEvents:events})', before)
    await start_plan(page, before)
    instruction = '只修改第三項，保留第一項'
    await open_revision(page, instruction=instruction)
    await select_protection(page, before, [0])
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(page.get_by_role('alert')).to_contain_text('完全相同的行程需一起標記保留')
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(instruction)
    await expect(protection_checkbox(page, 0)).to_be_checked()
    await expect(card_list(page)).to_have_count(3)
    await expect(card_list(page).nth(0).get_by_role('button', name='確認', exact=True)).to_be_enabled()
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask'] and state['revoked'] == [], state
    await expect(comparison(page)).to_have_count(0)
    await capture(page, 'protected-partial-exact-duplicate-preflight')
    return {'mode': 'partial selection of exact duplicate group rejected before any cancellation or new ask', 'writes': 0}


async def protected_unknown_case(page):
    await start_plan(page)
    await open_revision(page)
    await select_protection(page, ORIGINAL, [0])
    await page.evaluate('window.__agentQA.configure({unknownCancellation:true})')
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True)).to_be_enabled()
    await idle(page)
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'reconcile']
    await expect(protection_checkbox(page, 0)).to_be_checked()
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(CHANGE)
    await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
    await no_writes(page)
    await capture(page, 'protected-unknown-cancel-paused')
    await page.evaluate('window.__agentQA.configure({unknownCancellation:false})')
    await card_list(page).nth(0).get_by_role('button', name='重新核對結果', exact=True).click()
    await expect(card_list(page).nth(0)).to_contain_text('已撤銷未執行提議')
    assert actions(await snapshot(page)) == ['ask', 'cancel', 'reconcile', 'reconcile']
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    after = [dict(ORIGINAL[0]), {**ORIGINAL[1], 'startTime': '21:00', 'endTime': '21:30'}]
    await protected_preview(page, ORIGINAL, after, [0], CHANGE, ['ask', 'cancel', 'reconcile', 'reconcile', 'cancel', 'ask'])
    await capture(page, 'protected-unknown-cancel-recovered')
    return {'mode': 'controlled cancellation loss; protected choices survive explicit reconcile and resume', 'writes': 0}


async def protected_late_scope_case(page, scope):
    await start_plan(page)
    await open_revision(page)
    await select_protection(page, ORIGINAL, [0])
    await page.evaluate('window.__agentQA.configure({holdAsk:true})')
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await page.wait_for_function('window.__agentQA.snapshot().waiting')
    if scope == 'account':
        await page.get_by_role('combobox', name='QA 帳號', exact=True).select_option('qa-agent-b')
    else:
        assert scope == 'school', scope
        await page.get_by_role('combobox', name='QA 校園', exact=True).select_option('fixture-campus-b')
    await expect(card_list(page)).to_have_count(0)
    await page.evaluate('window.__agentQA.release()')
    await page.wait_for_function("window.__agentQA.requests.filter(row=>row.action==='ask').every(row=>row.outcome)")
    await idle(page)
    await expect(card_list(page)).to_have_count(0)
    await expect(comparison(page)).to_have_count(0)
    await expect(page.get_by_role('form', name='修改安排再預覽', exact=True)).to_have_count(0)
    await expect(page.get_by_role('checkbox', name=re.compile('保留原樣'))).to_have_count(0)
    await expect(page.get_by_role('checkbox', name=re.compile('同意在本次對話'))).not_to_be_checked()
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'cancel', 'cancel', 'ask'], state
    assert state['account'] == ('qa-agent-b' if scope == 'account' else 'qa-agent'), state
    assert state['school'] == ('fixture-campus-b' if scope == 'school' else 'fixture-campus-a'), state
    bound = [row for row in state['requests'] if row['action'] == 'ask'][-1]
    assert bound['account'] == 'qa-agent' and bound['body']['schoolId'] == 'fixture-campus-a', bound
    assert bound['body']['planProtection'] == {'originalEvents': ORIGINAL, 'protectedIndices': [0]}, bound
    for account in ['qa-agent', 'qa-agent-b']:
        for school in ['fixture-campus-a', 'fixture-campus-b']:
            assert await page.evaluate('key => localStorage.getItem(key)', f'campus.personal-imports.v1:platform%3A{account}:{school}') is None
    await capture(page, f'controlled-protected-late-{scope}')
    return {'mode': 'controlled delayed protected preview ignores AbortSignal; stale scope response must remain invisible',
            'scopeSwitch': scope, 'writes': 0}


DRAFT_PREFIX = 'campus.assistant-plan-draft.v1:'


def draft_offer(page):
    return page.get_by_role('region', name='未送出的修訂草稿', exact=True)


async def inspect_drafts(page):
    return await page.evaluate('window.__agentQA.inspectDrafts()')


async def audit_draft(page, events=ORIGINAL, instruction=CHANGE, indices=None):
    indices = [0] if indices is None else indices
    rows = await inspect_drafts(page)
    assert len(rows) == 1, rows
    row, value = rows[0], json.loads(rows[0]['value'])
    assert re.fullmatch(re.escape(DRAFT_PREFIX) + r'[a-f0-9]{64}', row['key']), row
    assert set(value) == {'version', 'id', 'scopeKey', 'source', 'instruction', 'protectedIndices', 'savedAt'}, value
    assert row['key'] == DRAFT_PREFIX + value['scopeKey'], value
    assert set(value['source']) == {'key', 'events'} and re.fullmatch(r'[a-f0-9]{64}', value['source']['key']), value
    assert value['source']['events'] == events and value['instruction'] == instruction and value['protectedIndices'] == indices, value
    for event in value['source']['events']:
        assert set(event) <= {'title', 'date', 'endDate', 'allDay', 'startTime', 'endTime'}, event
    for forbidden in ['token', 'mutationId', 'context', 'conversationId', 'consent', 'turn', 'accountId', 'schoolId']:
        assert f'"{forbidden}"' not in row['value'], row
    assert 'fixture-token-' not in row['value'] and 'a' * 43 not in row['value'], row
    return {'key': row['key'], 'payload': value, 'containsExecutionAuthorization': False}


async def seed_reload_draft(page):
    state = await snapshot(page)
    assert state['persistentBackend'] is True and state['pageEpoch'] == 1, state
    await start_plan(page)
    await open_revision(page, keyboard=True)
    await select_protection(page, ORIGINAL, [0], keyboard=True)
    value = await audit_draft(page)
    await no_writes(page)
    return value


async def true_reload(page, name, expected_extra=None):
    expected_extra = [] if expected_extra is None else expected_extra
    before = await snapshot(page)
    before_drafts = await inspect_drafts(page)
    await page.reload(wait_until='networkidle')
    await page.wait_for_function('epoch => window.__agentQA.pageEpoch > epoch', arg=before['pageEpoch'])
    await expect(page.get_by_role('checkbox', name=re.compile('同意在本次對話'))).to_be_enabled()
    expected = actions(before) + expected_extra
    await page.wait_for_function("expected => JSON.stringify(window.__agentQA.snapshot().requests.filter(r=>r.action!=='capability').map(r=>r.action))===JSON.stringify(expected)", arg=expected)
    await idle(page)
    after = await snapshot(page)
    assert actions(after) == expected, after
    assert after['pageEpoch'] == before['pageEpoch'] + 1, after
    evidence = {'navigation': 'actual page.reload()', 'before': before, 'after': after,
                'productDraftsBefore': before_drafts, 'productDraftsAfter': await inspect_drafts(page)}
    (OUT / f'{name}-reload.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding='utf-8')
    return evidence


async def restore_draft(page, instruction=CHANGE):
    panel = draft_offer(page)
    await expect(panel).to_be_visible()
    # Before explicit recovery the saved instruction and event snapshot are absent from DOM.
    await expect(panel.get_by_role('textbox')).to_have_count(0)
    await expect(panel.get_by_role('list', name='草稿的原提議內容', exact=True)).to_have_count(0)
    assert instruction not in await panel.inner_text()
    for event in ORIGINAL:
        assert event['title'] not in await panel.inner_text()
    before = await snapshot(page)
    await panel.get_by_role('button', name='恢復修訂草稿', exact=True).focus()
    await page.keyboard.press('Enter')
    field = panel.get_by_role('textbox', name='已恢復的修改條件', exact=True)
    await expect(field).to_have_value(instruction)
    await expect(field).to_be_focused()
    await expect(page.get_by_role('checkbox', name=re.compile('同意在本次對話'))).not_to_be_checked()
    assert (await snapshot(page))['requests'] == before['requests'], 'Explicit content recovery sent an API request'
    return field


async def open_empty_revision(page):
    await page.get_by_role('button', name='修改時間或條件', exact=True).first.click()
    field = page.get_by_role('textbox', name='修改條件', exact=True)
    await expect(field).to_be_focused()
    await expect(field).to_have_value('')
    return field


async def apply_restored_draft(page, expected_indices, instruction=CHANGE):
    before = await snapshot(page)
    await open_empty_revision(page)
    await page.get_by_role('button', name='套用已恢復的草稿', exact=True).focus()
    await page.keyboard.press('Enter')
    field = page.get_by_role('textbox', name='修改條件', exact=True)
    await expect(field).to_have_value(instruction)
    await expect(field).to_be_focused()
    for index in range(2):
        await expect(protection_checkbox(page, index)).to_be_checked(checked=index in expected_indices)
    assert (await snapshot(page))['requests'] == before['requests'], 'Applying recovered content sent an API request'


async def draft_happy_case(page):
    original_audit = await seed_reload_draft(page)
    first = await snapshot(page)
    first_ids = {card['mutationId'] for card in first['previews'][-1]['cards']}
    reload_evidence = await true_reload(page, 'draft-happy-320')
    await expect(card_list(page)).to_have_count(0)
    await restore_draft(page)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / 'draft-happy-320-restored-viewport.png'), full_page=False)
    await start_plan(page)  # The user explicitly grants consent and asks for fresh cards.
    fresh = (await snapshot(page))['previews'][-1]['cards']
    assert not first_ids.intersection(card['mutationId'] for card in fresh), fresh
    await apply_restored_draft(page, [0])
    applied_audit = await audit_draft(page)
    assert applied_audit['payload']['source']['key'] != original_audit['payload']['source']['key'], applied_audit
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(card_list(page)).to_have_count(4)
    await completed_revision_preview(page)
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask', 'ask', 'cancel', 'cancel', 'ask'], state
    assert set(state['revoked']) == {card['mutationId'] for card in fresh}, state
    assert await inspect_drafts(page) == [], 'A submitted revision must not return as an unsent draft'
    revised = state['previews'][-1]['cards']
    assert not {card['mutationId'] for card in fresh}.intersection(card['mutationId'] for card in revised), state
    assert state['requests'][-1]['body']['planProtection'] == {'originalEvents': ORIGINAL, 'protectedIndices': [0]}, state
    readability = await comparison_readability(page, 'draft-happy-320-comparison')
    for index in range(2):
        card = card_list(page).nth(2 + index)
        await card.get_by_role('button', name='確認', exact=True).click()
        await expect(card.get_by_label('行程執行回執', exact=True)).to_contain_text('已核對並加入個人行事曆')
        assert len((await snapshot(page))['writes']) == index + 1
    state = await snapshot(page)
    assert actions(state) == ['ask', 'ask', 'cancel', 'cancel', 'ask', 'confirm', 'confirm'], state
    assert [write['mutationId'] for write in state['writes']] == [card['mutationId'] for card in revised], state
    assert [write['record']['startTime'] for write in state['writes']] == ['19:00', '21:00'], state
    local = await page.evaluate("JSON.parse(localStorage.getItem('campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a'))")
    assert local['records'] == state['records'] and local['sync']['enabled'] is False, local
    await no_overflow(page)
    await capture(page, 'draft-happy-320-confirmed')
    return {'mode': 'true reload with fixed persistent QA backend; explicit restore/apply/preview/manual confirmation',
            'originalDraft': original_audit, 'appliedDraft': applied_audit, 'reload': reload_evidence, 'readability': readability}


async def draft_changed_source_case(page):
    audit = await seed_reload_draft(page)
    await true_reload(page, 'draft-changed-source')
    await restore_draft(page)
    changed = [dict(ORIGINAL[0]), {**ORIGINAL[1], 'startTime': '22:00', 'endTime': '22:30'}]
    await page.evaluate('events => window.__agentQA.configurePlan({originalEvents:events})', changed)
    await start_plan(page, changed)
    await apply_restored_draft(page, [])
    await expect(page.get_by_text('已帶入修改文字；目前提議與草稿來源不同，請重新選擇保留項目。', exact=True).first).to_be_visible()
    after = await audit_draft(page, changed, indices=[])
    await no_writes(page)
    assert actions(await snapshot(page)) == ['ask', 'ask']
    await capture(page, 'draft-changed-source-text-only')
    return {'mode': 'same event names with changed schedule restore text only; preservation choices require reselection', 'before': audit, 'after': after}


async def draft_clear_case(page, operation):
    await seed_reload_draft(page)
    if operation == 'clear':
        before = await inspect_drafts(page)
        await page.get_by_role('button', name='收起修改', exact=True).click()
        assert await inspect_drafts(page) == before, 'Collapsing the editor lost its unfinished draft'
        await page.get_by_role('button', name='修改時間或條件', exact=True).click()
        await page.get_by_role('button', name='清除修改內容', exact=True).click()
        await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value('')
        await expect(protection_checkbox(page, 0)).not_to_be_checked()
        await expect(card_list(page).nth(0).get_by_role('button', name='確認', exact=True)).to_be_enabled()
    else:
        assert operation == 'discard'
        await true_reload(page, 'draft-before-discard')
        await draft_offer(page).get_by_role('button', name='捨棄修訂草稿', exact=True).click()
    assert await inspect_drafts(page) == []
    await true_reload(page, f'draft-after-{operation}')
    await expect(draft_offer(page)).to_have_count(0)
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask'] and state['revoked'] == [], state
    return {'mode': f'explicit {operation}; actual reload does not offer a removed draft', 'writes': 0}


async def draft_quota_case(page):
    stored = await seed_reload_draft(page)
    await true_reload(page, 'draft-before-quota')
    recovered = await restore_draft(page)
    await page.evaluate('window.__agentQA.configure({draftSetDenied:true})')
    changed = CHANGE + '，保留這段尚未寫入的文字'
    await recovered.fill(changed)
    await expect(recovered).to_have_value(changed)
    await expect(draft_offer(page).get_by_role('status')).to_contain_text('尚未確認儲存')
    assert (await audit_draft(page)) == stored, 'Quota failure replaced the last durable draft'
    await start_plan(page)
    await open_empty_revision(page)
    await page.get_by_role('button', name='套用已恢復的草稿', exact=True).click()
    await expect(page.get_by_role('alert')).to_contain_text('尚未確認儲存')
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value('')
    await expect(recovered).to_have_value(changed)
    await expect(page.get_by_role('button', name='重新預覽', exact=True)).to_be_disabled()
    await no_writes(page)
    assert actions(await snapshot(page)) == ['ask', 'ask']
    await capture(page, 'controlled-draft-quota-memory-retained')
    await page.evaluate('window.__agentQA.configure({draftSetDenied:false})')
    await page.get_by_role('button', name='套用已恢復的草稿', exact=True).click()
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(changed)
    saved = await audit_draft(page, instruction=changed)
    return {'mode': 'draft-prefix-only controlled quota failure retains memory and blocks applying unsaved recovery', 'durableBefore': stored, 'durableAfterRetry': saved}


async def draft_remove_failure_case(page):
    saved = await seed_reload_draft(page)
    await page.evaluate('window.__agentQA.configure({draftRemoveDenied:true})')
    await page.get_by_role('button', name='清除修改內容', exact=True).click()
    await expect(page.get_by_role('alert')).to_contain_text('尚未確認清除')
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value(CHANGE)
    await expect(protection_checkbox(page, 0)).to_be_checked()
    await page.get_by_role('button', name='重新預覽', exact=True).click()
    await expect(page.get_by_role('alert').first).to_contain_text('尚未確認清除')
    await no_writes(page)
    state = await snapshot(page)
    assert actions(state) == ['ask'] and state['revoked'] == [], state
    assert await audit_draft(page) == saved
    await capture(page, 'controlled-draft-remove-blocks-send')
    await page.evaluate('window.__agentQA.configure({draftRemoveDenied:false})')
    await page.get_by_role('button', name='清除修改內容', exact=True).click()
    assert await inspect_drafts(page) == []
    await true_reload(page, 'draft-remove-retry')
    await expect(draft_offer(page)).to_have_count(0)
    return {'mode': 'draft-prefix-only remove failure preserves draft and blocks cancellation/new preview until cleanup succeeds', 'writes': 0}


async def draft_unreadable_case(page):
    saved = await seed_reload_draft(page)
    await page.evaluate('window.__agentQA.configure({draftGetDenied:true})')
    await true_reload(page, 'draft-read-denied')
    await expect(draft_offer(page)).to_have_count(0)
    await expect(page.get_by_role('status').filter(has_text='無法讀取修改草稿')).to_be_visible()
    assert CHANGE not in await page.locator('body').inner_text()
    assert await audit_draft(page) == saved
    await no_writes(page)
    await page.evaluate('window.__agentQA.configure({draftGetDenied:false})')
    await true_reload(page, 'draft-read-restored')
    await expect(draft_offer(page)).to_be_visible()
    return {'mode': 'draft-prefix-only read denial hides content, retains data and does not affect execution journal access', 'storedDraft': saved}


async def draft_journal_unreadable_case(page):
    saved = await seed_reload_draft(page)
    await page.evaluate('window.__agentQA.configure({journalGetDenied:true})')
    await true_reload(page, 'draft-journal-read-denied')
    await restore_draft(page)
    await start_plan(page)  # Read-only proposing remains a separate explicit user action.
    await open_empty_revision(page)
    await page.get_by_role('button', name='套用已恢復的草稿', exact=True).click()
    await expect(page.get_by_role('alert').filter(has_text='目前提議或舊操作尚未完成核對')).to_be_visible()
    await expect(page.get_by_role('textbox', name='修改條件', exact=True)).to_have_value('')
    await expect(page.get_by_role('textbox', name='已恢復的修改條件', exact=True)).to_have_value(CHANGE)
    await expect(protection_checkbox(page, 0)).not_to_be_checked()
    assert await audit_draft(page) == saved
    await no_writes(page)
    assert actions(await snapshot(page)) == ['ask', 'ask']
    await capture(page, 'controlled-journal-read-blocks-draft-apply')
    await draft_offer(page).get_by_role('button', name='捨棄修訂草稿', exact=True).click()
    await expect(draft_offer(page)).to_have_count(0)
    assert await inspect_drafts(page) == []
    assert actions(await snapshot(page)) == ['ask', 'ask']
    return {'mode': 'independent controlled journal read denial; content recovery/discard allowed but applying to a proposal is blocked', 'writes': 0}


async def draft_invalid_case(page, fault):
    await seed_reload_draft(page)
    mutation = await page.evaluate('mode => window.__agentQA.mutateDraft(mode)', fault)
    await true_reload(page, f'draft-{fault}')
    await expect(draft_offer(page)).to_have_count(0)
    await expect(page.get_by_role('textbox', name='已恢復的修改條件', exact=True)).to_have_count(0)
    assert CHANGE not in await page.locator('body').inner_text()
    assert await inspect_drafts(page) == [], 'Expired/corrupt current draft was not removed'
    await no_writes(page)
    assert actions(await snapshot(page)) == ['ask']
    return {'mode': f'controlled {fault} product-draft data is hidden and cleaned on actual reload', 'mutation': mutation}


async def draft_scope_case(page):
    saved = await seed_reload_draft(page)
    await true_reload(page, 'draft-scope-initial')
    await restore_draft(page)
    for scope, label, other, original in [('school', 'QA 校園', 'fixture-campus-b', 'fixture-campus-a'),
                                          ('account', 'QA 帳號', 'qa-agent-b', 'qa-agent')]:
        await page.get_by_role('combobox', name=label, exact=True).select_option(other)
        await expect(draft_offer(page)).to_have_count(0)
        await expect(page.get_by_role('textbox', name='已恢復的修改條件', exact=True)).to_have_count(0)
        assert CHANGE not in await page.locator('body').inner_text()
        await true_reload(page, f'draft-other-{scope}')
        await expect(draft_offer(page)).to_have_count(0)
        await page.get_by_role('combobox', name=label, exact=True).select_option(original)
        await expect(draft_offer(page)).to_be_visible()
        await expect(page.get_by_role('textbox', name='已恢復的修改條件', exact=True)).to_have_count(0)
        assert await audit_draft(page) == saved
    await no_writes(page)
    assert actions(await snapshot(page)) == ['ask']
    await capture(page, 'draft-account-school-isolation')
    return {'mode': 'real reload and school/account scope switches require fresh explicit recovery; no cross-scope content', 'draft': saved}


async def draft_pending_case(page, action):
    await seed_reload_draft(page)
    if action == 'ask':
        await page.evaluate('window.__agentQA.configure({holdAsk:true})')
        await page.get_by_role('button', name='重新預覽', exact=True).click()
    else:
        assert action == 'confirm'
        await page.evaluate('window.__agentQA.configure({holdConfirmAfterWrite:true})')
        await card_list(page).nth(0).get_by_role('button', name='確認', exact=True).click()
    await page.wait_for_function('window.__agentQA.snapshot().waiting')
    assert await inspect_drafts(page) == [], 'A dispatched operation kept an unsent recovery offer'
    before = await snapshot(page)
    if action == 'ask':
        assert actions(before) == ['ask', 'cancel', 'cancel', 'ask'] and before['writes'] == [], before
    else:
        assert actions(before) == ['ask', 'confirm'] and len(before['writes']) == 1, before
    reload_evidence = await true_reload(page, f'draft-pending-{action}', ['reconcile'] if action == 'confirm' else [])
    await expect(draft_offer(page)).to_have_count(0)
    after = await snapshot(page)
    assert len(after['writes']) == len(before['writes']), after
    assert await inspect_drafts(page) == []
    if action == 'confirm':
        await expect(card_list(page)).to_have_count(1)
        await expect(card_list(page).get_by_label('行程執行回執', exact=True)).to_contain_text('已核對並加入個人行事曆')
        assert after['requests'][-1]['body']['token'] == [row for row in before['requests'] if row['action'] == 'confirm'][0]['body']['token'], after
        local = await page.evaluate("JSON.parse(localStorage.getItem('campus.personal-imports.v1:platform%3Aqa-agent:fixture-campus-a'))")
        assert local['records'] == after['records'] and len(local['records']) == 1, local
    else:
        await expect(card_list(page)).to_have_count(0)
        await no_writes(page)
    await capture(page, f'draft-pending-{action}-reloaded')
    return {'mode': 'controlled response held across actual reload; only existing journal reconciliation may run',
            'pendingAction': action, 'reload': reload_evidence}


def build_evidence():
    meta = json.loads((OUT / 'bundle-meta.json').read_text())
    paths = [name for name in meta['inputs'] if not name.startswith(('fixture:', '<', '(disabled):')) and 'node_modules/' not in name]
    hashes = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in paths}
    for required in ['Assistant.tsx', 'AssistantThread.tsx', 'AssistantRoleTasks.tsx', 'assistantRoleWorkflows.ts', 'AssistantCards.tsx', 'AssistantPlanRevision.tsx', 'AssistantPlanComparison.tsx', 'planComparison.ts', 'assistantExecutionJournal.ts', 'assistantCalendarExecution.ts', 'assistantPlanProtection.ts', 'assistantPlanRevisionDraft.ts', 'usePlanRevisionDraft.ts', 'AssistantPlanDraftRecovery.tsx']:
        assert any(name.endswith('/' + required) for name in hashes), f'Real implementation missing: {required}'
    return {'head': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(), 'sourceSha256': hashes}


async def role_briefing_case(page, profile):
    """Actual composer, role selection and task results; only the API is synthetic."""
    await page.evaluate('''() => {
      const original = window.fetch;
      window.__roleBriefingRequests = [];
      window.fetch = async (input, init) => {
        const url = String(input);
        if (!url.endsWith('/api/nuni/assistant/ask')) return original(input, init);
        const body = JSON.parse(init.body);
        window.__roleBriefingRequests.push(body);
        const profileId = body.taskProfile;
        const work = {
          student: ['classroom', '查近期待繳', '測試 nuni 課務：待繳作業與測驗仍需在原課程確認。'],
          teacher: ['classroom', '查目前待批份數', '測試授課：首次待批 3 份、重繳待複閱 1 份。'],
          merchant: ['merchant', '查門市概況', '測試帳號有兩間門市，需要先選擇；尚未讀取任何一間門市的訂單。'],
          club: ['clubs', '查管理社團動態', '測試社團：兩則近期可見動態，動態不是未完成任務。'],
          school: ['announcements', '查公開公告', '測試校園：公開公告摘要，未讀行政核閱案件。'],
          platform: ['school-info', '查公開學校資訊', '測試校園公開聯絡資訊，未讀平台私人營運資料。'],
        }[profileId];
        return new Response(JSON.stringify({version: 2, dataRead: true, modelCalls: 0,
          roleBriefing: {version: 1, profileId, date: '2026-12-03'}, cards: [],
          answer: '已逐項核對測試資料來源，沒有新增或確認行程。',
          steps: [{name: 'get_calendar', status: 'ok', summary: '已核對測試來源'}],
          taskPlan: {version: 1, steps: [
            {id:'role-work', label:work[1], serviceId:work[0], dependsOn:[],
              status:profileId === 'merchant' ? 'blocked' : 'completed', summary:work[2]},
            {id:'schedule', label:'核對查詢日課表', serviceId:'timetable', dependsOn:[],
              status:'partial', summary:'測試課表：09:10–10:00 資訊管理；尚有一筆未定位時段，不推論整天有空。'},
            {id:'calendar', label:'核對查詢日個人行程', serviceId:'calendar', dependsOn:[],
              status:'completed', summary:'測試個人行程：18:00–19:00 專題討論。'},
          ]}}), {headers:{'Content-Type':'application/json'}});
      };
    }''')
    selector = page.get_by_label('目前處理的工作', exact=True)
    context = {'school': 'staff', 'platform': 'operator'}.get(profile, profile)
    await selector.select_option(context)
    await expect(page.get_by_label('目前要處理', exact=True)).to_have_value(profile)
    consent = page.get_by_role('checkbox', name=re.compile('同意在本次對話'))
    await expect(consent).not_to_be_checked()
    await page.get_by_role('button', name='整理今天的工作', exact=True).click()
    assert await page.evaluate('window.__roleBriefingRequests') == []
    field = page.get_by_role('textbox', name='問題', exact=True)
    await expect(field).to_have_value('整理今天的工作')
    await field.press('Enter')
    await expect(page.get_by_role('region', name='跨功能任務步驟')).to_be_visible()
    await expect(page.get_by_text('測試個人行程：18:00–19:00 專題討論。', exact=True)).to_be_visible()
    await expect(consent).not_to_be_checked()
    await expect(card_list(page)).to_have_count(0)
    requests = await page.evaluate('window.__roleBriefingRequests')
    assert len(requests) == 1 and requests[0]['taskProfile'] == profile, requests
    assert requests[0]['consent'] is False and requests[0]['history'] == [], requests
    await no_writes(page)
    await no_overflow(page)
    await capture(page, 'role-briefing-' + profile)
    return {'profile': profile, 'readOnly': True, 'modelConsent': False, 'briefingRequests': requests}


async def main(diagnose_native_smooth_scroll=False, selected_cases=None):
    report = {'scope': 'Production React UI in Chromium; fixed fake API/account/campus; no model or real backend',
              'modelLimitation': 'Fixture returns predefined revised cards; this does not test model interpretation or generation quality',
              'runKind': 'engine-diagnostic' if diagnose_native_smooth_scroll else 'product-acceptance',
              'selectedCases': selected_cases, 'build': build_evidence(), 'cases': []}
    report_path = OUT / ('native-smooth-scroll-diagnostic-results.json' if diagnose_native_smooth_scroll else 'results.json')
    if diagnose_native_smooth_scroll:
        report['diagnosticScope'] = ('Manually injected native smooth animation; preserves the strict no-scroll assertions. '
                                     'This is a browser-engine diagnostic, not one of the product acceptance cases.')
    handler = functools.partial(QuietHandler, directory=str(OUT))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f'http://127.0.0.1:{server.server_port}'
    try:
        async with async_playwright() as playwright:
            try:
                browser = await playwright.chromium.launch(executable_path=os.environ.get('ASSISTANT_QA_CHROMIUM_EXECUTABLE'))
            except Exception:
                record_failure()
                raise
            report['browser'] = {'version': browser.version, 'executableOverride': os.environ.get('ASSISTANT_QA_CHROMIUM_EXECUTABLE')}
            try:
                cases = [('native-1440', 1440, lambda p: native_case(p, 1440)),
                         ('native-320', 320, lambda p: native_case(p, 320)),
                         ('teacher-grading-390', 390, lambda p: submit_role_example(
                             p, 'teacher', '查我的待批改作業，安排明天下午一小時批改作業')),
                         ('club-preparation-1440', 1440, lambda p: submit_role_example(
                             p, 'club', '查我管理的社團動態，安排明天下午一小時社團籌備')),
                         ('role-pending-390', 390, role_context_case),
                         ('role-unknown-390', 390, lambda p: role_context_case(p, unknown=True)),
                         ('role-drafts-390', 390, role_context_drafts_case),
                         ('controlled-ask-error', 1440, lambda p: ask_error_case(p, 'error')),
                         ('controlled-empty-preview', 1440, lambda p: ask_error_case(p, 'empty')),
                         ('controlled-unknown-cancel', 1440, unknown_case),
                         ('controlled-late-school-switch', 1440, late_school_case),
                         ('controlled-double-preview', 1440, double_case),
                         ('controlled-malformed-preview', 1440, lambda p: ask_error_case(p, 'malformed'))]
                cases.extend((f'comparison-{name}', width, lambda p, value=name: comparison_case(p, value))
                             for name, width in [('cross-day-rename', 1440), ('cross-day-rename-320', 320),
                                                 ('reordered', 1440), ('added', 1440), ('removed', 1440),
                                                 ('same-name-ambiguous', 1440), ('unchanged', 1440)])
                cases.extend([
                    ('protected-single-1440', 1440, lambda p: protected_good_case(p, 'single-1440')),
                    ('protected-single-320', 320, lambda p: protected_good_case(p, 'single-320')),
                    ('revision-native-focus-policy-320', 320, revision_native_focus_policy_case),
                    ('protected-multiple-reordered', 1440, lambda p: protected_good_case(p, 'multiple-reordered')),
                    ('protected-all-320', 320, protected_all_case),
                    ('protected-partial-exact-duplicates', 1440, protected_partial_duplicate_case),
                    ('protected-unknown-cancel', 1440, protected_unknown_case),
                    ('controlled-protected-late-school', 1440, lambda p: protected_late_scope_case(p, 'school')),
                    ('controlled-protected-late-account', 1440, lambda p: protected_late_scope_case(p, 'account')),
                ])
                cases.extend((f'controlled-protected-{fault}', 1440, lambda p, value=fault: protected_bad_case(p, value))
                             for fault in ['missing', 'changed-time', 'duplicate', 'same-name-ambiguous'])
                cases.extend([
                    ('draft-happy-320', 320, draft_happy_case),
                    ('draft-changed-source', 1440, draft_changed_source_case),
                    ('draft-clear', 1440, lambda p: draft_clear_case(p, 'clear')),
                    ('draft-discard', 1440, lambda p: draft_clear_case(p, 'discard')),
                    ('draft-quota', 1440, draft_quota_case),
                    ('draft-remove-failure', 1440, draft_remove_failure_case),
                    ('draft-read-denied', 1440, draft_unreadable_case),
                    ('draft-journal-read-denied', 1440, draft_journal_unreadable_case),
                    ('draft-expired', 1440, lambda p: draft_invalid_case(p, 'expired')),
                    ('draft-corrupt', 1440, lambda p: draft_invalid_case(p, 'corrupt')),
                    ('draft-scope-isolation', 1440, draft_scope_case),
                    ('draft-pending-ask', 1440, lambda p: draft_pending_case(p, 'ask')),
                    ('draft-pending-confirm', 1440, lambda p: draft_pending_case(p, 'confirm')),
                ])
                cases.extend([
                    ('pickup-1440', 1440, lambda p: pickup_case(p, 1440)),
                    ('pickup-390', 390, lambda p: pickup_case(p, 390)),
                    ('pickup-reload-390', 390, pickup_reload_case),
                ])
                if diagnose_native_smooth_scroll:
                    cases = [('controlled-native-smooth-scroll-320', 320, controlled_native_smooth_tab_case)]
                else:
                    cases.extend((f'role-briefing-{profile}', width, lambda p, value=profile: role_briefing_case(p, value))
                                 for profile, width in [('student', 390), ('teacher', 1440), ('merchant', 320),
                                                        ('club', 390), ('school', 390), ('platform', 1440)])
                if selected_cases:
                    unknown = set(selected_cases) - {name for name, _width, _run in cases}
                    if unknown:
                        raise ValueError('Unknown --case: ' + ', '.join(sorted(unknown)))
                    cases = [case for case in cases if case[0] in selected_cases]
                for name, width, run in cases:
                    note_progress(name)
                    motion = 'no-preference' if name in ['protected-single-320', 'revision-native-focus-policy-320',
                                                       'controlled-native-smooth-scroll-320'] else 'reduce'
                    context = await browser.new_context(viewport={'width': width, 'height': 900 if width > 320 else 720},
                                                        reduced_motion=motion, locale='zh-TW', timezone_id='Asia/Taipei', service_workers='block')
                    page = await context.new_page()
                    page.set_default_timeout(10_000)
                    errors, blocked = [], []
                    # Set once this case's verdict is sealed. Later events (during context.close) stay unchecked,
                    # as before, so they must not set the run-wide failure that a later stall reads.
                    case_verdict = {'sealed': False}
                    page.on('pageerror', case_error_listener_for(errors, name, case_verdict))
                    def case_route_for(case_errors, case_blocked, case_name, verdict):
                        async def route(request_route):
                            url = request_route.request.url
                            try:
                                if urlparse(url).netloc == urlparse(base).netloc:
                                    await request_route.continue_()
                                else:
                                    case_blocked.append(url)
                                    if not verdict['sealed']:
                                        record_failure(f'blocked network request during {case_name}: {url}')
                                    await request_route.abort()
                            except Exception as route_error:
                                # Playwright would rethrow this at an unrelated later call; attribute it to its request.
                                text = f'route handler failed during {case_name} for {url}: {route_error}'
                                case_errors.append(text)
                                if not verdict['sealed']:
                                    record_failure(text)
                        return route
                    await context.route('**/*', case_route_for(errors, blocked, name, case_verdict))
                    result = {'name': name, 'viewport': width, 'motion': motion, 'status': 'failed'}
                    case_failed = False
                    try:
                        query = []
                        if name.startswith('draft-') or name == 'pickup-reload-390':
                            query.append('draft-reload=1')
                        if name.startswith('pickup-'):
                            query.append('pickup=1')
                        await page.goto(base + '/index.html' + ('?' + '&'.join(query) if query else ''), wait_until='networkidle')
                        result.update(await run(page))
                        assert not errors, errors
                        assert not blocked, blocked
                        result['status'] = 'passed'
                    except Exception:
                        case_failed = True
                        record_failure()
                        result['error'] = traceback.format_exc()
                        try:
                            if await bounded_cleanup(capture(page, name + '-failure')) is CLEANUP_UNAVAILABLE:
                                result['failureScreenshotUnavailable'] = f'no answer within {CLEANUP_SECONDS}s'
                        except Exception as screenshot_error:
                            result['failureScreenshotUnavailable'] = str(screenshot_error)
                        raise
                    finally:
                        result['pageErrors'], result['blockedNetwork'] = errors, blocked
                        late_failure = None
                        try:
                            # Bounded only after a failure, which may be propagating. A passing case
                            # reads unbounded so a browser stall there is retried, not recorded as a pass.
                            page_ledger = await (bounded_cleanup(snapshot(page)) if case_failed else snapshot(page))
                            if page_ledger is CLEANUP_UNAVAILABLE:
                                result['ledgerUnavailable'] = f'no answer within {CLEANUP_SECONDS}s'
                            else:
                                result['ledger'] = page_ledger
                        except Exception as evidence_error:
                            result['ledgerUnavailable'] = str(evidence_error)
                            late_failure = evidence_error
                        if not case_failed and late_failure is None and (errors or blocked):
                            late_failure = AssertionError(
                                f'page errors or blocked requests arrived during the final read: {errors} {blocked}')
                        if not case_failed and late_failure is not None:
                            # A passing case cannot pass without complete evidence. Record the failure now,
                            # while any exception context exists, and fail the run once the case is saved.
                            result['status'] = 'failed'
                            result['error'] = ''.join(traceback.format_exception(late_failure))
                            record_failure(result['error'])
                        case_verdict['sealed'] = True
                        report['cases'].append(result)
                        (OUT / f'{name}-ledger.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
                        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
                        await context.close()
                        if late_failure is not None and not case_failed:
                            raise late_failure
            except Exception:
                record_failure()
                raise
            finally:
                try:
                    await browser.close()
                except Exception:
                    # Record before the Playwright context exits; its shutdown can stall and would hide this.
                    record_failure()
                    raise
    except Exception:
        record_failure()
        report['failure'] = traceback.format_exc()
        raise
    finally:
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
        server.shutdown()
        server.server_close()
    print(json.dumps({'passed': len(report['cases']), 'runKind': report['runKind'], 'artifacts': str(OUT)}, ensure_ascii=False))


# Evidence reads in cleanup that can run while a failure is propagating are bounded, so a
# wedged page cannot turn that failure into a silent stall. Each except that starts such a
# cleanup calls record_failure() before the cleanup begins.
CLEANUP_SECONDS = 10
CLEANUP_UNAVAILABLE = object()


async def bounded_cleanup(awaitable):
    try:
        return await asyncio.wait_for(awaitable, CLEANUP_SECONDS)
    except asyncio.TimeoutError:
        return CLEANUP_UNAVAILABLE


STALL_EXIT_CODE = 3
STALL_POLL_SECONDS = 5
# Silence is the time since the current case started. A healthy CI run starts a case every
# second or two, so the budget only trips when a browser call stops answering. Two stalled
# attempts still fit the job's 20-minute cap.
STALL_SILENCE_SECONDS = 180
watch = {'last_progress': 0.0, 'case': 'startup', 'failed': False, 'failure': ''}


def record_failure(text=None):
    # Call from an except block before any cleanup await starts, or from an event that already fails
    # its case (a page error, a blocked request, a failing route) while that case's verdict is open.
    # If cleanup or a read then stalls,
    # the watchdog still counts the run as a failure (exit 1, never retried) and prints this.
    # A case that passed its assertions but then lost evidence passes its text explicitly.
    if not watch['failed']:
        watch['failed'] = True
        watch['failure'] = text if text is not None else traceback.format_exc()


def case_error_listener_for(case_errors, case_name, case_verdict):
    # A page error fails its case, so it is recorded as it happens while the case's verdict is open:
    # a stall after that point exits 1 rather than the retryable stall code, even before the final read.
    def on_page_error(error):
        case_errors.append(str(error))
        if not case_verdict['sealed']:
            record_failure(f'page error during {case_name}: {error}')
    return on_page_error


def note_progress(case):
    watch['last_progress'] = time.monotonic()
    watch['case'] = case


async def stall_watchdog():
    # A browser call can wait indefinitely on a stalled renderer, and until now such a
    # silent stall only ended when CI cancelled the job. Once a case has been silent for
    # the budget, print each pending task's stack so the blocked await is visible, then
    # exit with the stall code. A run that had already failed exits 1 instead, even when its
    # cleanup stalls, so a real assertion failure is never retried as a stall.
    while True:
        await asyncio.sleep(STALL_POLL_SECONDS)
        silent = time.monotonic() - watch['last_progress']
        if silent >= STALL_SILENCE_SECONDS:
            break
    print(f"Assistant QA made no progress for {int(silent)}s during case '{watch['case']}'; "
          'pending task stacks follow.', file=sys.stderr, flush=True)
    if watch['failed'] and watch['failure']:
        print('A failure was recorded before the stall; its traceback follows.', file=sys.stderr)
        print(watch['failure'], file=sys.stderr, flush=True)
    current = asyncio.current_task()
    for task in asyncio.all_tasks():
        if task is current:
            continue
        print(f'Pending task {task.get_name()}:', file=sys.stderr)
        # Task.print_stack shows only the outer coroutine; walk the await chain down to
        # the frame that is actually waiting.
        awaited = task.get_coro()
        while awaited is not None:
            frame = getattr(awaited, 'cr_frame', None)
            if frame is not None:
                print(f'  {frame.f_code.co_filename}:{frame.f_lineno} in {frame.f_code.co_name}',
                      file=sys.stderr)
            awaited = getattr(awaited, 'cr_await', None)
    sys.stderr.flush()
    os._exit(1 if watch['failed'] else STALL_EXIT_CODE)


async def run_with_watchdog(**arguments):
    note_progress('startup')
    watchdog = asyncio.create_task(stall_watchdog())
    try:
        await main(**arguments)
    finally:
        watchdog.cancel()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--diagnose-native-smooth-scroll', action='store_true',
                        help='Run only the strict external native-animation engine diagnostic, outside product acceptance')
    parser.add_argument('--case', action='append', dest='cases',
                        help='Run only this exact case name; repeat for multiple cases. Defaults to all cases.')
    arguments = parser.parse_args()
    asyncio.run(run_with_watchdog(diagnose_native_smooth_scroll=arguments.diagnose_native_smooth_scroll,
                                  selected_cases=arguments.cases))
