"""Exercise the production building preview with fictional local geometry only."""

import asyncio
import base64
import functools
import hashlib
import json
import math
import re
import struct
import threading
import traceback
import zlib
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.async_api import async_playwright, expect

import check as spatial


def new_tab(label):
    """A link that opens a new tab ends its name with （另開分頁）. Chrome adds a space before it when the mark is laid out as a block (flex buttons, visually hidden text)."""
    return re.compile('^' + re.escape(label) + r' ?（另開分頁）$')


OUT = spatial.OUT
CANVAS = '[data-building-plan-canvas]'


def preview(page):
    return page.get_by_role('dialog', name='平面圖建模預覽', exact=True)


async def open_plan(page, example=True):
    await spatial.open_explorer(page)
    await spatial.selector_for(page).select_option(spatial.LIBRARY['id'])
    await page.get_by_role('button', name='平面圖建模預覽', exact=True).click()
    await expect(preview(page)).to_be_visible()
    await expect(page.get_by_role('dialog')).to_have_count(1)
    await expect(page.locator(spatial.CANVAS)).to_have_count(0)
    await expect(preview(page)).to_contain_text(spatial.LIBRARY['name'])
    await expect(page.locator(CANVAS)).to_have_count(0)
    if example:
        await preview(page).get_by_role('button', name='載入示意範例', exact=True).click()
        await expect(preview(page)).to_contain_text('示意範例')
        await expect(preview(page)).to_contain_text('不代表')


async def open_3d(page):
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await preview(page).get_by_role('button', name='立體', exact=True).click()
    return await assert_building_3d(page, before)


async def assert_building_3d(page, before):
    # Offscreen previews intentionally pause and hide their renderer. Scroll the
    # host into view before waiting for its IntersectionObserver to activate it.
    await preview(page).get_by_role('group', name='立體圖面', exact=True).scroll_into_view_if_needed()
    await expect(page.locator(CANVAS)).to_be_visible(timeout=20_000)
    await page.wait_for_function('before => window.__campusSpatialProbe.draws > before', arg=before)
    context = await page.locator(CANVAS).evaluate('''canvas => {
      const gl = canvas.getContext('webgl2');
      return {native: gl instanceof WebGL2RenderingContext, lost: gl.isContextLost(),
        pixels: gl.drawingBufferWidth * gl.drawingBufferHeight};
    }''')
    assert context['native'] and not context['lost'] and 0 < context['pixels'] <= 1_210_000, context
    return context


def reference_png():
    """A synthetic 600x400 drawing; the browser decodes and re-encodes real PNG bytes."""
    width, height = 600, 400
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            outer = ((abs(x - 60) <= 2 or abs(x - 540) <= 2) and 40 <= y <= 360 or
                     (abs(y - 40) <= 2 or abs(y - 360) <= 2) and 60 <= x <= 540)
            room = ((abs(x - 120) <= 2 or abs(x - 240) <= 2) and 80 <= y <= 200 or
                    (abs(y - 80) <= 2 or abs(y - 200) <= 2) and 120 <= x <= 240)
            row.extend((35, 58, 53) if outer or room else
                       (220, 234, 228) if 120 < x < 240 and 80 < y < 200 else (250, 249, 245))
        rows.append(bytes(row))
    def chunk(kind, data):
        return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', width, height, 8, 2, 0, 0, 0)) + \
        chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b'')


async def open_tracer(page):
    await open_plan(page, example=False)
    await page.evaluate('''() => {
      const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
      window.__planUrls = {created: [], revoked: []};
      URL.createObjectURL = function(blob) {
        const url = Reflect.apply(create, this, [blob]); window.__planUrls.created.push(url); return url;
      };
      URL.revokeObjectURL = function(url) {
        window.__planUrls.revoked.push(url); return Reflect.apply(revoke, this, [url]);
      };
    }''')
    await preview(page).get_by_role('button', name='從圖片建立圖面', exact=True).click()
    await preview(page).get_by_label('選擇圖面圖片', exact=True).set_input_files({
        'name': 'fictional-floor-plan.png', 'mimeType': 'image/png', 'buffer': reference_png()})
    canvas = preview(page).get_by_role('group', name='圖片描圖區', exact=True)
    await expect(canvas).to_be_visible()
    await expect(preview(page)).to_contain_text('未校正比例／示意單位')
    await expect(page.locator(CANVAS)).to_have_count(0)
    return canvas


async def image_point(canvas, x, y):
    await canvas.scroll_into_view_if_needed()
    return await canvas.evaluate('''(svg, position) => {
      const box = svg.viewBox.baseVal;
      const point = new DOMPoint(box.width * position.x, box.height * position.y).matrixTransform(svg.getScreenCTM());
      return {x: point.x, y: point.y};
    }''', {'x': x, 'y': y})


async def add_coordinates(page, x, y):
    await preview(page).get_by_label('水平位置（%）', exact=True).fill(str(x))
    await preview(page).get_by_label('垂直位置（%）', exact=True).fill(str(y))
    await preview(page).get_by_role('button', name='加入描點', exact=True).click()


async def build_tracing(page):
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await preview(page).get_by_role('button', name='建立立體預覽', exact=True).click()
    await expect(preview(page)).to_contain_text('待核對圖面')
    return await assert_building_3d(page, before)


async def download_plan(page):
    async with page.expect_download() as pending:
        await preview(page).get_by_role('button', name='下載目前圖面', exact=True).click()
    download = await pending.value
    assert download.suggested_filename == 'building-plan.json'
    data = json.loads(Path(await download.path()).read_text(encoding='utf-8'))
    assert data['schoolId'] == 'pu' and data['buildingId'] == spatial.LIBRARY['id'], data
    assert 'verified' not in data and 'image' not in data, data
    return data


