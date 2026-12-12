"""Exercise the oral-exam page of a running local Next app in Chromium."""
import argparse
import os

from playwright.sync_api import expect, sync_playwright


def button(page, name):
    return page.get_by_role('button', name=name, exact=True)


def panel(page, title):
    return page.get_by_role('heading', name=title, exact=True).locator('xpath=parent::section')


def choose(page, role):
    link = page.get_by_role('navigation', name='示範角色').get_by_role('link', name=role + ' ·')
    link.click()
    expect(link).to_have_attribute('aria-current', 'page')


def handoffs(page, url):
    page.goto(url)
    choose(page, '教師')
    expect(button(page, '核准病假')).to_be_disabled()
    choose(page, '學生')
    for action in ['繳交鏈結串列作業', '簽到', '送出病假']:
        button(page, action).click()
    choose(page, '教師')
    button(page, '核准病假').click()
    button(page, '發布王小明作業二成績 82 分').click()
    expect(panel(page, '成績冊')).to_contain_text('作業三已繳交待批')
    choose(page, '店家')
    assistant = panel(page, '校園助理（示範脈絡）')
    expect(assistant).not_to_contain_text('病假')
    button(page, '標為可取餐').click()
    expect(assistant).to_contain_text('可取餐')
    choose(page, '校方管理員')
    button(page, '發布示範公告').click()
    choose(page, '平台營運')
    expect(panel(page, '示範租戶健康')).to_contain_text('其他租戶可見：否')
    expect(assistant).not_to_contain_text('作業')
    choose(page, '學生')
    page.reload()
    expect(panel(page, '點名與請假')).to_contain_text('已核准')
    expect(panel(page, '作業與繳交')).to_contain_text('82 分已發布')
    expect(panel(page, '餐飲與失物招領')).to_contain_text('可取餐')
    expect(page.get_by_text('空調維護延長', exact=False)).to_be_visible()
    expect(assistant).not_to_contain_text('尚未簽到')


def two_tabs(context, url):
    student, teacher = context.new_page(), context.new_page()
    student.goto(url + '?role=student')
    teacher.goto(url + '?role=teacher')
    approve = button(teacher, '核准病假')
    expect(approve).to_be_disabled()
    button(student, '送出病假').click()
    expect(approve).to_be_enabled()
    approve.click()
    expect(panel(student, '點名與請假')).to_contain_text('已核准')
    button(teacher, '發布王小明作業二成績 82 分').click()
    student.reload()
    expect(panel(student, '點名與請假')).to_contain_text('已核准')
    expect(panel(student, '作業與繳交')).to_contain_text('82 分已發布')
    button(teacher, '還原示範狀態').click()
    expect(button(student, '送出病假')).to_be_enabled()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=3000)
    origin = f'http://127.0.0.1:{parser.parse_args().port}'
    url = origin + '/demo/oral-exam'
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.environ.get('CHROME_PATH'))
        for width in [390, 1440]:
            context = browser.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
            context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin + '/') else r.abort())
            page = context.new_page()
            handoffs(page, url)
            button(page, '還原示範狀態').click()
            expect(button(page, '簽到')).to_be_enabled()
            page.close()
            two_tabs(context, url)
            print(f'{width}px: five roles, result readback and two-tab handoffs passed')
            context.close()
        browser.close()
