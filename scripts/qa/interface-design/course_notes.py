"""Render LA713D–LA721D with the real editor, stylesheet, storage and keyboard events."""
import asyncio
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from playwright.async_api import async_playwright, expect
from settle import settle_entrance_motion


OUTPUT = Path(__file__).resolve().parents[3] / 'artifacts' / 'interface-design'
ORIGIN = 'https://course-notes.test'
ROUTE = '/course/interface-notes/notes'
HEADINGS = {
    'LA713D': '資料庫筆記', 'LA714D': '新增課程筆記', 'LA715D': '編輯課程筆記',
    'LA716D': '依標籤查看', 'LA717D': '刪除這則筆記', 'LA718D': '分享課程筆記',
    'LA719D': '尚未有課程筆記', 'LA720D': '筆記尚未儲存', 'LA721D': '保留筆記草稿',
}
SCENARIOS = [('desktop-light', 1440, 1000, 'light'), ('compact-dark', 320, 740, 'dark')]
FIRST = '第三正規化需排除傳遞相依。 #資料庫 #期末複習'
SECOND = '交易隔離層級與並行控制。 #交易'
EDIT = FIRST + ' 再確認候選鍵。'
DRAFT = '尚未儲存的查詢索引。 #索引'

# Keep real localStorage unless a test deliberately makes one course key unwritable.
# The Web Share chooser itself belongs to the OS. Record its exact payload and
# simulate a chooser cancellation without opening a target or sending data.
BROWSER_BOUNDARIES = """
(() => {
  const state = { failKey: null, writeFailures: 0, shareCalls: [], clipboardCalls: [] };
  window.__noteBrowser = state;
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (this === window.localStorage && key === state.failKey) {
      state.writeFailures++;
      throw new DOMException('Injected quota failure', 'QuotaExceededError');
    }
    return setItem.call(this, key, value);
  };
  Object.defineProperty(navigator, 'share', { configurable: true, value: async payload => {
    state.shareCalls.push({ title: payload.title || '', text: payload.text || '' });
    throw new DOMException('User cancelled', 'AbortError');
  }});
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async text => { state.clipboardCalls.push(text); },
  }});
})();
"""


async def keyboard_activate(page, target):
    await target.focus()
    await expect(target).to_be_focused()
    await page.keyboard.press('Tab')
    await expect(target).not_to_be_focused()
    await page.keyboard.press('Shift+Tab')
    await expect(target).to_be_focused()
    await page.keyboard.press('Enter')