async def tracing_desktop(page, _requests, _resources):
    uploads = []
    page.on('request', lambda request: uploads.append(request.url) if request.method == 'POST' else None)
    canvas = await open_tracer(page)
    source_url = await canvas.locator('image').get_attribute('href')
    # Native click coordinates can be quantized to integer CSS pixels. Derive
    # the maximum error from one pixel at each endpoint, including the origin
    # translation, instead of requiring subpixel accuracy from a real mouse.
    pointer_tolerance = await canvas.evaluate('''svg => {
      const inverse = svg.getScreenCTM().inverse();
      const box = svg.viewBox.baseVal, unit = 20 / Math.max(box.width, box.height);
      return [2 * unit * (Math.abs(inverse.a) + Math.abs(inverse.c)),
        2 * unit * (Math.abs(inverse.b) + Math.abs(inverse.d))];
    }''')
    for x, y in [(0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9)]:
        point = await image_point(canvas, x, y)
        await page.mouse.click(point['x'], point['y'])
    await expect(preview(page)).to_contain_text('樓層外框描點：4 / 64')
    await preview(page).get_by_role('button', name='完成外框', exact=True).click()
    await preview(page).get_by_role('button', name='新增房間', exact=True).click()
    await preview(page).get_by_label('新房間名稱', exact=True).fill('圖面教室 101')
    for point in [(20, 20), (40, 20), (40, 50), (20, 50)]:
        await add_coordinates(page, *point)
    await preview(page).get_by_role('button', name='完成房間', exact=True).click()
    await no_overflow(page)
    await canvas.scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / 'building-tracing-desktop.png'))
    webgl = await build_tracing(page)
    await expect(preview(page)).to_contain_text('未校正比例：使用示意單位')
    await expect(preview(page).get_by_role('region', name='房間清單')).to_contain_text('圖面教室 101')
    await page.screenshot(path=str(OUT / 'building-traced-3d.png'))
    relative = await download_plan(page)
    assert relative['units'] == 'relative' and relative['floors'][0]['height'] == 3, relative
    relative_outline = relative['floors'][0]['outline']
    assert len(relative_outline) == 4, relative_outline
    for actual, expected in zip(relative_outline, [(0, 0), (16, 0), (16, 32 / 3), (0, 32 / 3)]):
        for axis in (0, 1):
            assert math.isclose(actual[axis], expected[axis], abs_tol=pointer_tolerance[axis]), {
                'actual': actual, 'expected': expected, 'pixelTolerance': pointer_tolerance}
    await preview(page).get_by_role('button', name='返回圖面編輯', exact=True).click()
    await expect(page.locator(CANVAS)).to_have_count(0)
    await expect(preview(page).get_by_label('房間 1 名稱', exact=True)).to_have_value('圖面教室 101')
    assert source_url not in await page.evaluate('window.__planUrls.revoked')
    await preview(page).get_by_role('button', name='選兩點校正比例', exact=True).click()
    await add_coordinates(page, 10, 10)
    await add_coordinates(page, 90, 10)
    await preview(page).get_by_label('兩點實際距離（公尺）', exact=True).fill('12')
    await preview(page).get_by_label('樓高（公尺）', exact=True).fill('3.2')
    await preview(page).get_by_role('button', name='套用比例', exact=True).click()
    await build_tracing(page)
    measured = await download_plan(page)
    floor = measured['floors'][0]
    assert measured['units'] == 'm' and floor['height'] == 3.2, measured
    # Numeric calibration spans exactly 80% of the image width: 12 metres
    # replaces 16 relative units. Every existing vertex must scale by 0.75;
    # this remains strict even though the original native clicks were rounded.
    assert len(floor['outline']) == len(relative_outline), floor
    for actual, original in zip(floor['outline'], relative_outline):
        for axis in (0, 1):
            assert math.isclose(actual[axis], original[axis] * 0.75, abs_tol=1e-7), {
                'actual': actual, 'relative': original}
    room = floor['rooms'][0]['polygon']
    assert math.isclose(max(p[0] for p in room) - min(p[0] for p in room), 3, abs_tol=1e-7), room
    await preview(page).get_by_text('更換圖面與範本', exact=True).click()
    await preview(page).get_by_label('匯入 JSON 圖面', exact=True).set_input_files({
        'name': 'round-trip.json', 'mimeType': 'application/json', 'buffer': json.dumps(measured).encode()})
    await expect(preview(page)).to_contain_text('圖面教室 101')
    await expect(preview(page)).to_contain_text('待核對圖面')
    await expect(preview(page).get_by_role('button', name='返回圖面編輯', exact=True)).to_have_count(0)
    assert source_url in await page.evaluate('window.__planUrls.revoked')
    assert not uploads, uploads
    return {'webgl': webgl, 'realImageDecode': True, 'imageUploadRequests': len(uploads),
            'uncalibratedExport': True, 'pointerPixelTolerance': pointer_tolerance,
            'calibrationMetres': 12, 'calibratedMetres': [max(p[0] for p in floor['outline']),
                max(p[1] for p in floor['outline']), floor['height']], 'editableDraftPreserved': True,
            'exportReimport': True, 'referenceUrlReleased': True}


async def tracing_mobile(page, _requests, _resources):
    canvas = await open_tracer(page)
    await no_overflow(page)
    source_url = await canvas.locator('image').get_attribute('href')
    await canvas.evaluate('''svg => {
      window.__tracingTouches = [];
      svg.addEventListener('pointerdown', event => window.__tracingTouches.push({trusted:event.isTrusted, type:event.pointerType}));
    }''')
    point = await image_point(canvas, 0.1, 0.1)
    await page.touchscreen.tap(point['x'], point['y'])
    await expect(preview(page)).to_contain_text('樓層外框描點：1 / 64')
    await preview(page).get_by_label('水平位置（%）', exact=True).fill('85')
    await preview(page).get_by_label('垂直位置（%）', exact=True).fill('10')
    await canvas.focus()
    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Enter')
    await expect(preview(page).get_by_label('水平位置（%）', exact=True)).to_have_value('90')
    await add_coordinates(page, 90, 90)
    await add_coordinates(page, 10, 90)
    await expect(preview(page)).to_contain_text('樓層外框描點：4 / 64')
    await preview(page).get_by_role('button', name='完成外框', exact=True).click()
    await preview(page).get_by_role('button', name='新增房間', exact=True).click()
    await canvas.scroll_into_view_if_needed()
    scroller = await canvas.evaluate_handle('''svg => {
      for (let el=svg.parentElement;el;el=el.parentElement)
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight+1) return el;
      throw new Error('No native dialog scroller');
    }''')
    before = await scroller.evaluate('el => el.scrollTop')
    position = await canvas.evaluate('''svg => {
      const r=svg.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height*0.75,dy:Math.min(110,r.height*0.4)};
    }''')
    session = await page.context.new_cdp_session(page)
    await session.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [
        {'x': position['x'], 'y': position['y'], 'id': 1}]})
    try:
        for step in range(1, 9):
            await session.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [
                {'x': position['x'], 'y': position['y']-position['dy']*step/8, 'id': 1}]})
            await page.wait_for_timeout(24)
    finally:
        await session.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        await session.detach()
    await page.wait_for_function('args => args.el.scrollTop > args.before+20', arg={'el': scroller, 'before': before})
    after = await scroller.evaluate('el => el.scrollTop')
    await scroller.dispose()
    await expect(preview(page)).to_contain_text('房間描點：0 / 64')
    touch = await page.evaluate('window.__tracingTouches.filter(x=>x.type==="touch")')
    assert len(touch) >= 2 and all(item['trusted'] for item in touch), touch
    await preview(page).get_by_role('button', name='取消目前描點', exact=True).click()
    await no_overflow(page)
    await canvas.scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / 'building-tracing-mobile.png'))
    await build_tracing(page)
    original_plan = await download_plan(page)
    await no_overflow(page)
    await preview(page).get_by_role('button', name='返回圖面編輯', exact=True).click()
    await preview(page).get_by_label('選擇圖面圖片', exact=True).set_input_files({
        'name': 'broken.png', 'mimeType': 'image/png', 'buffer': b'not image pixels'})
    await expect(preview(page).get_by_role('alert')).to_be_visible()
    # A decode failure leaves the same reference and completed outline usable.
    await expect(canvas).to_be_visible()
    await expect(canvas.locator('image')).to_have_attribute('href', source_url)
    await expect(preview(page).get_by_role('button', name='建立立體預覽', exact=True)).to_be_enabled()
    assert source_url not in await page.evaluate('window.__planUrls.revoked')
    await build_tracing(page)
    assert await download_plan(page) == original_plan
    await preview(page).get_by_role('button', name='返回圖面編輯', exact=True).click()
    # A valid replacement still releases the old reference and resets geometry.
    await preview(page).get_by_label('選擇圖面圖片', exact=True).set_input_files({
        'name': 'replacement.png', 'mimeType': 'image/png', 'buffer': reference_png()})
    await expect(canvas.locator('image')).not_to_have_attribute('href', source_url)
    await expect(preview(page).get_by_role('alert')).to_have_count(0)
    await expect(preview(page)).to_contain_text('樓層外框描點：0 / 64')
    await expect(preview(page).get_by_role('button', name='建立立體預覽', exact=True)).to_be_disabled()
    assert source_url in await page.evaluate('window.__planUrls.revoked')
    await no_overflow(page)
    return {'width': 320, 'nativeTouchInputs': touch, 'keyboardPointInput': True,
            'nativeVerticalScroll': {'before': before, 'after': after}, 'scrollAddsNoPoints': True,
            'outlineOnlyPreview': True, 'badReplacementPreservesDraft': True, 'successfulReplacementResetsDraft': True}


