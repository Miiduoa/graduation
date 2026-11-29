import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from playwright.async_api import Error as PlaywrightError

from check import capture, capture_failure


def evaluate_source(page):
    return '\n'.join(call.args[0] for call in page.evaluate.await_args_list if call.args)


class FailureCaptureTests(unittest.IsolatedAsyncioTestCase):
    async def test_screenshot_failure_preserves_journey_error_and_attempts_both(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        page.screenshot.side_effect = [RuntimeError('viewport unavailable'), None]
        report = {'passed': False}
        original = AssertionError('focus ring clipped')

        await capture_failure(page, {'name': '320-light-200'}, report, original)

        self.assertEqual(report['failure'], repr(original))
        self.assertFalse(report['passed'])
        self.assertEqual(page.screenshot.await_count, 2)
        self.assertEqual(report['screenshotFailure'], "RuntimeError('viewport unavailable')")
        self.assertEqual(report['diagnosticErrors'], [
            {'artifact': 'failure-viewport', 'error': "RuntimeError('viewport unavailable')"},
        ])
        calls = page.screenshot.await_args_list
        self.assertFalse(calls[0].kwargs['full_page'])
        self.assertTrue(calls[1].kwargs['full_page'])
        self.assertTrue(calls[0].kwargs['path'].endswith('320-light-200-failure-viewport.png'))
        self.assertTrue(calls[1].kwargs['path'].endswith('320-light-200-failure.png'))
        self.assertEqual([call.kwargs['animations'] for call in calls], ['disabled', 'disabled'])
        self.assertNotIn('timeout', calls[0].kwargs)
        source = evaluate_source(page)
        self.assertIn('fonts.ready', source)
        self.assertIn("scrollBehavior = 'auto'", source)

    async def test_both_screenshots_fail_without_hiding_original(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        page.screenshot.side_effect = [RuntimeError('viewport'), RuntimeError('full')]
        report = {'passed': False}
        original = AssertionError('unexpected external request')

        await capture_failure(page, {'name': 'guest'}, report, original)

        self.assertEqual(report['failure'], repr(original))
        self.assertFalse(report['passed'])
        self.assertEqual([item['artifact'] for item in report['diagnosticErrors']],
                         ['failure-viewport', 'failure'])
        self.assertEqual(report['screenshotFailure'], "RuntimeError('viewport')")
        source = evaluate_source(page)
        self.assertIn('fonts.ready', source)
        self.assertIn("scrollBehavior = 'auto'", source)

    async def test_successful_diagnostics_do_not_change_failure(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        report = {'passed': False}
        original = AssertionError('wrong destination')

        await capture_failure(page, {'name': 'desktop'}, report, original)

        self.assertEqual(report['failure'], repr(original))
        self.assertFalse(report['passed'])
        self.assertNotIn('diagnosticErrors', report)
        self.assertNotIn('screenshotFailure', report)
        self.assertEqual(page.screenshot.await_count, 2)
        source = evaluate_source(page)
        self.assertIn('fonts.ready', source)
        self.assertIn("scrollBehavior = 'auto'", source)

    async def test_diagnostic_protocol_error_retries_through_capture(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        protocol = PlaywrightError('Page.captureScreenshot: Unable to capture screenshot')
        page.screenshot.side_effect = [protocol, None, None]
        report = {'passed': False}
        original = AssertionError('focus ring clipped')

        await capture_failure(page, {'name': '320-light-200'}, report, original)

        self.assertEqual(report['failure'], repr(original))
        self.assertFalse(report['passed'])
        self.assertNotIn('diagnosticErrors', report)
        self.assertNotIn('screenshotFailure', report)
        viewport = [call for call in page.screenshot.await_args_list if not call.kwargs['full_page']]
        full = [call for call in page.screenshot.await_args_list if call.kwargs['full_page']]
        self.assertEqual(len(viewport), 2)
        self.assertEqual(len(full), 1)
        self.assertEqual(viewport[0], viewport[1])
        self.assertTrue(viewport[0].kwargs['path'].endswith('320-light-200-failure-viewport.png'))
        self.assertTrue(full[0].kwargs['path'].endswith('320-light-200-failure.png'))
        self.assertEqual(page.evaluate.await_count, 7)
        self.assertEqual(page.evaluate.await_args.args[1], 'smooth')
        source = evaluate_source(page)
        self.assertIn('fonts.ready', source)
        self.assertIn('requestAnimationFrame', source)
        self.assertIn("scrollBehavior = 'auto'", source)


class DiagnosticTimeoutTests(unittest.IsolatedAsyncioTestCase):
    async def test_stalled_viewport_does_not_block_full_page(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'

        async def screenshot(**kwargs):
            if not kwargs['full_page']:
                await asyncio.Event().wait()

        page.screenshot.side_effect = screenshot
        report = {'passed': False}
        original = AssertionError('wrong destination')
        with patch('check.DIAGNOSTIC_CAPTURE_TIMEOUT_SECONDS', 0.02):
            await asyncio.wait_for(capture_failure(page, {'name': 'desktop'}, report, original), timeout=1)

        self.assertEqual(report['failure'], repr(original))
        self.assertFalse(report['passed'])
        self.assertEqual([c.kwargs['full_page'] for c in page.screenshot.await_args_list], [False, True])
        self.assertEqual(report['diagnosticErrors'], [{'artifact': 'failure-viewport', 'error': 'TimeoutError()'}])
        self.assertEqual(report['screenshotFailure'], 'TimeoutError()')

    async def test_stalled_restore_does_not_block_full_page(self):
        page = AsyncMock()
        restore_calls = 0

        async def evaluate(source, *args):
            nonlocal restore_calls
            if source.startswith('(value)'):
                restore_calls += 1
                if restore_calls == 1:
                    await asyncio.Event().wait()
            return 'smooth'

        page.evaluate.side_effect = evaluate
        report = {'passed': False}
        original = AssertionError('wrong destination')
        with patch('check.DIAGNOSTIC_RESTORE_TIMEOUT_SECONDS', 0.02):
            await asyncio.wait_for(capture_failure(page, {'name': 'desktop'}, report, original), timeout=1)

        self.assertEqual(report['failure'], repr(original))
        self.assertEqual(restore_calls, 2)
        self.assertEqual([c.kwargs['full_page'] for c in page.screenshot.await_args_list], [False, True])
        self.assertEqual(report['diagnosticErrors'], [{'artifact': 'failure-viewport', 'error': 'TimeoutError()'}])


class EvidenceCaptureTests(unittest.IsolatedAsyncioTestCase):
    async def test_retry_only_protocol_error_with_same_required_artifact(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        page.screenshot.side_effect = [
            PlaywrightError('Page.captureScreenshot: Unable to capture screenshot'),
            None,
        ]
        await capture(page, 'setup.png')
        self.assertEqual(page.screenshot.await_count, 2)
        self.assertEqual(page.screenshot.await_args_list[0], page.screenshot.await_args_list[1])
        self.assertTrue(page.screenshot.await_args.kwargs['full_page'])
        self.assertEqual(page.screenshot.await_args.kwargs['animations'], 'disabled')
        self.assertEqual(page.evaluate.await_count, 4)
        self.assertEqual(page.evaluate.await_args.args[1], 'smooth')

    async def test_second_failure_still_fails_the_journey(self):
        page = AsyncMock()
        page.evaluate.return_value = 'smooth'
        page.screenshot.side_effect = PlaywrightError('Page.captureScreenshot: Unable to capture screenshot')
        with self.assertRaises(PlaywrightError):
            await capture(page, 'setup.png')
        self.assertEqual(page.screenshot.await_count, 2)
        self.assertEqual(page.evaluate.await_args.args[1], 'smooth')

    async def test_unrelated_failure_is_not_retried(self):
        page = AsyncMock()
        page.evaluate.return_value = ''
        page.screenshot.side_effect = PlaywrightError('Page closed')
        with self.assertRaisesRegex(PlaywrightError, 'Page closed'):
            await capture(page, 'setup.png')
        self.assertEqual(page.screenshot.await_count, 1)
        self.assertEqual(page.evaluate.await_args.args[1], '')


if __name__ == '__main__':
    unittest.main()
