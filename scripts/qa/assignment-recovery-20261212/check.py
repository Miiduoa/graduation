"""Real AssignmentCard/CourseAssignments and journal/recovery logic; synthetic service boundaries."""
import asyncio
import functools
import hashlib
import json
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/assignment-recovery-20261212'
EVIDENCE = ROOT / 'docs/design/evidence/figma-assignment-recovery-20261212'
BODY = '合成學生提供的原始作業文字'
CLOCK = """(() => { const OriginalDate=Date; const now=OriginalDate.parse('2026-12-12T10:02:00+08:00'); class FixedDate extends OriginalDate { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} } window.Date=FixedDate; })();"""

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_args): pass
    def do_GET(self):
        if not (Path(self.directory) / urlparse(self.path).path.lstrip('/')).is_file(): self.path = '/index.html'
        super().do_GET()

def verify_sources():
    data = json.loads((OUT/'source-manifest.json').read_text())
    for name,digest in data['files'].items():
        assert hashlib.sha256((ROOT/name).read_bytes()).hexdigest() == digest, 'Changed source: '+name
    return data

async def target(page):
    row=page.get_by_role('article',name='作業三',exact=True)
    await expect(row).to_be_visible()
    return row

async def open_recovery(page):
    row=await target(page)
    await row.get_by_role('button',name='核對原操作',exact=True).click()
    return row

async def screenshot(page,name):
    await page.locator('main').screenshot(path=str(EVIDENCE/(name+'.png')))
    result=await page.evaluate("""() => ({viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
      recoveryControls:[...document.querySelectorAll('[aria-label="待核對的原操作"] button,[aria-label="核對原繳交操作"] button')].filter(el=>el.getClientRects().length).map(el=>({label:el.textContent,height:el.getBoundingClientRect().height}))})""")
    assert result['scrollWidth'] <= result['viewport']+1, (name,result)
    assert all(x['height'] >= 48 for x in result['recoveryControls']), (name,result)
    return result

