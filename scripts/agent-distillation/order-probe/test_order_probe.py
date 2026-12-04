import copy
import unittest
from order_probe import make_cases, summarize


def tool(name):
    return {'type': 'function', 'function': {'name': name, 'parameters': {'type': 'object'}}}


def source(target):
    answer = {'role': 'assistant', 'content': '已停止。'} if target is None else {
        'role': 'assistant', 'tool_calls': [{'function': {'name': target, 'arguments': {'limit': 3}}}]}
    return {'messages': [{'role': 'system', 'content': '唯讀'}, {'role': 'user', 'content': '查資料'}, answer],
            'tools': [tool(name) for name in ['a', 'b', 'c', 'd']]}


def correct(case):
    return {'id': case['id'], 'predictedToolCalls': copy.deepcopy(case['expected']['tool_calls']),
            'parseErrors': [], 'undeclaredTools': [], 'truncated': False,
            'noToolStructureCorrect': case['expected']['kind'] == 'no_tool'}


class OrderProbeTest(unittest.TestCase):
    def setUp(self):
        self.cases = make_cases([source('b'), source('b'), source(None)], ['one', 'one', 'two'])
        self.results = [correct(case) for case in self.cases]

    def test_selection_and_rotation(self):
        self.assertEqual(len(self.cases), 8)
        self.assertEqual([c['sourceRow'] for c in self.cases], [0]*4+[2]*4)
        self.assertEqual([c['goldPosition'] for c in self.cases[:4]], [1, 0, 3, 2])
        self.assertEqual({c['messages'][-1]['role'] for c in self.cases}, {'user'})
        self.assertEqual({c['tools'][0]['function']['name'] for c in self.cases[:4]}, {'a','b','c','d'})
        self.assertTrue(all(c['expected'] == self.cases[0]['expected'] for c in self.cases[:4]))

    def test_exact_all_four(self):
        report = summarize(self.cases, self.results)
        self.assertEqual(report['toolGroupsAllFourExact'], 1)
        self.assertEqual(report['noToolGroupsAllFourStructuralCorrect'], 1)
        self.assertEqual(report['exactByGoldPosition'], {str(i): {'exact': 1, 'total': 1} for i in range(4)})
        self.assertFalse(report['acceptanceEligible'])

    def test_stable_but_wrong(self):
        for row in self.results[:4]:
            row['predictedToolCalls'][0]['arguments']['limit'] = 4
        report = summarize(self.cases, self.results)
        self.assertEqual(report['toolGroupsStableButWrong'], 1)
        self.assertEqual(report['toolGroupsAllFourExact'], 0)

    def test_argument_change(self):
        self.results[1]['predictedToolCalls'][0]['arguments']['limit'] = 4
        report = summarize(self.cases, self.results)
        self.assertEqual(report['toolGroupsArgumentsChangedOnly'], 1)
        self.assertEqual(report['toolGroupsToolNameChanged'], 0)

    def test_tool_name_change(self):
        self.results[1]['predictedToolCalls'][0]['name'] = 'c'
        self.assertEqual(summarize(self.cases, self.results)['toolGroupsToolNameChanged'], 1)

    def test_invalid_output_not_stable(self):
        self.results[2]['parseErrors'] = ['invalid']
        report = summarize(self.cases, self.results)
        self.assertEqual(report['toolGroupsWithInvalidOutput'], 1)
        self.assertFalse(report['groups'][0]['fullCallStable'])

    def test_no_tool_unexpected_call(self):
        self.results[-1]['predictedToolCalls'] = [{'name': 'b', 'arguments': {}}]
        report = summarize(self.cases, self.results)
        self.assertEqual(report['noToolGroupsAnyCall'], 1)
        self.assertEqual(report['noToolGroupsAllFourStructuralCorrect'], 0)

    def test_missing_or_duplicate(self):
        for results in (self.results[:-1], self.results+[self.results[0]]):
            with self.assertRaises(ValueError):
                summarize(self.cases, results)

    def test_mismatched_rotation_or_position(self):
        for field, value in [('messages', []), ('goldPosition', 3), ('sourceRow', 9)]:
            modified = copy.deepcopy(self.cases)
            modified[0][field] = value
            with self.assertRaises(ValueError):
                summarize(modified, self.results)

    def test_duplicate_declaration(self):
        row = source('b')
        row['tools'][0] = row['tools'][1]
        with self.assertRaises(ValueError):
            make_cases([row], ['one'])


if __name__ == '__main__':
    unittest.main()
