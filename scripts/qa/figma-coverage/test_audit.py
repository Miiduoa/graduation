import tempfile
import unittest
from collections import Counter
from pathlib import Path

from audit import HERE, boundary, compare, load_controls, load_frames, load_rules


class CoverageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames = load_frames(HERE / 'frames.tsv')
        cls.rules = load_rules(HERE / 'coverage.tsv', {f[0] for f in cls.frames.values()})

    def test_device_pairs_and_exceptions(self):
        self.assertEqual(Counter(row[1] for row in self.frames.values()), {'手機': 3105, '桌面': 3081})
        self.assertEqual(len(self.rules), 3155)
        self.assertNotIn('SV1037', self.frames)
        self.assertIn('SV1037D', self.frames)
        self.assertNotIn('R257', self.frames)
        self.assertNotEqual(self.frames['NX005'][3], self.frames['NX005D'][3])
        self.assertNotEqual(self.frames['M01'][2], self.frames['D01'][2])

    def test_desktop_with_native_source_is_not_web_evidence(self):
        status, paths, _ = self.rules['NX078']
        self.assertEqual(status, 'legacy')
        self.assertEqual(boundary('桌面', paths), '缺桌面對應')

    def test_live_controls_and_prototype_links(self):
        controls = load_controls(HERE / 'controls.tsv', self.frames)
        self.assertEqual(len(controls), 6186)
        self.assertEqual(controls.keys(), self.frames.keys())
        self.assertEqual(Counter(self.frames[code][1] for code in controls), {'手機': 3105, '桌面': 3081})
        self.assertIn('Field=3', controls['M02'][0].split(','))
        self.assertIn('6:151,ON_CLICK,NODE,NAVIGATE,6:174', controls['M02'][1].split('|'))
        self.assertIn('Field=1', controls['NX321'][0].split(','))
        self.assertEqual(controls['NX321'][1], '-')
        self.assertIn('Search=1', controls['SV946D'][0].split(','))
        self.assertEqual(controls['SV946D'][1], '-')
        self.assertEqual(sum(int(role.split('=')[1]) for value, _ in controls.values()
                             for role in value.split(',') if role != '-'), 48550)
        self.assertEqual(sum(len(actions.split('|')) for _, actions in controls.values() if actions != '-'), 1038)

    def test_missing_and_overlapping_rules_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / 'coverage.tsv'
            lines = (HERE / 'coverage.tsv').read_text(encoding='utf-8').splitlines()
            for dataset in (lines[:-1], lines + [lines[-1]]):
                p.write_text('\n'.join(dataset), encoding='utf-8')
                with self.assertRaises(ValueError):
                    load_rules(p, set(self.rules))
            with self.assertRaisesRegex(ValueError, '找不到來源'):
                load_rules(HERE / 'coverage.tsv', set(self.rules), Path(directory))

    def test_duplicated_nodes_and_changed_design_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / 'frames.tsv'
            original = (HERE / 'frames.tsv').read_text(encoding='utf-8')
            p.write_text(original.replace(self.frames['M02'][2], self.frames['M01'][2], 1),
                         encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '重複'):
                load_frames(p)
            p.write_text('0:1 M01 · 新標題', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '變更'):
                compare(p, self.frames)


if __name__ == '__main__':
    unittest.main()
