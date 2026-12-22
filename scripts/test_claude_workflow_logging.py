"""Standalone regression for public Claude workflow log redaction (PyYAML required)."""
from pathlib import Path
import unittest

import yaml


class ClaudeWorkflowLoggingTest(unittest.TestCase):
    def test_claude_steps_explicitly_disable_full_output(self):
        root = Path(__file__).resolve().parents[1]
        workflow = yaml.load(
            (root / '.github/workflows/claude.yml').read_text(encoding='utf-8'),
            Loader=yaml.BaseLoader,
        )
        steps = [
            step
            for job in workflow['jobs'].values()
            for step in job.get('steps', [])
            if step.get('uses', '').startswith('anthropics/claude-code-action@')
        ]
        self.assertTrue(steps, 'Expected at least one Claude action step')
        for step in steps:
            with self.subTest(action=step['uses']):
                self.assertEqual(step.get('with', {}).get('show_full_output'), 'false')


if __name__ == '__main__':
    unittest.main()
