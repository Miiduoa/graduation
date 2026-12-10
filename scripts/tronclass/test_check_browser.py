"""Verify the browser fixture's school-session contract and concurrent read barriers."""
import asyncio
import importlib.util
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch


with tempfile.TemporaryDirectory() as output, patch.dict(os.environ, {'TRONCLASS_BROWSER_OUTPUT': output}):
    spec = importlib.util.spec_from_file_location('tronclass_browser_checks', Path(__file__).with_name('check-browser.py'))
    checks = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(checks)


ORIGIN = 'http://127.0.0.1:4173'


def route(path='/api/tronclass/school-session', *, body=None, method='POST', context='b' * 43, page=None):
    return SimpleNamespace(
        request=SimpleNamespace(url=ORIGIN + path, method=method,
            headers={'x-campus-session': context}, post_data_json=body,
            frame=SimpleNamespace(page=page)),
        fulfill=AsyncMock(), abort=AsyncMock(), continue_=AsyncMock())


class SchoolSessionFixtureContract(unittest.IsolatedAsyncioTestCase):
    async def test_course_role_is_explicitly_unverified_without_a_firebase_credential(self):
        fixture = checks.Fixture('flow', ORIGIN)
        request = route(body={'expectedRevision': checks.REVISION})
        await fixture.handle(request)
        request.fulfill.assert_awaited_once_with(status=403,
            json={'error': 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', 'schoolVerified': True})
        self.assertEqual(fixture.school_session_reads, [dict(tab=None,
            revision=checks.REVISION, status=403, error='TRONCLASS_CAMPUS_ROLE_UNVERIFIED')])
        self.assertFalse(fixture.actions)
        self.assertFalse(fixture.unhandled)

    async def test_requires_the_platform_context_and_only_the_expected_revision(self):
        for mode, kwargs in [
            ('guest', {}),
            ('flow', {'method': 'GET'}),
            ('flow', {'context': 'wrong-context'}),
            ('flow', {'body': {'expectedRevision': checks.REVISION, 'role': 'student'}}),
            ('flow', {'body': {'expectedRevision': 42}}),
        ]:
            with self.subTest(mode=mode, kwargs=kwargs):
                fixture = checks.Fixture(mode, ORIGIN)
                request = route(**{'body': {'expectedRevision': checks.REVISION}, **kwargs})
                with self.assertRaises(AssertionError):
                    await fixture.handle(request)
                request.fulfill.assert_not_awaited()
                self.assertFalse(fixture.school_session_reads)

    async def test_binding_change_and_disconnect_keep_the_server_error_contract(self):
        fixture = checks.Fixture('flow', ORIGIN)
        stale = route(body={'expectedRevision': 'c' * 32})
        await fixture.handle(stale)
        stale.fulfill.assert_awaited_once_with(status=409, json={'error': 'TRONCLASS_BINDING_CHANGED'})
        fixture.connected = False
        disconnected = route(body={'expectedRevision': checks.REVISION})
        await fixture.handle(disconnected)
        disconnected.fulfill.assert_awaited_once_with(status=401, json={'error': 'TRONCLASS_RECONNECT_REQUIRED'})

    async def test_status_barrier_holds_both_consumers_only_in_the_selected_tab(self):
        fixture = checks.Fixture('two-tabs', ORIGIN)
        observer, mutator = object(), object()
        fixture.tabs = {observer: {'name': 'observer'}, mutator: {'name': 'mutator'}}
        fixture.plan_read('status', tag='owner-change', tab='observer', hold_concurrent=True)
        requests = [route('/api/tronclass', body={'action': 'status'}, page=observer) for _ in range(2)]
        other_tab = route('/api/tronclass', body={'action': 'status'}, page=mutator)
        await asyncio.gather(*(fixture.handle(request) for request in [*requests, other_tab]))
        await fixture.wait_for_read('owner-change')
        for request in requests:
            request.fulfill.assert_not_awaited()
        other_tab.fulfill.assert_awaited_once_with(json=checks.CONNECTION)
        self.assertEqual(len(fixture.pending_reads['owner-change']), 2)
        await fixture.release_read('owner-change')
        for request in requests:
            request.fulfill.assert_awaited_once_with(json=checks.CONNECTION)
        self.assertFalse(fixture.pending_reads)
        self.assertFalse(any(fixture.read_plans.values()))
        self.assertEqual(len(fixture.read_outcomes), 2)

    async def test_single_course_read_plan_still_releases_only_its_original_request(self):
        fixture = checks.Fixture('flow', ORIGIN)
        fixture.plan_read('courses', tag='late-course')
        first = route('/api/tronclass', body={'action': 'courses'})
        second = route('/api/tronclass', body={'action': 'courses'})
        await fixture.handle(first)
        await fixture.handle(second)
        first.fulfill.assert_not_awaited()
        second.fulfill.assert_awaited_once()
        await fixture.release_read('late-course')
        first.fulfill.assert_awaited_once()
        self.assertFalse(fixture.pending_reads)
        self.assertFalse(any(fixture.read_plans.values()))

    async def test_releasing_concurrent_identity_reads_keeps_the_next_classroom_barrier_closed(self):
        fixture = checks.Fixture('classroom', ORIGIN)
        fixture.plan_read('status', tag='identity', hold_concurrent=True)
        fixture.plan_read('status', tag='classroom', hold_concurrent=True)
        identity = [route('/api/tronclass', body={'action': 'status'}) for _ in range(2)]
        classroom = [route('/api/tronclass', body={'action': 'status'}) for _ in range(2)]
        await asyncio.gather(*(fixture.handle(request) for request in identity))
        await fixture.wait_for_read('identity')
        self.assertFalse(fixture.read_started['classroom'].is_set())
        for request in identity:
            request.fulfill.assert_not_awaited()

        async def mount_classroom(**_response):
            # The next consumer may mount before all first-phase responses settle.
            await asyncio.gather(*(fixture.handle(request) for request in classroom))

        identity[0].fulfill.side_effect = mount_classroom
        await fixture.release_read('identity')
        await fixture.wait_for_read('classroom')
        for request in identity:
            request.fulfill.assert_awaited_once_with(json=checks.CONNECTION)
        for request in classroom:
            request.fulfill.assert_not_awaited()
        self.assertEqual(set(fixture.pending_reads), {'classroom'})
        self.assertEqual([plan['tag'] for plan in fixture.read_plans['status']], ['classroom'])

        await fixture.release_read('classroom')
        for request in classroom:
            request.fulfill.assert_awaited_once_with(json=checks.CONNECTION)
        self.assertEqual([row['tag'] for row in fixture.read_outcomes], ['identity', 'identity', 'classroom', 'classroom'])
        self.assertFalse(fixture.pending_reads)
        self.assertFalse(any(fixture.read_plans.values()))


class ClassroomNavigationContract(unittest.IsolatedAsyncioTestCase):
    async def check_navigation(self, study_href, timetable_href, *, selection_ready):
        links = {
            '課務': {'href': study_href, 'aria-current': 'page'},
            '課表': {'href': timetable_href},
        }

        def navigation(role, *, name):
            self.assertEqual(role, 'navigation')
            label = {'主要導覽': '課務', '課務導覽': '課表'}[name]

            def link(role, *, name, exact):
                self.assertEqual((role, name, exact), ('link', label, True))
                return links[label]

            return SimpleNamespace(get_by_role=link)

        def expect_link(link):
            async def attribute(name, expected):
                self.assertEqual(link[name], expected)
            return SimpleNamespace(to_have_attribute=attribute)

        with patch.object(checks, 'expect', expect_link):
            await checks.expect_classroom_navigation(
                SimpleNamespace(get_by_role=navigation), selection_ready=selection_ready)

    async def test_loading_preserves_explicit_campus_and_ready_requires_the_full_school_context(self):
        await self.check_navigation('/classroom?campus=pu', '/timetable?campus=pu', selection_ready=False)
        await self.check_navigation('/classroom?schoolId=pu&campus=pu&school=PU',
            '/timetable?schoolId=pu&campus=pu&school=PU', selection_ready=True)
        # Neither phase may silently accept the other phase's context.
        for ready in (False, True):
            expected = 'schoolId=pu&campus=pu&school=PU' if ready else 'campus=pu'
            stale = 'campus=pu' if ready else 'schoolId=pu&campus=pu&school=PU'
            for changed in ('study', 'timetable'):
                with self.subTest(ready=ready, changed=changed), self.assertRaises(AssertionError):
                    await self.check_navigation('/classroom?' + (stale if changed == 'study' else expected),
                        '/timetable?' + (stale if changed == 'timetable' else expected), selection_ready=ready)

    async def test_rejects_wrong_campus_paths_and_extra_context_in_both_phases(self):
        for ready in (False, True):
            search = 'schoolId=pu&campus=pu&school=PU' if ready else 'campus=pu'
            for changed, path in [('study', '/classroom'), ('timetable', '/timetable')]:
                for invalid in [path + '?' + search.replace('campus=pu', 'campus=nthu'),
                    '/other?' + search, path + '?' + search + '&token=private', path + '?' + search + '#other']:
                    with self.subTest(ready=ready, changed=changed, invalid=invalid), self.assertRaises(AssertionError):
                        await self.check_navigation(invalid if changed == 'study' else '/classroom?' + search,
                            invalid if changed == 'timetable' else '/timetable?' + search, selection_ready=ready)


class TronclassAcademicNavigationContract(unittest.IsolatedAsyncioTestCase):
    async def check_strip(self, *, present, timetable_visible):
        calls = []

        def navigation(role, *, name):
            self.assertEqual((role, name), ('navigation', '課務導覽'))
            locator = SimpleNamespace(count=1 if present else 0)

            def link(role, *, name, exact):
                self.assertEqual((role, name, exact), ('link', '課表', True))
                return SimpleNamespace(visible=timetable_visible)

            locator.get_by_role = link
            return locator

        def expect_locator(locator):
            async def have_count(expected):
                calls.append(('count', expected, locator.count))
                self.assertEqual(locator.count, expected)

            async def be_visible():
                calls.append(('visible', locator.visible))
                self.assertTrue(locator.visible)

            return SimpleNamespace(to_have_count=have_count, to_be_visible=be_visible)

        with patch.object(checks, 'expect', expect_locator):
            await checks.expect_tronclass_academic_navigation(
                SimpleNamespace(get_by_role=navigation))
        self.assertEqual([item[0] for item in calls], ['count', 'visible'])

    async def test_requires_the_shared_academic_strip_on_the_tronclass_workspace(self):
        await self.check_strip(present=True, timetable_visible=True)
        with self.assertRaises(AssertionError):
            await self.check_strip(present=False, timetable_visible=True)
        with self.assertRaises(AssertionError):
            await self.check_strip(present=True, timetable_visible=False)


class ClassroomFailureDiagnostics(unittest.IsolatedAsyncioTestCase):
    async def test_preserves_the_current_stage_and_evidence_without_swallowing_the_original_failure(self):
        for capture_fails in (False, True):
            with self.subTest(capture_fails=capture_fails), tempfile.TemporaryDirectory() as output:
                original = AssertionError('synthetic classroom navigation failure')
                page = SimpleNamespace(on=lambda *_args: None, clock=SimpleNamespace(set_fixed_time=AsyncMock()),
                    goto=AsyncMock(side_effect=original), screenshot=AsyncMock(),
                    content=AsyncMock(return_value='<main>classroom pending</main>'))
                if capture_fails:
                    page.screenshot.side_effect = RuntimeError('synthetic capture failure')
                context = SimpleNamespace(add_init_script=AsyncMock(), route=AsyncMock(), on=lambda *_args: None,
                    new_page=AsyncMock(return_value=page), close=AsyncMock())
                report = {'pageErrors': []}
                with patch.object(checks, 'OUT', Path(output)), \
                    patch.object(checks, 'consenting_context', AsyncMock(return_value=context)), \
                    self.assertRaises(AssertionError) as caught:
                    await checks.run_classroom_entry_scenario(object(), ORIGIN, report)
                self.assertIs(caught.exception, original)
                failure = report['activeScenario']
                self.assertEqual(failure['stage'], 'identity-pending')
                self.assertEqual(failure['failure'], str(original))
                page.screenshot.assert_awaited_once_with(
                    path=str(Path(output) / failure['failureScreenshot']), full_page=True)
                if capture_fails:
                    self.assertEqual(failure['captureError'], 'synthetic capture failure')
                else:
                    self.assertEqual((Path(output) / failure['failureHtml']).read_text(), '<main>classroom pending</main>')
                context.close.assert_awaited_once()


class CourseLayoutDiagnostics(unittest.IsolatedAsyncioTestCase):
    async def test_directory_still_fails_for_an_obscured_card_or_a_scrolled_measurement_and_preserves_evidence(self):
        for scroll_y, first_course in [(0, dict(y=620.90625, height=168.5625)), (219, dict(y=401.90625, height=168.5625))]:
            with self.subTest(scroll_y=scroll_y), tempfile.TemporaryDirectory() as output:
                page = SimpleNamespace(viewport_size=dict(width=390, height=844), evaluate=AsyncMock(return_value=scroll_y),
                    screenshot=AsyncMock(), content=AsyncMock(return_value='<main>directory layout failure</main>'))
                report = {}
                with patch.object(checks, 'OUT', Path(output)), self.assertRaises(AssertionError):
                    await checks.check_directory_layout(page, '390-light-blocked', report, first_course, dict(y=780, height=64))
                layout = report['directoryLayouts'][0]
                self.assertEqual(layout['firstCourse'], first_course)
                self.assertEqual(layout['scrollY'], scroll_y)
                page.screenshot.assert_awaited_once_with(path=str(Path(output) / layout['failureScreenshot']), full_page=True)
                self.assertEqual((Path(output) / layout['failureHtml']).read_text(), '<main>directory layout failure</main>')

    async def test_preserves_both_geometry_measurements_and_failure_capture_before_rethrowing(self):
        navigation = dict(y=780, height=64)
        for task, action in [
            (None, dict(y=736, height=44)),
            (dict(y=700, height=27), dict(y=730, height=43)),
        ]:
            with self.subTest(task=task, action=action), tempfile.TemporaryDirectory() as output:
                page = SimpleNamespace(viewport_size=dict(width=390, height=844),
                    screenshot=AsyncMock(), content=AsyncMock(return_value='<main>course layout failure</main>'))
                report = {}
                with patch.object(checks, 'OUT', Path(output)), self.assertRaises(AssertionError):
                    await checks.check_course_layout(page, '390-light-connect', report, task, action, navigation)
                layout = report['courseLayouts'][0]
                self.assertEqual(layout['firstTask'], task)
                self.assertEqual(layout['primaryAction'], action)
                self.assertEqual(layout['navigation'], navigation)
                page.screenshot.assert_awaited_once_with(path=str(Path(output) / layout['failureScreenshot']), full_page=True)
                self.assertEqual((Path(output) / layout['failureHtml']).read_text(), '<main>course layout failure</main>')

    async def test_keeps_the_touch_size_boundary_and_records_fold_geometry(self):
        page = SimpleNamespace(viewport_size=dict(width=390, height=844), screenshot=AsyncMock(), content=AsyncMock(return_value='<main/>'))
        report = {}
        await checks.check_course_layout(page, '390-light-connect', report,
            dict(y=700, height=27), dict(y=736, height=44), dict(y=780, height=64))
        page.screenshot.assert_not_awaited()
        layout = report['courseLayouts'][0]
        self.assertNotIn('failureScreenshot', layout)
        self.assertTrue(layout['firstTaskAboveMobileNav'])
        with tempfile.TemporaryDirectory() as output, patch.object(checks, 'OUT', Path(output)), self.assertRaises(AssertionError):
            await checks.check_course_layout(page, '390-light-connect-scrolled', report,
                dict(y=1494, height=27), dict(y=1540, height=44), dict(y=780, height=64))
        self.assertFalse(report['courseLayouts'][1]['firstTaskAboveMobileNav'])
        self.assertIn('failureScreenshot', report['courseLayouts'][1])


class NarrowSchoolNoticeDiagnostics(unittest.IsolatedAsyncioTestCase):
    async def check_notice(self, report, theme, **changes):
        metrics = dict(width=320, scrollWidth=320, fullMessageVisible=True, textInsideNotice=True,
            retryInsideNotice=True, retry=dict(height=44), textRectsInsideNotice=True, textClearOfRetry=True)
        metrics.update(changes)
        page = SimpleNamespace(viewport_size=dict(width=390, height=844),
            set_viewport_size=AsyncMock(), evaluate=AsyncMock(), screenshot=AsyncMock(),
            get_by_role=lambda *_args, **_kwargs: SimpleNamespace(evaluate=AsyncMock(return_value=metrics)))
        with patch.object(checks, 'expect_unverified_school_identity', AsyncMock()):
            await checks.expect_narrow_school_identity_notice(page, object(), f'390-{theme}-connect', report, theme)
        self.assertEqual(page.set_viewport_size.await_args_list[0].args[0], dict(width=320, height=844))
        self.assertEqual(page.set_viewport_size.await_args_list[-1].args[0], dict(width=390, height=844))
        self.assertTrue(page.screenshot.await_count)

    async def test_collects_narrow_failure_and_restores_the_viewport_but_the_final_gate_still_fails(self):
        for field in ['fullMessageVisible', 'textRectsInsideNotice', 'textClearOfRetry']:
            with self.subTest(field=field):
                report = {}
                await self.check_notice(report, 'light', **{field: False})
                await self.check_notice(report, 'dark')
                self.assertEqual(len(report['schoolNoticeFailures']), 1)
                self.assertEqual(len(report['schoolNoticeLayouts']), 2)
                self.assertFalse(report['schoolNoticeLayouts'][0]['passed'])
                self.assertTrue(report['schoolNoticeLayouts'][1]['passed'])
                with self.assertRaises(AssertionError):
                    checks.assert_narrow_school_identity_notice_results(report)

    async def test_the_final_gate_requires_both_narrow_themes_to_pass(self):
        report = {}
        await self.check_notice(report, 'light')
        with self.assertRaises(AssertionError):
            checks.assert_narrow_school_identity_notice_results(report)
        await self.check_notice(report, 'dark')
        checks.assert_narrow_school_identity_notice_results(report)


class StandaloneRuntimeEnv(unittest.TestCase):
    def test_enables_the_school_session_bridge_without_private_secrets(self):
        env = checks.standalone_runtime_env(4173)
        self.assertEqual(env['TRONCLASS_INTEGRATION_ENABLED'], 'true')
        self.assertEqual(env['NODE_ENV'], 'production')
        self.assertEqual(env['PORT'], '4173')
        self.assertNotIn('TRONCLASS_SESSION_SECRET', env)
        self.assertNotIn('BFF_SESSION_SECRET', env)
        self.assertNotIn('FIREBASE_SERVICE_ACCOUNT_JSON', env)


if __name__ == '__main__':
    unittest.main()