async def run():
    EVIDENCE.mkdir(parents=True,exist_ok=True)
    manifest=verify_sources()
    server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(OUT)))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}'
    results,layouts,errors=[],{},[]
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/tmp/nuni-chromium/chromium'),headless=True,
            args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'])
        async def context(query=''):
            ctx=await browser.new_context(viewport={'width':390,'height':900},locale='zh-TW',timezone_id='Asia/Taipei',color_scheme='light')
            await ctx.add_init_script(CLOCK)
            page=await ctx.new_page(); page.on('pageerror',lambda error:errors.append(str(error)))
            await page.goto(url+query)
            return ctx,page

        ctx,page=await context()
        row=await target(page)
        await expect(row.get_by_text('有待核對的原操作',exact=True)).to_be_visible()
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        await expect(page.get_by_role('article',name='其他作業',exact=True).get_by_role('button',name='繳交作業',exact=True)).to_be_enabled()
        assert not await page.evaluate('window.__recoveryQA.calls.length || window.__recoveryQA.reads.length || window.__recoveryQA.writes.length')
        layouts['390-light-pending-record']=await screenshot(page,'390-light-pending-record')
        for width,color in [(320,'light'),(320,'dark'),(1280,'light')]:
            await page.set_viewport_size({'width':width,'height':900}); await page.emulate_media(color_scheme=color)
            layouts[f'{width}-{color}-pending-record']=await screenshot(page,f'{width}-{color}-pending-record')
        await page.set_viewport_size({'width':320,'height':900}); await page.emulate_media(color_scheme='dark')
        enlarged=await page.add_style_tag(content='html {font-size:200% !important}')
        layouts['320-dark-pending-record-200percent']=await screenshot(page,'320-dark-pending-record-200percent')
        await enlarged.evaluate('(node)=>node.remove()')
        await page.set_viewport_size({'width':390,'height':900}); await page.emulate_media(color_scheme='light')
        button=row.get_by_role('button',name='核對原操作',exact=True)
        await button.focus(); await page.keyboard.press('Enter')
        await expect(row.get_by_role('region',name='核對原繳交操作',exact=True)).to_be_visible()
        layouts['390-light-original-readback']=await screenshot(page,'390-light-original-readback')
        assert not await page.evaluate('window.__recoveryQA.calls.length')
        await row.get_by_role('button',name='重新核對原操作',exact=True).click()
        await expect(row.get_by_role('alert')).to_be_visible()
        calls=await page.evaluate('window.__recoveryQA.calls')
        assert len(calls)==1 and calls[0]['path']=='/api/nuni/assistant/reconcile'
        assert calls[0]['body']['token']=='original_payload.original_signature' and calls[0]['body']['conversationId']=='original_conversation'
        assert not await page.evaluate('window.__recoveryQA.writes.length')
        results.append('exact_pending_record_blocks_only_matching_assignment_and_explicit_original_readback_is_read_only')
        await page.reload(); row=await target(page)
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        assert not await page.evaluate('window.__recoveryQA.calls.length')
        assert len(await page.evaluate('window.__recoveryQA.journal()'))==1
        results.append('unknown_reload_keeps_original_proof_and_never_resubmits_or_autoreconciles')
        await ctx.close()

        ctx,page=await context()
        await page.get_by_role('button',name='切換測試校園',exact=True).click()
        row=await target(page)
        await expect(row.get_by_role('link',name='回原校園核對',exact=True)).to_be_visible()
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        await expect(row.get_by_role('button',name='核對原操作',exact=True)).to_have_count(0)
        assert BODY not in await page.locator('main').inner_text()
        await page.get_by_role('button',name='選擇全部校園',exact=True).click()
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        layouts['390-light-return-original-campus']=await screenshot(page,'390-light-return-original-campus')
        await row.get_by_role('link',name='回原校園核對',exact=True).click()
        row=await target(page)
        await expect(row.get_by_role('button',name='核對原操作',exact=True)).to_be_visible()
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        assert 'campus=pu' in page.url and not await page.evaluate('window.__recoveryQA.calls.length')
        results.append('campus_a_b_all_keeps_lock_reveals_only_original_campus_link_and_returns_to_same_assignment')
        await ctx.close()

        ctx,page=await context()
        await page.evaluate("window.__recoveryQA.mode='verified';window.__recoveryQA.source='newer'")
        row=await open_recovery(page)
        await row.get_by_role('button',name='重新核對原操作',exact=True).click()
        await expect(row.get_by_text('原操作已有回執，但目前作業紀錄與回執不同；請先核對最新繳交紀錄。',exact=True)).to_be_visible()
        assert len(await page.evaluate('window.__recoveryQA.journal()'))==1
        assert not await page.evaluate('window.__recoveryQA.applied.length || window.__recoveryQA.writes.length')
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        layouts['390-light-historical-record']=await screenshot(page,'390-light-historical-record')
        results.append('verified_operation_with_different_current_body_keeps_journal_and_write_lock')
        await page.evaluate("window.__recoveryQA.source='same'")
        await row.get_by_role('button',name='重新核對原操作',exact=True).click()
        await expect(row.get_by_role('region',name='原操作核對回執',exact=True)).to_be_visible()
        await expect(row.get_by_role('region',name='我的繳交紀錄',exact=True).get_by_text(BODY,exact=True)).to_be_visible()
        assert not await page.evaluate('window.__recoveryQA.journal().length || window.__recoveryQA.writes.length')
        assert len(await page.evaluate('window.__recoveryQA.applied'))==1
        await row.get_by_text('修改繳交內容',exact=True).click()
        await expect(row.get_by_role('button',name='更新繳交內容',exact=True)).to_be_enabled()
        layouts['390-light-exact-receipt-updated']=await screenshot(page,'390-light-exact-receipt-updated')
        results.append('exact_readback_and_fresh_assignment_update_visible_receipt_before_clearing_only_original_journal')
        await ctx.close()

        ctx,page=await context()
        await page.evaluate("window.__recoveryQA.mode='delay'")
        row=await open_recovery(page)
        await row.get_by_role('button',name='重新核對原操作',exact=True).click()
        await page.wait_for_function('window.__recoveryQA.release !== null')
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        assert await page.evaluate('window.__recoveryQA.signal.aborted')
        await expect((await target(page)).get_by_role('button',name='繳交作業',exact=True)).to_be_enabled()
        await page.get_by_role('button',name='切換測試帳號',exact=True).click()
        await page.evaluate('window.__recoveryQA.release()')
        await expect((await target(page)).get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        assert not await page.evaluate('window.__recoveryQA.applied.length || window.__recoveryQA.reads.length || window.__recoveryQA.writes.length')
        assert len(await page.evaluate('window.__recoveryQA.journal()'))==1
        results.append('account_a_b_a_aborts_and_ignores_late_reconcile_receipt')
        await ctx.close()

        ctx,page=await context('?empty=1')
        row=await target(page)
        await row.get_by_role('textbox',name='作業內容',exact=True).fill('保留原本的草稿')
        await page.evaluate("window.__recoveryQA.seed();document.querySelector('#assignment-cwa_22222222-2222-4222-8222-222222222222 form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))")
        await expect(row.get_by_text('有待核對的原操作',exact=True)).to_be_visible()
        await expect(row.get_by_role('textbox',name='作業內容',exact=True)).to_have_value('保留原本的草稿')
        await expect(row.get_by_role('button',name='繳交作業',exact=True)).to_be_disabled()
        assert not await page.evaluate('window.__recoveryQA.writes.length')
        results.append('manual_submit_synchronously_rechecks_new_journal_and_keeps_local_draft')
        await ctx.close()

        ctx,page=await context('?files=1&submitted=1')
        row=await target(page)
        await expect(row.get_by_role('button',name='撤回繳交',exact=True)).to_be_disabled()
        await row.get_by_text('修改繳交內容',exact=True).click()
        await expect(row.get_by_role('button',name='更新繳交內容',exact=True)).to_be_disabled()
        assert not await page.evaluate('window.__recoveryQA.writes.length')
        results.append('file_replacement_and_withdrawal_share_the_original_operation_lock')
        await ctx.close()
        await browser.close()
    server.shutdown()
    verify_sources()
    assert not errors,errors
    report={'date':'2026-12-12','sourceDigest':manifest['sourceDigest'],'checks':results,'layouts':layouts,'pageErrors':errors,
        'boundary':'Actual AssignmentCard, CourseAssignments, client parsers, journal and recovery hooks; synthetic account and transport. No production reads or writes.'}
    (EVIDENCE/'browser-check.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    (EVIDENCE/'source-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'checks':len(results),'screenshots':len(layouts),'pageErrors':len(errors)},ensure_ascii=False))

if __name__=='__main__': asyncio.run(run())
