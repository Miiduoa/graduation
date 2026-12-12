"""Real food components with explicitly synthetic scope/data/client boundaries."""
import asyncio
import functools
import http.server
import json
import os
import re
import shutil
import threading
from pathlib import Path

from playwright.async_api import async_playwright, expect

OUTPUT = Path(__file__).resolve().parents[3] / 'artifacts' / 'food-pickup-schedule'
PICKUP_LABEL = '預計取餐時間（台灣時間）'
CHECKBOX = '我已確認餐點、取餐時間與應付金額'


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


async def snapshot(page):
    return await page.evaluate('window.__foodPickupQA.snapshot()')


def requests(value, action):
    return [row for row in value['calls'] if row['action'] == action]


async def geometry(page):
    return await page.evaluate('''() => {
      const visible=node=>{const r=node.getBoundingClientRect();return r.width>0&&r.height>0;};
      const buttons=[...document.querySelectorAll('button')].filter(visible).map(node=>{
        const r=node.getBoundingClientRect();
        return {label:node.getAttribute('aria-label')||node.textContent.trim(),width:r.width,height:r.height};
      });
      const overflow=[...document.querySelectorAll('main,section,article,aside,button,input,select,li')]
        .filter(visible).map(node=>({tag:node.tagName,text:node.textContent.trim().slice(0,60),
          left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right}))
        .filter(row=>row.left < -1 || row.right > innerWidth+1);
      const active=document.activeElement, style=getComputedStyle(active);
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,buttons,overflow,
        smallButtons:buttons.filter(row=>row.width < 44 || row.height < 44),
        focus:{label:active.getAttribute('aria-label')||active.textContent.trim(),
          visible:active.matches(':focus-visible'),outlineStyle:style.outlineStyle,
          outlineWidth:style.outlineWidth,outlineColor:style.outlineColor}};
    }''')


def verify_geometry(value):
    assert value['documentWidth'] <= value['viewport'], value
    assert not value['overflow'], value['overflow']
    assert not value['smallButtons'], value['smallButtons']


def slot(page, time):
    return page.get_by_role('button', name=f'改成 2026-11-30 {time} 取餐，預留 15 分鐘', exact=True)


async def tab_to(page, target):
    # Chromium may expose several native date segments in the tab sequence.
    for _ in range(8):
        await page.keyboard.press('Tab')
        if await target.evaluate('(node) => document.activeElement === node'):
            return
    await expect(target).to_be_focused()


async def capture(page, result, phase):
    measured = await geometry(page)
    result['geometry'].append({'phase': phase, **measured})
    await page.screenshot(path=str(OUTPUT / f"{result['scenario']}-{phase}.png"), full_page=True)
    verify_geometry(measured)


async def prepare(browser, port, width, theme):
    context = await browser.new_context(viewport={'width': width, 'height': 900},
                                        timezone_id='Asia/Taipei', color_scheme=theme)
    page = await context.new_page()
    errors, external, failures = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('requestfailed', lambda request: failures.append(request.url))
    page.on('request', lambda request: external.append(request.url)
            if not request.url.startswith(f'http://127.0.0.1:{port}/') else None)
    await page.goto(f'http://127.0.0.1:{port}/?theme={theme}', wait_until='networkidle')
    await expect(page.get_by_role('button', name='增加蔬菜便當', exact=True)).to_be_enabled()
    return context, page, errors, external, failures


