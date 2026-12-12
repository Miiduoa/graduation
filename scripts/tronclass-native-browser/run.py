"""Verify the production native course view with synthetic local API responses.

Run: python scripts/tronclass-native-browser/run.py
Needs workspace dependencies, Node 22 and Python Playwright. Optional variables:
TRONCLASS_BROWSER_NODE, TRONCLASS_BROWSER_CHROMIUM, TRONCLASS_BROWSER_OUTPUT.
The browser only receives locally fulfilled requests; real school data is never used.
"""

import asyncio
import json
import mimetypes
import os
import shutil
import subprocess
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get("TRONCLASS_BROWSER_OUTPUT", ROOT / "tmp/tronclass-native-browser")).resolve()
DIST = OUT / "dist"
ORIGIN = "http://127.0.0.1:4128"
REVISION = "a" * 32
COURSE = "資訊管理與校園資料整合專題"
HOMEWORK = "期末專題報告與成果展示資料整理"


def iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Fixture:
    def __init__(self, mode="ready"):
        self.mode = mode
        self.requests = []
        self.external = []
        self.writes = []
        self.release = asyncio.Event()
        now = datetime.now(timezone.utc)
        self.stamp = iso(now)
        self.deadline = iso(now + timedelta(days=2))
        self.connection = dict(schoolId="pu", connected=True, revision=REVISION,
                               account="fixture-student", userName="合成同學", studentKey="d" * 64,
                               expiresAt=iso(now + timedelta(days=1)))
        self.courses = [dict(id=12, name=COURSE, code="IM101", teachers=["合成教師"],
                             semester="115-1", status="ongoing", courseRole="student",
                             href="https://tronclass.pu.edu.tw/course/12/content")]
        self.homework = dict(id=51, courseId=12, courseName=COURSE, title=HOMEWORK,
                             deadline=self.deadline, deadlineLabel="", submitted=False,
                             description="以本機合成資料檢查課程、作業與教材的站內操作。",
                             href="https://tronclass.pu.edu.tw/course/12/learning-activity#/51")

    async def route(self, route):
        request = route.request
        url = urlparse(request.url)
        if f"{url.scheme}://{url.netloc}" != ORIGIN:
            self.external.append(request.url)
            await route.abort("blockedbyclient")
            return
        if url.path.startswith("/api/"):
            payload = request.post_data_json or {}
            action = payload.get("action", "permissions")
            self.requests.append(dict(path=url.path, action=action, courseId=payload.get("courseId")))
            if action in {"submit", "connect", "disconnect", "upload", "cancel-preparation"}:
                self.writes.append(action)
                await route.fulfill(status=400, json={"error": "UNEXPECTED_FIXTURE_WRITE"})
                return
            if url.path == "/api/tronclass/agent-permissions":
                result = dict(revision=REVISION, version=None, updatedAt=None,
                              permissions=dict(readCourseData=False, downloadMaterials=False, prepareHomework=False))
            elif action == "status":
                result = self.connection
            elif action == "courses":
                if self.mode == "loading":
                    await self.release.wait()
                if self.mode == "error":
                    await route.fulfill(status=503, json={"error": "TRONCLASS_UNAVAILABLE"})
                    return
                result = dict(kind="course-index", revision=REVISION, fetchedAt=self.stamp,
                              courses=self.courses, errors=[], partial=False)
            elif action == "sync":
                assert payload.get("courseId") == 12, payload
                empty = self.mode == "empty"
                result = dict(revision=REVISION, fetchedAt=self.stamp, courses=self.courses,
                              homework=[] if empty else [self.homework], errors=[], partial=False,
                              announcements=[] if empty else [dict(id=88, courseId=12, courseName=COURSE,
                                  title="專題發表時間調整", content="請在課堂上確認新的報告時間。",
                                  publishedAt=self.stamp, source="tronclass", href="https://tronclass.pu.edu.tw/course/12/announcements")],
                              materials=[] if empty else [dict(id=92, courseId=12, courseName=COURSE,
                                  title="第十二週講義", content="資料整合與服務設計課堂講義。", files=[], type="material",
                                  href="https://tronclass.pu.edu.tw/course/12/learning-activity#/92")],
                              otherActivities=[])
            elif action == "prepare":
                assert payload.get("courseId") == 12 and payload.get("homeworkId") == 51, payload
                result = dict(source="tronclass", schoolId="pu", revision=REVISION, courseId=12, homeworkId=51,
                              title=HOMEWORK, description=self.homework["description"], deadline=self.deadline,
                              canSubmit=False, blockedReason="本機介面驗收", maxFiles=4, maxFileBytes=10485760,
                              allowedContentTypes=["application/pdf", "text/plain"], receipt=None,
                              rules=dict(status="confirmed", allowsText=True, allowsAttachments=True, maxTotalBytes=20971520))
            else:
                raise AssertionError(f"Unexpected local API action: {payload}")
            await route.fulfill(json=result)
            return
        if request.is_navigation_request():
            filename = DIST / "index.html"
        else:
            filename = (DIST / url.path.lstrip("/")).resolve()
            assert filename.is_relative_to(DIST), request.url
        if not filename.is_file():
            await route.fulfill(status=404, body="Not found")
            return
        await route.fulfill(body=filename.read_bytes(), content_type=mimetypes.guess_type(filename)[0] or "application/octet-stream")


