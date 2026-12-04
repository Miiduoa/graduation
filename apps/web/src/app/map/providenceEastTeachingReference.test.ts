import { describe, expect, it } from 'vitest';
import reference from './fixtures/providence-east-teaching-osm-reference-20261203.json';
import { parseProvidenceOsmFullWayExport, parseProvidenceFootprintResponse } from './providenceFootprints';

// Ordered coordinates from the independently retrieved source, not synthetic
// rectangles. Changes must be reviewed against the original OSM full-way data.
const expected = [
  {
    "poiId": "pu-gelun",
    "name": "格倫樓",
    "sourceUrl": "https://www.openstreetmap.org/way/255784254",
    "osmVersion": 5,
    "osmEditedAt": "2018-04-02T09:27:18Z",
    "heightBasis": "illustrative",
    "outline": [
      [
        120.5829864,
        24.2263631
      ],
      [
        120.5829979,
        24.2261966
      ],
      [
        120.582934,
        24.2261929
      ],
      [
        120.5829429,
        24.2260643
      ],
      [
        120.5832029,
        24.2260792
      ],
      [
        120.5832074,
        24.2260144
      ],
      [
        120.5833351,
        24.2259852
      ],
      [
        120.5837225,
        24.2260237
      ],
      [
        120.5838121,
        24.2261662
      ],
      [
        120.5837953,
        24.2264095
      ]
    ]
  },
  {
    "poiId": "pu-fangji",
    "name": "方濟樓",
    "sourceUrl": "https://www.openstreetmap.org/way/255784368",
    "osmVersion": 3,
    "osmEditedAt": "2018-04-02T09:27:18Z",
    "heightBasis": "illustrative",
    "outline": [
      [
        120.5833819,
        24.2282112
      ],
      [
        120.5834186,
        24.2278224
      ],
      [
        120.5833905,
        24.2278122
      ],
      [
        120.5834013,
        24.2277118
      ],
      [
        120.5833065,
        24.2277034
      ],
      [
        120.5833232,
        24.2275477
      ],
      [
        120.5835284,
        24.2274955
      ],
      [
        120.5837114,
        24.2275099
      ],
      [
        120.5836434,
        24.2282317
      ]
    ]
  },
  {
    "poiId": "pu-jingan",
    "name": "靜安樓",
    "sourceUrl": "https://www.openstreetmap.org/way/293503497",
    "osmVersion": 3,
    "osmEditedAt": "2018-04-02T09:27:18Z",
    "heightBasis": "illustrative",
    "outline": [
      [
        120.5820996,
        24.2264071
      ],
      [
        120.5825596,
        24.2264382
      ],
      [
        120.58255,
        24.2265567
      ],
      [
        120.5828334,
        24.2265759
      ],
      [
        120.5828461,
        24.22642
      ],
      [
        120.5826901,
        24.2264095
      ],
      [
        120.582716,
        24.2260827
      ],
      [
        120.582606,
        24.2260368
      ],
      [
        120.5825749,
        24.2259065
      ],
      [
        120.58176,
        24.2258511
      ],
      [
        120.5817543,
        24.2259205
      ],
      [
        120.5819283,
        24.2259323
      ],
      [
        120.5819028,
        24.2262455
      ],
      [
        120.5821116,
        24.2262596
      ]
    ]
  }
];

describe('2026-12-03 Providence east teaching building source reference', () => {
  it('reconstructs the three audited ways without inferring heights or entrances', () => {
    const buildings = parseProvidenceOsmFullWayExport(reference);
    expect(buildings).toHaveLength(3);
    expect(buildings.reduce((count, building) => count + building.outline.length, 0)).toBe(33);
    for (const source of expected) {
      expect(buildings.find((building) => building.poiId === source.poiId)).toMatchObject(source);
    }
    expect(parseProvidenceFootprintResponse({ schoolId: 'pu', buildings })).toEqual(buildings);
    expect(parseProvidenceFootprintResponse({ schoolId: 'other', buildings })).toEqual([]);
  });

  it('rejects incomplete or duplicated source nodes instead of interpolating coordinates', () => {
    const firstNode = reference.elements.find((element) => element.type === 'node');
    expect(firstNode).toBeDefined();
    expect(parseProvidenceOsmFullWayExport({
      ...reference, elements: reference.elements.filter((element) => element !== firstNode),
    })).toEqual([]);
    expect(parseProvidenceOsmFullWayExport({
      ...reference, elements: [...reference.elements, firstNode],
    })).toEqual([]);
    expect(parseProvidenceOsmFullWayExport({ ...reference, remark: 'partial result' })).toEqual([]);
  });
});