async def run(browser, config, result):
    name, width, height, theme = config
    context = await browser.new_context(viewport={'width': width, 'height': height},
                                        color_scheme=theme, reduced_motion='reduce',
                                        locale='zh-TW', timezone_id='Asia/Taipei',
                                        service_workers='block')
    await context.add_init_script(BROWSER_BOUNDARIES)
    page = await context.new_page()
    errors = []
    unexpected = []
    page.on('pageerror', lambda error: errors.append(str(error)))

    async def only_fixture(route):
        url = urlsplit(route.request.url)
        requested = url.path.lstrip('/')
        if url.scheme == 'https' and url.netloc == 'course-notes.test' and route.request.method == 'GET':
            if url.path == '/favicon.ico':
                await route.fulfill(status=204)
                return
            if url.path in ('/', ROUTE):
                requested = 'index.html'
            if requested in ('index.html', 'fixture.js', 'fixture.css') or requested.startswith(('icons/', 'design/')):
                source = (OUTPUT / requested).resolve()
                if source.is_relative_to(OUTPUT.resolve()) and source.is_file():
                    await route.fulfill(path=source, content_type=mimetypes.guess_type(source)[0] or 'application/octet-stream')
                    return
        unexpected.append(route.request.method + ' ' + route.request.url)
        await route.abort()

    await context.route('**/*', only_fixture)
    root = page.get_by_role('region', name='課程筆記驗收', exact=True)
    button = lambda text: root.get_by_role('button', name=text, exact=True)
    body = root.get_by_role('textbox', name=re.compile('筆記內容'))

    async def render_again():
        await page.goto(ORIGIN + ROUTE + '?' + urlencode({'theme': theme, 'motion': 'reduce', 'role': 'student'}))
        await expect(root).to_be_visible()
        await expect(page.locator('html')).to_have_attribute('data-theme', theme)

    async def capture(code):
        await expect(root.get_by_role('heading', name=HEADINGS[code], exact=True)).to_be_visible()
        await settle_entrance_motion(page)
        bounds = await root.evaluate("""root => {
            const doc=document.documentElement, rect=root.getBoundingClientRect();
            const canvas=document.createElement('canvas');
            canvas.width=canvas.height=1;
            const ctx=canvas.getContext('2d');
            const luminance=color => {
              ctx.fillStyle=color; ctx.fillRect(0,0,1,1);
              const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).map(value=>{
                const x=value/255; return x<=0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4;
              });
              return 0.2126*r + 0.7152*g + 0.0722*b;
            };
            const ink=luminance(getComputedStyle(root.querySelector('h1,h2,h3,[role=heading]')).color);
            const paper=luminance(getComputedStyle(document.body).backgroundColor);
            return { viewport: innerWidth, document: doc.scrollWidth, left:rect.left, right:rect.right,
                     theme:getComputedStyle(doc).colorScheme, ink, paper,
                     contrast:(Math.max(ink,paper)+0.05)/(Math.min(ink,paper)+0.05),
                     textareas: [...root.querySelectorAll('textarea')].map(x=>x.getBoundingClientRect().right) };
        }""")
        assert bounds['viewport'] == width and bounds['document'] <= width + 1, (code, bounds)
        assert bounds['left'] >= -1 and bounds['right'] <= width + 1, (code, bounds)
        assert all(right <= width + 1 for right in bounds['textareas']), (code, bounds)
        assert bounds['theme'] == theme and bounds['contrast'] >= 4.5, (code, bounds)
        assert (bounds['paper'] < bounds['ink']) == (theme == 'dark'), (code, bounds)
        filename = f'course-notes-{name}-{code}.png'
        await page.screenshot(path=OUTPUT / filename, animations='disabled')
        result['frames'][code] = {'screenshot': filename, 'bounds': bounds}

    try:
        await render_again()
        first_button = button('新增第一則筆記')
        await expect(first_button).to_be_visible()
        await capture('LA719D')
        await keyboard_activate(page, first_button)
        await body.fill(FIRST)
        await capture('LA714D')
        await keyboard_activate(page, button('儲存筆記'))
        first = root.get_by_role('button', name=re.compile('第三正規化'))
        await expect(first).to_be_visible()
        await button('新增筆記').click()
        await body.fill(SECOND)
        await button('儲存筆記').click()
        second = root.get_by_role('button', name=re.compile('交易隔離層級'))
        await expect(second).to_be_visible()
        await render_again()
        await expect(first).to_be_visible()
        await expect(second).to_be_visible()
        await capture('LA713D')

        await keyboard_activate(page, button('標籤篩選'))
        tag = root.get_by_role('button', name=re.compile('^#?資料庫$'))
        await tag.click()
        await expect(first).to_be_visible()
        await expect(second).to_have_count(0)
        await capture('LA716D')
        await button('完成').click()

        await first.click()
        await expect(body).to_have_value(FIRST)
        await body.fill(EDIT)
        await capture('LA715D')
        await button('取消').click()
        await expect(root.get_by_text(EDIT, exact=True)).to_be_visible()
        await capture('LA721D')
        await keyboard_activate(page, button('繼續編輯'))
        await expect(body).to_have_value(EDIT)
        await button('儲存修改').click()
        await first.click()
        await expect(body).to_have_value(EDIT)
        await body.fill('即將放棄的修改')
        await button('取消').click()
        await keyboard_activate(page, button('放棄修改'))
        await first.click()
        await expect(body).to_have_value(EDIT)
        await button('刪除筆記').click()
        await expect(button('保留')).to_be_visible()
        await capture('LA717D')
        await button('保留').click()

        # Returning from deletion keeps the note. Re-enter the list through the UI.
        await expect(body).to_have_value(EDIT)
        await button('取消').click()
        await button('匯出筆記').click()
        chooser = button('開啟分享選單')
        await expect(chooser).to_be_visible()
        await capture('LA718D')
        await chooser.click()
        await page.wait_for_function('window.__noteBrowser.shareCalls.length === 1')
        payload = await page.evaluate('window.__noteBrowser.shareCalls[0]')
        assert '資料庫' in payload['title'] + payload['text'] and EDIT in payload['text'] and SECOND in payload['text'], payload
        assert await page.evaluate('window.__noteBrowser.clipboardCalls.length') == 0
        await expect(root.get_by_text('已複製分享內容。', exact=True)).to_have_count(0)
        await expect(root.get_by_text(re.compile('無法開啟分享'))).to_have_count(0)
        await expect(button('返回筆記')).to_be_visible()
        await button('返回筆記').click()
        await expect(first).to_be_visible()

        # Find the exact key used by the product and fail only writes to it.
        await page.evaluate("""marker => {
          const keys=Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(marker));
          if(keys.length !== 1) throw new Error('Expected exactly one persisted course note collection');
          window.__noteBrowser.failKey=keys[0];
        }""", EDIT)
        await button('新增筆記').click()
        await body.fill(DRAFT)
        await button('儲存筆記').click()
        await expect(button('重新儲存')).to_be_visible()
        await expect(body).to_have_value(DRAFT)
        await expect(button('分享文字備份')).to_be_visible()
        await capture('LA720D')
        assert await page.evaluate('window.__noteBrowser.writeFailures') > 0
        assert await page.evaluate("marker => !(localStorage.getItem(window.__noteBrowser.failKey) || '').includes(marker)", DRAFT)
        await button('分享文字備份').click()
        await expect(root.get_by_role('textbox', name='分享內容')).to_have_value(DRAFT)
        await button('開啟分享選單').click()
        await page.wait_for_function('window.__noteBrowser.shareCalls.length === 2')
        assert await page.evaluate('window.__noteBrowser.shareCalls[1].text') == DRAFT
        assert await page.evaluate('window.__noteBrowser.clipboardCalls.length') == 0
        await button('返回筆記').click()
        await expect(body).to_have_value(DRAFT)
        draft_note = root.get_by_role('button', name=re.compile('尚未儲存的查詢索引'))
        # Reloading after a failed write must restore the unsaved text in the editor, not drop it.
        await render_again()
        await expect(body).to_have_value(DRAFT)
        await expect(draft_note).to_have_count(0)
        await page.evaluate("""marker => {
          const keys=Object.keys(localStorage).filter(k => (localStorage.getItem(k) || '').includes(marker));
          if(keys.length !== 1) throw new Error('Expected exactly one persisted course note collection');
          window.__noteBrowser.failKey=keys[0];
        }""", EDIT)
        await button('儲存筆記').click()
        await expect(button('重新儲存')).to_be_visible()
        await expect(body).to_have_value(DRAFT)
        await page.evaluate('window.__noteBrowser.failKey = null')
        await keyboard_activate(page, button('重新儲存'))
        # The list recovers only once the retried write has finished; reloading earlier
        # cancels it and correctly reopens the retained draft instead.
        await expect(root.get_by_text('筆記已儲存。', exact=True)).to_be_visible()
        await expect(draft_note).to_have_count(1)
        assert await page.evaluate("marker => (localStorage.getItem(Object.keys(localStorage).find(k => (localStorage.getItem(k) || '').includes(marker))) || '').includes('尚未儲存的查詢索引')", EDIT)
        await render_again()
        await expect(draft_note).to_have_count(1)
        await expect(first).to_have_count(1)
        await expect(second).to_have_count(1)
        await draft_note.click()
        await button('刪除筆記').click()
        await button('刪除筆記').click()
        # Remounting while the delete is still writing cancels it; wait for the confirmation first.
        await expect(root.get_by_text('筆記已刪除。', exact=True)).to_be_visible()
        await render_again()
        await expect(draft_note).to_have_count(0)
        await expect(first).to_have_count(1)
        ledger = await page.evaluate('window.__interfaceQA.snapshot()')
        assert not ledger['requests'] and not ledger['logouts'], ledger
        assert set(result['frames']) == set(HEADINGS)
        assert not errors and not unexpected, {'errors': errors, 'unexpectedRequests': unexpected}
        result['status'] = 'passed'
    except Exception as error:
        result['status'] = 'failed'
        result['error'] = str(error)
        await page.screenshot(path=OUTPUT / f'course-notes-{name}-failure.png', animations='disabled')
    finally:
        result.update(pageErrors=errors, unexpectedRequests=unexpected)
        await context.close()


async def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((OUTPUT / 'source-sha256.json').read_text())
    required = {'apps/web/src/features/nuni/CourseNotes.tsx', 'apps/web/src/features/nuni/CourseNotes.module.css',
                'apps/web/src/lib/courseNotes.ts', 'packages/shared/src/courseNotes.ts',
                'scripts/qa/interface-design/course_notes.py'}
    assert required <= {row['path'] for row in manifest['files']}, 'Missing production note source or browser check in build manifest'
    result = {'gitHead': manifest['gitHead'], 'scenarios': [{'name': name, 'status': 'pending', 'frames': {}} for name, *_ in SCENARIOS]}
    try:
        async with async_playwright() as driver:
            browser = await driver.chromium.launch()
            result['chromium'] = browser.version
            try:
                for config, row in zip(SCENARIOS, result['scenarios']):
                    await run(browser, config, row)
            finally:
                await browser.close()
    except Exception as error:
        result['runnerError'] = str(error)
        for row in result['scenarios']:
            if row['status'] == 'pending':
                row['status'] = 'blocked'
        raise
    finally:
        (OUTPUT / 'course-notes-checks.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
    assert all(row['status'] == 'passed' for row in result['scenarios']), result


if __name__ == '__main__':
    asyncio.run(main())
