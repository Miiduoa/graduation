"""Actual merchant menu UI; synthetic local session/API. No production writes."""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import time
from urllib.request import urlopen
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts/merchant-workspace'
SCENARIOS = [(1440, 1000, 'light', False), (390, 844, 'dark', False), (320, 740, 'dark', True)]

async def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    reports = []
    server = subprocess.Popen(['node', 'scripts/qa/merchant-workspace/serve.mjs'], cwd=ROOT,
                              env={**os.environ, 'MERCHANT_QA_PORT': str(port)}, stdout=subprocess.DEVNULL)
    try:
        deadline = time.monotonic() + 15
        while True:
            try:
                with urlopen(origin + '/source-sha256.json', timeout=1) as response:
                    manifest = json.load(response)
                break
            except OSError:
                if time.monotonic() > deadline:
                    raise RuntimeError('Fixture failed to start')
                await asyncio.sleep(.1)
        for file in manifest['files']:
            assert hashlib.sha256((ROOT / file['path']).read_bytes()).hexdigest() == file['sha256'], file['path']
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH'), headless=True)
            try:
                for width, height, theme, large in SCENARIOS:
                    name = f'menu-{width}-{theme}' + ('-200' if large else '')
                    context = await browser.new_context(viewport={'width': width, 'height': height}, reduced_motion='reduce')
                    page = await context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    url = origin + f'/merchant/workspace?tenant=campus-one&location=store-a&section=menu&theme={theme}' + ('&text=200&motion=reduce' if large else '')
                    await page.goto(url)
                    await expect(page.get_by_label('餐點名稱', exact=True)).to_have_value('香煎雞腿飯')
                    await expect(page.get_by_role('link', name='菜單與庫存', exact=True)).to_have_attribute('aria-current', 'page')
                    await page.get_by_label('售價（NT$）', exact=True).fill('95')
                    await page.get_by_label('剩餘份數', exact=True).fill('30')
                    await page.get_by_role('button', name='儲存變更', exact=True).click()
                    await expect(page.get_by_text('菜單已儲存。', exact=True)).to_be_visible()
                    await expect(page.get_by_label('剩餘份數', exact=True)).to_have_value('30')
                    await expect(page.get_by_text('訂單已保留 3 份', exact=True)).to_be_visible()
                    await page.get_by_role('button', name='補貨鮮蔬烏龍麵', exact=True).click()
                    await expect(page.get_by_label('餐點名稱', exact=True)).to_be_focused()
                    await page.get_by_label('剩餘份數', exact=True).fill('8')
                    await page.get_by_role('button', name='儲存變更', exact=True).click()
                    await expect(page.get_by_role('button', name='編輯鮮蔬烏龍麵', exact=True)).to_be_visible()
                    await page.get_by_role('button', name='新增餐點', exact=True).click()
                    await page.get_by_label('餐點名稱', exact=True).fill('合成測試餐點')
                    await page.get_by_label('售價（NT$）', exact=True).fill('60')
                    await page.get_by_label('剩餘份數', exact=True).fill('4')
                    await page.get_by_label('供應狀態', exact=True).select_option('paused')
                    await page.get_by_role('button', name='儲存變更', exact=True).click()
                    await expect(page.get_by_role('button', name='編輯合成測試餐點', exact=True)).to_be_visible()
                    # Only known synthetic changes were sent; amounts remain whole TWD units.
                    ledger = await page.evaluate('window.__merchantQA.snapshot().ledger')
                    assert len(ledger['writes']) == 3, ledger['writes']
                    assert ledger['writes'][0]['input']['priceMinor'] == 95
                    assert not any('reservedStock' in row['input'] for row in ledger['writes'])
                    assert not ledger['externalRequests']
                    broken = await page.locator('img').evaluate_all('(nodes) => nodes.filter(node => !node.complete || !node.naturalWidth).map(node => node.src)')
                    assert not broken, broken
                    await page.evaluate('window.scrollTo(0, 0)')
                    skip = await page.get_by_role('link', name='跳到主要內容', exact=True).evaluate('(node) => ({bottom: node.getBoundingClientRect().bottom, focused: node === document.activeElement})')
                    assert skip['bottom'] <= 0 or skip['focused'], skip
                    await page.screenshot(path=str(OUT / f'{name}.png'), full_page=True)
                    geometry = await page.evaluate('''() => ({ viewport: document.documentElement.clientWidth,
                        width: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) })''')
                    assert geometry['width'] <= geometry['viewport'] + 1, geometry
                    # Account changes remove both row data and the selected editor.
                    await page.get_by_role('button', name='切換合成帳號', exact=True).click()
                    await expect(page.get_by_label('餐點名稱', exact=True)).to_have_count(0)
                    await expect(page.get_by_text('香煎雞腿飯', exact=True)).to_have_count(0)
                    assert not errors, errors
                    reports.append({'scenario': name, 'status': 'passed', 'width': geometry, 'writes': 3,
                                    'checks': ['scoped-route', 'edit', 'reserved-stock', 'restock', 'create', 'pause', 'focus', 'no-overflow', 'account-isolation', 'no-external-request'], 'screenshot': f'{name}.png'})
                    await context.close()
            finally:
                await browser.close()
    finally:
        server.terminate()
        server.wait(timeout=5)
        (OUT / 'menu-checks.json').write_text(json.dumps({'synthetic': True, 'scenarios': reports}, ensure_ascii=False, indent=2))
    print(json.dumps({'scenarios': len(reports), 'checks': sum(len(row['checks']) for row in reports), 'synthetic': True}))

if __name__ == '__main__':
    asyncio.run(main())
