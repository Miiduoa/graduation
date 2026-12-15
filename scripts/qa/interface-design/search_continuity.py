import re

from playwright.async_api import expect


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')


async def document_url(page):
    """The address the document holds right now.

    Typing updates the address synchronously (history.replaceState in the
    input handler). page.url follows CDP Page.navigatedWithinDocument, which
    can arrive after fill()'s Input.insertText has returned, so reading it
    straight after typing can still show the previous address.
    """
    return await page.evaluate('location.href')


async def assert_results_visible(page, target, report):
    await expect(target).to_be_focused()
    await expect(target).to_be_in_viewport()
    title = target.get_by_role('heading').first
    title = title if await title.count() else target
    await expect(title).to_be_in_viewport(ratio=1)
    # Browser history can begin a native smooth restoration after the product
    # first focuses its result. A single intersecting frame is not proof that
    # the settled result remains readable above the fixed mobile navigation.
    await title.evaluate('''async title => {
      await document.fonts.ready;
      await new Promise((resolve, reject) => {
        const started = performance.now();
        let previous = '', stableSince = started;
        const check = now => {
          if (!title.isConnected) return reject(new Error('Search result detached while settling'));
          const box = title.getBoundingClientRect();
          const nav = document.querySelector('nav[aria-label="主要導覽"]')?.getBoundingClientRect();
          const current = JSON.stringify([scrollX, scrollY, box.top, box.bottom, nav?.top, nav?.bottom]);
          if (current !== previous) { previous = current; stableSince = now; }
          if (now - stableSince >= 120) return resolve();
          if (now - started > 2000) return reject(new Error('Search result did not settle'));
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    }''')
    await expect(target).to_be_focused()
    geometry = await title.evaluate('''title => {
      const nav = document.querySelector('nav[aria-label="主要導覽"]');
      const navBox = nav?.getBoundingClientRect();
      const titleBox = title.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? innerHeight);
      const fixedNavigation = nav && getComputedStyle(nav).position === 'fixed'
        && navBox.bottom > top && navBox.top < bottom
        && navBox.right > titleBox.left && navBox.left < titleBox.right;
      const visibleBottom = fixedNavigation ? Math.min(bottom, navBox.top) : bottom;
      const range = document.createRange();
      range.selectNodeContents(title);
      const fragments = [...range.getClientRects()].filter(box => box.width && box.height);
      const hits = fragments.flatMap(box => [0.15, 0.5, 0.85].map(part => {
        const x = box.left + box.width * part, y = (box.top + box.bottom) / 2;
        const hit = document.elementFromPoint(x, y);
        return {x, y, clear: hit === title || title.contains(hit),
          hit: hit?.tagName, hitName: hit?.getAttribute('aria-label') || hit?.textContent?.trim().slice(0, 40)};
      }));
      return {name: title.textContent?.trim(), scrollY, viewportTop: top, visibleBottom,
        navigationTop: fixedNavigation ? navBox.top : null,
        fragments: fragments.map(box => ({top:box.top,bottom:box.bottom,left:box.left,right:box.right})),
        hits, titleReadable: fragments.length > 0 && fragments.every(box =>
          box.top >= top - 1 && box.bottom <= visibleBottom - 4
          && box.left >= -1 && box.right <= innerWidth + 1),
        unobscured: hits.length > 0 && hits.every(hit => hit.clear)};
    }''')
    report.setdefault('searchVisibility', []).append(geometry)
    await expect(title).to_be_in_viewport(ratio=1)
    assert geometry['titleReadable'], ('Settled search title is outside the usable viewport or behind fixed navigation', geometry)
    assert geometry['unobscured'], ('Settled search title is covered by another element', geometry)
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), 'Search flow overflowed the viewport'