async def building_project_desktop(page, _requests, _resources):
    uploads = []
    page.on('request', lambda request: uploads.append(request.url) if request.method == 'POST' else None)
    canvas = await open_tracer(page)
    await expect(canvas.locator('image')).to_have_attribute('href', re.compile(r'^blob:'))
    original_url = await canvas.locator('image').get_attribute('href')
    name = '可續編的合成樓層'
    floor_label = '示意 1F'
    room_name = '已完成教室 101'
    pending_name = '續編教室 102'
    source_label = '合成測試圖，非校園實測'
    source_url = 'https://example.com/fictional-floor-plan'
    await preview(page).get_by_label('圖面名稱', exact=True).fill(name)
    await preview(page).get_by_label('樓層名稱', exact=True).fill(floor_label)
    await preview(page).get_by_text('圖面來源', exact=True).click()
    await preview(page).get_by_label('來源名稱', exact=True).fill(source_label)
    await preview(page).get_by_label('來源網址（選填，HTTPS）', exact=True).fill(source_url)
    for point in [(10, 10), (90, 10), (90, 90), (10, 90)]:
        await add_coordinates(page, *point)
    await preview(page).get_by_role('button', name='完成外框', exact=True).click()
    await preview(page).get_by_role('button', name='新增房間', exact=True).click()
    await preview(page).get_by_label('新房間名稱', exact=True).fill(room_name)
    for point in [(20, 20), (40, 20), (40, 50), (20, 50)]:
        await add_coordinates(page, *point)
    await preview(page).get_by_role('button', name='完成房間', exact=True).click()
    await preview(page).get_by_role('button', name='選兩點校正比例', exact=True).click()
    await add_coordinates(page, 10, 10)
    await add_coordinates(page, 90, 10)
    await preview(page).get_by_label('兩點實際距離（公尺）', exact=True).fill('12')
    await preview(page).get_by_label('樓高（公尺）', exact=True).fill('3.2')
    await preview(page).get_by_role('button', name='套用比例', exact=True).click()
    await preview(page).get_by_role('button', name='新增房間', exact=True).click()
    await preview(page).get_by_label('新房間名稱', exact=True).fill(pending_name)
    await add_coordinates(page, 60, 20)
    await add_coordinates(page, 80, 20)
    await expect(preview(page)).to_contain_text('房間描點：2 / 64')
    await expect(preview(page).get_by_role('button', name='建立立體預覽', exact=True)).to_be_disabled()

    # Capture the browser's real download, including the prepared PNG. The file
    # is retained in the artifact and is the sole source used after reload.
    async with page.expect_download() as pending_download:
        await preview(page).get_by_role('button', name='下載編輯檔', exact=True).click()
    download = await pending_download.value
    assert download.suggested_filename == 'building-plan-project.json', download.suggested_filename
    project_path = OUT / 'building-plan-project.json'
    await download.save_as(str(project_path))
    saved_bytes = project_path.read_bytes()
    project = json.loads(saved_bytes)
    assert project['format'] == 'nuni.building-plan-project' and project['version'] == 1
    assert project['schoolId'] == 'pu' and project['buildingId'] == spatial.LIBRARY['id']
    draft = project['draft']
    assert draft['name'] == name and draft['floorLabel'] == floor_label
    assert draft['mode'] == 'room' and draft['roomName'] == pending_name
    assert draft['points'] == [[0.6, 0.2], [0.8, 0.2]], draft['points']
    assert draft['calibration'] == [[0.1, 0.1], [0.9, 0.1]], draft['calibration']
    assert draft['metres'] == '12' and draft['floorHeight'] == '3.2'
    assert len(draft['rooms']) == 1 and draft['rooms'][0]['name'] == room_name
    png = base64.b64decode(project['reference']['base64'], validate=True)
    assert png.startswith(b'\x89PNG\r\n\x1a\n') and project['reference']['mime'] == 'image/png'
    assert (project['reference']['width'], project['reference']['height']) == (600, 400)

    await page.reload(wait_until='networkidle')
    await open_plan(page, example=False)
    await expect(preview(page).get_by_text('尚未載入圖面', exact=True)).to_be_visible()
    await expect(preview(page).get_by_role('group', name='圖片描圖區', exact=True)).to_have_count(0)
    await preview(page).get_by_label('開啟編輯檔', exact=True).set_input_files({
        'name': download.suggested_filename, 'mimeType': 'application/json', 'buffer': saved_bytes})
    canvas = preview(page).get_by_role('group', name='圖片描圖區', exact=True)
    await expect(canvas).to_be_visible()
    await expect(canvas.locator('image')).to_have_attribute('href', re.compile(r'^blob:'))
    restored_url = await canvas.locator('image').get_attribute('href')
    assert restored_url != original_url, 'Restored editor reused a URL from the discarded document'
    # Decode the restored, actually displayed URL with a native Image and check
    # known pixels. A metadata-only or placeholder image cannot satisfy this.
    decoded = await canvas.locator('image').evaluate('''async node => {
      const image = new Image();
      image.src = node.getAttribute('href');
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return {width: image.naturalWidth, height: image.naturalHeight,
        background: [...context.getImageData(5, 5, 1, 1).data],
        room: [...context.getImageData(180, 140, 1, 1).data]};
    }''')
    assert decoded == {'width': 600, 'height': 400, 'background': [250, 249, 245, 255],
                       'room': [220, 234, 228, 255]}, decoded
    await expect(preview(page).get_by_label('圖面名稱', exact=True)).to_have_value(name)
    await expect(preview(page).get_by_label('樓層名稱', exact=True)).to_have_value(floor_label)
    await expect(preview(page).get_by_label('房間 1 名稱', exact=True)).to_have_value(room_name)
    await expect(preview(page).get_by_label('新房間名稱', exact=True)).to_have_value(pending_name)
    await expect(preview(page)).to_contain_text('房間描點：2 / 64')
    await expect(preview(page)).to_contain_text('使用公尺比例')
    await expect(preview(page).get_by_label('兩點實際距離（公尺）', exact=True)).to_have_value('12')
    await expect(preview(page).get_by_label('樓高（公尺）', exact=True)).to_have_value('3.2')
    await expect(preview(page).get_by_role('button', name='建立立體預覽', exact=True)).to_be_disabled()
    await expect(page.locator(CANVAS)).to_have_count(0)
    await preview(page).get_by_text('圖面來源', exact=True).click()
    await expect(preview(page).get_by_label('來源名稱', exact=True)).to_have_value(source_label)
    await expect(preview(page).get_by_label('來源網址（選填，HTTPS）', exact=True)).to_have_value(source_url)
    await no_overflow(page)
    await canvas.scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / 'building-project-restored.png'))

    await add_coordinates(page, 80, 50)
    await add_coordinates(page, 60, 50)
    await preview(page).get_by_role('button', name='完成房間', exact=True).click()
    await expect(preview(page).get_by_label('房間 2 名稱', exact=True)).to_have_value(pending_name)
    webgl = await build_tracing(page)
    exported = await download_plan(page)
    floor = exported['floors'][0]
    assert exported['name'] == name and exported['units'] == 'm'
    assert exported['source'] == {'label': source_label, 'url': source_url}, exported['source']
    assert floor['label'] == floor_label and floor['height'] == 3.2
    assert [room['name'] for room in floor['rooms']] == [room_name, pending_name]
    assert len({room['id'] for room in floor['rooms']}) == 2, 'Resumed room IDs collided'
    assert len(floor['outline']) == 4, floor['outline']
    for actual, expected in zip(floor['outline'], [(0, 0), (12, 0), (12, 8), (0, 8)]):
        assert all(math.isclose(actual[axis], expected[axis], abs_tol=1e-7) for axis in (0, 1)), actual

    # Failure must be transactional: retain both the visible preview and its
    # exact export instead of clearing the user's current work before parsing.
    previous_canvas = await page.locator(CANVAS).element_handle()
    assert previous_canvas is not None
    cross_school = dict(project, schoolId='another-school')
    try:
        for filename, contents, expected_error in [
            ('broken-project.json', b'{"format":', None),
            ('other-school-project.json', json.dumps(cross_school).encode(), '不屬於目前學校或建築'),
        ]:
            await preview(page).get_by_label('開啟編輯檔', exact=True).set_input_files({
                'name': filename, 'mimeType': 'application/json', 'buffer': contents})
            await expect(preview(page).get_by_role('alert')).to_be_visible()
            if expected_error:
                await expect(preview(page).get_by_role('alert')).to_contain_text(expected_error)
            await expect(preview(page).get_by_role('heading', name=name, exact=True)).to_be_visible()
            assert await page.locator(CANVAS).evaluate('(canvas, previous) => canvas === previous', previous_canvas)
            assert await download_plan(page) == exported, filename
            await preview(page).get_by_role('group', name='立體圖面', exact=True).scroll_into_view_if_needed()
            await expect(page.locator(CANVAS)).to_be_visible()
            assert await page.locator(CANVAS).evaluate("canvas => !canvas.getContext('webgl2').isContextLost()")
    finally:
        await previous_canvas.dispose()
    await expect(preview(page)).to_contain_text('待核對圖面')
    await expect(preview(page).get_by_role('link', name=new_tab('開啟步行導航'))).to_have_count(0)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / 'building-project-preview.png'))
    await preview(page).get_by_role('button', name='返回圖面編輯', exact=True).click()
    await expect(preview(page).get_by_role('group', name='圖片描圖區', exact=True).locator('image')).to_have_attribute('href', restored_url)
    await expect(preview(page).get_by_label('房間 1 名稱', exact=True)).to_have_value(room_name)
    await expect(preview(page).get_by_label('房間 2 名稱', exact=True)).to_have_value(pending_name)
    await expect(page.locator(CANVAS)).to_have_count(0)
    assert not uploads, uploads
    return {'webgl': webgl, 'projectBytes': len(saved_bytes), 'preparedPngBytes': len(png),
            'projectSha256': hashlib.sha256(saved_bytes).hexdigest(), 'realDownloadAndReload': True,
            'decodedReference': decoded, 'newReferenceBlobUrl': True, 'pendingRoomPointsRestored': 2,
            'calibrationMetres': 12, 'completedRooms': [room_name, pending_name],
            'badProjectPreservesPreview': True, 'crossSchoolProjectPreservesPreview': True,
            'rejectedProjectsPreserveEditor': True, 'imageUploadRequests': len(uploads)}


