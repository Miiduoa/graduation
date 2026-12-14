"""Someone signed in with TronClass is never asked to sign in again.

Run from any directory: python scripts/tronclass-signed-in-browser/run.py
Requires Node 22, installed workspace dependencies, Python Playwright and Chromium.
SIGNED_IN_BROWSER_NODE, SIGNED_IN_BROWSER_CHROMIUM and SIGNED_IN_BROWSER_OUTPUT are optional.
The bundle uses the production auth provider, sign-in notice and SchoolAccountRequired;
only navigation, the platform session and the site shell are fixtures. Nothing leaves the page.
"""

import asyncio
import hashlib
import json
import mimetypes
import os
import shutil
import subprocess
import traceback
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get("SIGNED_IN_BROWSER_OUTPUT", ROOT / "tmp/tronclass-signed-in-browser")).resolve()
DIST = OUT / "dist"
ORIGIN = "http://127.0.0.1:4127"
WIDTHS = (1280, 320)
THEMES = ("light", "dark")
LOGIN_LINKS = 'a[href^="/login"], a[href^="/auth/platform"], a[href^="/tronclass"]'


class Fixture:
    def __init__(self):
        self.errors = []

    async def route(self, route):
        request = route.request
        url = urlparse(request.url)
        if f"{url.scheme}://{url.netloc}" != ORIGIN:
            self.errors.append(f"External request blocked: {url.netloc}")
            return await route.abort()
        if url.path == "/favicon.ico":
            return await route.fulfill(status=204, body="")
        file = DIST / ("index.html" if url.path in ("/", "/orders") else url.path.lstrip("/"))
        if not file.resolve().is_relative_to(DIST) or request.method != "GET" or not file.is_file():
            self.errors.append(f"Unknown request: {request.method} {url.path}")
            return await route.fulfill(status=404, body="")
        mime = mimetypes.guess_type(file)[0] or "application/octet-stream"
        await route.fulfill(body=file.read_bytes(), content_type=mime, headers={
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'",
        })


async def open_state(browser, report, fixture, state, width, theme):
    page = await browser.new_page(viewport=dict(width=width, height=900), color_scheme=theme)
    await page.route("**/*", fixture.route)
    page.on("pageerror", lambda error: report["pageErrors"].append(f"{state}-{width}-{theme}: {error}"))
    await page.goto(f"{ORIGIN}/orders?state={state}&theme={theme}")
    await expect(page.get_by_role("heading", name="我的訂單", exact=True)).to_be_visible()
    return page


async def settle(page, label, report):
    overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    assert not overflow, f"{label}: horizontal overflow"
    shot = OUT / f"{label}.png"
    await page.screenshot(path=str(shot), full_page=True)
    report["screenshots"].append(shot.name)


async def no_sign_in_prompt(page, label):
    """Signed in with TronClass: no link or wording sends this person to sign in again."""
    assert await page.locator(LOGIN_LINKS).count() == 0, f"{label}: a sign-in link is still shown"
    text = await page.locator("body").inner_text()
    for words in ("學校帳號", "請先登入", "登入後查看", "使用 TronClass 登入", "用 TronClass 登入", "連接 TronClass"):
        assert words not in text, f"{label}: still says {words}"


async def guest(page, label):
    """Control: someone not signed in still gets the page's own sign-in prompt."""
    await expect(page.get_by_role("link", name="登入 TronClass", exact=True)).to_have_attribute("href", "/login?returnUrl=%2Forders")
    await expect(page.get_by_role("link", name="登入 TronClass 查看站內借閱", exact=True)).to_be_visible()
    assert await page.locator("[data-tronclass-signed-in]").count() == 0, f"{label}: guest sees the TronClass notice"


async def settling(page, label):
    """TronClass sign-in, campus identity not checked yet: pages wait instead of asking to sign in."""
    await expect(page.get_by_text("正在確認登入狀態…", exact=True)).to_be_visible()
    panel = page.get_by_role("region", name="校園身分同步", exact=True)
    await expect(panel.get_by_role("heading", name="TronClass 已登入", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="重新確認校園身分", exact=True)).to_have_count(0)
    await no_sign_in_prompt(page, label)


