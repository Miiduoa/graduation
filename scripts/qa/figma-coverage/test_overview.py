import tempfile
import unittest
from collections import Counter
from pathlib import Path

from audit import HERE, load_frames, load_overview


class OverviewTest(unittest.TestCase):
    def test_components_variants_and_guide_actions(self):
        items = load_overview(HERE / 'overview.tsv')
        self.assertEqual(len(items), 42)
        self.assertEqual(Counter(row[1] for row in items),
                         {'COMPONENT': 36, 'COMPONENT_SET': 3, 'FRAME': 3})
        variants = {name: [v.split(',')[1] for v in members.split('|')]
                    for _, kind, name, members, _ in items if kind == 'COMPONENT_SET'}
        self.assertEqual(variants, {
            'nuni / Button': ['Style=Primary', 'Style=Secondary', 'Style=Ghost', 'Style=Danger', 'Style=Disabled'],
            'nuni / Entry': ['State=Default', 'State=Selected'],
            'nuni / Tab': ['State=Default', 'State=Selected'],
        })
        definitions = sum(kind == 'COMPONENT' for _, kind, _, _, _ in items)
        self.assertEqual(definitions + sum(map(len, variants.values())), 45)
        self.assertEqual({name.split()[0]: count for _, _, name, _, count in items if count},
                         {'C01': 7, 'C02': 5, 'C03': 12})
        self.assertEqual(sum(row[4] for row in items), 24)
        product_nodes = {frame[2] for frame in load_frames(HERE / 'frames.tsv').values()}
        overview_nodes = {row[0] for row in items}
        overview_nodes.update(v.split(',')[0] for row in items if row[3] != '-' for v in row[3].split('|'))
        self.assertEqual(len(overview_nodes), 51)
        self.assertTrue(overview_nodes.isdisjoint(product_nodes))
        self.assertNotIn('://', (HERE / 'overview.tsv').read_text(encoding='utf-8'))

    def test_duplicate_top_level_or_variant_nodes_fail(self):
        original = (HERE / 'overview.tsv').read_text(encoding='utf-8')
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'overview.tsv'
            for old, new in [('5:84\t', '5:80\t'), ('5:202,Style=Primary', '5:80,Style=Primary')]:
                with self.subTest(old=old):
                    file.write_text(original.replace(old, new, 1), encoding='utf-8')
                    with self.assertRaisesRegex(ValueError, '重複'):
                        load_overview(file)


if __name__ == '__main__':
    unittest.main()