async def building_room_search_mobile(page, _requests, _resources):
    await open_plan(page, example=False)
    common_name = '同名研討室'
    unique_name = '跨樓教室 201'
    outline = [[0, 0], [12, 0], [12, 8], [0, 8]]
    room_polygon = [[1, 1], [5, 1], [5, 6], [1, 6]]
    plan = {
        'version': 1, 'schoolId': 'pu', 'buildingId': spatial.LIBRARY['id'],
        'name': '跨樓同名房間搜尋示意圖', 'units': 'relative',
        'source': {'label': '合成搜尋驗收，非校園實測'},
        'floors': [
            {'id': 'search-1', 'label': '1F', 'elevation': 0, 'height': 3,
             'outline': outline, 'walls': [],
             'rooms': [{'id': 'search-1-a', 'name': common_name, 'polygon': room_polygon}]},
            {'id': 'search-2', 'label': '2F', 'elevation': 4, 'height': 3,
             'outline': outline, 'walls': [],
             'rooms': [{'id': 'search-2-a', 'name': common_name, 'polygon': room_polygon},
                       {'id': 'search-2-b', 'name': unique_name,
                        'polygon': [[6, 1], [10, 1], [10, 6], [6, 6]]}]},
        ],
    }
    await preview(page).get_by_label('匯入 JSON 圖面', exact=True).set_input_files({
        'name': 'fictional-room-search.json', 'mimeType': 'application/json',
        'buffer': json.dumps(plan).encode()})
    await expect(preview(page)).to_contain_text('待核對圖面')
    webgl = await open_3d(page)
    rooms = preview(page).get_by_role('region', name='房間清單', exact=True)
    search = rooms.get_by_label('搜尋圖面房間', exact=True)
    floor_select = preview(page).get_by_role('combobox', name='樓層', exact=True)
    await rooms.evaluate('''region => {
      window.__roomSearchTouches = [];
      region.addEventListener('pointerdown', event => {
        if (event.target.closest('button[aria-pressed]'))
          window.__roomSearchTouches.push({trusted:event.isTrusted, type:event.pointerType});
      });
    }''')
    await floor_select.select_option('search-1')
    await search.fill(unique_name)
    await expect(rooms.locator('button[aria-pressed]')).to_have_count(1)
    await expect(rooms.get_by_role('button', name=f'2F {unique_name}', exact=True)).to_have_attribute('aria-pressed', 'false')
    await expect(floor_select).to_have_value('search-1')
    await expect(preview(page)).to_contain_text('點選平面圖或清單中的房間，查看所在樓層。')
    await rooms.get_by_role('button', name=f'2F {unique_name}', exact=True).tap()

    async def selected_room(floor_id, floor_label, room_id, room_name):
        await expect(floor_select).to_have_value(floor_id)
        await expect(preview(page)).to_contain_text(f'已選取：{floor_label} · {room_name}')
        flat = preview(page).get_by_role('region', name='平面圖', exact=True)
        await expect(flat.locator('svg')).to_have_count(1)
        await expect(flat.get_by_role('button', name=f'平面圖 {floor_label} {room_name}', exact=True)).to_have_attribute('aria-pressed', 'true')
        await preview(page).get_by_role('group', name='立體圖面', exact=True).scroll_into_view_if_needed()
        await expect(page.locator(CANVAS)).to_be_visible()
        await expect(page.locator(f'[data-building-room-id="{room_id}"]')).to_have_attribute('aria-pressed', 'true')

    await selected_room('search-2', '2F', 'search-2-b', unique_name)
    await expect(search).to_have_value(unique_name)
    await search.fill(common_name)
    await expect(rooms.locator('button[aria-pressed]')).to_have_count(2)
    for label in ['1F', '2F']:
        await expect(rooms.get_by_role('button', name=f'{label} {common_name}', exact=True)).to_have_attribute('aria-pressed', 'false')
    await expect(floor_select).to_have_value('search-2')
    await expect(preview(page)).to_contain_text(f'已選取：2F · {unique_name}')
    await no_overflow(page)
    await search.scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / 'building-room-search-mobile.png'))
    await rooms.get_by_role('button', name=f'1F {common_name}', exact=True).tap()
    await selected_room('search-1', '1F', 'search-1-a', common_name)
    await expect(page.locator('[data-building-room-id="search-2-b"]')).to_have_attribute('aria-pressed', 'false')
    await expect(search).to_have_value(common_name)

    # Switching renderers must preserve the explicitly selected room as well.
    await preview(page).get_by_role('button', name='平面', exact=True).click()
    await expect(page.locator(CANVAS)).to_have_count(0)
    await expect(preview(page).get_by_role('button', name=f'平面圖 1F {common_name}', exact=True)).to_have_attribute('aria-pressed', 'true')
    await open_3d(page)
    await selected_room('search-1', '1F', 'search-1-a', common_name)
    await search.fill('找不到的教室 999')
    await expect(rooms).to_contain_text('找不到符合的房間')
    await expect(rooms.locator('button[aria-pressed]')).to_have_count(0)
    await expect(floor_select).to_have_value('search-1')
    await expect(preview(page)).to_contain_text(f'已選取：1F · {common_name}')
    await no_overflow(page)
    await rooms.get_by_role('button', name='清除搜尋', exact=True).tap()
    await expect(search).to_have_value('')
    await expect(search).to_be_focused()
    await expect(rooms.locator('button[aria-pressed]')).to_have_count(1)
    await expect(rooms.get_by_role('button', name=f'1F {common_name}', exact=True)).to_have_attribute('aria-pressed', 'true')
    await expect(rooms.get_by_role('button', name=f'2F {common_name}', exact=True)).to_have_count(0)
    await expect(floor_select).to_have_value('search-1')
    await expect(preview(page).get_by_role('link', name=new_tab('開啟步行導航'))).to_have_count(0)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / 'building-room-search-cleared.png'))
    touch = await page.evaluate('window.__roomSearchTouches')
    assert len(touch) == 2 and all(item == {'trusted': True, 'type': 'touch'} for item in touch), touch
    return {'webgl': webgl, 'width': 320, 'crossFloorSearch': True, 'sameNameCandidates': 2,
            'searchDoesNotSelect': True, 'nativeTouchSelection': touch,
            'flatAnd3dSelection': True, 'noResultsPreserveSelection': True,
            'clearKeepsFloorAndFocus': True, 'unverifiedPlanOnly': True}