async def no_overflow(page):
    size = await page.evaluate("""() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    })""")
    assert max(size["document"], size["body"]) <= size["viewport"] + 1, size
    return size


async def keyboard_open(page, name):
    target = page.get_by_role("link", name=name, exact=True)
    for _ in range(40):
        await page.keyboard.press("Tab")
        if await target.evaluate("element => element === document.activeElement"):
            await page.keyboard.press("Enter")
            return
    raise AssertionError(f"Could not reach {name} with Tab")


async def exercise(browser, width, theme, mode):
    context = await browser.new_context(viewport={"width": width, "height": 900}, color_scheme=theme,
                                        locale="zh-TW", service_workers="block", reduced_motion="reduce")
    page = await context.new_page()
    fixture = Fixture(mode)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    await page.route("**/*", fixture.route)
    result = dict(width=width, theme=theme, mode=mode, checks=[])
    try:
        await page.goto(f"{ORIGIN}/classroom/school/12?campus=pu")
        if mode == "loading":
            await expect(page.get_by_text("正在讀取課程清單…", exact=True)).to_be_visible()
            result["checks"].append("visible loading state")
            result["loadingGeometry"] = await no_overflow(page)
            await page.screenshot(path=str(OUT / f"loading-{width}-{theme}.png"), full_page=True)
            fixture.release.set()
        if mode == "error":
            await expect(page.get_by_role("alert")).to_contain_text("課程清單")
            await expect(page.get_by_role("button", name="重新讀取課程清單")).to_be_enabled()
            fixture.mode = "ready"
            await page.get_by_role("button", name="重新讀取課程清單").click()
            result["checks"].append("error state and retry recovery")
        await expect(page.get_by_role("heading", level=1, name=COURSE, exact=True)).to_be_visible()
        if mode == "empty":
            await expect(page.get_by_text("目前沒有符合條件的資料。", exact=True)).to_be_visible()
            result["checks"].append("empty state without invented tasks")
        else:
            await expect(page.get_by_role("heading", name=HOMEWORK, exact=True)).to_be_visible()
        result["geometry"] = await no_overflow(page)
        await page.screenshot(path=str(OUT / f"{mode}-{width}-{theme}.png"), full_page=True)
        if mode == "ready":
            await expect(page.get_by_label("課程資料類型").get_by_role("link", name="教材", exact=True)).to_have_attribute(
                "href", "/classroom/school/12?campus=pu&tab=materials")
            await keyboard_open(page, "教材")
            await expect(page).to_have_url(f"{ORIGIN}/classroom/school/12?campus=pu&tab=materials")
            await expect(page.get_by_role("heading", name="第十二週講義", exact=True)).to_be_visible()
            await expect(page.get_by_role("link", name="教材", exact=True)).to_have_attribute("aria-current", "page")
            await no_overflow(page)
            await page.get_by_role("link", name="公告", exact=True).click()
            await expect(page.get_by_role("heading", name="專題發表時間調整", exact=True)).to_be_visible()
            await no_overflow(page)
            await page.goto(f"{ORIGIN}/classroom/school/12?campus=pu&homework=51")
            await expect(page.get_by_label("作業內容", exact=True)).to_be_visible()
            await page.get_by_label("作業內容", exact=True).fill("本機合成草稿，未送出。")
            await no_overflow(page)
            await page.screenshot(path=str(OUT / f"homework-{width}-{theme}.png"), full_page=True)
            result["checks"].extend(["keyboard materials navigation", "same-course announcement navigation", "homework deep link and local draft"])
        assert not fixture.external, fixture.external
        assert not fixture.writes, fixture.writes
        assert not errors, errors
        result.update(passed=True, requestCount=len(fixture.requests), externalRequests=fixture.external, writes=fixture.writes)
        return result
    except Exception:
        await page.screenshot(path=str(OUT / f"failure-{mode}-{width}-{theme}.png"), full_page=True)
        result.update(passed=False, error=traceback.format_exc(), pageErrors=errors,
                      requests=fixture.requests, externalRequests=fixture.external, writes=fixture.writes)
        return result
    finally:
        fixture.release.set()
        await context.close()


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    node = os.environ.get("TRONCLASS_BROWSER_NODE") or shutil.which("node") or "node"
    subprocess.run([node, str(ROOT / "scripts/tronclass-native-browser/build.mjs")], cwd=ROOT, check=True)
    build = json.loads((OUT / "build.json").read_text())
    async with async_playwright() as playwright:
        options = dict(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        if os.environ.get("TRONCLASS_BROWSER_CHROMIUM"):
            options["executable_path"] = os.environ["TRONCLASS_BROWSER_CHROMIUM"]
        browser = await playwright.chromium.launch(**options)
        results = []
        for width in (1280, 320):
            for theme in ("light", "dark"):
                for mode in ("ready", "loading", "error", "empty"):
                    result = await exercise(browser, width, theme, mode)
                    results.append(result)
                    print(json.dumps({key: result[key] for key in ("width", "theme", "mode", "passed")}), flush=True)
        report = dict(sourceHead=build["sourceHead"], sourceDigest=build["sourceDigest"],
                      browserVersion=browser.version, browserValidated=all(result["passed"] for result in results),
                      syntheticFixtures=True, productionBackendValidated=False, results=results)
        await browser.close()
    (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    if not report["browserValidated"]:
        raise SystemExit("Native course browser checks failed; see report.json")


if __name__ == "__main__":
    asyncio.run(main())
