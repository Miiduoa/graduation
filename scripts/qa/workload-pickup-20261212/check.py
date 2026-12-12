"""Real product components, CSS, persistence and execution; synthetic API/account/schedule only."""
import asyncio
import functools
import hashlib
import json
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/workload-pickup-20261212'
EVIDENCE = ROOT / 'docs/design/evidence/figma-workload-pickup-20261212'
NAME = '資料庫・期末報告'
SCHOOL_NAME = '玩課雲・資料庫・校方期末報告'
CLOCK = """(() => { const OriginalDate = Date; const now = OriginalDate.parse('2026-12-12T10:00:00+08:00'); class FixedDate extends OriginalDate { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } } window.Date = FixedDate; })();"""

class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args): pass


def verify_sources():
    manifest = json.loads((OUT / 'source-manifest.json').read_text())
    for name, digest in manifest['files'].items():
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == digest, 'Changed source: ' + name
    return manifest


async def expand(page):
    button = page.get_by_role('button', name='安排讀書時間', exact=True)
    if await button.get_attribute('aria-expanded') != 'true':
        await button.focus()
        await page.keyboard.press('Enter')
    await expect(button).to_have_attribute('aria-expanded', 'true')


async def prepare(page, school=False):
    await expand(page)
    await page.get_by_role('checkbox', name='安排' + NAME, exact=True).check()
    if school:
        await page.get_by_role('button', name='讀取校方作業', exact=True).click()
        await page.get_by_role('checkbox', name='安排' + SCHOOL_NAME, exact=True).check()
    await page.get_by_role('button', name='預覽安排', exact=True).click()
    await expect(page.get_by_role('region', name='工作量預覽')).to_be_visible()


async def layout(page, name):
    await page.locator('main').screenshot(path=str(EVIDENCE / (name + '.png')))
    result = await page.evaluate("""() => {
      const main = document.querySelector('main');
      const nodes = [...main.querySelectorAll('button,input,select')].filter(el => el.getClientRects().length);
      return {viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        controls: nodes.map(el => ({label: el.textContent || el.getAttribute('aria-label') || el.type,
          height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width,
          targetHeight: (el.type === 'checkbox' ? el.closest('label') || el : el).getBoundingClientRect().height})),
        assets: [...main.querySelectorAll('img')].filter(el=>el.getClientRects().length).map(el=>({src:el.getAttribute('src'),
          loaded:el.complete&&el.naturalWidth>0,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height}))};
    }""")
    assert result['scrollWidth'] <= result['viewport'] + 1, (name, result)
    assert all(row['targetHeight'] >= 44 for row in result['controls']), (name, result)
    assert all(row['loaded'] and row['width'] == 24 and row['height'] == 24 for row in result['assets']), (name, result)
    return result


