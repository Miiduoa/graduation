#!/usr/bin/env python3
"""Convert a small offline osmium getid XML extract for the existing OSM audit.

No network, no coordinate inference, no publication. The downstream campus
validator remains mandatory; conversion alone does not establish provenance.
"""
import json
import math
import os
import stat
import sys
import xml.etree.ElementTree as ET

MAX_BYTES = 2 * 1024 * 1024
MAX_ELEMENTS = 4096
MAX_ID = 2**53 - 1


def positive_id(value):
    if not value or not value.isascii() or not value.isdecimal() or len(value) > 16:
        raise ValueError('Invalid OSM integer')
    result = int(value)
    if not 0 < result <= MAX_ID:
        raise ValueError('OSM integer outside safe range')
    return result


def coordinate(value, limit):
    result = float(value or 'nan')
    if not math.isfinite(result) or abs(result) > limit:
        raise ValueError('Invalid OSM coordinate')
    return result


def convert(raw):
    if len(raw) > MAX_BYTES:
        raise ValueError('XML exceeds 2 MiB')
    xml = raw.decode('utf-8', errors='strict')
    if '\x00' in xml or '<!DOCTYPE' in xml.upper() or '<!ENTITY' in xml.upper():
        raise ValueError('DTD/entities and NUL are not supported')
    root = ET.fromstring(xml)
    if root.tag != 'osm' or root.get('version') != '0.6' or len(root) > MAX_ELEMENTS + 1:
        raise ValueError('Expected a bounded OSM 0.6 snapshot')
    elements, nodes, ways, references = [], set(), set(), set()
    for item in root:
        if item.tag == 'bounds' and not len(item):
            continue
        if item.tag not in ('node', 'way') or item.get('visible', 'true') != 'true':
            raise ValueError('Only visible nodes and ways are supported')
        ident = positive_id(item.get('id'))
        seen = nodes if item.tag == 'node' else ways
        if ident in seen or len(elements) >= MAX_ELEMENTS:
            raise ValueError('Duplicate object or too many elements')
        seen.add(ident)
        obj = {'type': item.tag, 'id': ident}
        if item.tag == 'node':
            obj.update(lat=coordinate(item.get('lat'), 90), lon=coordinate(item.get('lon'), 180))
            if any(child.tag != 'tag' or len(child) for child in item):
                raise ValueError('Unexpected node child')
        else:
            refs, tags = [], {}
            for child in item:
                if len(child):
                    raise ValueError('Unexpected nested element')
                if child.tag == 'nd':
                    refs.append(positive_id(child.get('ref')))
                elif child.tag == 'tag':
                    key, value = child.get('k'), child.get('v')
                    if not key or value is None or key in tags:
                        raise ValueError('Invalid or duplicate way tag')
                    tags[key] = value
                else:
                    raise ValueError('Unexpected way child')
            if not 4 <= len(refs) <= 161:
                raise ValueError('Unsupported way vertex count')
            if refs[0] != refs[-1] or len(set(refs[:-1])) != len(refs) - 1:
                raise ValueError('Expected a closed way with distinct vertex IDs')
            references.update(refs)
            obj.update(nodes=refs, tags=tags)
            if item.get('version') is not None:
                obj['version'] = positive_id(item.get('version'))
            if item.get('timestamp') is not None:
                obj['timestamp'] = item.get('timestamp')
        elements.append(obj)
    if not ways or not references <= nodes:
        raise ValueError('No ways or missing referenced nodes')
    # Strip unused nodes and contributor metadata; never infer a missing node.
    output = json.dumps({'elements': [obj for obj in elements
                        if obj['type'] == 'way' or obj['id'] in references]},
                        ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8') + b'\n'
    if len(output) > MAX_BYTES:
        raise ValueError('JSON exceeds audit input limit')
    return output


def main():
    if len(sys.argv) != 2:
        raise ValueError('Usage: python3 scripts/convert-osm-way-extract.py <small.osm>')
    fd = os.open(sys.argv[1], os.O_RDONLY | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as source:
        if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
            raise ValueError('Expected a regular file')
        output = convert(source.read(MAX_BYTES + 1))
    sys.stdout.buffer.write(output)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, ET.ParseError) as error:
        print(f'Offline OSM conversion failed: {error}', file=sys.stderr)
        sys.exit(1)
