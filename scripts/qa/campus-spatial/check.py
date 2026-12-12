"""Run the real spatial explorer in Chromium against a local public-data fixture.

Build first with `node scripts/qa/campus-spatial/build.mjs`, then run this file.
No school account, deployed service, navigation destination or external request
is used. The WebGL probe observes native calls; it does not replace rendering.
"""

import asyncio
import functools
import hashlib
import json
import re
import threading
import time
import traceback
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urljoin, urlparse

from playwright.async_api import Error as PlaywrightError, async_playwright, expect


ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts/campus-spatial"
CANVAS = "[data-spatial-canvas]"
SCENE = "[data-spatial-state]"

# Independent navigation oracle from the checked-in public Providence snapshot.
LIBRARY = {
    "id": "pu-library",
    "name": "蓋夏圖書館",
    "lat": 24.226282,
    "lng": 120.581377,
    "source": "https://www.openstreetmap.org/way/255784049",
}
ZHUGU = {"id": "pu-zhugu", "name": "主顧樓", "lat": 24.226939, "lng": 120.583587}
GELUN = {"id": "pu-gelun", "name": "格倫樓", "lat": 24.226197, "lng": 120.583373}

PROBE = """(() => {
  const probe = { clears: 0, draws: 0, contexts: 0,
    rafRequested: 0, rafExecuted: 0, rafPending: 0, focusBoundaries: [] };
  window.__campusSpatialProbe = probe;
  const pending = new Set();
  const requestFrame = window.requestAnimationFrame;
  const cancelFrame = window.cancelAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    const id = Reflect.apply(requestFrame, window, [timestamp => {
      pending.delete(id);
      probe.rafPending = pending.size;
      probe.rafExecuted += 1;
      Reflect.apply(callback, window, [timestamp]);
    }]);
    pending.add(id);
    probe.rafPending = pending.size;
    probe.rafRequested += 1;
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    pending.delete(id);
    probe.rafPending = pending.size;
    return Reflect.apply(cancelFrame, window, [id]);
  };
  if (typeof WebGL2RenderingContext === 'undefined') return;
  const contexts = new WeakSet();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const context = Reflect.apply(getContext, this, args);
    if ((this.dataset.spatialCanvas || this.dataset.buildingPlanCanvas) && context instanceof WebGL2RenderingContext &&
        !contexts.has(context)) {
      contexts.add(context);
      probe.contexts += 1;
    }
    return context;
  };
  for (const name of ['clear', 'drawArrays', 'drawElements',
                      'drawArraysInstanced', 'drawElementsInstanced']) {
    const original = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) {
      const result = Reflect.apply(original, this, args);
      if (this.canvas?.dataset.spatialCanvas || this.canvas?.dataset.buildingPlanCanvas) {
        if (name === 'clear') probe.clears += 1;
        else probe.draws += 1;
      }
      return result;
    };
  }
})();"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def lazy_resources():
    """Find real scene/Three.js outputs, including accidentally eager bundles."""
    meta = json.loads((OUT / "bundle-meta.json").read_text(encoding="utf-8"))
    resources = set()
    for output, details in meta["outputs"].items():
        inputs = ["/" + name.lstrip("/") for name in details.get("inputs", {})]
        contains_scene = any(
            name.endswith("/campusSpatialScene.ts")
            or "/node_modules/three/" in name
            or "/node_modules/.pnpm/three@" in name
            for name in inputs
        )
        if output.endswith(".js") and contains_scene:
            absolute = Path(output) if Path(output).is_absolute() else ROOT / output
            resources.add("/" + absolute.resolve().relative_to(OUT.resolve()).as_posix())
    assert resources, "Build metadata contains no scene/Three.js JavaScript output"
    return resources


def dialog_for(page):
    return page.get_by_role("dialog", name="校園空間導覽", exact=True)


def selector_for(page):
    return dialog_for(page).get_by_role("combobox", name="想去哪裡", exact=True)


def scene_host(page):
    return dialog_for(page).get_by_role("group", name="校園地點空間圖", exact=True)


async def clears(page):
    return await page.evaluate("window.__campusSpatialProbe.clears")


async def assert_native_tab_boundary(page, key, expected):
    # Native modal focus may pass through browser chrome and then the dialog
    # element itself before reaching the first/last descendant control.
    # https://html.spec.whatwg.org/multipage/interaction.html#sequential-focus-navigation
    # Require the exact expected endpoint within four key presses; never accept
    # focus on an arbitrary page element or silently skip a lost modal state.
    for step in (1, 2, 3, 4):
        await page.keyboard.press(key)
        state = await expected.evaluate("""expected => {
          const active = document.activeElement;
          const dialog = expected.closest('dialog');
          return {
            documentFocused: document.hasFocus(),
            activeTag: active?.tagName ?? null,
            activeName: active?.getAttribute('aria-label') || active?.textContent?.trim().slice(0, 80),
            insideDialog: Boolean(dialog?.contains(active)),
            expectedActive: active === expected,
            dialogRootFocused: active === dialog,
            nativeModal: Boolean(dialog?.matches(':modal')),
          };
        }""")
        state.update({"key": key, "step": step})
        await page.evaluate("state => window.__campusSpatialProbe.focusBoundaries.push(state)", state)
        assert state["nativeModal"], f"Dialog stopped being modal during {key}: {state}"
        if state["documentFocused"] and state["expectedActive"] and state["insideDialog"]:
            return
        browser_boundary = not state["documentFocused"] and state["activeTag"] == "BODY"
        modal_root_boundary = (state["documentFocused"] and state["dialogRootFocused"]
                               and state["insideDialog"] and state["activeTag"] == "DIALOG")
        assert step < 4 and (browser_boundary or modal_root_boundary), (
            f"{key} did not reach the expected dialog control through safe native boundaries: {state}"
        )


async def ready(page):
    await expect(page.locator(SCENE)).to_have_attribute(
        "data-spatial-state", "ready", timeout=20_000
    )
    await expect(page.locator("[data-spatial-marker]:visible").first).to_be_visible()
    await page.wait_for_function("window.__campusSpatialProbe.draws > 0")
    await expect(scene_host(page)).to_have_attribute("tabindex", "0")


async def open_explorer(page):
    await page.get_by_role("button", name="空間導覽", exact=True).click()
    await expect(dialog_for(page)).to_be_visible()
    await ready(page)


async def assert_webgl(page):
    info = await page.locator(CANVAS).evaluate("""canvas => {
      const gl = canvas.getContext('webgl2');
      return {
        native: gl instanceof WebGL2RenderingContext,
        lost: gl?.isContextLost(),
        version: gl?.getParameter(gl.VERSION),
        width: gl?.drawingBufferWidth,
        height: gl?.drawingBufferHeight,
        draws: window.__campusSpatialProbe.draws,
      };
    }""")
    assert info["native"] and not info["lost"], info
    assert info["width"] > 0 and info["height"] > 0 and info["draws"] > 0, info
    return info


async def assert_layout(page):
    measurements = await dialog_for(page).evaluate("""dialog => {
      const visible = el => el.getClientRects().length > 0 &&
        getComputedStyle(el).visibility !== 'hidden';
      const controls = [...dialog.querySelectorAll('button, select, input, a[href], summary')]
        .filter(visible).map(el => {
          const rect = el.getBoundingClientRect();
          return { name: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 45)
                    || el.tagName, width: rect.width, height: rect.height,
                    left: rect.left, right: rect.right };
        });
      const overflow = [document.documentElement, dialog, ...dialog.children]
        .filter(el => el.scrollWidth > el.clientWidth + 1)
        .map(el => ({ tag: el.tagName, width: el.clientWidth, scrollWidth: el.scrollWidth }));
      return { viewport: innerWidth, controls, overflow };
    }""")
    assert not measurements["overflow"], measurements["overflow"]
    small = [control for control in measurements["controls"]
             if control["width"] < 43.5 or control["height"] < 43.5]
    assert not small, f"Interactive targets smaller than 44 CSS px: {small}"
    outside = [control for control in measurements["controls"]
               if control["left"] < -1 or control["right"] > measurements["viewport"] + 1]
    assert not outside, f"Controls extend horizontally beyond the viewport: {outside}"
    return {"viewport": measurements["viewport"], "targets": len(measurements["controls"])}


async def assert_walking_link(link, destination_place):
    href = await link.get_attribute("href")
    parsed = urlparse(href)
    query = parse_qs(parsed.query)
    assert (parsed.scheme, parsed.netloc, parsed.path) == (
        "https", "www.google.com", "/maps/dir/"
    ), href
    assert query.get("api") == ["1"] and query.get("travelmode") == ["walking"], href
    assert "origin" not in query, "Fixture must not invent the user's current location"
    destination = [float(value) for value in query["destination"][0].split(",")]
    assert len(destination) == 2, href
    assert abs(destination[0] - destination_place["lat"]) < 1e-9, href
    assert abs(destination[1] - destination_place["lng"]) < 1e-9, href
    await expect(link).to_have_attribute("target", "_blank")
    assert {"noopener", "noreferrer"} <= set((await link.get_attribute("rel")).split())
    return href


async def assert_navigation(page):
    dialog = dialog_for(page)
    await expect(dialog.get_by_role("heading", name=LIBRARY["name"], exact=True)).to_be_visible()
    href = await assert_walking_link(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True), LIBRARY)
    await expect(dialog.get_by_role("link", name="查看地點資料來源（另開分頁）", exact=True)).to_have_attribute(
        "href", LIBRARY["source"]
    )
    return href


def camera_status(dialog):
    """The accessible readout combines bearing and zoom in one live region."""
    return dialog.get_by_role("group", name="調整空間視角", exact=True).get_by_role("status")


async def expect_zoom_status(dialog, zoom_percent):
    # Test the same accessible element users see, not a removed zoom-only node.
    await expect(camera_status(dialog)).to_have_text(
        re.compile(rf"^視角方位 (?:0|[1-9][0-9]{{0,2}})° · 縮放 {zoom_percent}%$")
    )


async def camera_readout(page):
    """Read the visible compass and accessible camera status, not renderer internals."""
    dialog = dialog_for(page)
    await expect(dialog.get_by_text("畫面北向", exact=True)).to_be_visible()
    transform = await dialog.get_by_role("group", name="調整空間視角", exact=True).locator("svg g").get_attribute("transform")
    match = re.fullmatch(r"rotate\(([-+\d.eE]+) 20 20\)", transform or "")
    assert match, f"Compass does not expose a rendered rotation: {transform}"
    status_text = (await camera_status(dialog).inner_text()).strip()
    readout = re.fullmatch(r"視角方位 (\d{1,3})° · 縮放 (\d+)%", status_text)
    assert readout and 0 <= int(readout[1]) < 360, f"Invalid camera status: {status_text}"
    return {"northDegrees": float(match[1]), "zoomPercent": int(readout[2])}


async def assert_same_scene(page, canvas, context, selected):
    await expect(page.locator(CANVAS)).to_have_count(1)
    await expect(selector_for(page)).to_have_value(selected)
    state = await page.locator(CANVAS).evaluate("""(current, previous) => ({
      sameCanvas: current === previous.canvas,
      sameContext: current.getContext('webgl2') === previous.context,
      lost: current.getContext('webgl2').isContextLost(),
      contexts: window.__campusSpatialProbe.contexts,
    })""", {"canvas": canvas, "context": context})
    assert state == {"sameCanvas": True, "sameContext": True, "lost": False, "contexts": 1}, state


async def assert_idle_renderer(page):
    # Both GPU work and scheduled callbacks must stop. Counting draws alone could
    # miss an empty requestAnimationFrame loop. These wrappers call the originals.
    await page.wait_for_timeout(650)
    before = await page.evaluate("""() => {
      const { clears, draws, rafRequested, rafExecuted, rafPending } = window.__campusSpatialProbe;
      return { clears, draws, rafRequested, rafExecuted, rafPending };
    }""")
    await page.wait_for_timeout(250)
    after = await page.evaluate("""() => {
      const { clears, draws, rafRequested, rafExecuted, rafPending } = window.__campusSpatialProbe;
      return { clears, draws, rafRequested, rafExecuted, rafPending };
    }""")
    assert after == before and after["rafPending"] == 0, {"before": before, "after": after}
    return after


async def wait_for_repaint(page, before):
    await page.wait_for_function("before => window.__campusSpatialProbe.clears > before", arg=before)


async def canvas_fingerprint(page):
    return hashlib.sha256(await page.locator(CANVAS).screenshot()).hexdigest()


async def camera_controls(page, _requests, _resources):
    await open_explorer(page)
    dialog = dialog_for(page)
    host = scene_host(page)
    selected = await selector_for(page).input_value()
    canvas = await page.locator(CANVAS).element_handle()
    context = await canvas.evaluate_handle("canvas => canvas.getContext('webgl2')")
    await assert_idle_renderer(page)
    initial = await camera_readout(page)
    assert initial["zoomPercent"] == 100 and 0 < initial["northDegrees"] < 90, initial
    baseline = await canvas_fingerprint(page)
    states = {"initial": initial}

    async def click_camera(name):
        before = await clears(page)
        await dialog.get_by_role("button", name=name, exact=True).click()
        await wait_for_repaint(page, before)
        await assert_same_scene(page, canvas, context, selected)
        return await camera_readout(page)

    states["right"] = await click_camera("向右旋轉")
    assert abs(states["right"]["northDegrees"] - initial["northDegrees"]) > 1
    assert await canvas_fingerprint(page) != baseline, "Rotation changed the UI but not the WebGL view"
    states["left"] = await click_camera("向左旋轉")
    assert abs(states["left"]["northDegrees"] - initial["northDegrees"]) < 1e-7
    states["zoomIn"] = await click_camera("放大空間圖")
    assert states["zoomIn"]["zoomPercent"] == 125
    assert await canvas_fingerprint(page) != baseline, "Zoom changed the UI but not the WebGL view"
    assert (await click_camera("縮小空間圖"))["zoomPercent"] == 100

    await host.focus()
    await expect(host).to_be_focused()
    # A keyboard event activates the visible-focus treatment on the scene.
    await page.keyboard.press("Home")
    await expect_zoom_status(dialog, 100)
    await page.wait_for_timeout(100)
    assert abs((await camera_readout(page))["northDegrees"]) < 1e-7
    focus = await host.evaluate("""el => ({
      visible: el.matches(':focus-visible'),
      outline: getComputedStyle(el).outlineStyle,
      width: parseFloat(getComputedStyle(el).outlineWidth),
    })""")
    assert focus["visible"] and focus["outline"] != "none" and focus["width"] >= 2, focus
    for key, expected_zoom in [("ArrowLeft", 100), ("ArrowRight", 100),
                               ("Shift+Equal", 125), ("Minus", 100)]:
        before = await clears(page)
        await page.keyboard.press(key)
        await wait_for_repaint(page, before)
        state = await camera_readout(page)
        assert state["zoomPercent"] == expected_zoom, {"key": key, **state}
        if key == "ArrowLeft":
            assert abs(state["northDegrees"]) > 1
        if key == "ArrowRight":
            assert abs(state["northDegrees"]) < 1e-7
        await expect(host).to_be_focused()
        await assert_same_scene(page, canvas, context, selected)
        states[key] = state

    # Native disabled buttons leave the tab order. Verify both the displayed
    # zoom bounds and the actual focus order, not stale aria-disabled semantics.
    for name, bound, key, before_name, after_name in [
        ("放大空間圖", 250, "Shift+Equal", "縮小空間圖", "回到北向"),
        ("縮小空間圖", 65, "Minus", "向右旋轉", "放大空間圖"),
    ]:
        button = dialog.get_by_role("button", name=name, exact=True)
        await button.focus()
        for _ in range(12):
            if await button.is_disabled():
                break
            await expect(button).to_be_focused()
            await page.keyboard.press("Enter")
        await expect(button).to_be_disabled()
        await expect(dialog.get_by_role("button", name=after_name, exact=True)).to_be_focused()
        await expect(button).not_to_have_attribute("aria-disabled", "true")
        await expect_zoom_status(dialog, bound)
        await dialog.get_by_role("button", name=before_name, exact=True).focus()
        await page.keyboard.press("Tab")
        await expect(dialog.get_by_role("button", name=after_name, exact=True)).to_be_focused()
        assert (await camera_readout(page))["zoomPercent"] == bound
        states[f"limit{bound}"] = {"zoomPercent": bound, "disabledSkippedByTab": True, "focusHandoff": True}
        await host.focus()
        await page.keyboard.press(key)
        assert (await camera_readout(page))["zoomPercent"] == bound
        await assert_same_scene(page, canvas, context, selected)

    # Home restores north without losing the current (minimum) zoom.
    await page.keyboard.press("ArrowLeft")
    await page.keyboard.press("Home")
    await expect_zoom_status(dialog, 65)
    assert abs((await camera_readout(page))["northDegrees"]) < 1e-7
    rotated = await click_camera("向右旋轉")
    await click_camera("放大空間圖")
    await selector_for(page).select_option(LIBRARY["id"])
    selected = LIBRARY["id"]
    await expect_zoom_status(dialog, 100)
    assert abs((await camera_readout(page))["northDegrees"] - rotated["northDegrees"]) < 1e-7
    await assert_same_scene(page, canvas, context, selected)
    await assert_idle_renderer(page)
    await click_camera("放大空間圖")
    await dialog.get_by_role("button", name="看全部地點", exact=True).click()
    await expect_zoom_status(dialog, 100)
    assert abs((await camera_readout(page))["northDegrees"] - rotated["northDegrees"]) < 1e-7
    await assert_same_scene(page, canvas, context, selected)
    await assert_idle_renderer(page)
    await click_camera("放大空間圖")
    states["northReset"] = await click_camera("回到北向")
    assert states["northReset"] == {"northDegrees": 0, "zoomPercent": 125}
    restore = dialog.get_by_role("button", name="還原 100% 縮放", exact=True)
    await restore.focus()
    before = await clears(page)
    await page.keyboard.press("Space")
    await wait_for_repaint(page, before)
    await assert_same_scene(page, canvas, context, selected)
    states["restoreZoomButton"] = await camera_readout(page)
    assert states["restoreZoomButton"] == {"northDegrees": 0, "zoomPercent": 100}
    await expect(restore).to_be_disabled()
    await expect(dialog.get_by_role("button", name="北向 100%", exact=True)).to_be_focused()
    states["restoreZoomFocusHandoff"] = True
    await click_camera("放大空間圖")
    await host.focus()
    before = await clears(page)
    await page.keyboard.press("0")
    await wait_for_repaint(page, before)
    states["restoreZoomKey"] = await camera_readout(page)
    assert states["restoreZoomKey"] == {"northDegrees": 0, "zoomPercent": 100}
    await assert_same_scene(page, canvas, context, selected)
    idle = await assert_idle_renderer(page)
    await page.screenshot(path=str(OUT / "camera-controls.png"))
    await context.dispose()
    await canvas.dispose()
    return {"readouts": states, "sameCanvasAndContext": True, "zoomBounds": [65, 250],
            "selectionAndOverviewResetZoom": True, "keyboardFocus": focus, "idle": idle}


async def touch_camera(page, _requests, _resources):
    await page.emulate_media(reduced_motion="reduce")
    await open_explorer(page)
    host = scene_host(page)
    await host.scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    selected = await selector_for(page).input_value()
    canvas = await page.locator(CANVAS).element_handle()
    context = await canvas.evaluate_handle("canvas => canvas.getContext('webgl2')")
    await host.evaluate("""host => {
      window.__campusSpatialProbe.touchInputs = [];
      host.addEventListener('pointerdown', event => {
        window.__campusSpatialProbe.touchInputs.push({ trusted: event.isTrusted, type: event.pointerType });
      });
    }""")
    touch_action = await host.evaluate("el => getComputedStyle(el).touchAction")
    assert "pan-y" in touch_action and "pinch-zoom" in touch_action, touch_action
    scroller = await host.evaluate_handle("""host => {
      for (let el = host.parentElement; el; el = el.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1) {
          return el;
        }
      }
      throw new Error('The mobile dialog has no scrollable content');
    }""")
    session = await page.context.new_cdp_session(page)

    async def swipe(horizontal):
        point = await host.evaluate("""host => {
          const rect = host.getBoundingClientRect();
          for (const fy of [0.72, 0.58, 0.44]) for (const fx of [0.2, 0.3, 0.4]) {
            const x = rect.left + rect.width * fx;
            const y = rect.top + rect.height * fy;
            const hit = document.elementFromPoint(x, y);
            if (hit && host.contains(hit) && !hit.closest('button, a, input, select, textarea')) {
              return { x, y, dx: rect.width * 0.35, dy: -Math.min(rect.height * 0.4, y - rect.top - 12) };
            }
          }
          throw new Error('No unobstructed scene surface for a genuine touch gesture');
        }""")
        assert point["dx"] > 50 and -point["dy"] > 60, point
        await session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [
            {"x": point["x"], "y": point["y"], "id": 1, "radiusX": 2, "radiusY": 2}
        ]})
        try:
            for step in range(1, 9):
                await session.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [
                    {"x": point["x"] + (point["dx"] * step / 8 if horizontal else 0),
                     "y": point["y"] + (0 if horizontal else point["dy"] * step / 8),
                     "id": 1, "radiusX": 2, "radiusY": 2}
                ]})
                await page.wait_for_timeout(24)
        finally:
            await session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    initial = await camera_readout(page)
    initial_scroll = await scroller.evaluate("el => el.scrollTop")
    before = await clears(page)
    await swipe(horizontal=True)
    await wait_for_repaint(page, before)
    horizontal = await camera_readout(page)
    assert abs(horizontal["northDegrees"] - initial["northDegrees"]) > 1, horizontal
    assert horizontal["zoomPercent"] == initial["zoomPercent"]
    assert abs(await scroller.evaluate("el => el.scrollTop") - initial_scroll) <= 3
    await assert_same_scene(page, canvas, context, selected)
    await assert_idle_renderer(page)
    await page.screenshot(path=str(OUT / "camera-touch.png"))

    await swipe(horizontal=False)
    await page.wait_for_function(
        "args => args.el.scrollTop > args.before + 30", arg={"el": scroller, "before": initial_scroll}
    )
    vertical_scroll = await scroller.evaluate("el => el.scrollTop")
    assert vertical_scroll > initial_scroll + 30, {"before": initial_scroll, "after": vertical_scroll}
    assert await camera_readout(page) == horizontal, "Vertical scrolling also changed the camera"
    await assert_same_scene(page, canvas, context, selected)
    inputs = await page.evaluate("window.__campusSpatialProbe.touchInputs")
    assert len(inputs) == 2 and all(item == {"trusted": True, "type": "touch"} for item in inputs), inputs
    idle = await assert_idle_renderer(page)
    await session.detach()
    await scroller.dispose()
    await context.dispose()
    await canvas.dispose()
    return {"touchAction": touch_action, "nativeTouchInputs": inputs,
            "horizontalRotation": {"before": initial, "after": horizontal},
            "verticalScroll": {"before": initial_scroll, "after": vertical_scroll}, "idle": idle}


async def open_map_fixture(page, school, query):
    await page.goto(urljoin(page.url, "map.html") + "?" + urlencode({"schoolId": school, "query": query}),
                    wait_until="networkidle")
    result = page.get_by_role("region", name="教室定位結果", exact=True)
    await expect(result.get_by_role("heading", name=query, exact=True)).to_be_visible()
    await expect(page.locator(".leaflet-container")).to_be_visible()
    assert not await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1"), (
        "Map fixture overflows its viewport"
    )
    return result


async def classroom_unique(page, requests, resources):
    result = await open_map_fixture(page, "pu", "主顧303")
    await expect(result).to_contain_text("可對應「主顧樓」的位置。抵達後請依課表與現場標示確認教室。")
    details = page.get_by_role("region", name="地點詳情", exact=True)
    await expect(details.get_by_role("heading", name=ZHUGU["name"], exact=True)).to_be_visible()
    href = await assert_walking_link(details.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True), ZHUGU)
    await expect(page.locator(".leaflet-tile-loaded").first).to_be_visible()
    eager = resources.intersection(urlparse(url).path for url in requests)
    assert not eager, f"MapClient loaded 3D before opening: {sorted(eager)}"
    await page.screenshot(path=str(OUT / "map-classroom-unique.png"), full_page=True)
    await open_explorer(page)
    await expect(selector_for(page)).to_have_value(ZHUGU["id"])
    await expect(selector_for(page).locator("option")).to_have_count(1)
    await expect(dialog_for(page).get_by_role("heading", name=ZHUGU["name"], exact=True)).to_be_visible()
    await assert_walking_link(dialog_for(page).get_by_role("link", name="開啟步行導航（另開分頁）", exact=True), ZHUGU)
    graphics = await assert_webgl(page)
    await dialog_for(page).get_by_role("button", name="在平面地圖查看", exact=True).click()
    await expect(dialog_for(page)).to_have_count(0)
    await expect(details.get_by_role("heading", name=ZHUGU["name"], exact=True)).to_be_visible()

    # The user explicitly clears the classroom filter before choosing another POI.
    await page.get_by_role("button", name="看整個校園", exact=True).click()
    await open_explorer(page)
    assert await selector_for(page).locator("option").count() > 2
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_navigation(page)
    await dialog_for(page).get_by_role("button", name="在平面地圖查看", exact=True).click()
    await expect(details.get_by_role("heading", name=LIBRARY["name"], exact=True)).to_be_visible()
    await assert_walking_link(details.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True), LIBRARY)
    return {"query": "主顧303", "resolvedBuilding": ZHUGU, "navigationHref": href,
            "webgl": graphics, "selectionReturnedToMap": LIBRARY["id"]}


async def classroom_verified_code(page, _requests, _resources):
    result = await open_map_fixture(page, "pu", "PH303")
    await expect(result).to_contain_text("可對應「主顧樓」的位置。")
    details = page.get_by_role("region", name="地點詳情", exact=True)
    await expect(details.get_by_role("heading", name=ZHUGU["name"], exact=True)).to_be_visible()
    href = await assert_walking_link(
        details.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True), ZHUGU
    )
    assert await result.evaluate("""section => {
        const map = document.querySelector('.leaflet-container');
        return map && Boolean(section.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING);
    }"""), "The verified room code should be explained before the map"
    await page.screenshot(path=str(OUT / "map-classroom-verified-code.png"), full_page=True)
    return {"query": "PH303", "verifiedBuilding": ZHUGU, "roomOrFloorInferred": False,
            "navigationHref": href}


async def classroom_published_department_room(page, _requests, _resources):
    # The official department page explicitly lists G215、217、219 as
    # discussion rooms. This checks the existing outdoor marker, not a floor.
    result = await open_map_fixture(page, "pu", "G217")
    await expect(result).to_contain_text("可對應「格倫樓」的位置。")
    await expect(result).to_contain_text("並非已核實的入口或室內教室")
    href = await assert_walking_link(
        result.get_by_role("link", name="使用 Google 地圖前往格倫樓", exact=True), GELUN
    )
    apple_link = result.get_by_role("link", name="使用 Apple 地圖前往格倫樓", exact=True)
    apple_href = await apple_link.get_attribute("href")
    apple_url = urlparse(apple_href)
    apple_params = parse_qs(apple_url.query)
    assert (apple_url.scheme, apple_url.netloc, apple_url.path) == ("https", "maps.apple.com", "/"), apple_href
    assert apple_params.get("dirflg") == ["w"] and "saddr" not in apple_params, apple_href
    assert [float(v) for v in apple_params["daddr"][0].split(",")] == [GELUN["lat"], GELUN["lng"]], apple_href
    await expect(apple_link).to_have_attribute("target", "_blank")
    assert {"noopener", "noreferrer"} <= set((await apple_link.get_attribute("rel")).split())
    details = page.get_by_role("region", name="地點詳情", exact=True)
    await expect(details.get_by_role("heading", name=GELUN["name"], exact=True)).to_be_visible()
    await open_explorer(page)
    await expect(selector_for(page)).to_have_value(GELUN["id"])
    await expect(selector_for(page).locator("option")).to_have_count(1)
    await assert_walking_link(dialog_for(page).get_by_role("link", name="開啟步行導航（另開分頁）", exact=True), GELUN)
    graphics = await assert_webgl(page)
    await page.screenshot(path=str(OUT / "map-classroom-published-department-room.png"), full_page=True)
    await page.keyboard.press("Escape")
    await expect(dialog_for(page)).to_have_count(0)

    # Unknown adjacent numbers must not inherit the published room identity.
    unknown = await open_map_fixture(page, "pu", "G218")
    await expect(unknown).to_contain_text("目前地點資料無法確認這間教室的位置。")
    await expect(page.get_by_role("region", name="地點詳情", exact=True)).to_have_count(0)
    await expect(unknown.get_by_role("link", name="使用 Google 地圖前往格倫樓", exact=True)).to_have_count(0)
    await expect(unknown.get_by_role("link", name="使用 Apple 地圖前往格倫樓", exact=True)).to_have_count(0)

    # A different school must not inherit the Providence published-code alias.
    foreign = await open_map_fixture(page, "qa-campus", "G217")
    await expect(foreign).to_contain_text("目前地點資料無法確認這間教室的位置。")
    await expect(page.get_by_role("region", name="地點詳情", exact=True)).to_have_count(0)
    await expect(foreign.get_by_role("link", name="使用 Google 地圖前往格倫樓", exact=True)).to_have_count(0)
    await expect(foreign.get_by_role("link", name="使用 Apple 地圖前往格倫樓", exact=True)).to_have_count(0)
    return {"query": "G217", "resolvedBuilding": GELUN, "navigationHref": href,
            "appleNavigationHref": apple_href, "webgl": graphics,
            "unknownAdjacentCodeRejected": True, "foreignCampusCodeRejected": True,
            "roomOrFloorInferred": False}


async def assert_entrance_limits(card):
    """The published positions must not imply a verified entrance or path."""
    warning = card.get_by_text(
        "避難層出入口不代表日常或無障礙通行已確認。"
        "入口座標與當日開放狀態尚未核實，導航仍以目前的建築標記為目的地，請依現場標示確認。",
        exact=True,
    )
    await expect(warning).to_be_visible()
    assert await warning.evaluate("el => el.closest('details') === null")
    warning_id = await warning.get_attribute("id")
    assert warning_id
    await expect(card).to_have_attribute("aria-describedby", warning_id)
    assert await warning.evaluate("el => document.getElementById(el.id) === el")


async def classroom_destination_first(page, _requests, _resources):
    result = await open_map_fixture(page, "pu", "PH303")
    search = page.get_by_role("searchbox", name="搜尋地點", exact=True)
    await result.get_by_role("button", name="選擇步行起點", exact=True).click()
    await expect(search).to_have_value("")
    await expect(search).to_be_focused()
    pending = page.get_by_role("region", name="已選擇步行終點", exact=True)
    details = page.get_by_role("region", name="地點詳情", exact=True)
    route_card = page.get_by_role("region", name="步行導航", exact=True)
    await expect(pending).to_contain_text("已設定「主顧樓」為終點")
    pending_reference = pending.get_by_role("region", name="校方出入口參考", exact=True)
    await expect(pending_reference).to_be_visible()
    assert await pending_reference.get_by_role("listitem").all_text_contents() == ["1 樓西側"]
    await assert_entrance_limits(pending_reference)
    await expect(page.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(1)
    await expect(route_card).to_have_count(0)
    await expect(details.get_by_role("button", name="設為起點", exact=True)).to_be_disabled()
    google = await assert_walking_link(
        pending.get_by_role("link", name="在 Google 地圖選擇起點（另開分頁）", exact=True), ZHUGU
    )
    apple_link = pending.get_by_role("link", name="在 Apple 地圖選擇起點（另開分頁）", exact=True)
    apple = await apple_link.get_attribute("href")
    parsed = urlparse(apple)
    params = parse_qs(parsed.query)
    assert (parsed.scheme, parsed.netloc, parsed.path) == ("https", "maps.apple.com", "/"), apple
    assert params.get("dirflg") == ["w"] and "saddr" not in params, apple
    assert [float(v) for v in params["daddr"][0].split(",")] == [ZHUGU["lat"], ZHUGU["lng"]], apple
    await expect(apple_link).to_have_attribute("target", "_blank")
    assert {"noopener", "noreferrer"} <= set((await apple_link.get_attribute("rel")).split())
    await search.fill(LIBRARY["name"])
    await expect(pending).to_contain_text("已設定「主顧樓」為終點")
    await page.screenshot(path=str(OUT / "map-classroom-destination-first.png"), full_page=True)
    await page.get_by_role("button", name="查看蓋夏圖書館", exact=True).click()
    await expect(pending_reference).to_be_visible()
    await expect(details.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(0)
    await details.get_by_role("button", name="設為起點", exact=True).click()
    await expect(pending).to_have_count(0)
    heading = route_card.get_by_role("heading", name="蓋夏圖書館 → 主顧樓", exact=True)
    await expect(heading).to_be_focused()
    route_href = await route_card.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True).get_attribute("href")
    route_params = parse_qs(urlparse(route_href).query)
    assert route_params.get("travelmode") == ["walking"], route_href
    assert [float(v) for v in route_params["origin"][0].split(",")] == [LIBRARY["lat"], LIBRARY["lng"]], route_href
    assert [float(v) for v in route_params["destination"][0].split(",")] == [ZHUGU["lat"], ZHUGU["lng"]], route_href
    await expect(route_card).to_contain_text("直線距離")
    await expect(route_card).to_contain_text("不代表已核實的建築入口")
    confirmed_reference = route_card.get_by_role("region", name="校方出入口參考", exact=True)
    await expect(confirmed_reference).to_be_visible()
    assert await confirmed_reference.get_by_role("listitem").all_text_contents() == ["1 樓西側"]
    await expect(page.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(1)
    confirmed_apple_link = route_card.get_by_role("link", name="使用 Apple 地圖規劃路線（另開分頁）", exact=True)
    confirmed_apple = await confirmed_apple_link.get_attribute("href")
    confirmed_params = parse_qs(urlparse(confirmed_apple).query)
    assert confirmed_params.get("dirflg") == ["w"], confirmed_apple
    assert [float(v) for v in confirmed_params["saddr"][0].split(",")] == [LIBRARY["lat"], LIBRARY["lng"]], confirmed_apple
    assert [float(v) for v in confirmed_params["daddr"][0].split(",")] == [ZHUGU["lat"], ZHUGU["lng"]], confirmed_apple
    await page.screenshot(path=str(OUT / "map-classroom-confirmed-route.png"), full_page=True)
    swap = route_card.get_by_role("button", name="交換起點與終點", exact=True)
    await swap.click()
    await expect(route_card.get_by_role("heading", name="主顧樓 → 蓋夏圖書館", exact=True)).to_be_visible()
    await expect(confirmed_reference).to_have_count(0)
    await expect(page.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(0)
    swapped_apple = parse_qs(urlparse(await confirmed_apple_link.get_attribute("href")).query)
    assert [float(v) for v in swapped_apple["daddr"][0].split(",")] == [LIBRARY["lat"], LIBRARY["lng"]], swapped_apple
    await swap.click()
    await expect(confirmed_reference).to_be_visible()
    assert await confirmed_reference.get_by_role("listitem").all_text_contents() == ["1 樓西側"]
    await route_card.get_by_role("button", name="清除路線", exact=True).click()
    await expect(route_card).to_have_count(0)
    await expect(search).to_be_focused()
    assert not await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    return {"query": "PH303", "destination": ZHUGU["id"], "origin": LIBRARY["id"],
            "pendingGoogleHref": google, "pendingAppleHref": apple, "confirmedGoogleHref": route_href,
            "sameEndpointBlocked": True, "focusRestored": True, "externalServiceOpened": False,
            "destinationEntranceReference": ["1 樓西側"], "referenceUnique": True,
            "referenceRemovedForUnsourcedDestination": True, "confirmedAppleHref": confirmed_apple}


async def classroom_ambiguous(page, _requests, _resources):
    result = await open_map_fixture(page, "qa-campus", "測試教學101")
    await expect(result).to_contain_text("有多個相符地點，請核對位置後選擇。")
    await expect(result.get_by_role("button", name="選擇候選 1：測試教學大樓", exact=True)).to_be_visible()
    second = result.get_by_role("button", name="選擇候選 2：測試教學大樓", exact=True)
    await expect(second).to_be_visible()
    await expect(page.get_by_role("region", name="地點詳情", exact=True)).to_have_count(0)
    await expect(page.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True)).to_have_count(0)
    await open_explorer(page)
    await expect(selector_for(page)).to_have_value("")
    await expect(dialog_for(page).get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
    await expect(dialog_for(page).get_by_role("button", name="在平面地圖查看", exact=True)).to_have_count(0)
    await page.keyboard.press("Escape")
    await expect(dialog_for(page)).to_have_count(0)
    await expect(page.get_by_role("region", name="地點詳情", exact=True)).to_have_count(0)
    await second.click()
    details = page.get_by_role("region", name="地點詳情", exact=True)
    await expect(details.get_by_role("heading", name="測試教學大樓", exact=True)).to_be_visible()
    await expect(details).to_contain_text("測試候選：西側")
    href = await assert_walking_link(details.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True),
                                     {"lat": 24.225, "lng": 120.582})
    return {"query": "測試教學101", "candidateCount": 2, "noAutomaticSelection": True,
            "explicitCandidate": 2, "navigationHref": href, "data": "clearly labelled synthetic candidates"}


async def classroom_unknown(page, _requests, _resources):
    result = await open_map_fixture(page, "pu", "ZZ303")
    await expect(result).to_contain_text("目前地點資料無法確認這間教室的位置。")
    await expect(page.get_by_role("region", name="地點詳情", exact=True)).to_have_count(0)
    await expect(page.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True)).to_have_count(0)
    await expect(page.get_by_role("button", name="空間導覽", exact=True)).to_have_count(0)
    official = result.get_by_role("link", name="核對校方地圖（另開分頁）", exact=True)
    href = "https://gnl.pu.edu.tw/p/426-1007-8.php?Lang=zh-tw"
    await expect(official).to_have_attribute("href", href)
    assert await result.evaluate("""section => {
        const map = document.querySelector('.leaflet-container');
        return map && Boolean(section.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING);
    }"""), "Unknown-room recovery should appear above the map"
    await page.screenshot(path=str(OUT / "map-classroom-unknown.png"), full_page=True)
    await result.get_by_role("button", name="修改教室名稱", exact=True).click()
    search = page.get_by_role("searchbox", name="搜尋地點", exact=True)
    await expect(search).to_be_focused()
    selection = await search.evaluate("el => [el.selectionStart, el.selectionEnd, el.value.length]")
    assert selection == [0, 5, 5], selection
    return {"query": "ZZ303", "noInventedDestination": True, "officialMapHref": href,
            "recoveryBeforeMap": True, "editFocusAndSelection": True}


async def desktop(page, requests, resources):
    eager = resources.intersection(urlparse(url).path for url in requests)
    assert not eager, f"3D code loaded before opening: {sorted(eager)}"
    await expect(page.locator(CANVAS)).to_have_count(0)
    launcher = page.get_by_role("button", name="空間導覽", exact=True)
    await launcher.focus()
    await page.keyboard.press("Enter")
    dialog = dialog_for(page)
    await expect(dialog).to_be_visible()
    close = dialog.get_by_role("button", name="關閉視窗", exact=True)
    await expect(close).to_be_focused()
    await expect(close).to_be_in_viewport()
    assert await dialog.evaluate("el => el.matches(':modal')"), "Dialog is not native-modal"

    # Native showModal makes the background inert without setting an inert attribute.
    assert not await page.get_by_role("button", name="背景操作測試", include_hidden=True).evaluate(
        "el => { el.focus(); return document.activeElement === el; }"
    ), "The background accepted focus while the modal was open"
    await ready(page)
    await expect(selector_for(page)).to_have_value("")
    await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
    loaded = resources.intersection(urlparse(url).path for url in requests)
    assert loaded, "Opening the explorer did not request its real lazy scene chunk"
    graphics = await assert_webgl(page)
    layout = await assert_layout(page)
    await page.screenshot(path=str(OUT / "desktop-overview.png"))
    search = dialog.get_by_role("searchbox", name="搜尋導覽地點", exact=True)
    clear_search = dialog.get_by_role("button", name="清除地點搜尋", exact=True)
    await expect(clear_search).to_be_disabled()
    await search.fill(LIBRARY["name"])
    await expect(selector_for(page)).to_have_value("")
    await expect(selector_for(page).locator(f'option[value="{LIBRARY["id"]}"]')).to_have_count(1)
    await expect(selector_for(page).locator(f'option[value="{ZHUGU["id"]}"]')).to_have_count(0)
    await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
    await selector_for(page).select_option(LIBRARY["id"])
    await search.fill("不存在的合成測試地點")
    await expect(dialog.get_by_text("沒有符合的地點，請調整關鍵字。", exact=False)).to_be_visible()
    await expect(selector_for(page)).to_have_value(LIBRARY["id"])
    await assert_navigation(page)
    await expect(clear_search).to_be_enabled()
    await clear_search.click()
    await expect(search).to_have_value("")
    await expect(search).to_be_focused()
    await expect(clear_search).to_be_disabled()
    await expect(selector_for(page).locator(f'option[value="{ZHUGU["id"]}"]')).to_have_count(1)
    await expect(selector_for(page)).to_have_value(LIBRARY["id"])
    await assert_navigation(page)
    await assert_layout(page)
    source = dialog.get_by_role("link", name="查看地點資料來源（另開分頁）", exact=True)
    safety = dialog.get_by_role("region", name="校方校園安全與無障礙參考", exact=True)
    guide = safety.get_by_role("link", name="校方無障礙設施位置資料（PDF）（另開分頁）", exact=True)
    last = safety.get_by_role("link", name="校方校園安全走廊（PDF 第 5 頁）（另開分頁）", exact=True)
    # Campus-wide links follow the selected-place actions. Verify the actual
    # keyboard order in both directions before checking native modal wrapping.
    await source.focus()
    await expect(source).to_be_focused()
    await page.keyboard.press("Tab")
    await expect(guide).to_be_focused()
    await page.keyboard.press("Tab")
    await expect(last).to_be_focused()
    await assert_native_tab_boundary(page, "Tab", close)
    await assert_native_tab_boundary(page, "Shift+Tab", last)
    await page.keyboard.press("Shift+Tab")
    await expect(guide).to_be_focused()
    await page.keyboard.press("Shift+Tab")
    await expect(source).to_be_focused()

    await page.wait_for_timeout(650)
    marker = page.locator("[data-spatial-marker]:visible").first
    marker_id = await marker.get_attribute("data-spatial-marker")
    # Same-name markers include category/ordinal labels; the detail heading
    # must still match the raw name of the exact selected fixture ID.
    marker_name = await page.evaluate(
        "id => window.__campusSpatialFixturePlaceNames?.[id] ?? null", marker_id
    )
    assert isinstance(marker_name, str) and marker_name, f"Unknown fixture marker: {marker_id!r}"
    await marker.click()
    await expect(selector_for(page)).to_have_value(marker_id)
    await expect(dialog.get_by_role("heading", name=marker_name, exact=True)).to_be_visible()

    await selector_for(page).select_option(LIBRARY["id"])
    href = await assert_navigation(page)
    await page.wait_for_timeout(650)
    before = hashlib.sha256(await page.locator(CANVAS).screenshot()).hexdigest()
    overhead = dialog.get_by_role("button", name="俯視", exact=True)
    await overhead.click()
    await expect(overhead).to_have_attribute("aria-pressed", "true")
    await page.wait_for_timeout(650)
    after = hashlib.sha256(await page.locator(CANVAS).screenshot()).hexdigest()
    assert before != after, "Overhead control did not change the rendered WebGL view"
    await page.screenshot(path=str(OUT / "desktop.png"))

    options = await selector_for(page).locator("option").evaluate_all(
        "nodes => nodes.map(el => ({ id: el.value, name: el.textContent }))"
    )
    assert len(options) > 2
    progress = dialog.get_by_role("slider", name=re.compile(r"^導覽進度"))
    await progress.focus()
    await page.keyboard.press("Home")
    await expect(selector_for(page)).to_have_value(options[0]["id"])
    await expect(dialog.get_by_role("button", name="上一個地點", exact=True)).to_be_disabled()
    await page.keyboard.press("ArrowRight")
    await expect(selector_for(page)).to_have_value(options[1]["id"])
    await expect(progress).to_have_attribute(
        "aria-valuetext", f"第 2 個地點，共 {len(options)} 個：{options[1]['name']}"
    )
    await dialog.get_by_role("button", name="下一個地點", exact=True).click()
    await expect(selector_for(page)).to_have_value(options[2]["id"])
    await dialog.get_by_role("button", name="上一個地點", exact=True).click()
    await expect(selector_for(page)).to_have_value(options[1]["id"])
    await progress.focus()
    await page.keyboard.press("End")
    await expect(dialog.get_by_role("button", name="下一個地點", exact=True)).to_be_disabled()
    await dialog.get_by_role("button", name="看全部地點", exact=True).click()
    await expect(dialog.get_by_role("button", name="看全部地點", exact=True)).to_have_attribute(
        "aria-pressed", "true"
    )

    await selector_for(page).select_option(LIBRARY["id"])
    await dialog.get_by_role("button", name="在平面地圖查看", exact=True).click()
    await expect(dialog).to_have_count(0)
    await expect(page.get_by_role("status")).to_have_text(f"已選取：{LIBRARY['name']}")
    await expect(launcher).to_be_focused()
    await launcher.click()
    await ready(page)
    await expect(selector_for(page)).to_have_value(LIBRARY["id"])
    await page.keyboard.press("Escape")
    await expect(dialog).to_have_count(0)
    await expect(launcher).to_be_focused()
    await expect(page.locator(CANVAS)).to_have_count(0)
    return {"lazyOutputs": sorted(loaded), "webgl": graphics, "layout": layout,
            "placeCount": len(options), "navigationHref": href}


async def sourced_building_volumes(page, _requests, _resources):
    """Check that actual Three.js WebGL pixels change when validated building geometry arrives.

    This is a geometrically plausible local fixture tied to the known library way ID,
    not a live OSM response, audited real-world footprint, or façade measurement.
    """
    release = asyncio.Event()
    requests_seen = []
    fixture = {
        "schoolId": "pu",
        "source": "OpenStreetMap",
        "fetchedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "stale": False,
        "buildings": [{
            "poiId": "pu-library",
            "name": "蓋夏圖書館",
            "sourceUrl": LIBRARY["source"],
            "heightMeters": 18,
            "heightBasis": "osm-tag",
            "outline": [
                [120.58131, 24.22624],
                [120.58143, 24.22624],
                [120.58143, 24.22634],
                [120.58131, 24.22634],
            ],
        }],
    }

    async def provide_geometry(route):
        requests_seen.append(route.request.url)
        await release.wait()
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(fixture, ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", provide_geometry)
    await open_explorer(page)
    await selector_for(page).select_option(LIBRARY["id"])
    for _ in range(3):
        await dialog_for(page).get_by_role("button", name="放大空間圖", exact=True).click()
    await assert_idle_renderer(page)
    before = await canvas_fingerprint(page)

    release.set()
    info = dialog_for(page).get_by_text("1 棟公開建築輪廓", exact=False)
    await expect(info).to_be_visible(timeout=15_000)
    await ready(page)
    await assert_idle_renderer(page)
    after = await canvas_fingerprint(page)
    assert before != after, "A source-checked building did not alter the real WebGL pixels"
    assert len(requests_seen) == 1, requests_seen
    await expect(dialog_for(page).get_by_text(f"資料讀取：{fixture['fetchedAt'][:10]}", exact=False)).to_be_visible()
    source_link = dialog_for(page).get_by_role(
        "link", name="查看此棟建築的 OpenStreetMap 原始輪廓", exact=True
    )
    await expect(source_link).to_have_attribute("href", fixture["buildings"][0]["sourceUrl"])
    await expect(source_link).to_have_attribute("target", "_blank")
    await expect(source_link).to_have_attribute("rel", "noopener noreferrer")
    touch_target = await source_link.evaluate("""el => ({
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
    })""")
    assert touch_target["width"] >= 43.5 and touch_target["height"] >= 43.5, (
        f"OSM source link touch target must be at least 44 CSS px: {touch_target}"
    )
    await assert_layout(page)
    await page.screenshot(path=str(OUT / "sourced-building-volume.png"))
    return {
        "geometry": "labelled local OSM-way-aligned fixture, not live OSM",
        "verified": "real WebGL pixels changed after validated 3D building volume",
        "fetchCount": len(requests_seen),
        "source": LIBRARY["source"],
        "webgl": await assert_webgl(page),
    }


def dated_reference_fixture():
    """Replay only checked-in OSM exports, not fabricated campus coordinates."""
    identities = {
        255784268: ("pu-zhugu", "主顧樓"),
        255784049: ("pu-library", "蓋夏圖書館"),
        255783833: ("pu-renyuan", "任垣樓"),
        255783866: ("pu-boduo", "伯鐸樓"),
        255783884: ("pu-wenxing", "文興樓"),
        295684731: ("pu-siyuan", "思源樓"),
    }
    directory = ROOT / "apps/web/src/app/map/fixtures"
    buildings = []
    for filename in ("providence-osm-reference-20261201.json",
                     "providence-teaching-osm-reference-20261201.json"):
        data = json.loads((directory / filename).read_text(encoding="utf-8"))
        assert data["observedDate"] == "2026-12-01"
        nodes = {e["id"]: e for e in data["elements"] if e["type"] == "node"}
        ways = {e["id"]: e for e in data["elements"] if e["type"] == "way"}
        for source in data["sources"]:
            way = ways[source["wayId"]]
            poi_id, name = identities[way["id"]]
            assert way["nodes"][0] == way["nodes"][-1]
            assert way["version"] == source["version"] and way["timestamp"] == source["editedAt"]
            assert "height" not in way.get("tags", {})
            buildings.append({
                "poiId": poi_id, "name": name,
                "sourceUrl": f"https://www.openstreetmap.org/way/{way['id']}",
                "outline": [[nodes[n]["lon"], nodes[n]["lat"]] for n in way["nodes"][:-1]],
                "heightMeters": 12, "heightBasis": "illustrative",
                "osmVersion": way["version"], "osmEditedAt": way["timestamp"],
            })
    assert len(buildings) == len({b["poiId"] for b in buildings}) == 6
    assert sum(len(b["outline"]) for b in buildings) == 64
    return {
        "schoolId": "pu", "source": "OpenStreetMap", "kind": "historical-reference",
        "observedDate": "2026-12-01", "expiresAt": "2026-12-08T00:00:00.000Z",
        "atomicSnapshot": False, "fieldVerified": False,
        "attribution": "© OpenStreetMap contributors",
        "attributionUrl": "https://www.openstreetmap.org/copyright",
        "license": "https://opendatacommons.org/licenses/odbl/1-0/",
        "buildings": buildings,
    }


async def dated_reference_opt_in(page, _requests, _resources):
    # Freeze only wall-clock time within the original retention window;
    # animations, timers, and WebGL remain real. Never extend production expiry.
    await page.clock.set_fixed_time(datetime(2026, 12, 2, tzinfo=timezone.utc))
    fixture = dated_reference_fixture()
    seen = {"live": 0, "reference": 0}
    first_started = asyncio.Event()
    release_first = asyncio.Event()
    first_settled = asyncio.Event()
    cancelled = False

    async def unavailable(route):
        seen["live"] += 1
        await route.fulfill(status=503, headers={"Retry-After": "60"},
                            content_type="application/json", body='{"error":"unavailable"}')

    async def reference(route):
        seen["reference"] += 1
        if seen["reference"] == 1:
            first_started.set()
            try:
                await asyncio.wait_for(release_first.wait(), timeout=10)
                # Attempt to deliver the original response after cancellation.
                # Chromium may have already retired the intercepted request.
                try:
                    await route.fulfill(status=200, content_type="application/json",
                                        body=json.dumps(fixture, ensure_ascii=False))
                except PlaywrightError:
                    if not cancelled:
                        raise
            finally:
                first_settled.set()
            return
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(fixture, ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", unavailable)
    await page.route("**/api/public/providence-footprint-reference", reference)
    await page.emulate_media(reduced_motion="reduce")
    await open_explorer(page)
    await selector_for(page).select_option(LIBRARY["id"])
    dialog = dialog_for(page)
    batch_options = dialog.locator("summary").filter(has_text="分批查看歷史外框")
    await expect(batch_options.or_(dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True)).first).to_be_visible()
    if await batch_options.count():
        await batch_options.click()
    opt_in = dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True)
    await expect(opt_in).to_be_visible()
    for _ in range(3):
        await dialog.get_by_role("button", name="放大空間圖", exact=True).click()
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    before = await canvas_fingerprint(page)
    assert seen == {"live": 1, "reference": 0}, seen
    navigation = await assert_navigation(page)
    # Observe the real fetch's AbortSignal without mocking its implementation.
    await page.evaluate("""() => {
      const original = window.fetch;
      window.__datedReferenceSignals = [];
      window.fetch = function (...args) {
        if (String(args[0]).endsWith('/api/public/providence-footprint-reference')) {
          window.__datedReferenceSignals.push(args[1]?.signal);
        }
        return Reflect.apply(original, this, args);
      };
    }""")
    await opt_in.focus()
    try:
        await page.keyboard.press("Enter")
        cancel = dialog.get_by_role("button", name="取消讀取歷史外框參考", exact=True)
        await expect(cancel).to_be_focused()
        await expect(cancel).to_have_attribute("aria-expanded", "false")
        await asyncio.wait_for(first_started.wait(), timeout=5)
        await page.keyboard.press("Enter")
        await expect(opt_in).to_be_focused()
        await page.wait_for_function("window.__datedReferenceSignals[0]?.aborted === true")
        cancelled = True
        await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_have_count(0)
        await expect(dialog.get_by_role("button", name="重新讀取建築輪廓", exact=True)).to_be_disabled()
        assert await assert_navigation(page) == navigation
    finally:
        release_first.set()
    await asyncio.wait_for(first_settled.wait(), timeout=5)
    await expect(opt_in).to_be_focused()
    await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_have_count(0)
    assert seen == {"live": 1, "reference": 1}, seen
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    await page.screenshot(path=str(OUT / "dated-reference-cancelled.png"))
    await opt_in.focus()
    await page.keyboard.press("Enter")
    hide = dialog.get_by_role("button", name="隱藏歷史建築外框參考", exact=True)
    await expect(hide).to_be_focused()
    await expect(hide).to_have_attribute("aria-expanded", "true")
    await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_be_visible()
    link = dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)
    await expect(link).to_have_attribute("href", LIBRARY["source"])
    await expect(dialog.get_by_text("連結指向目前圖徵，可能已變更", exact=False)).to_be_visible()
    await expect(dialog.get_by_text("所有量體高度皆為示意", exact=False)).to_be_visible()
    assert await assert_navigation(page) == navigation
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    loaded = await canvas_fingerprint(page)
    assert loaded != before, "Opt-in did not change the actual WebGL pixels"
    await page.screenshot(path=str(OUT / "dated-reference-visible.png"))
    await hide.focus()
    await page.keyboard.press("Enter")
    await expect(opt_in).to_be_focused()
    await expect(opt_in).to_have_attribute("aria-expanded", "false")
    await expect(link).to_have_count(0)
    await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_have_count(0)
    assert await assert_navigation(page) == navigation
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    hidden = await canvas_fingerprint(page)
    assert hidden != loaded, "Hiding the reference did not change actual WebGL pixels"
    assert seen == {"live": 1, "reference": 2}, seen
    await page.screenshot(path=str(OUT / "dated-reference-hidden.png"))
    return {"requests": seen, "source": "six checked-in dated OSM ways, 64 vertices",
            "illustrativeHeights": True, "navigationUnchanged": True,
            "keyboardFocusPreserved": True, "cancelledRequestSignalAborted": True,
            "explicitRetryAfterCancel": True, "canvasChangedOnOptInAndHide": True,
            "webgl": await assert_webgl(page)}


def east_reference_fixture():
    """Replay the independent December 3 OSM exports without inferring heights."""
    data = json.loads((ROOT / "apps/web/src/app/map/fixtures/providence-east-teaching-osm-reference-20261203.json").read_text(encoding="utf-8"))
    assert data["observedDate"] == "2026-12-03"
    identities = {
        255784254: ("pu-gelun", "格倫樓"),
        255784368: ("pu-fangji", "方濟樓"),
        293503497: ("pu-jingan", "靜安樓"),
    }
    nodes = {e["id"]: e for e in data["elements"] if e["type"] == "node"}
    ways = {e["id"]: e for e in data["elements"] if e["type"] == "way"}
    buildings = []
    for source in data["sources"]:
        way = ways[source["wayId"]]
        poi_id, name = identities[way["id"]]
        ring = way["nodes"]
        assert ring[0] == ring[-1] and len(set(ring[:-1])) == len(ring) - 1
        assert way["tags"]["name"] == name and "height" not in way["tags"]
        assert way["version"] == source["version"] and way["timestamp"] == source["editedAt"]
        buildings.append({
            "poiId": poi_id, "name": name,
            "sourceUrl": f"https://www.openstreetmap.org/way/{way['id']}",
            "outline": [[nodes[n]["lon"], nodes[n]["lat"]] for n in ring[:-1]],
            "heightMeters": 12, "heightBasis": "illustrative",
            "osmVersion": way["version"], "osmEditedAt": way["timestamp"],
        })
    assert {b["poiId"] for b in buildings} == {p[0] for p in identities.values()}
    assert len(buildings) == 3 and sum(len(b["outline"]) for b in buildings) == 33
    return {
        **dated_reference_fixture(),
        "observedDate": "2026-12-03", "expiresAt": "2026-12-10T00:00:00.000Z",
        "buildings": buildings,
    }


async def east_reference_switch_and_expiry(page, _requests, _resources):
    """Real mobile Chromium rendering, distinct dated batches and expiry."""
    await page.clock.set_fixed_time(datetime(2026, 12, 4, tzinfo=timezone.utc))
    await page.emulate_media(reduced_motion="reduce")
    east = east_reference_fixture()
    seen = {"live": 0, "original": 0, "east": 0}

    async def return_to_scene():
        # Expanded batch controls can move the scene out of the viewport.
        # Geometry changes then defer canvas creation until the scene is visible.
        # Require automatic recovery; never click the manual WebGL fallback.
        await page.locator(SCENE).scroll_into_view_if_needed()
        await ready(page)
        await page.locator(CANVAS).scroll_into_view_if_needed()
        await assert_idle_renderer(page)
        await assert_webgl(page)

    async def unavailable(route):
        seen["live"] += 1
        await route.fulfill(status=503, headers={"Retry-After": "60"},
                            content_type="application/json", body='{"error":"unavailable"}')

    async def original(route):
        seen["original"] += 1
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(dated_reference_fixture(), ensure_ascii=False))

    async def new_batch(route):
        seen["east"] += 1
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(east, ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", unavailable)
    await page.route("**/api/public/providence-footprint-reference", original)
    await page.route("**/api/public/providence-east-teaching-reference", new_batch)
    await open_explorer(page)
    await selector_for(page).select_option("pu-gelun")
    dialog = dialog_for(page)
    batch_options = dialog.locator("summary").filter(has_text="分批查看歷史外框")
    await expect(batch_options.or_(dialog.get_by_role("button", name="查看 12/03 歷史建築外框", exact=True)).first).to_be_visible()
    if await batch_options.count():
        await batch_options.click()
    east_button = dialog.get_by_role("button", name="查看 12/03 歷史建築外框", exact=True)
    await expect(east_button).to_be_visible()
    assert seen == {"live": 1, "original": 0, "east": 0}, seen
    for _ in range(3):
        await dialog.get_by_role("button", name="放大空間圖", exact=True).click()
    await return_to_scene()
    before = await canvas_fingerprint(page)
    await east_button.click()
    await expect(dialog.get_by_text("3 棟歷史建築外框參考", exact=True)).to_be_visible()
    await expect(dialog.get_by_text("資料日期：2026-12-03", exact=False)).to_be_visible()
    await expect(dialog.get_by_text("所有量體高度皆為示意", exact=False)).to_be_visible()
    await expect(dialog.get_by_role("link", name="© OpenStreetMap 貢獻者")).to_have_attribute(
        "href", "https://www.openstreetmap.org/copyright")
    await return_to_scene()
    assert await canvas_fingerprint(page) != before, "East outlines did not change WebGL pixels"
    for building in east["buildings"]:
        await selector_for(page).select_option(building["poiId"])
        link = dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)
        await expect(link).to_have_attribute("href", building["sourceUrl"])
    await assert_layout(page)
    await return_to_scene()
    await page.screenshot(path=str(OUT / "east-reference-390.png"))

    await dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True).click()
    await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_be_visible()
    await expect(dialog.get_by_text("資料日期：2026-12-01", exact=False)).to_be_visible()
    await expect(dialog.get_by_text("3 棟歷史建築外框參考", exact=True)).to_have_count(0)
    await expect(dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)).to_have_count(0)
    await east_button.click()
    await expect(dialog.get_by_text("3 棟歷史建築外框參考", exact=True)).to_be_visible()

    # The original batch expires first; the east batch must remain usable.
    await page.clock.set_fixed_time(datetime(2026, 12, 8, tzinfo=timezone.utc))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True)).to_have_count(0)
    await expect(dialog.get_by_text("3 棟歷史建築外框參考", exact=True)).to_be_visible()
    await page.clock.set_fixed_time(datetime(2026, 12, 10, tzinfo=timezone.utc))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(dialog.get_by_text("3 棟歷史建築外框參考", exact=True)).to_have_count(0)
    await expect(east_button).to_have_count(0)
    await expect(dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)).to_have_count(0)
    await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_be_visible()
    await assert_layout(page)
    await return_to_scene()
    assert seen == {"live": 1, "original": 1, "east": 2}, seen
    return {"requests": seen, "eastBuildings": 3, "eastVertices": 33,
            "sourceChecks": 3, "batchSwitch": "exclusive", "independentExpiry": True,
            "canvasChangedOnOptIn": True, "webgl": await assert_webgl(page)}


def remaining_reference_fixture():
    """Reconstruct the eight audited December 3 ways from the original exports."""
    data = json.loads((ROOT / "apps/web/src/app/map/fixtures/providence-remaining-osm-reference-20261203.json").read_text(encoding="utf-8"))
    assert data["observedDate"] == "2026-12-03"
    identities = {
        255784219: ("pu-zhishan", "至善樓"),
        665651135: ("pu-chapel", "主顧聖母堂"),
        255784429: ("pu-monastery", "修院"),
        255784235: ("pu-jingyuan", "靜園餐廳"),
        255784490: ("pu-yiyuan", "宜園餐廳"),
        255784179: ("pu-sigao", "思高學苑"),
        255784165: ("pu-gym", "若望保祿二世體育館"),
        255784072: ("pu-pool", "溫水游泳池"),
    }
    nodes = {e["id"]: e for e in data["elements"] if e["type"] == "node"}
    ways = {e["id"]: e for e in data["elements"] if e["type"] == "way"}
    buildings = []
    for source in data["sources"]:
        way = ways[source["wayId"]]
        poi_id, name = identities[way["id"]]
        ring = way["nodes"]
        assert source["poiId"] == poi_id
        assert ring[0] == ring[-1] and len(set(ring[:-1])) == len(ring) - 1
        assert len(ring) - 1 == source["vertexCount"]
        assert way["tags"]["name"] == {"pu-yiyuan": "宜園", "pu-pool": "游泳池"}.get(poi_id, name)
        assert "height" not in way["tags"]
        assert way["version"] == source["version"] and way["timestamp"] == source["editedAt"]
        buildings.append({
            "poiId": poi_id, "name": name,
            "sourceUrl": f"https://www.openstreetmap.org/way/{way['id']}",
            "outline": [[nodes[n]["lon"], nodes[n]["lat"]] for n in ring[:-1]],
            "heightMeters": 12, "heightBasis": "illustrative",
            "osmVersion": way["version"], "osmEditedAt": way["timestamp"],
        })
    assert len(buildings) == len({b["poiId"] for b in buildings}) == 8
    assert sum(len(b["outline"]) for b in buildings) == 58
    return {
        **dated_reference_fixture(),
        "observedDate": "2026-12-03", "expiresAt": "2026-12-10T00:00:00.000Z",
        "buildings": buildings,
    }


async def composed_reference_scene(page, _requests, _resources):
    """Exercise all three dated batches together in the production WebGL component."""
    await page.clock.set_fixed_time(datetime(2026, 12, 4, tzinfo=timezone.utc))
    await page.emulate_media(reduced_motion="reduce")
    fixtures = {
        "providence-footprint-reference": dated_reference_fixture(),
        "providence-east-teaching-reference": east_reference_fixture(),
        "providence-remaining-reference": remaining_reference_fixture(),
    }
    seen = {"live": 0, **{key: 0 for key in fixtures}}
    buildings = [b for batch in fixtures.values() for b in batch["buildings"]]
    assert len(buildings) == len({b["poiId"] for b in buildings}) == 17
    assert sum(len(b["outline"]) for b in buildings) == 155

    async def return_to_scene():
        # The dated-data controls can scroll the canvas out of the modal.
        # Updating geometry while offscreen may intentionally defer WebGL
        # creation. Scroll the persistent scene wrapper, not a missing canvas,
        # and require automatic recovery before inspecting any rendered pixels.
        await page.locator(SCENE).scroll_into_view_if_needed()
        await ready(page)
        await page.locator(CANVAS).scroll_into_view_if_needed()
        await assert_idle_renderer(page)
        await assert_webgl(page)

    async def unavailable(route):
        seen["live"] += 1
        await route.fulfill(status=503, headers={"Retry-After": "60"},
                            content_type="application/json", body='{"error":"unavailable"}')

    async def reference(route):
        key = urlparse(route.request.url).path.rsplit("/", 1)[-1]
        seen[key] += 1
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(fixtures[key], ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", unavailable)
    for key in fixtures:
        await page.route(f"**/api/public/{key}", reference)
    await open_explorer(page)
    await selector_for(page).select_option(LIBRARY["id"])
    dialog = dialog_for(page)
    opt_in = dialog.get_by_role("button", name="查看全部可用歷史建築外框", exact=True)
    await expect(opt_in).to_be_visible()
    batch_options = dialog.locator("summary").filter(has_text="分批查看歷史外框")
    await expect(batch_options).to_be_visible()
    disclosure = batch_options.locator("..")
    assert not await disclosure.evaluate("(node) => node.open")
    collapsed_height = (await disclosure.bounding_box())["height"]
    assert (await batch_options.bounding_box())["height"] >= 44
    await batch_options.focus()
    await batch_options.press("Enter")
    focus = await batch_options.evaluate("""el => ({
      visible: el.matches(\":focus-visible\"),
      style: getComputedStyle(el).outlineStyle,
      width: parseFloat(getComputedStyle(el).outlineWidth),
    })""")
    assert focus["visible"] and focus["style"] != "none" and focus["width"] >= 3, focus
    await expect(dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True)).to_be_visible()
    await expect(dialog.get_by_role("button", name="查看 12/03 歷史建築外框", exact=True)).to_be_visible()
    assert (await disclosure.bounding_box())["height"] > collapsed_height
    await batch_options.press("Enter")
    assert not await disclosure.evaluate("(node) => node.open")
    await expect(opt_in).to_be_visible()
    assert seen == {"live": 1, **{key: 0 for key in fixtures}}, seen
    navigation = await assert_navigation(page)
    for _ in range(3):
        await dialog.get_by_role("button", name="放大空間圖", exact=True).click()
    await return_to_scene()
    before = await canvas_fingerprint(page)
    await opt_in.click()
    await expect(dialog.get_by_text("17 棟歷史建築外框參考", exact=True)).to_be_visible()
    await expect(dialog.get_by_text("資料日期：2026-12-01、2026-12-03", exact=False)).to_be_visible()
    await expect(dialog.get_by_text("所有量體高度皆為示意", exact=False)).to_be_visible()
    await expect(dialog.get_by_role("link", name="© OpenStreetMap 貢獻者")).to_have_attribute(
        "href", "https://www.openstreetmap.org/copyright")
    await expect(dialog.get_by_role("link", name="ODbL 1.0 圖資授權（另開分頁）", exact=True)).to_have_attribute(
        "href", "https://opendatacommons.org/licenses/odbl/1-0/")
    await return_to_scene()
    assert await canvas_fingerprint(page) != before, "Composed reference did not change WebGL pixels"
    await page.screenshot(path=str(OUT / "composed-reference-17-390.png"))
    for batch in fixtures.values():
        for building in batch["buildings"]:
            await selector_for(page).select_option(building["poiId"])
            link = dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)
            await expect(link).to_have_attribute("href", building["sourceUrl"])
            await expect(dialog.get_by_text(f"畫面使用 {batch['observedDate']} 的歷史外框", exact=False)).to_be_visible()
    await selector_for(page).select_option(LIBRARY["id"])
    assert await assert_navigation(page) == navigation
    await assert_layout(page)
    await page.clock.set_fixed_time(datetime(2026, 12, 8, tzinfo=timezone.utc))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(dialog.get_by_text("11 棟歷史建築外框參考", exact=True)).to_be_visible()
    await expect(dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)).to_have_count(0)
    assert await assert_navigation(page) == navigation
    await selector_for(page).select_option("pu-zhishan")
    await expect(dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)).to_have_attribute(
        "href", "https://www.openstreetmap.org/way/255784219")
    await return_to_scene()
    await page.screenshot(path=str(OUT / "composed-reference-11-390.png"))
    await page.clock.set_fixed_time(datetime(2026, 12, 10, tzinfo=timezone.utc))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(dialog.get_by_text("11 棟歷史建築外框參考", exact=True)).to_have_count(0)
    await expect(dialog.get_by_role("link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True)).to_have_count(0)
    await selector_for(page).select_option(LIBRARY["id"])
    assert await assert_navigation(page) == navigation
    await assert_layout(page)
    await return_to_scene()
    assert seen == {"live": 1, **{key: 1 for key in fixtures}}, seen
    return {"requests": seen, "candidateOutlines": 17, "vertices": 155,
            "sourceAndDateChecks": 17, "expiryCounts": [17, 11, 0],
            "canvasChangedOnOptIn": True, "navigationUnchanged": True,
            "webgl": await assert_webgl(page)}


def observed_building_fixture():
    """Reconstruct API-shaped geometry from the dated ODbL reference exports.

    The reference date is day precision only. Midnight UTC is a conservative
    test clock anchor, not a claimed retrieval timestamp. Do not refresh it
    with datetime.now() or infer heights from building:levels.
    """
    directory = ROOT / "apps/web/src/app/map/fixtures"
    identities = {
        255784268: ("pu-zhugu", "主顧樓"),
        255784049: ("pu-library", "蓋夏圖書館"),
        255783833: ("pu-renyuan", "任垣樓"),
        255783866: ("pu-boduo", "伯鐸樓"),
        255783884: ("pu-wenxing", "文興樓"),
        295684731: ("pu-siyuan", "思源樓"),
    }
    buildings = []
    seen = set()
    for filename in ("providence-osm-reference-20261201.json",
                     "providence-teaching-osm-reference-20261201.json"):
        reference = json.loads((directory / filename).read_text(encoding="utf-8"))
        assert reference["observedDate"] == "2026-12-01"
        assert reference["attribution"] == "https://www.openstreetmap.org/copyright"
        nodes = {e["id"]: e for e in reference["elements"] if e["type"] == "node"}
        ways = {e["id"]: e for e in reference["elements"] if e["type"] == "way"}
        for source in reference["sources"]:
            way_id = source["wayId"]
            assert way_id not in seen
            seen.add(way_id)
            way = ways[way_id]
            poi_id, name = identities[way_id]
            assert way["tags"]["name"] == name and "height" not in way["tags"]
            assert way["version"] == source["version"] and way["timestamp"] == source["editedAt"]
            ring = way["nodes"]
            assert len(ring) >= 4 and ring[0] == ring[-1]
            assert len(set(ring[:-1])) == len(ring) - 1
            buildings.append({
                "poiId": poi_id, "name": name,
                "sourceUrl": f"https://www.openstreetmap.org/way/{way_id}",
                "outline": [[nodes[node]["lon"], nodes[node]["lat"]] for node in ring[:-1]],
                "heightMeters": 12, "heightBasis": "illustrative",
                "osmVersion": way["version"], "osmEditedAt": way["timestamp"],
            })
    assert seen == set(identities)
    assert sum(len(b["outline"]) for b in buildings) == 64
    return {
        "schoolId": "pu", "source": "OpenStreetMap",
        "fetchedAt": "2026-12-01T00:00:00.000Z", "osmBaseAt": None,
        "stale": True, "buildings": buildings,
    }


async def partial_osm_warning(page, _requests, _resources):
    """A successful HTTP response with an OSM warning is not a valid snapshot."""
    await page.clock.set_fixed_time(datetime(2026, 12, 3, tzinfo=timezone.utc))
    fixture = observed_building_fixture()
    fixture["remark"] = "synthetic partial-result warning"
    seen = {"live": 0, "reference": 0}

    async def partial(route):
        seen["live"] += 1
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(fixture, ensure_ascii=False))

    async def reference(route):
        seen["reference"] += 1
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(dated_reference_fixture(), ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", partial)
    await page.route("**/api/public/providence-footprint-reference", reference)
    await open_explorer(page)
    await selector_for(page).select_option(LIBRARY["id"])
    dialog = dialog_for(page)
    await expect(dialog.get_by_text(
        "公開建築輪廓目前無法取得，保留地點標記與導航，不顯示臆測建築。", exact=True
    )).to_be_visible(timeout=15_000)
    await expect(dialog.get_by_text("6 棟公開建築輪廓", exact=True)).to_have_count(0)
    await expect(dialog.get_by_text("6 棟歷史建築外框參考", exact=True)).to_have_count(0)
    await expect(dialog.get_by_role("link", name="查看此棟建築的 OpenStreetMap 原始輪廓",
                                    exact=True)).to_have_count(0)
    batch_options = dialog.locator("summary").filter(has_text="分批查看歷史外框")
    await expect(batch_options.or_(dialog.get_by_role("button", name="查看有日期的建築外框參考", exact=True)).first).to_be_visible()
    if await batch_options.count():
        await batch_options.click()
    await expect(dialog.get_by_role("button", name="查看有日期的建築外框參考",
                                    exact=True)).to_be_visible()
    await expect(dialog.get_by_role("link", name="© OpenStreetMap 貢獻者")).to_have_attribute(
        "href", "https://www.openstreetmap.org/copyright")
    await assert_navigation(page)
    await assert_layout(page)
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    await page.screenshot(path=str(OUT / "partial-osm-warning-390.png"))
    assert seen == {"live": 1, "reference": 0}, seen
    return {"requests": seen, "httpStatus": 200, "warningRejected": True,
            "navigationAvailable": True, "historicalReferenceOptInOnly": True,
            "geometry": "six observed OSM outlines with a synthetic warning; not live OSM",
            "webgl": await assert_webgl(page)}


async def observed_building_volumes(page, _requests, _resources):
    """Exercise the production canvas with six dated observed outlines, not live OSM."""
    fixture = observed_building_fixture()
    # Freeze only Date, not timers/animation; this keeps the dated scenario
    # reproducible after the real seven-day retention period has elapsed.
    await page.clock.set_fixed_time(datetime(2026, 12, 3, 0, 0, tzinfo=timezone.utc))
    release = asyncio.Event()
    requests_seen = []

    async def provide_geometry(route):
        requests_seen.append(route.request.url)
        await release.wait()
        await route.fulfill(status=200, content_type="application/json",
                            body=json.dumps(fixture, ensure_ascii=False))

    await page.route("**/api/public/campus-footprints", provide_geometry)
    await open_explorer(page)
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_idle_renderer(page)
    before = await canvas_fingerprint(page)
    release.set()
    dialog = dialog_for(page)
    await expect(dialog.get_by_text("6 棟公開建築輪廓", exact=True)).to_be_visible(timeout=15_000)
    await expect(dialog.get_by_text("高度來源：OSM 標註 0 棟；示意高度 6 棟。", exact=True)).to_be_visible()
    await expect(dialog.get_by_text("資料讀取：2026-12-01（暫用舊快照）", exact=True)).to_be_visible()
    await expect(dialog.get_by_role("link", name="© OpenStreetMap 貢獻者")).to_have_attribute(
        "href", "https://www.openstreetmap.org/copyright")
    await ready(page)
    await assert_idle_renderer(page)
    after = await canvas_fingerprint(page)
    assert before != after, "Observed outlines did not change native WebGL pixels"
    for building in fixture["buildings"]:
        await selector_for(page).select_option(building["poiId"])
        await expect(dialog.get_by_role("heading", name=building["name"], exact=True)).to_be_visible()
        # A stale snapshot links to the current OSM way, not the dated geometry.
        # Keep the exact per-building URL check and require the provenance warning.
        current_way_link = dialog.get_by_role(
            "link", name="查看 OpenStreetMap 目前的建築圖徵", exact=True
        )
        await expect(current_way_link).to_have_attribute("href", building["sourceUrl"])
        await expect(current_way_link.locator("..")).to_contain_text(
            "連結指向目前圖徵，可能已變更，並非畫面所用快照或已驗證入口"
        )
        await expect(dialog.get_by_role(
            "link", name="查看此棟建築的 OpenStreetMap 原始輪廓", exact=True
        )).to_have_count(0)
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_navigation(page)
    await assert_layout(page)
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await assert_idle_renderer(page)
    await page.screenshot(path=str(OUT / f"observed-buildings-{page.viewport_size['width']}.png"))
    assert len(requests_seen) == 1, requests_seen
    return {
        "geometry": "dated observed OSM exports, locally replayed; not live or surveyed",
        "observedDate": "2026-12-01", "buildings": 6, "vertices": 64,
        "heightBasis": "illustrative only", "sourceChecks": 6,
        "fetchCount": len(requests_seen), "webgl": await assert_webgl(page),
    }


async def official_hall_floors(page, _requests, _resources):
    """Verify public university unit locations on a 320px device without OSM.

    This only checks the UI and the primary university source URL. It does not
    imply verified entrances, classroom positions or indoor walking routes.
    """
    async def unavailable(route):
        await route.fulfill(status=503, headers={"Retry-After": "60"},
                            content_type="application/json", body='{"error":"unavailable"}')

    await page.route("**/api/public/campus-footprints", unavailable)
    await open_explorer(page)
    await selector_for(page).select_option(ZHUGU["id"])
    dialog = dialog_for(page)
    await expect(dialog.get_by_role("heading", name=ZHUGU["name"], exact=True)).to_be_visible()
    for label in [
        "4 樓：資訊管理學系、人工智慧應用學系。",
        "5 樓：資訊工程學系。",
        "6 樓：資訊學院、台灣文學系、管理碩士在職專班（EMBA）。",
        "7 樓：會計室、校友聯絡暨就業輔導室、國際暨兩岸事務處。",
        "8 樓：校長室、副校長室、秘書室、研發處、人事室。",
    ]:
        await expect(dialog.get_by_text(label, exact=True)).to_be_visible()

    official = dialog.get_by_role("link", name="查看校史資料室主顧樓單位清單（另開分頁）", exact=True)
    await expect(official).to_have_attribute("href", "https://c067.pu.edu.tw/p/412-1121-4218.php")
    await expect(official).to_have_attribute("target", "_blank")
    await expect(official).to_have_attribute("rel", "noopener noreferrer")
    await expect(dialog.get_by_text("此地點僅有單一資料來源，位置待再次確認。")).to_have_count(0)
    await expect(dialog.get_by_text("公開建築輪廓目前無法取得", exact=False)).to_be_visible()
    await assert_walking_link(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True), ZHUGU)
    guide = dialog.get_by_role("link", name="校方無障礙設施位置資料（PDF）（另開分頁）", exact=True)
    await expect(guide).to_have_attribute("href", "https://osachc.pu.edu.tw/var/file/67/1067/img/766567062.pdf")
    await expect(guide).to_have_attribute("target", "_blank")
    await expect(guide).to_have_attribute("rel", "noopener noreferrer")
    await guide.scroll_into_view_if_needed()
    await expect(guide).to_be_in_viewport()
    layout = await assert_layout(page)
    await official.scroll_into_view_if_needed()
    await expect(official).to_be_in_viewport()
    await page.screenshot(path=str(OUT / "official-hall-floors-320.png"))
    return {"building": ZHUGU["name"], "officialFloors": [4, 5, 6, 7, 8],
            "source": "https://c067.pu.edu.tw/p/412-1121-4218.php",
            "offlineOverpass": True, "layout": layout}


async def official_entrance_references(page, _requests, _resources, large_text=False):
    """University text accompanies the same building in 2D and real WebGL.

    The PDF row is a published position reference, never door geometry or an
    assertion that an entrance is open. Do not visit the external PDF/maps.
    """
    # A plain map focus and a timetable request have different reference owners.
    # Keep the original detail/3D assertions on the plain map path.
    await page.goto(urljoin(page.url, "map.html") + "?" + urlencode(
        {"schoolId": "pu", "focus": "pu-gelun"}), wait_until="networkidle")
    await expect(page.get_by_role("region", name="教室定位結果", exact=True)).to_have_count(0)
    await expect(page.locator(".leaflet-container")).to_be_visible()
    if large_text:
        await page.evaluate("""() => {
          document.documentElement.dataset.theme = 'dark';
          document.documentElement.style.fontSize = '32px';
        }""")
    hall = {"id": "pu-gelun", "name": "格倫樓", "lat": 24.226197, "lng": 120.583373}
    source_url = "https://osasse.pu.edu.tw/var/file/155/1155/img/9/766567062.pdf#page=3"
    suffix = "320-dark-200" if large_text else str(page.viewport_size["width"])

    async def check_navigation_order(container, google_name, apple_name, mode):
        google = container.get_by_role("link", name=google_name, exact=True)
        apple = container.get_by_role("link", name=apple_name, exact=True)
        card = container.get_by_role("region", name="校方出入口參考", exact=True)
        note_id = await google.get_attribute("aria-describedby")
        assert note_id and await apple.get_attribute("aria-describedby") == note_id
        note_element = container.locator(f'[id="{note_id}"]')
        await expect(note_element).to_be_visible()
        if mode == "classroom":
            await expect(note_element).to_contain_text("並非已核實的入口或室內教室")
            await expect(note_element).to_contain_text("路線由第三方地圖規劃")
        else:
            await expect(note_element).to_contain_text("並非已核實的校舍入口")
            await expect(note_element).to_contain_text("請依現場指標確認")
        note = await container.evaluate("""(root, id) => {
          const note = document.getElementById(id);
          const matches = [...document.querySelectorAll('[id]')].filter(el => el.id === id);
          if (!note) return null;
          return { unique: matches.length === 1, withinDetail: root.contains(note),
            fontSize: parseFloat(getComputedStyle(note).fontSize),
            rootFontSize: parseFloat(getComputedStyle(document.documentElement).fontSize) };
        }""", note_id)
        assert note and note["unique"] and note["withinDetail"], note
        assert note["fontSize"] >= note["rootFontSize"], note
        assert await google.evaluate("""el => Boolean(
          document.getElementById(el.getAttribute('aria-describedby'))
            .compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)""")
        before = "(first, second) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)"
        assert await google.evaluate(before, await apple.element_handle())
        assert await apple.evaluate(before, await card.element_handle())
        controls = [google, apple]
        return_to_map = None
        if mode == "spatial":
            return_to_map = container.get_by_role("button", name="在平面地圖查看", exact=True)
            assert await apple.evaluate(before, await return_to_map.element_handle())
            assert await return_to_map.evaluate(before, await card.element_handle())
            controls.append(return_to_map)
        note_box, card_box = await note_element.bounding_box(), await card.bounding_box()
        assert note_box and card_box
        for control in controls:
            box = await control.bounding_box()
            assert box and note_box["y"] + note_box["height"] <= box["y"] + 1
            assert box["y"] + box["height"] <= card_box["y"] + 1
        await google.focus()
        await google.scroll_into_view_if_needed()
        await expect(google).to_be_in_viewport()
        await page.screenshot(path=str(OUT / f"navigation-{mode}-{suffix}.png"))
        await page.keyboard.press("Tab")
        await expect(apple).to_be_focused()
        keyboard_order = ["Google", "Apple"]
        if return_to_map is not None:
            await page.keyboard.press("Tab")
            await expect(return_to_map).to_be_focused()
            keyboard_order.append("平面地圖")
        return {"note": note, "keyboardOrder": keyboard_order,
                "navigationBeforeReference": True}

    async def check_reference(container, heading_level, mode):
        card = container.get_by_role("region", name="校方出入口參考", exact=True)
        heading = card.get_by_role("heading", name="校方出入口參考", level=heading_level)
        await expect(heading).to_be_visible()
        await expect(card).to_contain_text("避難層出入口")
        assert await card.get_by_role("listitem").all_text_contents() == ["1 樓南側", "3 樓東側"]
        await assert_entrance_limits(card)
        details = card.locator("details")
        summary = details.locator("summary")
        await expect(summary).to_have_text("來源與說明")
        assert await details.evaluate("el => el.open") is False
        await expect(card.get_by_text("食營實習大樓(格倫樓)", exact=True)).to_be_hidden()
        await expect(card.get_by_role("link")).to_have_count(0)
        collapsed_height = await card.evaluate("el => el.getBoundingClientRect().height")
        await heading.scroll_into_view_if_needed()
        # A tall element inside the modal scrollport cannot be captured by an
        # element screenshot without including clipped background content.
        await page.screenshot(path=str(OUT / f"official-entrance-{mode}-{suffix}-collapsed.png"))
        await page.keyboard.press("Tab")
        await summary.focus()
        await summary.scroll_into_view_if_needed()
        await expect(summary).to_be_in_viewport()
        summary_focus = await summary.evaluate("""el => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return { width: rect.width, height: rect.height,
            focusVisible: el.matches(':focus-visible'), outline: style.outlineStyle,
            outlineWidth: parseFloat(style.outlineWidth) };
        }""")
        assert summary_focus["width"] >= 43.5 and summary_focus["height"] >= 43.5, summary_focus
        assert summary_focus["focusVisible"] and summary_focus["outline"] != "none" and summary_focus["outlineWidth"] >= 3, summary_focus
        await summary.press("Space")
        assert await details.evaluate("el => el.open") is True
        await expect(card.get_by_text("食營實習大樓(格倫樓)", exact=True)).to_be_visible()
        await expect(card).to_contain_text("入口座標與當日開放狀態尚未核實")
        await expect(card).to_contain_text("原表未註明更新日期")
        await expect(card.locator("time")).to_have_attribute("datetime", "2026-12-04")
        link = card.get_by_role("link", name="查看校方原表（PDF 第 3 頁）", exact=True)
        await expect(link).to_have_attribute("href", source_url)
        await expect(link).to_have_attribute("target", "_blank")
        assert {"noopener", "noreferrer"} <= set((await link.get_attribute("rel")).split())
        await page.keyboard.press("Tab")
        await expect(link).to_be_focused()
        await link.scroll_into_view_if_needed()
        await expect(link).to_be_in_viewport()
        measurements = await link.evaluate("""el => {
          const rect = el.getBoundingClientRect();
          const card = el.closest('section');
          const style = getComputedStyle(el);
          return { width: rect.width, height: rect.height, left: rect.left, right: rect.right,
            viewport: innerWidth, cardOverflow: card.scrollWidth > card.clientWidth + 1,
            pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
            focusVisible: el.matches(':focus-visible'), outline: style.outlineStyle,
            outlineWidth: parseFloat(style.outlineWidth) };
        }""")
        assert measurements["width"] >= 43.5 and measurements["height"] >= 43.5, measurements
        assert measurements["left"] >= -1 and measurements["right"] <= measurements["viewport"] + 1, measurements
        assert not measurements["cardOverflow"] and not measurements["pageOverflow"], measurements
        assert measurements["focusVisible"] and measurements["outline"] != "none" and measurements["outlineWidth"] >= 3, measurements
        expanded_height = await card.evaluate("el => el.getBoundingClientRect().height")
        assert expanded_height > collapsed_height, {"collapsed": collapsed_height, "expanded": expanded_height}
        await page.screenshot(path=str(OUT / f"official-entrance-{mode}-{suffix}-source.png"))
        await summary.focus()
        await summary.press("Enter")
        assert await details.evaluate("el => el.open") is False
        await expect(summary).to_be_focused()
        await expect(card.get_by_role("link")).to_have_count(0)
        await assert_entrance_limits(card)
        measurements.update({"summaryFocus": summary_focus, "collapsedHeight": collapsed_height,
                             "expandedHeight": expanded_height, "keyboardToggle": True})
        return card, measurements

    detail = page.get_by_role("region", name="地點詳情", exact=True)
    flat_navigation = await check_navigation_order(
        detail, "從目前位置導航", "使用 Apple 地圖從目前位置導航", "map")
    _card, flat_layout = await check_reference(detail, 3, "map")
    navigation = await assert_walking_link(detail.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True), hall)
    apple = detail.get_by_role("link", name="使用 Apple 地圖從目前位置導航（另開分頁）", exact=True)
    apple_href = await apple.get_attribute("href")
    apple_query = parse_qs(urlparse(apple_href).query)
    assert apple_query.get("daddr") == [f"{hall['lat']},{hall['lng']}"] and apple_query.get("dirflg") == ["w"], apple_href
    assert "saddr" not in apple_query, apple_href

    await page.get_by_role("button", name="空間導覽", exact=True).click()
    dialog = dialog_for(page)
    await expect(dialog).to_be_visible()
    # At 320px with 200% text, the heading can put the scene below the
    # modal scrollport. Production correctly defers WebGL until it is visible.
    await page.locator(SCENE).scroll_into_view_if_needed()
    await ready(page)
    graphics = await assert_webgl(page)
    spatial_navigation = await check_navigation_order(
        dialog, "開啟步行導航", "開啟 Apple 地圖步行導航", "spatial")
    _spatial_card, spatial_layout = await check_reference(dialog, 4, "spatial")
    assert await assert_walking_link(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True), hall) == navigation
    await expect(dialog.get_by_role("link", name="開啟 Apple 地圖步行導航（另開分頁）", exact=True)).to_have_attribute("href", apple_href)
    await assert_layout(page)
    await dialog.get_by_role("button", name="在平面地圖查看", exact=True).click()
    await expect(dialog_for(page)).to_have_count(0)
    await expect(detail.get_by_role("region", name="校方出入口參考", exact=True)).to_be_visible()
    assert await assert_walking_link(detail.get_by_role("link", name="從目前位置導航（另開分頁）", exact=True), hall) == navigation

    classroom = await open_map_fixture(page, "pu", "G217")
    if large_text:
        await page.evaluate("""() => {
          document.documentElement.dataset.theme = 'dark';
          document.documentElement.style.fontSize = '32px';
        }""")
    await expect(classroom).to_contain_text("可對應「格倫樓」的位置")
    await expect(detail.get_by_role("heading", name="格倫樓", exact=True)).to_be_visible()
    await expect(detail.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(0)
    await expect(page.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(1)
    classroom_navigation = await check_navigation_order(
        classroom, "使用 Google 地圖前往格倫樓", "使用 Apple 地圖前往格倫樓", "classroom")
    _classroom_card, classroom_layout = await check_reference(classroom, 3, "classroom")
    assert await assert_walking_link(classroom.get_by_role(
        "link", name="使用 Google 地圖前往格倫樓", exact=True), hall) == navigation
    await expect(classroom.get_by_role("link", name="使用 Apple 地圖前往格倫樓", exact=True)).to_have_attribute("href", apple_href)
    # The 3D layout helper requires an open dialog; here we are back on the flat map.
    assert not await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")

    await open_map_fixture(page, "qa-campus", "測試教學101")
    await expect(page.get_by_role("region", name="校方出入口參考", exact=True)).to_have_count(0)
    return {"publishedColumn": "避難層出入口", "source": source_url,
            "positions": ["1 樓南側", "3 樓東側"], "sourceUpdateDate": None,
            "navigationDestinationUnchanged": True, "foreignCampusReferenceAbsent": True,
            "flatNavigation": flat_navigation, "spatialNavigation": spatial_navigation,
            "flatLayout": flat_layout, "spatialLayout": spatial_layout,
            "classroomNavigation": classroom_navigation, "classroomLayout": classroom_layout,
            "classroomReferenceUnique": True, "webgl": graphics}


async def mobile(page, _requests, _resources):
    await open_explorer(page)
    layout = await assert_layout(page)
    close = dialog_for(page).get_by_role("button", name="關閉視窗", exact=True)
    await expect(close).to_be_in_viewport()
    await page.screenshot(path=str(OUT / f"mobile-{page.viewport_size['width']}.png"))
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_navigation(page)
    await assert_layout(page)
    action = dialog_for(page).get_by_role("button", name="在平面地圖查看", exact=True)
    await action.scroll_into_view_if_needed()
    await expect(action).to_be_in_viewport()
    await action.click()
    await expect(dialog_for(page)).to_have_count(0)
    await expect(page.get_by_role("status")).to_have_text(f"已選取：{LIBRARY['name']}")
    return layout


async def dark_large_text(page, _requests, _resources):
    await page.evaluate("""() => {
      document.documentElement.dataset.theme = 'dark';
      document.documentElement.style.fontSize = '32px';
    }""")
    await page.emulate_media(color_scheme="dark", reduced_motion="reduce")
    await open_explorer(page)
    layout = await assert_layout(page)
    assert await page.evaluate("getComputedStyle(document.documentElement).fontSize") == "32px"
    search = dialog_for(page).get_by_role("searchbox", name="搜尋導覽地點")
    await search.scroll_into_view_if_needed()
    search_size = await search.evaluate("""el => ({
      width: el.getBoundingClientRect().width,
      available: el.parentElement.clientWidth,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    })""")
    assert search_size["width"] >= min(search_size["available"], 10 * search_size["rem"]) - 1, search_size
    # Keep the official recovery link usable without inventing a destination.
    dialog = dialog_for(page)
    await search.fill("ZZ303")
    recovery = dialog.get_by_role("link", name="查看校方教室設備及借用清單（另開分頁）", exact=True)
    await expect(recovery).to_be_visible()
    await expect(recovery).to_have_attribute("href", "https://dorac.pu.edu.tw/p/405-1059-35479%2Cc3643.php?Lang=zh-tw")
    await expect(selector_for(page)).to_have_value("")
    await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
    recovery_size = await recovery.evaluate("""el => ({
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
      available: el.parentElement.clientWidth,
      overflow: el.scrollWidth > el.clientWidth + 1,
    })""")
    assert recovery_size["width"] >= 44 and recovery_size["height"] >= 44, recovery_size
    assert recovery_size["width"] <= recovery_size["available"] + 1 and not recovery_size["overflow"], recovery_size
    await assert_layout(page)
    await dialog.get_by_role("button", name="清除地點搜尋", exact=True).click()
    await expect(search).to_have_value("")
    await search.fill("PH303")
    for label in ["查看校方樓別簡稱表", "查看校方教室設備及借用清單"]:
        link = dialog.get_by_role("link", name=label, exact=True)
        await expect(link).to_be_visible()
        size = await link.bounding_box()
        assert size and size["width"] >= 44 and size["height"] >= 44, (label, size)
    await expect(selector_for(page)).to_have_value("")
    await assert_layout(page)
    await dialog.get_by_role("button", name="清除地點搜尋", exact=True).click()
    await expect(search).to_have_value("")
    background = await dialog_for(page).evaluate("el => getComputedStyle(el).backgroundColor")
    channels = [float(value) for value in re.findall(r"[\d.]+", background)[:3]]
    assert len(channels) == 3 and max(channels) < 80, background
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_navigation(page)
    await assert_layout(page)
    await selector_for(page).scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / "dark-large-text.png"))
    await dialog_for(page).get_by_role("button", name="在平面地圖查看", exact=True).click()
    await expect(page.get_by_role("status")).to_have_text(f"已選取：{LIBRARY['name']}")
    return {**layout, "rootFontSize": "32px", "dialogBackground": background,
            "searchSize": search_size, "classroomRecoverySize": recovery_size}


async def search_refresh_focus(page, _requests, _resources, large_text=False):
    """A background catalogue update must hand off only detached search focus."""
    await open_explorer(page)
    graphics = await assert_webgl(page)
    dialog = dialog_for(page)
    assert await dialog.evaluate("el => el.matches(':modal')")
    if large_text:
        await page.evaluate("""() => {
          document.documentElement.dataset.theme = 'dark';
          document.documentElement.style.fontSize = '32px';
        }""")
    suffix = "320-dark-200" if large_text else str(page.viewport_size["width"])

    async def refresh_catalogue(mode):
        # A fixture data update, not a simulated focus event or renderer.
        await page.evaluate("""mode => window.dispatchEvent(
          new CustomEvent('campus-spatial-fixture-catalogue', { detail: mode }))""", mode)

    observations = []
    for owner in ("search", "clear", "confirm", "source-link", "other-control"):
        await refresh_catalogue("all")
        search = dialog.get_by_role("searchbox", name="搜尋導覽地點", exact=True)
        await expect(search).to_be_visible()
        await expect(search).to_have_value("")
        picker = selector_for(page)
        await picker.select_option(ZHUGU["id"])
        await search.fill("ZZ303" if owner == "source-link" else LIBRARY["name"])
        clear = dialog.get_by_role("button", name="清除地點搜尋", exact=True)
        confirm = dialog.get_by_role("button", name="選擇：" + LIBRARY["name"], exact=True)
        source = dialog.get_by_role("link", name="查看校方教室設備及借用清單（另開分頁）", exact=True)
        other = dialog.get_by_role("button", name="俯視", exact=True)
        control = {"search": search, "clear": clear, "confirm": confirm,
                   "source-link": source, "other-control": other}[owner]
        await control.focus()
        await expect(control).to_be_focused()
        await refresh_catalogue("library-only")
        await expect(search).to_have_count(0)
        await expect(picker).to_have_value("")
        await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
        await expect(dialog.get_by_role("link", name="開啟 Apple 地圖步行導航（另開分頁）", exact=True)).to_have_count(0)
        late_controls = owner == "clear" and not large_text
        if late_controls:
            await expect(picker, "clear: focus must recover before the renderer finishes").to_be_focused()
            await expect(picker, "clear: recovered focus must initially be visible").to_be_in_viewport(ratio=1)
            # A mobile layout may keep the replacement canvas offscreen after
            # focus recovery. Reveal it by scrolling, without changing focus
            # or bypassing the production IntersectionObserver. The late
            # toolbar must still restore the recovered picker's visibility.
            scene = page.locator(SCENE)
            if await scene.get_attribute("data-spatial-state") == "deferred":
                await scene.scroll_into_view_if_needed()
            markers = page.locator("[data-spatial-marker]")
            await expect(markers).to_have_count(1, timeout=20_000)
            await expect(markers).to_have_attribute("data-spatial-marker", LIBRARY["id"])
            await expect(page.locator(SCENE)).to_have_attribute("data-spatial-state", "ready", timeout=20_000)
            await expect(dialog.get_by_role("group", name="調整空間視角", exact=True)).to_be_visible()
        if owner == "other-control":
            await expect(other).to_be_focused()
        else:
            await expect(picker, f"{owner}: focus must reach the remaining picker").to_be_focused()
            await expect(picker, f"{owner}: the focused picker must be fully visible").to_be_in_viewport(ratio=1)
        focus = await picker.evaluate("""el => ({
          activeTag: document.activeElement?.tagName,
          insideDialog: el.closest('dialog').contains(document.activeElement),
          value: el.value,
        })""")
        assert focus["insideDialog"] and focus["activeTag"] == ("BUTTON" if owner == "other-control" else "SELECT"), focus
        if owner == "other-control":
            await picker.focus()
        if owner == "search":
            await page.screenshot(path=str(OUT / f"search-refresh-focus-{suffix}.png"))
        # Confirm the remaining destination with the native select keyboard,
        # then continue to navigation with a real Tab key press.
        await picker.press("ArrowDown")
        await expect(picker).to_have_value(LIBRARY["id"])
        google = dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)
        await assert_walking_link(google, LIBRARY)
        await page.keyboard.press("Tab")
        await expect(google).to_be_focused()
        await refresh_catalogue("all")
        await expect(search).to_have_value("")
        await expect(google).to_be_focused()
        observations.append({"previousOwner": owner, "afterRefresh": focus,
                             "noAutomaticDestination": True, "keyboardNavigationContinued": True,
                             "lateControlsVerified": late_controls})

    # Nonempty but unusable source coordinates retain the native modal's
    # recovery screen. Its existing return button is the next available target.
    search = dialog.get_by_role("searchbox", name="搜尋導覽地點", exact=True)
    await search.focus()
    await expect(search).to_be_focused()
    await refresh_catalogue("invalid-coordinates")
    recovery = dialog.get_by_role("button", name="返回平面地圖", exact=True)
    await expect(recovery).to_be_focused()
    await expect(recovery).to_be_in_viewport(ratio=1)
    await expect(dialog.get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)).to_have_count(0)
    await assert_layout(page)
    await recovery.press("Enter")
    await expect(dialog).to_have_count(0)
    await expect(page.get_by_role("button", name="空間導覽", exact=True)).to_be_focused()
    return {"nativeModal": True, "catalogueUpdates": observations,
            "unusableSourceRecovery": "focused return button; Enter restores launcher", "webgl": graphics}


async def motion_and_visibility(page, _requests, _resources):
    await open_explorer(page)
    await page.wait_for_timeout(650)
    idle = await clears(page)
    await page.wait_for_timeout(300)
    assert await clears(page) == idle, "Still scene kept rendering"

    await page.emulate_media(reduced_motion="reduce")
    await page.wait_for_function("matchMedia('(prefers-reduced-motion: reduce)').matches")
    await page.wait_for_timeout(150)
    before = await clears(page)
    await selector_for(page).select_option(LIBRARY["id"])
    await page.wait_for_timeout(300)
    reduced_frames = await clears(page) - before
    assert 1 <= reduced_frames <= 3, f"Reduced-motion selection rendered {reduced_frames} frames"
    settled = await clears(page)
    await page.wait_for_timeout(300)
    assert await clears(page) == settled, "Reduced-motion scene did not settle"

    await page.emulate_media(reduced_motion="no-preference")
    await page.set_viewport_size({"width": 320, "height": 568})
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await page.wait_for_timeout(650)
    navigation = dialog_for(page).get_by_role("link", name="開啟步行導航（另開分頁）", exact=True)
    await navigation.scroll_into_view_if_needed()
    await expect(page.locator(CANVAS)).not_to_be_in_viewport()
    await page.wait_for_timeout(150)
    hidden_draws = await clears(page)
    await selector_for(page).select_option("pu-zhugu")
    await expect(page.locator(CANVAS)).not_to_be_in_viewport()
    await page.wait_for_timeout(300)
    assert await clears(page) == hidden_draws, "Offscreen scene rendered despite IntersectionObserver"
    await page.locator(CANVAS).scroll_into_view_if_needed()
    await page.wait_for_function(
        "before => window.__campusSpatialProbe.clears > before", arg=hidden_draws
    )
    await expect(page.locator('[data-spatial-marker="pu-zhugu"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    return {"initialRenderCount": idle, "reducedMotionFrames": reduced_frames,
            "offscreenPause": "observed", "resume": "observed"}


async def context_loss(page, _requests, _resources):
    await page.emulate_media(reduced_motion="reduce")
    await open_explorer(page)
    await assert_webgl(page)
    previous = await page.locator(CANVAS).element_handle()
    loss = await previous.evaluate("""canvas => new Promise((resolve, reject) => {
      const gl = canvas.getContext('webgl2');
      const extension = gl?.getExtension('WEBGL_lose_context');
      if (!extension) return reject(new Error('CI browser lacks WEBGL_lose_context'));
      const timer = setTimeout(() => reject(new Error('No native context-loss event')), 5000);
      canvas.addEventListener('webglcontextlost', event => {
        clearTimeout(timer);
        resolve({ trusted: event.isTrusted, lost: gl.isContextLost() });
      }, { once: true, capture: true });
      extension.loseContext();
    })""")
    assert loss == {"trusted": True, "lost": True}, loss
    await expect(page.locator(SCENE)).to_have_attribute("data-spatial-state", "error")
    await expect(page.locator(CANVAS)).to_have_count(0)
    await expect(dialog_for(page).get_by_text(
        "這次無法顯示立體畫面。你仍可選擇地點，查看資訊與導航。", exact=True
    )).to_be_visible()
    await selector_for(page).select_option(LIBRARY["id"])
    await assert_navigation(page)
    await page.screenshot(path=str(OUT / "context-loss-fallback.png"))
    await dialog_for(page).get_by_role("button", name="重試立體畫面", exact=True).click()
    await ready(page)
    assert await page.locator(CANVAS).evaluate("(canvas, old) => canvas !== old", previous)
    await assert_webgl(page)
    await expect(selector_for(page)).to_have_value(LIBRARY["id"])
    await expect(page.locator('[data-spatial-marker="pu-library"]')).to_have_attribute(
        "aria-pressed", "true"
    )
    await previous.dispose()
    return {"nativeContextLoss": loss, "htmlDetailsAfterLoss": "available", "retry": "new WebGL2 canvas"}


async def run_case(browser, base, name, viewport, test, resources):
    context = await browser.new_context(
        viewport=viewport, device_scale_factor=1, color_scheme="light",
        reduced_motion="no-preference", service_workers="block",
        has_touch=name in {"camera-touch", "building-tracing-mobile", "building-room-search-mobile", "building-floor-assembly-mobile"},
        is_mobile=name in {"camera-touch", "building-tracing-mobile", "building-room-search-mobile", "building-floor-assembly-mobile"},
    )
    await context.add_init_script(PROBE)
    requests, blocked, errors, console = [], [], [], []
    allowed = urlparse(base)

    async def local_only(route):
        parsed = urlparse(route.request.url)
        if (parsed.scheme, parsed.netloc) == (allowed.scheme, allowed.netloc):
            await route.continue_()
        else:
            blocked.append(route.request.url)
            await route.abort("blockedbyclient")

    async def no_websocket(route):
        blocked.append(route.url)
        await route.close(code=1008, reason="This fixture does not use WebSockets")

    await context.route("**/*", local_only)
    await context.route_web_socket("**/*", no_websocket)
    context.on("request", lambda request: requests.append(request.url))
    page = await context.new_page()
    page.set_default_timeout(10_000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: console.append({"type": message.type, "text": message.text})
            if message.type in ("error", "warning") else None)
    await context.tracing.start(screenshots=True, snapshots=True)
    result = {"name": name, "status": "failed", "viewport": viewport}
    started = time.monotonic()
    try:
        await page.goto(base + "/scene.html", wait_until="networkidle")
        result["observations"] = await test(page, requests, resources)
        assert not errors, f"Unhandled JavaScript errors: {errors}"
        assert not blocked, f"Fixture attempted non-local requests: {blocked}"
        result["status"] = "passed"
    except Exception:
        result["failure"] = traceback.format_exc()
        try:
            await page.screenshot(path=str(OUT / f"failure-{name}.png"))
            (OUT / f"failure-{name}.yml").write_text(
                await page.locator("body").aria_snapshot(), encoding="utf-8"
            )
        except Exception as evidence_error:
            result["evidenceError"] = str(evidence_error)
    finally:
        result.update({"seconds": round(time.monotonic() - started, 2),
                       "pageErrors": errors, "blockedRequests": blocked, "console": console})
        try:
            focus = await page.evaluate("window.__campusSpatialProbe?.focusBoundaries ?? []")
            if focus:
                result["focusBoundaries"] = focus
            result["rendererCounters"] = await page.evaluate("""() => {
              const { clears, draws, contexts, rafRequested, rafExecuted, rafPending } = window.__campusSpatialProbe;
              return { clears, draws, contexts, rafRequested, rafExecuted, rafPending };
            }""")
        except Exception as evidence_error:
            result["focusEvidenceError"] = str(evidence_error)
        await context.tracing.stop(
            path=str(OUT / f"trace-{name}.zip") if result["status"] == "failed" else None
        )
        await context.close()
    print(f"{result['status']}: {name}", flush=True)
    return result


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    report = {
        "status": "failed",
        "scope": "Production spatial explorer and MapClient components with public POIs and labelled ambiguous fixtures",
        "limitations": [
            "Chromium with software WebGL; physical iPhone/Android GPU performance is not measured.",
            "Touch gestures use Chromium's native input emulation; physical touchscreen and Safari behavior are not verified.",
            "Offscreen pause is tested; operating-system background-tab visibility is not verified.",
            "200% root font size is tested, not browser page zoom.",
            "Navigation URLs are checked without visiting Google Maps or any external destination.",
            "The component fixture does not verify the authenticated Next.js map route or live POI freshness.",
            "MapClient uses local placeholder map tiles and mocked read-only data; this is not a full Today-to-Next.js routing test.",
        ],
        "checks": [],
    }
    server = None
    try:
        assert (OUT / "scene.html").is_file(), "Build the fixture before running browser checks"
        assert (OUT / "map.html").is_file(), "Build the MapClient fixture before running browser checks"
        resources = lazy_resources()
        server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(OUT)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
            )
            try:
                report["browserVersion"] = browser.version
                cases = [
                    ("desktop", {"width": 1440, "height": 1000}, desktop),
                    ("camera-controls", {"width": 1440, "height": 1000}, camera_controls),
                    ("camera-touch", {"width": 390, "height": 844}, touch_camera),
                    ("sourced-building-volumes", {"width": 390, "height": 844}, sourced_building_volumes),
                    ("dated-reference-opt-in", {"width": 390, "height": 844}, dated_reference_opt_in),
                    ("east-reference-switch-expiry-390", {"width": 390, "height": 844}, east_reference_switch_and_expiry),
                    ("composed-reference-17-390", {"width": 390, "height": 844}, composed_reference_scene),
                    ("observed-building-volumes-390", {"width": 390, "height": 844}, observed_building_volumes),
                    ("partial-osm-warning-390", {"width": 390, "height": 844}, partial_osm_warning),
                    ("official-hall-floors-320", {"width": 320, "height": 568}, official_hall_floors),
                    ("official-entrance-reference-390", {"width": 390, "height": 844}, official_entrance_references),
                    ("official-entrance-reference-320-dark-200", {"width": 320, "height": 568},
                     functools.partial(official_entrance_references, large_text=True)),
                    ("mobile-320", {"width": 320, "height": 568}, mobile),
                    ("mobile-390", {"width": 390, "height": 844}, mobile),
                    ("dark-large-text", {"width": 390, "height": 844}, dark_large_text),
                    ("search-refresh-focus-390", {"width": 390, "height": 844}, search_refresh_focus),
                    ("search-refresh-focus-320-dark-200", {"width": 320, "height": 568},
                     functools.partial(search_refresh_focus, large_text=True)),
                    ("motion-visibility", {"width": 1440, "height": 1000}, motion_and_visibility),
                    ("context-loss", {"width": 1440, "height": 1000}, context_loss),
                    ("map-classroom-unique", {"width": 390, "height": 844}, classroom_unique),
                    ("map-classroom-verified-code", {"width": 390, "height": 844}, classroom_verified_code),
                    ("map-classroom-published-department-room", {"width": 390, "height": 844}, classroom_published_department_room),
                    ("map-classroom-destination-first", {"width": 390, "height": 844}, classroom_destination_first),
                    ("map-classroom-ambiguous", {"width": 390, "height": 844}, classroom_ambiguous),
                    ("map-classroom-unknown", {"width": 320, "height": 568}, classroom_unknown),
                ]
                for name, viewport, test in cases:
                    report["checks"].append(await run_case(browser, base, name, viewport, test, resources))
            finally:
                await browser.close()
        if report["checks"] and all(check["status"] == "passed" for check in report["checks"]):
            report["status"] = "passed"
    except Exception:
        report["failure"] = traceback.format_exc()
    finally:
        if server:
            server.shutdown()
            server.server_close()
        (OUT / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "checks": len(report["checks"])}), flush=True)
    if report["status"] != "passed":
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
