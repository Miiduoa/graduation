import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('convert-osm-way-extract.py')
spec = importlib.util.spec_from_file_location('converter', SCRIPT)
converter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(converter)
XML = b'''<osm version="0.6">
<node id="1" lat="24.1" lon="120.1" user="ignored"/>
<node id="2" lat="24.1" lon="120.2"/>
<node id="3" lat="24.2" lon="120.2"/>
<node id="4" lat="24.3" lon="120.3"/>
<way id="1" version="2" timestamp="2026-11-01T00:00:00Z">
<nd ref="2"/><nd ref="1"/><nd ref="3"/><nd ref="2"/>
<tag k="building" v="yes"/><tag k="name" v="Test &amp; sample"/>
</way></osm>'''


class ConversionTests(unittest.TestCase):
    def test_exact_references_and_metadata(self):
        result = json.loads(converter.convert(XML))['elements']
        self.assertEqual([obj['id'] for obj in result], [1, 2, 3, 1])
        self.assertEqual(result[0], {'type': 'node', 'id': 1, 'lat': 24.1, 'lon': 120.1})
        self.assertEqual(result[-1], {'type': 'way', 'id': 1, 'nodes': [2, 1, 3, 2],
                                    'tags': {'building': 'yes', 'name': 'Test & sample'},
                                    'version': 2, 'timestamp': '2026-11-01T00:00:00Z'})

    def test_reject_incomplete_or_duplicate_objects(self):
        for bad in (XML.replace(b'ref="3"', b'ref="9"'),
                    XML.replace(b'id="4"', b'id="3"'),
                    XML.replace(b'<way id="1"', b'<way visible="false" id="1"')):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                converter.convert(bad)

    def test_reject_open_or_repeated_vertex_rings(self):
        ring = b'<nd ref="2"/><nd ref="1"/><nd ref="3"/><nd ref="2"/>'
        for invalid in (b'<nd ref="2"/><nd ref="1"/><nd ref="3"/><nd ref="4"/>',
                        b'<nd ref="2"/><nd ref="1"/><nd ref="3"/><nd ref="1"/><nd ref="2"/>'):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                converter.convert(XML.replace(ring, invalid))

    def test_reject_unsafe_xml_and_values(self):
        for bad in (b'<!DOCTYPE osm [<!ENTITY x "test">]>' + XML,
                    b'\xff' + XML, b' ' * (converter.MAX_BYTES + 1),
                    XML.replace(b'lat="24.1"', b'lat="NaN"'),
                    XML.replace(b'id="4"', b'id="9007199254740992"'),
                    XML.replace(b'k="name"', b'k="building"')):
            with self.subTest(bad=bad[:80]), self.assertRaises(ValueError):
                converter.convert(bad)

    def test_cli_failure_does_not_emit_partial_json(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'input.osm'
            path.write_bytes(XML)
            args = [sys.executable, str(SCRIPT), str(path)]
            good = subprocess.run(args, capture_output=True, check=True)
            self.assertEqual(good.stdout, converter.convert(XML))
            path.write_bytes(XML.replace(b'ref="3"', b'ref="9"'))
            bad = subprocess.run(args, capture_output=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertEqual(bad.stdout, b'')


if __name__ == '__main__':
    unittest.main()