async def run():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    manifest = verify_sources()
    server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(OUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}'
    results, layouts, errors = [], {}, []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/tmp/nuni-chromium/chromium'),
            headless=True, args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'])
        async def context(width=390, color='light'):
            ctx = await browser.new_context(viewport={'width':width,'height':900}, color_scheme=color,
                locale='zh-TW', timezone_id='Asia/Taipei')
            await ctx.add_init_script(CLOCK)
            page = await ctx.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            return ctx, page
        ctx, page = await context()
        await page.goto(url)
        await prepare(page, school=True)
        rows = await page.evaluate("window.__workloadQA.requests.filter(x=>x.action==='workload').at(-1).body.workload.tasks")
        assert len(rows) == 2 and sum(row.get('source') == 'tronclass' for row in rows) == 1
        school = next(row for row in rows if row.get('source') == 'tronclass')
        assert 'workspaceId' not in school and school['courseId'] == 12 and school['homeworkId'] == 51
        assert '/tronclass?' in await page.get_by_role('link',name=SCHOOL_NAME,exact=True).first.get_attribute('href')
        assert not await page.evaluate('window.__workloadQA.writes.length')
        results.append('mixed_source_ids_and_links_with_no_preview_write')
        layouts['390-light-workload-preview'] = await layout(page,'390-light-workload-preview')
        for width, color in [(320,'light'),(320,'dark'),(1280,'light'),(1280,'dark')]:
            await page.set_viewport_size({'width':width,'height':900})
            await page.emulate_media(color_scheme=color)
            layouts[f'{width}-{color}-workload-preview'] = await layout(page,f'{width}-{color}-workload-preview')
        await page.set_viewport_size({'width':320,'height':900})
        await page.add_style_tag(content='html { font-size: 200% !important; }')
        layouts['320-dark-workload-200percent'] = await layout(page,'320-dark-workload-200percent')
        await page.get_by_role('button',name='修改剩餘時間',exact=True).click()
        layouts['320-dark-workload-settings-200percent'] = await layout(page,'320-dark-workload-settings-200percent')
        results.append('workload_responsive_theme_assets_and_200percent_text')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url)
        await prepare(page)
        await page.get_by_role('button',name='修改剩餘時間',exact=True).click()
        await page.get_by_role('spinbutton',name=NAME+'還需要幾分鐘',exact=True).fill('90')
        await page.wait_for_function("window.__workloadQA.readPreferences().value.estimates[JSON.stringify(['12','assignment','51'])] === 90")
        await page.reload()
        await expand(page)
        await expect(page.get_by_role('checkbox',name='安排'+NAME,exact=True)).not_to_be_checked()
        assert not await page.evaluate("window.__workloadQA.requests.some(x=>x.action==='workload')")
        await page.get_by_role('checkbox',name='安排'+NAME,exact=True).check()
        await expect(page.get_by_role('spinbutton',name=NAME+'還需要幾分鐘',exact=True)).to_have_value('90')
        results.append('saved_estimate_reload_never_restores_selection_or_dispatches')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url)
        await prepare(page)
        other = await ctx.new_page()
        await other.goto(url)
        await other.evaluate('window.__workloadQA.saveExternal()')
        await expect(page.get_by_role('button',name='確認',exact=True).first).to_be_disabled()
        await expect(page.get_by_role('button',name='依序確認 2 筆個人行程',exact=True)).to_be_disabled()
        assert not await page.evaluate('window.__workloadQA.writes.length')
        results.append('another_tab_tracking_disables_single_and_batch_before_click')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url)
        await expand(page)
        await page.get_by_role('checkbox',name='安排'+NAME,exact=True).check()
        await page.evaluate('window.__workloadQA.hold = true')
        await page.get_by_role('button',name='預覽安排',exact=True).click()
        await page.wait_for_function('window.__workloadQA.release !== null')
        await page.get_by_role('button',name='更新測試期限',exact=True).click()
        await page.evaluate('window.__workloadQA.release()')
        await expect(page.get_by_text('選取的課務已變更，請更新後重新安排。',exact=True)).to_be_visible()
        await expect(page.get_by_role('article',name='行程確認卡')).to_have_count(0)
        results.append('late_preview_rejected_after_source_change')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url)
        await expand(page)
        await page.get_by_role('checkbox',name='安排'+NAME,exact=True).check()
        await page.evaluate('window.__workloadQA.hold = true')
        await page.get_by_role('button',name='預覽安排',exact=True).click()
        await page.wait_for_function('window.__workloadQA.release !== null')
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        await page.evaluate('window.__workloadQA.release()')
        await expand(page)
        await expect(page.get_by_role('article',name='行程確認卡')).to_have_count(0)
        await expect(page.get_by_role('checkbox',name='安排'+NAME,exact=True)).not_to_be_checked()
        results.append('account_a_b_a_never_revives_old_preview')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url)
        await prepare(page)
        await page.get_by_role('button',name='依序確認 2 筆個人行程',exact=True).click()
        await expect(page.get_by_role('button',name='重新核對結果',exact=True)).to_be_visible()
        before = await page.evaluate('window.__workloadQA.writes.map(x=>x.action)')
        assert before.count('confirm') == 1 and 'reconcile' in before, before
        await page.reload()
        await expect(page.get_by_role('heading',name='接續未完成的安排',exact=True)).to_be_visible()
        await expect(page.get_by_role('button',name='重新核對結果',exact=True)).to_be_visible()
        after = await page.evaluate('window.__workloadQA.writes.map(x=>x.action)')
        assert after and all(action == 'reconcile' for action in after), after
        await expect(page.get_by_role('button',name='載入已保存設定',exact=True)).to_be_disabled()
        layouts['390-light-workload-recovery'] = await layout(page,'390-light-workload-recovery')
        results.append('unknown_batch_stops_and_reload_only_reads_original_result')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url+'?readOnly=1')
        await prepare(page)
        await expect(page.get_by_text('個人行程儲存目前未開放。',exact=True)).to_be_visible()
        assert await page.get_by_role('link',name=NAME,exact=True).count() > 0
        await expect(page.get_by_role('button',name='確認',exact=True)).to_have_count(0)
        results.append('write_disabled_still_shows_slots_and_exact_source_links')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url+'?mode=food')
        await page.get_by_role('spinbutton',name='蔬菜便當 數量',exact=True).fill('1')
        await page.get_by_label('加飯（+NT$20）',exact=True).check()
        await page.get_by_role('button',name='依課表找取餐時間',exact=True).click()
        await expect(page.get_by_role('heading',name='找取餐空檔',exact=True)).to_be_visible()
        layouts['390-light-pickup'] = await layout(page,'390-light-pickup')
        for width,color in [(320,'light'),(320,'dark'),(1280,'light')]:
            await page.set_viewport_size({'width':width,'height':900}); await page.emulate_media(color_scheme=color)
            layouts[f'{width}-{color}-pickup'] = await layout(page,f'{width}-{color}-pickup')
        await page.set_viewport_size({'width':320,'height':900})
        await page.emulate_media(color_scheme='dark')
        enlarged = await page.add_style_tag(content='html { font-size: 200% !important; }')
        layouts['320-dark-pickup-200percent'] = await layout(page,'320-dark-pickup-200percent')
        await enlarged.evaluate('(element) => element.remove()')
        await page.set_viewport_size({'width':390,'height':900})
        await page.emulate_media(color_scheme='light')
        await page.get_by_role('button',name='30 分鐘',exact=True).click()
        await expect(page.get_by_role('button',name='改成 2026-12-12 12:10 取餐，預留 30 分鐘',exact=True)).to_be_visible()
        await page.get_by_label('日期',exact=True).fill('2026-12-13')
        await expect(page.get_by_role('button',name='改成 2026-12-13 08:00 取餐，預留 30 分鐘',exact=True)).to_be_visible()
        await page.get_by_label('日期',exact=True).fill('2026-12-12')
        await page.get_by_role('button',name='15 分鐘',exact=True).click()
        await page.get_by_role('button',name='重新讀取課表與行程',exact=True).click()
        assert await page.evaluate('window.__workloadQA.foodRefreshes') == 1
        assert not await page.evaluate('window.__workloadQA.foodCalls.length')
        await page.get_by_role('button',name='改成 2026-12-12 12:10 取餐，預留 15 分鐘',exact=True).focus()
        assert await page.evaluate("parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2")
        await page.keyboard.press('Enter')
        await expect(page.get_by_label('預計取餐時間（台灣時間）',exact=True)).to_have_value('2026-12-12T12:10')
        assert not await page.evaluate('window.__workloadQA.foodCalls.length')
        results.append('pickup_date_duration_refresh_and_keyboard_choice_only_fill_field')
        await page.get_by_role('button',name='計算金額與確認庫存',exact=True).click()
        await expect(page.get_by_role('region',name='送出前確認')).to_be_visible()
        calls = await page.evaluate('window.__workloadQA.foodCalls')
        assert len(calls)==1 and calls[0]['action']=='quote' and calls[0]['input']['requestedPickupAt']=='2026-12-12T04:10:00.000Z'
        results.append('pickup_still_requires_official_quote_and_no_automatic_order')
        await page.get_by_role('button',name='新增取餐衝突行程',exact=True).click()
        await page.get_by_role('button',name='依課表找取餐時間',exact=True).click()
        await expect(page.get_by_role('heading',name='重新確認取餐時間',exact=True)).to_be_visible()
        layouts['390-light-pickup-conflict'] = await layout(page,'390-light-pickup-conflict')
        await page.get_by_role('button',name='重新讀取課表與行程',exact=True).click()
        await expect(page.get_by_role('button',name='改成 2026-12-12 13:40 取餐，預留 15 分鐘',exact=True)).to_be_visible()
        await page.get_by_role('button',name='改成 2026-12-12 13:40 取餐，預留 15 分鐘',exact=True).click()
        await expect(page.get_by_label('預計取餐時間（台灣時間）',exact=True)).to_have_value('2026-12-12T13:40')
        await expect(page.get_by_role('region',name='送出前確認')).to_have_count(0)
        assert len(await page.evaluate('window.__workloadQA.foodCalls')) == 1
        results.append('live_schedule_conflict_reselect_clears_old_quote')
        await page.get_by_role('button',name='依課表找取餐時間',exact=True).click()
        await page.get_by_role('button',name='返回',exact=True).click()
        await expect(page.get_by_role('heading',name='店家列表',exact=True)).to_be_visible()
        results.append('pickup_return_uses_restaurant_list_callback')
        await ctx.close()

        ctx, page = await context()
        await page.goto(url+'?mode=timetable')
        await expect(page.get_by_role('article',name='資料庫管理',exact=True)).to_be_visible()
        await expect(page.get_by_text('部分排課時間尚未確認',exact=True)).to_be_visible()
        assert '/classroom/school/12?campus=pu' == await page.get_by_role('link',name='開啟校方課程：資料庫管理',exact=True).get_attribute('href')
        assert not await page.evaluate("window.__workloadQA.schoolReads.some(x => x.action === 'sync')")
        await page.get_by_role('combobox',name='校方課表學期',exact=True).select_option('"115-1"')
        await expect(page.get_by_role('article',name='程式設計',exact=True)).to_have_count(0)
        layouts['390-light-school-timetable'] = await layout(page,'390-light-school-timetable')
        for width,color in [(320,'light'),(320,'dark'),(1280,'light')]:
            await page.set_viewport_size({'width':width,'height':900}); await page.emulate_media(color_scheme=color)
            layouts[f'{width}-{color}-school-timetable'] = await layout(page,f'{width}-{color}-school-timetable')
        await page.set_viewport_size({'width':320,'height':900}); await page.emulate_media(color_scheme='dark')
        enlarged = await page.add_style_tag(content='html { font-size: 200% !important; }')
        layouts['320-dark-school-timetable-200percent'] = await layout(page,'320-dark-school-timetable-200percent')
        await enlarged.evaluate('(element) => element.remove()')
        results.append('school_timetable_exact_course_scope_semester_unknown_time_and_responsive_assets')
        await page.evaluate('window.__workloadQA.timetableError = true')
        await page.get_by_role('button',name='重新讀取課表',exact=True).click()
        await expect(page.get_by_role('article')).to_have_count(0)
        await expect(page.get_by_text('暫時無法完成，請稍後再試。',exact=True)).to_be_visible()
        await page.evaluate('window.__workloadQA.timetableError = false')
        await page.get_by_role('button',name='重新讀取課表',exact=True).click()
        await expect(page.get_by_role('article',name='資料庫管理',exact=True)).to_be_visible()
        results.append('school_timetable_source_error_clears_rows_and_retry_rechecks_binding')
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        await expect(page.get_by_text('本次校方課表沒有課程。',exact=True)).to_be_visible()
        await expect(page.get_by_role('article')).to_have_count(0)
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        await expect(page.get_by_role('article',name='資料庫管理',exact=True)).to_be_visible()
        await expect(page.get_by_role('combobox',name='校方課表學期',exact=True)).to_have_value('all')
        await page.get_by_role('link',name='分享課表',exact=True).click()
        assert page.url.endswith('#timetable-share')
        results.append('school_timetable_account_switch_resets_filter_and_share_reaches_existing_workspace')
        await ctx.close()
        await browser.close()
    server.shutdown()
    assert not errors, errors
    verify_sources()
    report = {'date':'2026-12-12','sourceDigest':manifest['sourceDigest'],'checks':results,'layouts':layouts,'pageErrors':errors,
      'boundary':'Actual product components, CSS, parsing, preferences and journals; synthetic account/source/transport. No production mutation.'}
    (EVIDENCE/'browser-check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    (EVIDENCE/'source-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'checks':len(results),'screenshots':len(layouts),'pageErrors':len(errors)},ensure_ascii=False))

if __name__ == '__main__': asyncio.run(run())