async def failed(page, label):
    """Campus identity check failed: say so with a way to check again, never a sign-in link."""
    notices = page.locator("[data-tronclass-signed-in]")
    await expect(notices).to_have_count(2)
    await expect(notices.first.get_by_role("heading", name="TronClass 已登入", exact=True)).to_be_visible()
    await expect(notices.first.get_by_role("status")).to_have_text("暫時無法確認校園身分，請重新確認。")
    # The site-wide alert, the page notice, the inline notice and SchoolAccountRequired.
    retries = page.get_by_role("button", name="重新確認校園身分", exact=True)
    await expect(retries).to_have_count(4)
    await expect(page.get_by_role("alert")).to_contain_text("暫時無法確認校園身分")
    required = page.get_by_role("region", name="校園身分同步", exact=True).last
    await expect(required.get_by_role("status")).to_have_text("暫時無法確認校園身分，請重新確認。")
    await no_sign_in_prompt(page, label)


async def retry(page, label):
    await page.locator("[data-tronclass-signed-in]").first.get_by_role("button", name="重新確認校園身分", exact=True).click()
    await expect(page.locator("output[data-retries='1']")).to_have_count(1)
    await expect(page.get_by_role("button", name="重新確認校園身分", exact=True)).to_have_count(0)
    notices = page.locator("[data-tronclass-signed-in]")
    await expect(notices.first.get_by_role("status")).to_have_text("正在確認校園身分…")
    await expect(notices.nth(1).get_by_role("status")).to_have_text("正在確認校園身分…")
    await expect(page.get_by_role("alert")).to_have_count(0)
    required = page.get_by_role("region", name="校園身分同步", exact=True).last
    await expect(required.get_by_role("status")).to_have_text("校園身分同步中，完成後就能使用這個功能。")
    await no_sign_in_prompt(page, label)


async def scenarios(browser, report):
    fixture = Fixture()
    for state, check in (("guest", guest), ("settling", settling), ("failed", failed)):
        for width in WIDTHS:
            for theme in THEMES:
                label = f"{state}-{width}-{theme}"
                page = await open_state(browser, report, fixture, state, width, theme)
                await check(page, label)
                await settle(page, label, report)
                if state == "failed":
                    await retry(page, f"{label}-retry")
                    await settle(page, f"{label}-retry", report)
                report["checks"].append(label)
                await page.close()
    assert not report["pageErrors"], report["pageErrors"]
    assert not fixture.errors, fixture.errors


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    report = dict(scope="Production auth provider, TronClass sign-in notice and SchoolAccountRequired; fixture session and shell",
                  status="building", checks=[], screenshots=[], pageErrors=[], errors=[])
    (OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    browser = None
    try:
        if os.environ.get("SIGNED_IN_BROWSER_SKIP_BUILD") != "1":
            node = os.environ.get("SIGNED_IN_BROWSER_NODE") or shutil.which("node")
            assert node, "Node is unavailable"
            subprocess.run([node, str(Path(__file__).with_name("build.mjs"))], cwd=ROOT, check=True)
        build = json.loads((OUT / "build.json").read_text())
        report.update(sourceHead=build["sourceHead"], sourceDigest=build["sourceDigest"])
        for file, expected_digest in build["sourceFiles"].items():
            actual_digest = hashlib.sha256((ROOT / file).read_bytes()).hexdigest()
            assert actual_digest == expected_digest, f"Source changed since bundle was built: {file}"
        report["status"] = "launching"
        async with async_playwright() as playwright:
            chromium = os.environ.get("SIGNED_IN_BROWSER_CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
            options = dict(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"])
            if chromium:
                options["executable_path"] = chromium
            try:
                browser = await playwright.chromium.launch(**options)
            except Exception as failure:
                report["status"] = "browser-unavailable"
                report["errors"].append(str(failure))
                raise
            report["browser"] = browser.version
            report["status"] = "running"
            try:
                await scenarios(browser, report)
                report["status"] = "passed"
            finally:
                await browser.close()
    except Exception:
        if report["status"] != "browser-unavailable":
            report["status"] = "failed"
            report["errors"].append(traceback.format_exc())
        raise
    finally:
        report["completedAt"] = datetime.now(timezone.utc).isoformat()
        (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps({"status": report["status"], "checks": len(report["checks"]),
                          "screenshots": len(report["screenshots"]), "report": str(OUT / "report.json")}, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())
