import unittest
from matched_coverage import analyze


def row(prompt, tools, gold=None, args=None):
    target = {'role':'assistant','content':'stop'} if gold is None else {'role':'assistant','tool_calls':[{'function':{'name':gold,'arguments':args or {}}}]}
    return {'messages':[{'role':'user','content':prompt},target], 'tools':[{'function':{'name':name,'parameters':{'type':'object'}}} for name in tools]}


class Tests(unittest.TestCase):
    def test_call_boundary(self):
        result = analyze([row('read',['a','b'],'a'),row('stop',['a','b'])],['f','f'])['totals']
        self.assertEqual(result['ordered_call_boundary'],2)
        self.assertEqual(result['ordered_any'],2)
        self.assertEqual(result['ordered_tool_choice'],0)

    def test_order_only(self):
        result = analyze([row('read',['a','b'],'a'),row('stop',['b','a'])],['f','f'])['totals']
        self.assertEqual(result['ordered_any'],0)
        self.assertEqual(result['unordered_call_boundary'],2)

    def test_tool_choice(self):
        self.assertEqual(analyze([row('read',['a','b'],'a'),row('other',['a','b'],'b')],['f','f'])['totals']['ordered_tool_choice'],2)

    def test_args(self):
        self.assertEqual(analyze([row('one',['a'],'a',{'limit':1}),row('two',['a'],'a',{'limit':2})],['f','f'])['totals']['ordered_same_tool_args'],2)

    def test_schema_difference(self):
        a,b = row('read',['a'],'a'),row('stop',['a'])
        b['tools'][0]['function']['parameters']['required']=['id']
        self.assertEqual(analyze([a,b],['f','f'])['totals']['unordered_any'],0)

    def test_family_and_prompt(self):
        a,b = row('same',['a'],'a'),row('same',['a'])
        self.assertEqual(analyze([a,b],['f','f'])['totals']['ordered_any'],0)
        b['messages'][0]['content']='different'
        self.assertEqual(analyze([a,b],['f','g'])['totals']['ordered_any'],0)

    def test_same_decision(self):
        self.assertEqual(analyze([row('one',['a'],'a'),row('two',['a'],'a')],['f','f'])['totals']['ordered_any'],0)

    def test_invalid_gold(self):
        with self.assertRaises(ValueError): analyze([row('read',['a'],'b')],['f'])
        with self.assertRaises(ValueError): analyze([row('read',['a','a'],'a')],['f'])
        with self.assertRaises(ValueError): analyze([row('read',['a'],'a')],[])


if __name__ == '__main__':
    unittest.main()
