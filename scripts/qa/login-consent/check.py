"""Run only the failing unsigned-login browser case, with the actual Next page."""
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import urllib.request

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'artifacts' / 'login-consent-flow'
BASE = 'http://127.0.0.1:3181'
OUT.mkdir(parents=True, exist_ok=True)
os.environ['CAMPUS_VISUAL_URL'] = BASE
spec = importlib.util.spec_from_file_location('campus_smoke', ROOT / 'scripts/campus-visual-smoke.py')
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


async def check():
    results, errors = [], []
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    sources = ['apps/web/src/components/NuniSignIn.tsx', 'apps/web/src/components/legal/AccountConsent.tsx', 'apps/web/src/app/login/page.tsx', 'scripts/campus-visual-smoke.py', 'scripts/qa/login-consent/check.py']
    source_hashes = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in sources}
    async with async_playwright() as playwright:
        options = {'headless': True, 'args': ['--no-sandbox']}
        if chrome := os.environ.get('CHROME_PATH'):
            options['executable_path'] = chrome
        browser = await playwright.chromium.launch(**options)
        context = await browser.new_context(viewport={'width': 390, 'height': 844}, color_scheme='light', reduced_motion='reduce', service_workers='block')
        await context.route('**/*', smoke.fixtures)
        page = await context.new_page()
        page.set_default_timeout(15000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            for width in [390, 1440]:
                await page.set_viewport_size({'width': width, 'height': 844})
                await smoke.goto_path(page, '/login?campus=pu')
                await smoke.check_unsigned_login_entry(page)
                await page.screenshot(path=str(OUT / f'login-consent-{width}.png'), full_page=True, animations='disabled')
                results.append({'width': width, 'case': 'check_unsigned_login_entry', 'passed': True})
            assert not errors, errors
            assert source_hashes == {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in sources}, 'Related login sources changed during the check'
        except Exception:
            await page.screenshot(path=str(OUT / 'failure.png'), full_page=True)
            (OUT / 'failure-dom.txt').write_text(await page.locator('body').aria_snapshot())
            raise
        finally:
            (OUT / 'checks.json').write_text(json.dumps({
                'mode': 'actual Next dev login with synthetic guest API responses; no OAuth submission',
                'headAtRun': head, 'checks': results, 'pageErrors': errors,
                'sourceScope': 'Related login sources only; this is not a complete Next runtime dependency graph.',
                'sourceSha256': source_hashes,
            }, ensure_ascii=False, indent=2) + '\n')
            await browser.close()
    print(json.dumps({'passed': len(results), 'checks': results}, ensure_ascii=False))


def main():
    environment = dict(os.environ, NEXT_TELEMETRY_DISABLED='1')
    with (OUT / 'next-dev.log').open('w') as log:
        server = subprocess.Popen(
            ['node', str(ROOT / 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3181'],
            cwd=ROOT / 'apps/web', env=environment, stdin=subprocess.PIPE,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            deadline = time.monotonic() + 60
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            while time.monotonic() < deadline:
                if server.poll() is not None:
                    raise RuntimeError('Local Next server stopped; see artifacts/login-consent-flow/next-dev.log')
                try:
                    if opener.open(BASE + '/login?campus=pu', timeout=2).status == 200:
                        break
                except OSError:
                    time.sleep(0.25)
            else:
                raise RuntimeError('Local Next server did not become ready in 60 seconds')
            asyncio.run(check())
        finally:
            if server.poll() is None:
                os.killpg(server.pid, signal.SIGTERM)
                server.wait(timeout=10)


if __name__ == '__main__':
    main()