async def expand_details(page, label):
    summary = preview(page).get_by_text(label, exact=True)
    details = summary.locator('xpath=..')
    if await details.get_attribute('open') is None:
        await summary.click()
    return details


async def building_floor_assembly_mobile(page, _requests, _resources):
    """Join two measured drawings using explicit, independently checked placement."""
    await open_plan(page, example=False)
    base_source = {'label': '一樓合成圖，非校園實測', 'url': 'https://example.com/fictional-1f'}
    upper_source = {'label': '二樓獨立合成來源', 'url': 'https://example.com/fictional-2f'}
    base = {
        'version': 1, 'schoolId': 'pu', 'buildingId': spatial.LIBRARY['id'],
        'name': '兩層組合驗收，非校園實測', 'units': 'm', 'source': base_source,
        'floors': [{'id': 'traced-floor', 'label': '1F', 'elevation': 0, 'height': 3.2,
                    'outline': [[0, 0], [12, 0], [12, 8], [0, 8]],
                    'rooms': [{'id': 'traced-room-1', 'name': '組合教室 101',
                               'polygon': [[1, 1], [4, 1], [4, 3], [1, 3]]}],
                    'walls': [{'start': [0, 0], 'end': [12, 0], 'thickness': 0.2}]}],
    }
    incoming = {
        'version': 1, 'schoolId': 'pu', 'buildingId': spatial.LIBRARY['id'],
        'name': '二樓單層合成圖', 'units': 'm', 'source': {'label': '整份來源不覆蓋樓層來源'},
        # Both IDs deliberately match the existing traced floor and room.
        # The file's elevation is deliberately unrelated to this building.
        'floors': [{'id': 'traced-floor', 'label': '原始二樓', 'elevation': 20, 'height': 3.6,
                    'outline': [[0, 0], [10, 0], [10, 6], [0, 6]],
                    'rooms': [{'id': 'traced-room-1', 'name': '組合教室 201',
                               'polygon': [[1, 1], [3, 1], [3, 3], [1, 3]]}],
                    'walls': [{'start': [0, 0], 'end': [10, 0], 'thickness': 0.2}],
                    'source': upper_source}],
    }
    await preview(page).get_by_label('匯入 JSON 圖面', exact=True).set_input_files({
        'name': 'fictional-1f.json', 'mimeType': 'application/json', 'buffer': json.dumps(base).encode()})
    original = await download_plan(page)
    await open_3d(page)
    original_canvas = await page.locator(CANVAS).element_handle()
    assert original_canvas is not None
    importer = await expand_details(page, '加入樓層圖面')
    floor_file = importer.get_by_label('選擇要加入的圖面', exact=True)
    try:
        await floor_file.set_input_files({
            'name': 'unmeasured-2f.json', 'mimeType': 'application/json',
            'buffer': json.dumps(dict(incoming, units='relative')).encode()})
        await expect(importer.get_by_role('alert')).to_contain_text('尚未校正為公尺')
        assert await download_plan(page) == original
        assert await page.locator(CANVAS).evaluate('(canvas, previous) => canvas === previous', original_canvas)

        # Use a separate calibrated outline that has the opposite orientation,
        # and verify the optional two-anchor helper before manual placement.
        alignable = json.loads(json.dumps(incoming))
        alignable['floors'][0]['outline'] = [[0, 0], [8, 0], [8, 12], [0, 12]]
        alignable['floors'][0]['rooms'] = []
        alignable['floors'][0]['walls'] = []
        await floor_file.set_input_files({
            'name': 'fictional-rotated-2f.json', 'mimeType': 'application/json',
            'buffer': json.dumps(alignable).encode()})
        helper = await expand_details(page, '依兩組角點對位（選用）')
        await helper.get_by_label('參考樓層對位點 B', exact=True).select_option('3')
        await helper.get_by_label('來源圖面對位點 B', exact=True).select_option('1')
        await helper.get_by_role('button', name='依兩組對位點計算位置', exact=True).click()
        await expect(importer.get_by_label('圖面旋轉', exact=True)).to_have_value('90')
        await expect(importer.get_by_label('水平位移（公尺）', exact=True)).to_have_value('0')
        await expect(importer.get_by_label('垂直位移（公尺）', exact=True)).to_have_value('0')
        assert await download_plan(page) == original
        await helper.get_by_label('參考樓層對位點 B', exact=True).select_option('1')
        await helper.get_by_role('button', name='依兩組對位點計算位置', exact=True).click()
        await expect(importer.get_by_role('alert')).to_contain_text('距離不一致')
        await expect(importer.get_by_label('圖面旋轉', exact=True)).to_have_value('90')
        assert await download_plan(page) == original

        await floor_file.set_input_files({
            'name': 'fictional-2f.json', 'mimeType': 'application/json', 'buffer': json.dumps(incoming).encode()})
        await expect(importer.get_by_label('加入哪一層', exact=True)).to_have_value('traced-floor')
        await expect(importer.get_by_label('樓底標高（公尺）', exact=True)).to_have_value('')
        await expect(importer.get_by_role('link', name=new_tab(upper_source['label']))).to_have_attribute('href', upper_source['url'])
        await importer.get_by_label('新增樓層名稱', exact=True).fill('2F')
        await importer.get_by_label('樓底標高（公尺）', exact=True).fill('4')
        await importer.get_by_label('水平位移（公尺）', exact=True).fill('6')
        await importer.get_by_label('垂直位移（公尺）', exact=True).fill('2')
        await importer.get_by_label('圖面旋轉', exact=True).select_option('90')
        await importer.get_by_role('button', name='預覽樓層位置', exact=True).click()
        alignment = importer.get_by_role('img', name='樓層位置預覽', exact=True)
        await expect(alignment).to_be_visible()
        candidate = alignment.locator('polygon').filter(has=page.locator('title', has_text=re.compile(r'^待加入樓層：2F$')))
        expected_outline = [[6, 2], [6, 12], [0, 12], [0, 2]]
        assert await candidate.evaluate('node => Array.from(node.points, point => [point.x, point.y])') == expected_outline
        assert await download_plan(page) == original, 'Position preview committed a floor without confirmation'
        assert await page.locator(CANVAS).evaluate('(canvas, previous) => canvas === previous', original_canvas)
        await no_overflow(page)
        await alignment.scroll_into_view_if_needed()
        await page.screenshot(path=str(OUT / 'building-floor-alignment-mobile.png'))
    finally:
        await original_canvas.dispose()

    add_button = importer.get_by_role('button', name='加入這個樓層', exact=True)
    await add_button.evaluate('''button => {
      window.__floorAssemblyTouches = [];
      button.addEventListener('pointerdown', event => window.__floorAssemblyTouches.push({
        trusted:event.isTrusted, type:event.pointerType}));
    }''')
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await add_button.tap()
    webgl = await assert_building_3d(page, before)
    assembled = await download_plan(page)
    assert assembled['units'] == 'm' and len(assembled['floors']) == 2, assembled
    first, second = assembled['floors']
    for key in ['id', 'label', 'elevation', 'height', 'outline', 'rooms', 'walls']:
        assert first[key] == original['floors'][0][key], {'field': key, 'floor': first}
    assert first['source'] == base_source and second['source'] == upper_source, assembled
    assert second['label'] == '2F' and second['elevation'] == 4 and second['height'] == 3.6, second
    assert second['outline'] == expected_outline, second
    assert second['rooms'][0]['polygon'] == [[5, 3], [5, 5], [3, 5], [3, 3]], second
    assert second['walls'] == [{'start': [6, 2], 'end': [6, 12], 'thickness': 0.2}], second
    assert len({floor['id'] for floor in assembled['floors']}) == 2, assembled
    assert len({room['id'] for floor in assembled['floors'] for room in floor['rooms']}) == 2, assembled
    assert all('verified' not in floor for floor in assembled['floors']), assembled
    floor_select = preview(page).get_by_role('combobox', name='樓層', exact=True)
    await floor_select.select_option('')
    await expect(preview(page).get_by_role('region', name='平面圖', exact=True).locator('svg')).to_have_count(2)
    await preview(page).get_by_role('group', name='立體圖面', exact=True).scroll_into_view_if_needed()
    await expect(page.locator(CANVAS)).to_be_visible()
    await page.screenshot(path=str(OUT / 'building-floor-assembled-3d.png'))

    rooms = preview(page).get_by_role('region', name='房間清單', exact=True)
    search = rooms.get_by_label('搜尋圖面房間', exact=True)
    await floor_select.select_option(first['id'])
    await search.fill('組合教室 201')
    await expect(floor_select).to_have_value(first['id'])
    await rooms.get_by_role('button', name='2F 組合教室 201', exact=True).tap()
    await expect(floor_select).to_have_value(second['id'])
    await expect(preview(page)).to_contain_text('已選取：2F · 組合教室 201')
    await preview(page).get_by_role('group', name='立體圖面', exact=True).scroll_into_view_if_needed()
    await expect(page.locator(f'[data-building-room-id="{second["rooms"][0]["id"]}"]')).to_have_attribute('aria-pressed', 'true')

    await expand_details(page, '管理樓層')
    manager = preview(page).get_by_role('region', name='樓層管理', exact=True)
    upper = manager.get_by_role('group', name='2F 樓層設定', exact=True)
    await expect(upper.get_by_role('link', name=new_tab(upper_source['label']))).to_have_attribute('href', upper_source['url'])
    await upper.get_by_role('button', name='編輯樓層', exact=True).click()
    await upper.get_by_label('樓層名稱', exact=True).fill('2F 教學層')
    await upper.get_by_label('樓底標高（公尺）', exact=True).fill('4.5')
    await upper.get_by_label('樓高（公尺）', exact=True).fill('3.8')
    await upper.get_by_role('button', name='套用樓層設定', exact=True).click()
    edited = await download_plan(page)
    updated = next(floor for floor in edited['floors'] if floor['id'] == second['id'])
    assert {key: updated[key] for key in ['label', 'elevation', 'height']} == {
        'label': '2F 教學層', 'elevation': 4.5, 'height': 3.8}, updated
    for key in ['id', 'outline', 'rooms', 'walls', 'source']:
        assert updated[key] == second[key], {'field': key, 'floor': updated}
    assert edited['floors'][0] == first, edited
    await no_overflow(page)

    # Use actual downloaded bytes for the round trip, including floor-level
    # provenance and the user-supplied placement. Retain the file as evidence.
    async with page.expect_download() as pending_download:
        await preview(page).get_by_role('button', name='下載目前圖面', exact=True).click()
    download = await pending_download.value
    assert download.suggested_filename == 'building-plan.json'
    saved_path = OUT / 'building-floor-assembly.json'
    await download.save_as(str(saved_path))
    saved_bytes = saved_path.read_bytes()
    assert json.loads(saved_bytes) == edited
    await expand_details(page, '更換圖面與範本')
    await preview(page).get_by_label('匯入 JSON 圖面', exact=True).set_input_files({
        'name': 'assembled-round-trip.json', 'mimeType': 'application/json', 'buffer': saved_bytes})
    await expect(preview(page)).to_contain_text('待核對圖面')
    assert await download_plan(page) == edited
    await open_3d(page)
    await search.fill('組合教室 201')
    await rooms.get_by_role('button', name='2F 教學層 組合教室 201', exact=True).tap()
    await expect(floor_select).to_have_value(second['id'])

    await expand_details(page, '管理樓層')
    upper = manager.get_by_role('group', name='2F 教學層 樓層設定', exact=True)
    await upper.get_by_role('button', name='移除樓層', exact=True).click()
    await expect(upper.get_by_role('button', name='確認移除', exact=True)).to_be_visible()
    assert await download_plan(page) == edited, 'Requesting removal already deleted the floor'
    await upper.get_by_role('button', name='保留樓層', exact=True).click()
    await expect(upper.get_by_role('button', name='確認移除', exact=True)).to_have_count(0)
    assert await download_plan(page) == edited
    await upper.get_by_role('button', name='移除樓層', exact=True).click()
    await upper.get_by_role('button', name='確認移除', exact=True).click()
    reduced = await download_plan(page)
    assert reduced['floors'] == [first], reduced
    assert await floor_select.input_value() != second['id']
    await expect(preview(page).get_by_text('已選取：2F 教學層 · 組合教室 201', exact=True)).to_have_count(0)
    await expect(preview(page).get_by_role('region', name='平面圖', exact=True).locator('svg')).to_have_count(1)
    remaining = manager.get_by_role('group', name='1F 樓層設定', exact=True)
    remove_last = remaining.get_by_role('button', name='移除樓層', exact=True)
    await expect(remove_last).to_have_attribute('aria-disabled', 'true')
    await remove_last.focus()
    await page.keyboard.press('Enter')
    await expect(remove_last).to_be_focused()
    await expect(manager.get_by_role('button', name='確認移除', exact=True)).to_have_count(0)
    assert await download_plan(page) == reduced
    await no_overflow(page)
    await remaining.scroll_into_view_if_needed()
    await page.screenshot(path=str(OUT / 'building-floor-manager-mobile.png'))
    await expect(preview(page).get_by_role('link', name=new_tab('開啟步行導航'))).to_have_count(0)

    # A relative drawing remains viewable, but cannot accept another floor:
    # two independent image scales must never silently become the same scale.
    await expand_details(page, '更換圖面與範本')
    await preview(page).get_by_label('匯入 JSON 圖面', exact=True).set_input_files({
        'name': 'unmeasured-base.json', 'mimeType': 'application/json',
        'buffer': json.dumps(dict(base, units='relative')).encode()})
    importer = await expand_details(page, '加入樓層圖面')
    await expect(importer.get_by_label('選擇要加入的圖面', exact=True)).to_be_disabled()
    await expect(importer).to_contain_text('目前圖面尚未校正比例')
    touch = await page.evaluate('window.__floorAssemblyTouches')
    assert touch == [{'trusted': True, 'type': 'touch'}], touch
    return {'webgl': webgl, 'width': 320, 'mixedUnitsKeepPreview': True,
            'previewRequiresConfirmation': True, 'nativeTouchConfirmation': touch,
            'baseGeometryAndIdsPreserved': True, 'incomingIdsRemapped': True,
            'placement': {'rotationDegrees': 90, 'offset': [6, 2], 'elevation': 4,
                          'outline': expected_outline},
            'perFloorSourcesPreserved': True, 'editedLabelAndHeights': True,
            'modelBytes': len(saved_bytes), 'modelSha256': hashlib.sha256(saved_bytes).hexdigest(),
            'downloadReimport': True, 'removalRequiresConfirmation': True,
            'removedFloorClearsSelection': True, 'lastFloorProtected': True,
            'relativeBaseCannotAppend': True, 'unverifiedPlanOnly': True}


