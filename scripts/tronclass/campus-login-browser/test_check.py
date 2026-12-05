"""Exercise the fixture's real local HTTP and reporting boundaries without a browser."""
from concurrent.futures import ThreadPoolExecutor
import asyncio
import http.client
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('campus_login_browser_checks', Path(__file__).with_name('check.py'))
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)


class FixtureHttpContract(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        for name in ('index.html', 'fixture.js', 'fixture.css'):
            (Path(self.temp.name) / name).write_text('synthetic fixture asset')
        self.host = checks.serve_fixture(self.temp.name)
        self.server = self.host.__enter__()

    def tearDown(self):
        self.host.__exit__(None, None, None)
        self.temp.cleanup()

    def case(self, name='test-case', **kwargs):
        case = checks.Case(name, **kwargs)
        self.server.cases[name] = case
        return case

    def request(self, case, path, body=None, *, context=None, origin=None):
        headers = {'Cookie': f'campus-fixture-case={case.name}', 'Origin': origin or self.server.origin}
        if context:
            headers['X-Campus-Session'] = context
        if body is not None:
            headers['Content-Type'] = 'application/json'
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            connection.request('POST' if body is not None else 'GET', path,
                               body=json.dumps(body) if body is not None else None, headers=headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def payload(self, mode='sign-in'):
        return dict(schoolId='pu', account=checks.ACCOUNT, password=checks.PASSWORD, consent=True,
                    mode=mode, returnUrl='/classroom', browserFlow='f' * 43)

    def test_actual_http_accepts_the_client_contract_without_recording_inputs(self):
        case = self.case()
        status, headers, body = self.request(case, checks.START, self.payload())
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['next'], checks.COMPLETE)
        self.assertNotIn('Set-Cookie', headers)
        self.assertIn("connect-src 'self'", headers['Content-Security-Policy'])
        self.assertEqual(self.request(case, checks.COMPLETE, dict(state=checks.STATE))[0], 200)
        self.assertEqual(case.counts(), dict(session=0, start=1, complete=1))
        recorded = json.dumps(case.events)
        for value in (checks.PASSWORD, checks.ACCOUNT, 'f' * 43):
            self.assertNotIn(value, recorded)

    def test_linking_requires_the_real_provider_context_and_never_completes_sign_in(self):
        case = self.case(authenticated=True)
        self.assertEqual(self.request(case, checks.START, self.payload('link-existing'))[0], 400)
        status, headers, body = self.request(case, checks.START, self.payload('link-existing'), context=checks.CONTEXT)
        self.assertEqual(status, 200)
        self.assertTrue(json.loads(body)['linked'])
        self.assertNotIn('Set-Cookie', headers)
        self.assertEqual(self.request(case, checks.COMPLETE, dict(state=checks.STATE), context=checks.CONTEXT)[0], 400)

    def test_wrong_origin_and_unconsented_requests_are_rejected_before_the_ledger(self):
        case = self.case()
        self.assertEqual(self.request(case, checks.START, self.payload(), origin='https://outside.invalid')[0], 403)
        self.assertEqual(self.request(case, checks.START, {**self.payload(), 'consent': False})[0], 400)
        self.assertEqual(case.counts()['start'], 0)

    def test_held_http_response_has_an_explicit_release_and_no_second_request(self):
        case = self.case(hold_start=True, start_status=401, start_reply=dict(error='AUTH_INVALID_CREDENTIALS'))
        with ThreadPoolExecutor(max_workers=1) as pool:
            result = pool.submit(self.request, case, checks.START, self.payload())
            self.assertTrue(case.started.wait(timeout=2))
            self.assertFalse(result.done())
            self.assertEqual(case.counts()['start'], 1)
            case.released.set()
            self.assertEqual(result.result(timeout=2)[0], 401)
            self.assertTrue(case.responded.wait(timeout=2))

    def test_static_server_never_serves_arbitrary_workspace_paths(self):
        case = self.case()
        for path in ('/../package.json', '/source-sha256.json', '/api/not-a-fixture', '/fixture.js/../check.py'):
            self.assertEqual(self.request(case, path)[0], 404)
        self.assertEqual(self.request(case, '/fixture.js')[0], 200)

    def test_failure_diagnostics_keep_only_phase_type_and_counts(self):
        case = self.case()
        case.stage = 'synthetic-fixture-phase'
        message = 'Actual value: ' + ' '.join((checks.PASSWORD, checks.ACCOUNT, checks.PRIVATE_MARKER, checks.CONTEXT, checks.STATE))
        record = checks.failure_record(case, AssertionError(message))
        self.assertEqual(record, dict(scenario='test-case', exceptionType='AssertionError',
                                      counts=dict(session=0, start=0, complete=0), stage='synthetic-fixture-phase',
                                      reason='unclassified'))
        safe = json.dumps(record)
        for value in (checks.PASSWORD, checks.ACCOUNT, checks.PRIVATE_MARKER, checks.CONTEXT, checks.STATE):
            self.assertNotIn(value, safe)
        classified = checks.failure_record(case, AssertionError('Content Security Policy ' + checks.PASSWORD))
        self.assertEqual(classified['reason'], 'blocked-script-evaluation')
        self.assertNotIn(checks.PASSWORD, json.dumps(classified))


class LockSettlementContract(unittest.IsolatedAsyncioTestCase):
    async def test_false_async_queries_keep_waiting_until_the_browser_reports_release(self):
        class Page:
            def __init__(self):
                self.calls = 0

            async def evaluate(self, _expression, name):
                if name != checks.LOCK:
                    raise AssertionError('Unexpected browser lock name')
                self.calls += 1
                await asyncio.sleep(0)
                return self.calls >= 3

        page = Page()
        await checks.wait_lock_free(page, timeout=1, interval=0)
        self.assertEqual(page.calls, 3)

    async def test_a_lock_that_never_releases_fails_at_the_bounded_deadline(self):
        class Page:
            async def evaluate(self, _expression, _name):
                await asyncio.sleep(0)
                return False

        with self.assertRaises(TimeoutError):
            await checks.wait_lock_free(Page(), timeout=0.02, interval=0.001)


if __name__ == '__main__':
    unittest.main()