async def order_scenario(browser, port, width, theme):
    label = f'{width}-{theme}-confirm'
    context, page, errors, external, failures = await prepare(browser, port, width, theme)
    result = {'scenario': label, 'fixture': True, 'geometry': [], 'errors': errors,
              'externalRequests': external, 'failedRequests': failures}
    try:
        initial = await snapshot(page)
        assert initial['dataReads'] == 0 and not initial['writes'], initial
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_have_value('')
        await page.get_by_role('button', name='增加蔬菜便當', exact=True).click()
        await page.get_by_role('radio', name=re.compile('加飯')).check()
        quote = page.get_by_role('button', name='計算金額與確認庫存', exact=True)
        await quote.click()
        await expect(page.get_by_role('alert')).to_contain_text('請選擇尚未過去的取餐時間。')
        assert not requests(await snapshot(page), 'createQuote')

        # Open the full picker and traverse the date, durations and first suggestion.
        expand = page.get_by_role('button', name='依課表找取餐時間', exact=True)
        await expand.focus()
        await page.keyboard.press('Enter')
        await expect(slot(page, '11:10')).to_be_visible()
        await expect(quote).to_have_count(0)
        date = page.get_by_label('日期', exact=True)
        await tab_to(page, date)
        await expect(date).to_have_value('2026-11-30')
        durations = page.get_by_role('group', name='預留取餐時間', exact=True)
        first_duration = durations.get_by_role('button', name='15 分鐘', exact=True)
        await tab_to(page, first_duration)
        await expect(first_duration).to_have_attribute('aria-pressed', 'true')
        for minutes in (30, 45):
            await page.keyboard.press('Tab')
            await expect(durations.get_by_role('button', name=f'{minutes} 分鐘', exact=True)).to_be_focused()
        await page.keyboard.press('Tab')
        await expect(slot(page, '11:10')).to_be_focused()
        focus = await geometry(page)
        assert focus['focus']['visible'], focus['focus']
        assert focus['focus']['outlineStyle'] != 'none' and focus['focus']['outlineWidth'] != '0px', focus['focus']
        await capture(page, result, 'keyboard-slot')
        await page.keyboard.press('Enter')
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_have_value('2026-11-30T11:10')
        await expect(slot(page, '11:10')).to_have_count(0)
        selected = await snapshot(page)
        assert selected['dataReads'] > 0 and not requests(selected, 'createQuote') and not selected['writes'], selected

        await quote.click()
        confirmation = page.get_by_role('region', name='送出前確認', exact=True)
        await expect(confirmation).to_be_visible()
        await expect(page.get_by_role('checkbox', name=CHECKBOX, exact=True)).to_be_enabled()
        await expect(page.get_by_role('button', name='確認送出訂單', exact=True)).to_be_disabled()
        first = await snapshot(page)
        assert len(requests(first, 'createQuote')) == 1 and not requests(first, 'createOrder'), first
        assert requests(first, 'createQuote')[0]['input']['requestedPickupAt'] == '2026-11-30T03:10:00.000Z', first
        await page.get_by_role('checkbox', name=CHECKBOX, exact=True).check()
        await expect(page.get_by_role('button', name='確認送出訂單', exact=True)).to_be_enabled()
        await capture(page, result, 'first-quote')

        # Choosing another schedule candidate invalidates both the old quote and
        # the user's prior checkbox confirmation. It does not issue a new quote.
        # Existing menu refresh remounts the cart after each successful quote.
        await expand.click()
        await expect(slot(page, '11:10')).to_have_attribute('aria-pressed', 'true')
        await slot(page, '13:10').focus()
        await page.keyboard.press('Enter')
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_have_value('2026-11-30T13:10')
        await expect(confirmation).to_have_count(0)
        changed = await snapshot(page)
        assert len(requests(changed, 'createQuote')) == 1 and not requests(changed, 'createOrder'), changed
        assert changed['cache']['food:cart:qa-food-tenant:store-1:quote'] is None, changed
        await capture(page, result, 'changed-slot')
        await quote.click()
        await expect(confirmation).to_be_visible()
        checkbox = page.get_by_role('checkbox', name=CHECKBOX, exact=True)
        await expect(checkbox).to_be_enabled()
        await expect(checkbox).not_to_be_checked()
        await expect(page.get_by_role('button', name='確認送出訂單', exact=True)).to_be_disabled()
        second = await snapshot(page)
        assert len(requests(second, 'createQuote')) == 2 and not requests(second, 'createOrder'), second
        assert requests(second, 'createQuote')[1]['input']['requestedPickupAt'] == '2026-11-30T05:10:00.000Z', second

        await checkbox.focus()
        await page.keyboard.press('Space')
        confirm = page.get_by_role('button', name='確認送出訂單', exact=True)
        await confirm.focus()
        await page.keyboard.press('Enter')
        await page.wait_for_function('window.__foodPickupQA.snapshot().orderPending')
        await expect(confirm).to_be_disabled()
        await expect(expand).to_be_disabled()
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_be_disabled()
        await expect(slot(page, '11:10')).to_have_count(0)
        await page.keyboard.press('Enter')
        pending = await snapshot(page)
        assert len(requests(pending, 'createOrder')) == 1 and len(pending['writes']) == 0, pending
        assert len(pending['pendingKeys']) > 0, pending
        result['pending'] = pending
        await capture(page, result, 'pending-order')
        await page.evaluate('window.__foodPickupQA.releaseOrder()')
        await expect(page.get_by_role('region', name='合成訂單結果')).to_be_visible()
        final = await snapshot(page)
        assert len(requests(final, 'createOrder')) == len(final['writes']) == len(final['completed']) == 1, final
        assert final['writes'][0]['quoteId'] == 'qa-quote-2', final
        assert final['writes'][0]['requestedPickupAt'] == '2026-11-30T05:10:00.000Z', final
        assert not final['violations'] and not final['pendingKeys'], final
        result['final'] = final
        await capture(page, result, 'completed')
        assert not errors and not external and not failures, result
        result['status'] = 'passed'
    except Exception as error:
        result.update(status='failed', error=str(error), snapshot=await snapshot(page))
        await page.screenshot(path=str(OUTPUT / f'{label}-failed.png'), full_page=True)
    finally:
        await context.close()
    return result