async def no_overflow(page):
    result = await preview(page).evaluate('''dialog => {
      const visible = el => el.getClientRects().length > 0;
      return {
        viewport: innerWidth,
        overflow: [document.documentElement, dialog, ...dialog.children]
          .filter(el => el.scrollWidth > el.clientWidth + 1)
          .map(el => ({tag: el.tagName, width: el.clientWidth, scroll: el.scrollWidth})),
        outside: [...dialog.querySelectorAll('button,select,input,a[href]')].filter(visible)
          .map(el => ({name: el.getAttribute('aria-label') || el.textContent.slice(0, 40), rect: el.getBoundingClientRect()}))
          .filter(({rect}) => rect.left < -1 || rect.right > innerWidth + 1)
          .map(({name,rect}) => ({name,left:rect.left,right:rect.right})),
      };
    }''')
    assert not result['overflow'] and not result['outside'], result
    return result


async def building_desktop(page, _requests, _resources):
    await open_plan(page)
    info = await open_3d(page)
    await no_overflow(page)
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await preview(page).get_by_role('button', name='組合樓層', exact=True).click()
    await expect(preview(page).get_by_role('button', name='分層展開', exact=True)).to_be_visible()
    await page.wait_for_function('before => window.__campusSpatialProbe.draws > before', arg=before)
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await preview(page).get_by_role('button', name='分層展開', exact=True).click()
    await expect(preview(page).get_by_role('button', name='組合樓層', exact=True)).to_be_visible()
    await page.wait_for_function('before => window.__campusSpatialProbe.draws > before', arg=before)
    await page.screenshot(path=str(OUT / 'building-exploded-desktop.png'))
    await preview(page).get_by_role('combobox', name='樓層', exact=True).select_option('example-2')
    await expect(page.locator('[data-building-room-id="example-1-a"]')).to_be_hidden()
    room = page.locator('[data-building-room-id="example-2-a"]')
    await expect(room).to_be_visible()
    await room.focus()
    await page.keyboard.press('Enter')
    await expect(room).to_have_attribute('aria-pressed', 'true')
    host = preview(page).get_by_role('group', name='立體圖面', exact=True)
    await room.focus()
    await expect(room).to_be_focused()
    original_style = await host.get_attribute('style')
    await host.evaluate("host => { host.style.height = '0px'; }")
    try:
        await expect(room).to_have_attribute('hidden', '')
        await expect(host).to_be_focused()
    finally:
        await host.evaluate('(host, style) => style === null ? host.removeAttribute(\'style\') : host.setAttribute(\'style\', style)', original_style)
    await expect(room).to_be_visible()
    await expect(host).to_be_focused()
    await expect(room).to_have_attribute('aria-pressed', 'true')
    await page.wait_for_timeout(400)
    before = await page.evaluate('window.__campusSpatialProbe.draws')
    await page.wait_for_timeout(600)
    assert await page.evaluate('window.__campusSpatialProbe.draws') == before, 'Idle building kept rendering'
    await preview(page).get_by_role('button', name='關閉視窗', exact=True).click()
    await expect(spatial.dialog_for(page)).to_be_visible()
    await expect(page.locator(CANVAS)).to_have_count(0)
    await expect(spatial.dialog_for(page).get_by_role('heading', name=spatial.LIBRARY['name'])).to_be_visible()
    return {'webgl': info, 'singleDialog': True, 'roomKeyboardSelection': True, 'roomFocusAfterZeroSize': True, 'idleRenderer': True}