async def check_directory_submit(page, config, report, capture):
    for destination, name, term in [('生活', '校園服務搜尋', '借書'), ('交流', '交流服務搜尋', '訊息')]:
        if destination == '生活':
            await page.get_by_role('button', name='查看生活服務', exact=True).click()
        else:
            await page.get_by_role('button', name='查看交流服務', exact=True).click()
        form = page.get_by_role('search', name=name, exact=True)
        field = form.get_by_role('searchbox', name='快速找服務', exact=True)
        results = page.locator('[id="' + await field.get_attribute('aria-controls') + '"]')
        heading = results.get_by_role('heading', level=2).first

        await field.fill(term)
        await expect(field).to_be_focused()
        await field.dispatch_event('compositionstart', {'data': ''})
        await field.press('Enter')
        await expect(field).to_be_focused()
        # Synthetic composition checks the DOM handler, not an OS input method.
        # A real Escape during a synthetic composition would instead invoke
        # Chromium's native search-input clear action; that is not an IME test.
        await field.dispatch_event('keydown', {'key': 'Escape', 'isComposing': True, 'keyCode': 229})
        await expect(field).to_have_value(term)
        await field.dispatch_event('compositionend', {'data': term})
        await field.press('Enter')
        await assert_results_visible(page, heading, report)
        await expect(results.get_by_role('link').first).to_be_visible()
        await capture('directory-' + destination + '-results', full_page=False)

        await field.fill('找不到的驗收服務123')
        await expect(field).to_be_focused()
        await field.press('Enter')
        await assert_results_visible(page, heading, report)
        # 校園 uses its own empty copy and recovery label; 交流 keeps the generic ones.
        empty_heading, recovery = ('找不到相關服務', '查看所有服務') if destination == '生活' else ('沒有找到符合的服務', '清除關鍵字')
        await expect(results.get_by_role('heading', name=empty_heading, exact=True)).to_be_visible()
        await results.get_by_role('button', name=recovery, exact=True).click()
        await expect(field).to_have_value('')
        await expect(field).to_be_focused()
        # Rows carry only names: no per-row access captions, visitor checkbox or separate submit button.
        # Access text stays in .srOnly for the screen reader; it must not paint as grey helper copy.
        # Playwright treats the 1px clipped box as visible, so exclude .srOnly / sub-pixel boxes.
        assert await form.get_by_role('button', name='查看結果', exact=True).count() == 0
        assert await page.get_by_role('checkbox', name='只看免登入服務', exact=True).count() == 0
        helpers = results.get_by_text('可直接瀏覽', exact=True)
        # The idle 校園 tab shows name-only rows (no access text at all); 交流 rows keep it for screen readers.
        if destination != '生活':
            assert await helpers.count() > 0
        assert await helpers.evaluate_all('''nodes => nodes.every(node => {
          const style = getComputedStyle(node);
          if (/srOnly/.test(node.className)) return true;
          if (style.visibility === 'hidden' || style.display === 'none') return true;
          return ![...node.getClientRects()].some(box => box.width > 4 && box.height > 4);
        })''')

        sizes = await form.locator('button').evaluate_all('''buttons => buttons.map(button => {
          const box=button.getBoundingClientRect();
          return {name:button.textContent,width:box.width,height:box.height};
        })''')
        assert all(row['width'] >= 43.5 and row['height'] >= 43.5 for row in sizes), sizes
    report['checks'].append('Life and Connect: live filtering preserves input; IME Enter/Escape preserves composition; explicit search reaches visible named results for matches and empty states; clearing returns to input; rows stay caption-free; 44px controls stay intact')