async def data_scenario(browser, port):
    label = '320-dark-scope-and-data'
    context, page, errors, external, failures = await prepare(browser, port, 320, 'dark')
    result = {'scenario': label, 'fixture': True, 'geometry': [], 'states': [],
              'errors': errors, 'externalRequests': external, 'failedRequests': failures}
    try:
        await page.get_by_role('button', name='依課表找取餐時間', exact=True).click()
        await expect(slot(page, '11:10')).to_be_visible()
        for mode, message in [
            ('wrong-account', '尚未確認這個帳號與校園的課表。'),
            ('wrong-school', '尚未確認這個帳號與校園的課表。'),
            ('unconfirmed', '尚未確認這個帳號與校園的課表。'),
            ('loading', '正在核對課表與個人行程…'),
            ('missing', '尚未有可核對的本學期課表。'),
            ('incomplete', '課表或個人行程的時間尚未完整，請先至課表與行事曆補齊。'),
            ('error', '課表或個人行程暫時讀不到。'),
        ]:
            await page.evaluate('(mode)=>window.__foodPickupQA.setDataMode(mode)', mode)
            await expect(page.get_by_text(message, exact=True)).to_be_visible()
            await expect(page.get_by_role('button', name=re.compile('^改成 '))).to_have_count(0)
            value = await snapshot(page)
            assert not requests(value, 'createQuote') and not requests(value, 'createOrder') and not value['writes'], value
            result['states'].append({'mode': mode, 'snapshot': value})
            await capture(page, result, mode)
        await page.get_by_role('button', name='重新讀取課表與行程', exact=True).click()
        await expect(slot(page, '11:10')).to_be_visible()
        assert (await snapshot(page))['retryCount'] == 1
        await slot(page, '11:10').click()
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_have_value('2026-11-30T11:10')
        await page.evaluate("window.__foodPickupQA.setDataMode('overlap')")
        await page.get_by_role('button', name='依課表找取餐時間', exact=True).click()
        await expect(page.get_by_role('heading', name='重新確認取餐時間', exact=True)).to_be_visible()
        await expect(page.get_by_text('所選時間與課表、行程或前後預留時間重疊。請重新選擇。', exact=True)).to_be_visible()
        await expect(slot(page, '11:10')).to_have_count(0)
        assert (await snapshot(page))['cache']['food:cart:qa-food-tenant:store-1:time'] == '2026-11-30T11:10'
        await capture(page, result, 'fresh-overlap')
        back = page.get_by_role('button', name='返回', exact=True)
        await back.click()
        await expect(slot(page, '11:10')).to_have_count(0)
        await expect(slot(page, '13:10')).to_be_visible()
        await back.click()
        await expect(page.get_by_role('heading', name='店家列表', exact=True)).to_be_visible()
        await page.get_by_role('button', name='重新開啟菜單', exact=True).click()
        await expect(page.get_by_label(PICKUP_LABEL, exact=True)).to_have_value('2026-11-30T11:10')
        final = await snapshot(page)
        assert not requests(final, 'createQuote') and not requests(final, 'createOrder') and not final['writes'], final
        assert not final['violations'] and not errors and not external and not failures, result
        result.update(status='passed', final=final)
    except Exception as error:
        result.update(status='failed', error=str(error), snapshot=await snapshot(page))
        await page.screenshot(path=str(OUTPUT / f'{label}-failed.png'), full_page=True)
    finally:
        await context.close()
    return result


async def main():
    if not (OUTPUT / 'index.html').exists():
        raise SystemExit('Run node scripts/qa/food-pickup-schedule/build.mjs first.')
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0),
        functools.partial(QuietHandler, directory=str(OUTPUT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    results = []
    try:
        async with async_playwright() as playwright:
            installed = playwright.chromium.executable_path
            browser = await playwright.chromium.launch(headless=True,
                executable_path=os.environ.get('QA_CHROMIUM_EXECUTABLE') or
                    (installed if Path(installed).is_file() else shutil.which('chromium')))
            for width, theme in [(320, 'light'), (320, 'dark'), (1280, 'light'), (1280, 'dark')]:
                results.append(await order_scenario(browser, server.server_address[1], width, theme))
            results.append(await data_scenario(browser, server.server_address[1]))
            await browser.close()
    except Exception as error:
        results.append({'scenario': 'browser-runtime', 'status': 'blocked', 'fixture': True, 'error': str(error)})
    finally:
        server.shutdown()
        server.server_close()
        (OUTPUT / 'browser-check.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(json.dumps([{'scenario': row['scenario'], 'status': row['status'],
        **({'error': row['error']} if 'error' in row else {})} for row in results], ensure_ascii=False, indent=2))
    if not results or any(row['status'] != 'passed' for row in results):
        raise SystemExit(1)


asyncio.run(main())