async def building_mobile(page, _requests, _resources):
    await open_plan(page)
    await no_overflow(page)
    info = await open_3d(page)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / 'building-mobile-320.png'))
    await page.locator(CANVAS).evaluate("canvas => canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
    await expect(preview(page)).to_contain_text('無法', timeout=10_000)
    await expect(preview(page).get_by_role('region', name='平面圖', exact=True).locator('svg')).to_have_count(2)
    await preview(page).get_by_role('region', name='房間清單', exact=True).get_by_role(
        'button', name='1F 範例教室 101', exact=True).click()
    await expect(preview(page)).to_contain_text('已選取：1F · 範例教室 101')
    await expect(preview(page).get_by_role('region', name='平面圖', exact=True).locator('svg')).to_have_count(1)
    await no_overflow(page)
    await page.screenshot(path=str(OUT / 'building-webgl-fallback.png'))
    return {'webgl': info, 'width': 320, 'contextLossFallback': True, 'fallbackRoomSelection': True}


async def building_import(page, _requests, _resources):
    await open_plan(page)
    await open_3d(page)
    original_plan = await download_plan(page)
    original_canvas = await page.locator(CANVAS).element_handle()
    assert original_canvas is not None
    plan = {
        'version': 1, 'schoolId': 'another-school', 'buildingId': spatial.LIBRARY['id'],
        'name': '待核對測試圖面', 'units': 'm', 'verified': True,
        'floors': [{'id': '1f', 'label': '1F', 'elevation': 0, 'height': 3.4,
                    'outline': [[0, 0], [12, 0], [12, 8], [0, 8]],
                    'rooms': [{'id': '101', 'name': '測試教室 101',
                               'polygon': [[1, 1], [5, 1], [5, 6], [1, 6]]}], 'walls': []}],
    }
    upload = preview(page).get_by_label('匯入 JSON 圖面', exact=True)
    await upload.set_input_files({'name': 'wrong-school.json', 'mimeType': 'application/json',
                                 'buffer': json.dumps(plan).encode()})
    await expect(preview(page).get_by_role('alert')).to_contain_text('不屬於目前學校或建築')
    try:
        await expect(page.locator(CANVAS)).to_have_count(1)
        assert await page.locator(CANVAS).evaluate('(canvas, original) => canvas === original', original_canvas)
        assert await download_plan(page) == original_plan
    finally:
        await original_canvas.dispose()
    plan['schoolId'] = 'pu'
    await upload.set_input_files({'name': 'local-plan.json', 'mimeType': 'application/json',
                                 'buffer': json.dumps(plan).encode()})
    await expect(preview(page)).to_contain_text('待核對圖面')
    await expect(preview(page)).to_contain_text('測試教室 101')
    await expect(preview(page).get_by_role('alert')).to_have_count(0)
    await expect(page.locator(CANVAS)).to_have_count(0)
    imported = await download_plan(page)
    assert imported['name'] == plan['name'] and imported['floors'] == plan['floors'], imported
    await expect(preview(page).get_by_role('link', name=new_tab('開啟步行導航'))).to_have_count(0)
    await page.screenshot(path=str(OUT / 'building-import-pending.png'))
    return {'crossSchoolRejected': True, 'rejectedImportPreservesPreview': True, 'localImport': True, 'importStaysUnverified': True}


async def main():
    report = {'status': 'failed', 'scope': 'Production building preview with explicitly fictional local plans',
              'limitations': ['Chromium software WebGL; physical iPhone/Android and Safari not measured.',
                              'No real campus geometry, photo recognition or indoor routing is verified.'], 'checks': []}
    server = None
    try:
        server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(spatial.QuietHandler, directory=str(OUT)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            try:
                report['browserVersion'] = browser.version
                for name, viewport, test in [
                    ('building-desktop', {'width': 1440, 'height': 1100}, building_desktop),
                    ('building-mobile', {'width': 320, 'height': 568}, building_mobile),
                    ('building-import', {'width': 390, 'height': 844}, building_import),
                    ('building-tracing-desktop', {'width': 1440, 'height': 1100}, tracing_desktop),
                    ('building-tracing-mobile', {'width': 320, 'height': 568}, tracing_mobile),
                    ('building-project-desktop', {'width': 1440, 'height': 1100}, building_project_desktop),
                    ('building-room-search-mobile', {'width': 320, 'height': 568}, building_room_search_mobile),
                    ('building-floor-assembly-mobile', {'width': 320, 'height': 568}, building_floor_assembly_mobile),
                ]:
                    report['checks'].append(await spatial.run_case(browser, f'http://127.0.0.1:{server.server_port}',
                                                                   name, viewport, test, set()))
            finally:
                await browser.close()
        if all(item['status'] == 'passed' for item in report['checks']) and len(report['checks']) == 8:
            report['status'] = 'passed'
    except Exception:
        report['failure'] = traceback.format_exc()
    finally:
        if server:
            server.shutdown()
            server.server_close()
        (OUT / 'building-results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'status': report['status'], 'buildingChecks': len(report['checks'])}), flush=True)
    if report['status'] != 'passed':
        raise SystemExit(1)


if __name__ == '__main__':
    asyncio.run(main())