async def check_search_return(page, config, report, capture):
    await page.get_by_role('button', name='返回今天', exact=True).click()
    trigger = page.locator('summary[aria-label="搜尋服務、搜尋與所有服務"]')
    if await trigger.locator('..').get_attribute('open') is None:
        await trigger.click()
    menu = page.locator('header details[name="campus-navigation-popover"][open]').filter(has=trigger)
    await menu.get_by_role('searchbox', name='搜尋服務', exact=True).fill('借書')
    await menu.get_by_role('button', name='查看結果', exact=True).click()
    form = page.get_by_role('search', name='尋找服務', exact=True)
    field = form.get_by_role('searchbox', name='想找什麼？', exact=True)
    await expect(field).to_have_value('借書')
    results = page.locator('#service-search-results')
    library = results.get_by_role('link').filter(has=page.get_by_role('heading', name='圖書館', exact=True))
    await expect(library).to_have_count(1)
    source_url = page.url
    target_url = await library.evaluate('link => link.href')
    await library.focus()
    await library.press('Enter')
    await page.wait_for_url(target_url)
    await expect(form).to_have_count(0)
    await page.go_back()
    assert page.url == source_url
    await expect(field).to_have_value('借書')
    await assert_results_visible(page, library, report)
    await capture('search-library-return', full_page=False)
    await page.go_forward()
    await page.wait_for_url(target_url)
    await expect(form).to_have_count(0)
    await page.go_back()
    await assert_results_visible(page, library, report)

    for shape in ('map', 'array'):
        replacement_url = await page.evaluate("""shape => {
          const previous = history.state;
          const url = new URL(location.href);
          if (shape === 'map') {
            url.searchParams.delete('q');
            url.hash = 'results';
          } else {
            url.searchParams.set('view', 'compact');
          }
          const payload = shape === 'map' ? new Map([['view', 'compact']]) : ['compact'];
          history.replaceState(payload, '', url);
          if (history.state.__campusSearchHistoryEntry !== previous.__campusSearchHistoryEntry ||
              history.state.__campusSearchResultReturn?.token !== previous.__campusSearchResultReturn.token) {
            throw new Error('Same-page replacement lost the search entry metadata');
          }
          return location.href;
        }""", shape)
        await page.go_forward()
        await page.wait_for_url(target_url)
        await expect(form).to_have_count(0)
        await page.go_back()
        assert page.url == replacement_url
        await expect(field).to_have_value('借書')
        await assert_results_visible(page, library, report)
    await page.evaluate("url => history.replaceState(history.state, '', url)", source_url)

    # New-tab activation must preserve the current source, not replay a return.
    async with page.context.expect_page() as opened:
        await library.click(modifiers=['ControlOrMeta'])
    other = await opened.value
    await other.wait_for_url(target_url)
    await other.close()
    await page.bring_to_front()
    assert page.url == source_url
    await expect(field).to_have_value('借書')

    # A normal new navigation may restore saved filters, but cannot claim the
    # browser history entry that owned the previous service result focus.
    await page.get_by_role('button', name='返回今天', exact=True).click()
    if await trigger.locator('..').get_attribute('open') is None:
        await trigger.click()
    menu = page.locator('header details[name="campus-navigation-popover"][open]').filter(has=trigger)
    await menu.get_by_role('searchbox', name='搜尋服務', exact=True).fill('借書')
    await menu.get_by_role('button', name='查看結果', exact=True).click()
    await expect(field).to_have_value('借書')
    await expect(library).not_to_be_focused()

    # Use a fresh entry: after a previous successful return, Forward only
    # restores its corrected position and misses this race. Focus followed by
    # immediate activation can leave native smooth scrolling in progress; after
    # time on the destination, Back initially has a visible result. nearest
    # then does nothing while the old history restoration moves it out of view.
    await library.focus()
    await library.press('Enter')
    await page.wait_for_url(target_url)
    await page.wait_for_timeout(600)
    await page.go_back()
    assert page.url == source_url
    await expect(field).to_have_value('借書')
    await assert_results_visible(page, library, report)
    await capture('search-library-settled-return', full_page=False)

    # Insert a native application push between the fixture's Router dispatch
    # and its marked commit. Back must land on the intervening search entry.
    for shape in ['record', 'array']:
        pushed_url = await page.evaluate("""shape => {
          const trackedPush = history.pushState;
          const routerPush = Symbol.for('nuni.app-router.history-push');
          const target = new URL(location.href);
          if (shape === 'array') target.searchParams.set('q', '公車');
          else target.hash = 'results';
          history.pushState = function (data, unused, url) {
            if (data?.[routerPush]) {
              history.pushState = trackedPush;
              const state = Object.assign(shape === 'array' ? ['compact'] : {}, {
                __NA: true,
                __PRIVATE_NEXTJS_INTERNALS_TREE: structuredClone(
                  history.state.__PRIVATE_NEXTJS_INTERNALS_TREE
                ),
              });
              trackedPush.call(this, state, '', target);
            }
            trackedPush.call(this, data, unused, url);
          };
          return target.href;
        }""", shape)
        await library.press('Enter')
        await page.wait_for_url(target_url)
        await expect(form).to_have_count(0)
        await page.go_back()
        assert page.url == pushed_url
        await expect(field).to_have_value('借書')
        await assert_results_visible(page, library, report)
        report['checks'].append(f'Search: Back from a committed result restores focus after an intervening application push with a {shape}')
        if shape == 'array':
            await page.evaluate("""url => {
              const previous = history.state;
              history.replaceState(null, '', url);
              if (history.state.__campusSearchHistoryEntry !== previous.__campusSearchHistoryEntry ||
                  history.state.__campusSearchResultReturn?.token !== previous.__campusSearchResultReturn.token) {
                throw new Error('Same-URL replacement lost the search entry metadata');
              }
            }""", pushed_url)
            assert page.url == pushed_url
            await expect(field).to_have_value('公車')
            await expect(results.get_by_role('heading', name='公車', exact=True)).to_be_visible()
            await expect(library).to_have_count(0)
            await page.go_forward()
            await page.wait_for_url(target_url)
            await expect(form).to_have_count(0)
            await page.go_back()
            assert page.url == pushed_url
            await expect(field).to_have_value('借書')
            await assert_results_visible(page, library, report)
            report['checks'].append('Search: a same-URL replacement reapplies URL filters after the array insertion return, and Forward/Back restores the saved filters and focus again')

            entry_metadata = """() => ({
              key: history.state.__campusSearchHistoryEntry,
              token: history.state.__campusSearchResultReturn?.token,
            })"""
            entry = await page.evaluate(entry_metadata)
            assert entry.get('key') and entry.get('token'), entry
            for composing in (False, True):
                await field.focus()
                if composing:
                    await field.dispatch_event('compositionstart')
                await field.fill('公')
                if composing:
                    assert await document_url(page) == pushed_url
                else:
                    assert await document_url(page) != pushed_url
                    await field.fill('公車')
                    await expect(results.get_by_role('heading', name='公車', exact=True)).to_be_visible()
                    assert await document_url(page) == pushed_url
                await expect(field).to_have_value('公' if composing else '公車')
                edited_entry = await page.evaluate(entry_metadata)
                assert edited_entry == entry, (composing, entry, edited_entry)
                await page.go_forward()
                await page.wait_for_url(target_url)
                await expect(form).to_have_count(0)
                await page.go_back()
                assert page.url == pushed_url
                await expect(field).to_have_value('借書')
                await assert_results_visible(page, library, report)
            report['checks'].append('Search: typing and unfinished IME composition preserve the array entry snapshot for the next Back and restore the library focus')

    await form.get_by_role('button', name='清除搜尋', exact=True).click()
    await expect(field).to_be_focused()
    related = results.locator('details[data-directory-section="service:/classroom"]')
    # Browse a secondary service through its real disclosure. If its family is
    # inside a collapsed category, expand that parent through the visible UI.
    parent = related.locator('xpath=ancestor::details[1]')
    if await parent.count():
        await parent.locator(':scope > summary').click()
    await related.locator(':scope > summary').click()
    bookmark = related.get_by_role('link').filter(has=page.get_by_role('heading', name='教材收藏', exact=True))
    destination = await bookmark.evaluate('link => link.href')
    await bookmark.click()
    await page.wait_for_url(destination)
    await page.go_back()
    await expect(related).to_have_attribute('open', '')
    await assert_results_visible(page, bookmark, report)
    await capture('search-related-return', full_page=False)

    if config['role'] != 'guest':
        await field.fill('幫我整理今天的事情')
        assistant = form.get_by_role("link", name=link_name('交給 nuni'))
        destination = await assistant.evaluate('link => link.href')
        await assistant.click()
        await page.wait_for_url(destination)
        await page.go_back()
        await expect(field).to_have_value('幫我整理今天的事情')
        await assert_results_visible(page, assistant, report)
        await capture('search-assistant-return', full_page=False)

    ledger = await page.evaluate('window.__interfaceQA.snapshot()')
    assert not ledger['requests'], ledger
    report['checks'].append('Search: immediate Back/Forward and a fresh entry after time on its destination restore the original service, nested disclosure and assistant entry; after scroll settles each title remains above fixed navigation and passes text hit-testing; new-tab preserves query; fresh navigation does not steal result focus; return makes no network request')
    await page.get_by_role('button', name='返回今天', exact=True).click()
    # Returning to the source page can restore its saved service menu. Leave
    # this scenario with that disclosure closed for the next independent check.
    if await trigger.locator('..').get_attribute('open') is not None:
        await page.get_by_role('button', name='關閉所有服務', exact=True).click()


async def check_search_continuity(page, config, report, capture):
    await check_directory_submit(page, config, report, capture)
    await check_search_return(page, config, report, capture)
