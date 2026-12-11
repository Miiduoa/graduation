import { describe, expect, it } from 'vitest';
import {
  CAMPUS_SPATIAL_PRODUCTS,
  validateCampusSpatialBenchmarkRows,
  type CampusSpatialBenchmarkRow,
} from './campusSpatialBenchmark';

// All records below are synthetic validator fixtures, NOT campus observations
// or product rankings. The .invalid URLs cannot serve as field-test evidence.
function fixture(trialId: string): CampusSpatialBenchmarkRow[] {
  // Each synthetic repetition represents a separate capture time.
  const trialOffset = [...trialId].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 3_600_000, 0);
  const testedAt = new Date(Date.parse('2026-11-19T01:00:00.000Z') + trialOffset).toISOString();
  return CAMPUS_SPATIAL_PRODUCTS.map((product) => ({
    trialId, product, task: 'timetable-to-building',
    schoolId: 'pu', sceneId: 'synthetic-hall-case',
    deviceId: 'synthetic-device-A', osVersion: 'synthetic-os',
    network: 'wifi', locationPermission: 'allowed',
    textScale: '100%', startState: 'prepared',
    destinationId: 'synthetic-building', groundTruthLevel: 'building',
    groundTruthUrl: 'https://source.invalid/synthetic',
    testedAt, appVersion: 'fixture-only',
    evidenceUrl: `https://evidence.invalid/${trialId}/${product}`,
    outcome: 'correct', destinationLevel: 'building',
    buildingCorrect: true, entranceCorrect: null, floorCorrect: null,
    roomCorrect: null, routeVerified: null,
    steps: 2, elapsedMs: 2000, fpsP50: null, visualScore: null,
  }));
}

describe('campus spatial benchmark evidence gate', () => {
  it('requires three complete paired repetitions before a task is reviewable', () => {
    const one = validateCampusSpatialBenchmarkRows(fixture('synthetic-1'));
    expect(one.valid).toBe(true);
    expect(one.completeTrials).toBe(1);
    expect(one.reviewableTasks).toEqual([]);

    const result = validateCampusSpatialBenchmarkRows([
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ]);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(3);
    expect(result.reviewableTasks).toEqual(['timetable-to-building']);
  });

  it('never pools different app versions as three comparable repetitions', () => {
    const rows = [
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ];
    // Every trial has five complete, otherwise identical measurements.
    // A changed nuni build makes the second trial a separate cohort, even
    // though the task, device, destination and evidence are all valid.
    const secondNuni = rows.find((row) =>
      row.trialId === 'synthetic-2' && row.product === 'nuni')!;
    secondNuni.appVersion = 'nuni-next-release';
    const mixedVersions = validateCampusSpatialBenchmarkRows(rows);
    expect(mixedVersions.valid).toBe(true);
    expect(mixedVersions.completeTrials).toBe(3);
    expect(mixedVersions.reviewableTasks).toEqual([]);

    // It matters for each competitor too, not only for our own app.
    secondNuni.appVersion = 'fixture-only';
    const thirdApple = rows.find((row) =>
      row.trialId === 'synthetic-3' && row.product === 'apple-maps')!;
    thirdApple.appVersion = 'apple-maps-next-release';
    expect(validateCampusSpatialBenchmarkRows(rows).reviewableTasks).toEqual([]);

    thirdApple.appVersion = 'fixture-only';
    expect(validateCampusSpatialBenchmarkRows(rows).reviewableTasks).toEqual([
      'timetable-to-building',
    ]);
  });

  it('does not pool different destinations or devices to manufacture three repetitions', () => {
    const rows = [
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ];
    for (const row of rows) {
      if (row.trialId === 'synthetic-2') row.destinationId = 'another-building';
      if (row.trialId === 'synthetic-3') row.deviceId = 'another-device';
    }
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(3);
    expect(result.reviewableTasks).toEqual([]);

    // Two identical scenes and a third different one are still insufficient.
    for (const row of rows) {
      if (row.trialId === 'synthetic-3') row.deviceId = 'synthetic-device-A';
    }
    expect(validateCampusSpatialBenchmarkRows(rows).reviewableTasks).toEqual([]);
  });

  it('cannot compare a run missing UniTable or with repeated results from one product', () => {
    const incomplete = fixture('synthetic-1').filter((row) => row.product !== 'unitable');
    expect(validateCampusSpatialBenchmarkRows(incomplete).issues.join(' ')).toContain('unitable');
    const repeated = [...fixture('synthetic-1'), fixture('synthetic-1')[0]];
    expect(validateCampusSpatialBenchmarkRows(repeated).issues.join(' ')).toContain('duplicate product');
  });

  it.each([1, 3])('excludes %i otherwise complete trials with an unknown product', (trialCount) => {
    const rows = ['synthetic-1', 'synthetic-2', 'synthetic-3']
      .slice(0, trialCount)
      .flatMap((trialId) => {
        const paired = fixture(trialId);
        return [...paired, { ...paired[0], product: 'unknown' }];
      });
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('unknown product');
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);
  });

  it('rejects different devices, settings, task, or destination as a matched trial', () => {
    const changed = fixture('synthetic-1');
    changed[1] = { ...changed[1], deviceId: 'different-device', destinationId: 'wrong-building' };
    const result = validateCampusSpatialBenchmarkRows(changed);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('mismatched deviceId');
    expect(result.issues.join(' ')).toContain('mismatched destinationId');
  });

  it.each(['building-recognition', 'timetable-to-building'] as const)(
    'requires explicit, grounded failures for %s', (task) => {
      const rows = ['building-1', 'building-2', 'building-3'].flatMap(fixture)
        .map((row): CampusSpatialBenchmarkRow => ({ ...row, task }));
      const failed = rows[0];
      Object.assign(failed, { outcome: 'incorrect', destinationLevel: 'none', buildingCorrect: false });
      const known = validateCampusSpatialBenchmarkRows(rows);
      expect(known.valid).toBe(true);
      expect(known.completeTrials).toBe(3);
      expect(known.reviewableTasks).toEqual([task]);

      for (const buildingCorrect of [null, true]) {
        failed.buildingCorrect = buildingCorrect;
        const invalid = validateCampusSpatialBenchmarkRows(rows);
        expect(invalid.valid).toBe(false);
        expect(invalid.issues.join(' ')).toContain('building task failure requires building ground truth');
        expect(invalid.completeTrials).toBe(2);
        expect(invalid.reviewableTasks).toEqual([]);
      }

      failed.buildingCorrect = false;
      // An entire trial can lack destination evidence, without a condition mismatch.
      for (const row of rows.slice(0, CAMPUS_SPATIAL_PRODUCTS.length)) {
        Object.assign(row, { groundTruthLevel: 'none', destinationLevel: 'none',
          buildingCorrect: false, outcome: 'incorrect' });
      }
      const noGroundTruth = validateCampusSpatialBenchmarkRows(rows);
      expect(noGroundTruth.valid).toBe(false);
      expect(noGroundTruth.issues.join(' ')).toContain('building task failure requires building ground truth');
      expect(noGroundTruth.completeTrials).toBe(2);

      for (const row of rows.slice(0, CAMPUS_SPATIAL_PRODUCTS.length)) {
        Object.assign(row, { buildingCorrect: null, outcome: 'unverified' });
      }
      const unknown = validateCampusSpatialBenchmarkRows(rows);
      expect(unknown.valid).toBe(true);
      expect(unknown.completeTrials).toBe(2);
      expect(unknown.reviewableTasks).toEqual([]);
    },
  );

  it('never counts building-only evidence as a correct room or walking route', () => {
    const rooms = fixture('synthetic-1');
    rooms[0] = { ...rooms[0], destinationLevel: 'room', roomCorrect: true };
    expect(validateCampusSpatialBenchmarkRows(rooms).issues.join(' ')).toContain('exceeds verified destination');

    const reportedRoom = fixture('synthetic-verified-room');
    reportedRoom[0] = {
      ...reportedRoom[0], groundTruthLevel: 'room', destinationLevel: 'room',
      roomCorrect: false,
    };
    for (const row of reportedRoom) row.groundTruthLevel = 'room';
    expect(validateCampusSpatialBenchmarkRows(reportedRoom).issues.join(' ')).toContain(
      'claimed indoor destination',
    );

    const reportedFloor = fixture('synthetic-verified-floor');
    for (const row of reportedFloor) row.groundTruthLevel = 'floor';
    reportedFloor[0] = {
      ...reportedFloor[0], destinationLevel: 'floor', floorCorrect: null,
    };
    expect(validateCampusSpatialBenchmarkRows(reportedFloor).issues.join(' ')).toContain(
      'claimed indoor destination',
    );

    const routes = fixture('synthetic-2').map((row) => ({
      ...row, task: 'walking-route' as const, routeVerified: false,
    }));
    expect(validateCampusSpatialBenchmarkRows(routes).issues.join(' ')).toContain('route evidence');
  });

  it.each([
    { groundTruthLevel: 'none', routeVerified: false },
    { groundTruthLevel: 'building', routeVerified: null },
    { groundTruthLevel: 'building', routeVerified: true },
  ])('rejects unsupported walking-route failure: %o', (override) => {
    const rows = ['route-1', 'route-2', 'route-3'].flatMap(fixture)
      .map((row): CampusSpatialBenchmarkRow => ({
        ...row, task: 'walking-route', routeVerified: true,
      }));
    Object.assign(rows[0], {
      outcome: 'incorrect', destinationLevel: 'none',
      buildingCorrect: null, ...override,
    });
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('walking-route outcome requires ground truth');
    expect(result.completeTrials).toBe(2);
    expect(result.reviewableTasks).toEqual([]);
  });

  it('keeps verified walking-route failures but not unknown observations in paired trials', () => {
    const rows = ['route-1', 'route-2', 'route-3'].flatMap(fixture)
      .map((row): CampusSpatialBenchmarkRow => ({
        ...row, task: 'walking-route', routeVerified: true,
      }));
    Object.assign(rows[0], {
      outcome: 'incorrect', destinationLevel: 'none',
      buildingCorrect: null, routeVerified: false,
    });
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(3);
    expect(result.reviewableTasks).toEqual(['walking-route']);

    Object.assign(rows[0], { outcome: 'unverified', routeVerified: null });
    const unknown = validateCampusSpatialBenchmarkRows(rows);
    expect(unknown.valid).toBe(true);
    expect(unknown.completeTrials).toBe(2);
    expect(unknown.reviewableTasks).toEqual([]);
  });

  it('rejects route verification without ground truth even for incorrect outcomes', () => {
    const rows = [
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ].map((row) => ({
      ...row,
      task: 'walking-route',
      groundTruthLevel: 'none',
      destinationLevel: 'none',
      outcome: 'incorrect',
      buildingCorrect: null,
      routeVerified: true,
    }));
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('route verification exceeds verified ground-truth evidence');
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);
  });

  it.each(['entranceCorrect', 'floorCorrect', 'roomCorrect'] as const)(
    'excludes building-only evidence claiming %s from complete and reviewable trials',
    (field) => {
      const rows = [
        ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
      ];
      // Exercise both the first and later products in the trial accumulator.
      for (const trialId of ['synthetic-1', 'synthetic-2']) {
        const row = rows.find((candidate) => candidate.trialId === trialId &&
          candidate.product === (trialId === 'synthetic-1' ? 'nuni' : 'unitable'))!;
        row[field] = true;
      }
      const result = validateCampusSpatialBenchmarkRows(rows);
      expect(result.valid).toBe(false);
      expect(result.issues.join(' ')).toContain('correctness exceeds verified ground-truth evidence');
      expect(result.completeTrials).toBe(1);
      expect(result.reviewableTasks).toEqual([]);
    },
  );

  it.each(['correct', 'incorrect', 'unverified'] as const)(
    'caps each indoor correctness claim by evidence even when the outcome is %s',
    (outcome) => {
      const levels = ['none', 'building', 'entrance', 'floor', 'room'] as const;
      for (const groundTruthLevel of levels) {
        for (const level of ['entrance', 'floor', 'room'] as const) {
          const rows = fixture('synthetic-levels');
          for (const row of rows) {
            // Interface failure can coexist with correct building recognition.
            row.task = 'accessibility';
            row.accessibilityMode = 'interface';
            row.groundTruthLevel = groundTruthLevel;
            row.destinationLevel = groundTruthLevel;
            row.outcome = outcome;
            if (groundTruthLevel === 'entrance') row.entranceCorrect = true;
            if (groundTruthLevel === 'floor') row.floorCorrect = true;
            if (groundTruthLevel === 'room') row.roomCorrect = true;
          }
          rows[0][`${level}Correct`] = true;
          const result = validateCampusSpatialBenchmarkRows(rows);
          const supported = levels.indexOf(groundTruthLevel) >= levels.indexOf(level);
          expect(result.valid).toBe(supported);
          expect(result.completeTrials).toBe(supported && outcome !== 'unverified' ? 1 : 0);
        }
      }
    },
  );


  it('rejects building correctness when ground truth has no building evidence', () => {
    const rows = [
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ];
    for (const row of rows) {
      row.groundTruthLevel = 'none';
      row.destinationLevel = 'none';
      row.outcome = 'incorrect';
      row.buildingCorrect = true;
    }
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('building correctness exceeds verified ground-truth evidence');
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);
  });

  it('does not count a mismatched or unevidenced trial as complete', () => {
    const mismatched = fixture('synthetic-1');
    mismatched[1] = { ...mismatched[1], deviceId: 'different-device' };
    const mismatchedResult = validateCampusSpatialBenchmarkRows(mismatched);
    expect(mismatchedResult.valid).toBe(false);
    expect(mismatchedResult.issues.join(' ')).toContain('mismatched deviceId');
    expect(mismatchedResult.completeTrials).toBe(0);

    const missingEvidence = fixture('synthetic-2');
    missingEvidence[0] = { ...missingEvidence[0], evidenceUrl: '' };
    const missingResult = validateCampusSpatialBenchmarkRows(missingEvidence);
    expect(missingResult.valid).toBe(false);
    expect(missingResult.completeTrials).toBe(0);
    expect(missingResult.reviewableTasks).toEqual([]);
  });

  it('requires real evidence links, plausible measurements, and a visual rubric', () => {
    const rows = fixture('synthetic-1');
    rows[0] = {
      ...rows[0], evidenceUrl: 'file:///private/photo.png',
      elapsedMs: -1, fpsP50: 999, visualScore: 5,
    };
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('HTTPS evidence');
    expect(result.issues.join(' ')).toContain('elapsed time');
    expect(result.issues.join(' ')).toContain('fpsP50');
    expect(result.issues.join(' ')).toContain('named rubric');

    const missing = fixture('synthetic-2');
    missing[0] = { ...missing[0], steps: null, elapsedMs: null };
    expect(validateCampusSpatialBenchmarkRows(missing).issues.join(' ')).toContain('measured steps');

    const visual = fixture('synthetic-3').map((row) => ({
      ...row, task: 'visual-performance' as const,
    }));
    expect(validateCampusSpatialBenchmarkRows(visual).issues.join(' ')).toContain('measured FPS');
  });

  it('rejects visual scores based on different rubrics in the same paired trial', () => {
    const rows = fixture('visual-1').map((row) => ({
      ...row, task: 'visual-performance' as const,
      fpsP50: 60, visualScore: 4, visualRubric: 'shared-rubric-v1',
    }));
    rows[4].visualRubric = 'different-rubric';
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('mismatched visualRubric');
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);

    rows[4].visualRubric = 'shared-rubric-v1';
    expect(validateCampusSpatialBenchmarkRows(rows).completeTrials).toBe(1);
  });

  it('keeps repeated visual trials with different rubrics in separate cohorts', () => {
    const rows = ['visual-1', 'visual-2', 'visual-3'].flatMap((id) =>
      fixture(id).map((row) => ({
        ...row, task: 'visual-performance' as const,
        fpsP50: 60, visualScore: 4,
        visualRubric: id === 'visual-3' ? 'shared-rubric-v2' : 'shared-rubric-v1',
      })),
    );
    const mixed = validateCampusSpatialBenchmarkRows(rows);
    expect(mixed.valid).toBe(true);
    expect(mixed.completeTrials).toBe(3);
    expect(mixed.reviewableTasks).toEqual([]);

    for (const row of rows) row.visualRubric = 'shared-rubric-v1';
    expect(validateCampusSpatialBenchmarkRows(rows).reviewableTasks).toEqual(['visual-performance']);

    rows[0].outcome = 'unverified';
    const unverified = validateCampusSpatialBenchmarkRows(rows);
    expect(unverified.valid).toBe(true);
    expect(unverified.completeTrials).toBe(2);
    expect(unverified.reviewableTasks).toEqual([]);
  });

  it('does not count copied video links or timestamps as independent paired trials', () => {
    const rows = [
      ...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3'),
    ];
    // Only nuni is replayed; four other products have new captures each run.
    const first = rows.find((row) => row.trialId === 'synthetic-1' && row.product === 'nuni')!;
    for (const row of rows) {
      if (row.product === 'nuni' && row.trialId !== 'synthetic-1') {
        row.evidenceUrl = first.evidenceUrl;
        row.testedAt = first.testedAt;
      }
    }
    const replayed = validateCampusSpatialBenchmarkRows(rows);
    expect(replayed.valid).toBe(false);
    expect(replayed.issues.join(' ')).toContain('reused evidenceUrl');
    expect(replayed.issues.join(' ')).toContain('reused testedAt');
    expect(replayed.reviewableTasks).toEqual([]);

    // A separate capture URL is insufficient when its recorded capture time is reused.
    for (const row of rows) {
      if (row.product === 'nuni' && row.trialId !== 'synthetic-1') {
        row.evidenceUrl = `https://evidence.invalid/${row.trialId}/nuni`;
      }
    }
    const reusedTime = validateCampusSpatialBenchmarkRows(rows);
    expect(reusedTime.issues.join(' ')).toContain('reused testedAt');
    expect(reusedTime.reviewableTasks).toEqual([]);
  });

  it.each(['evidenceUrl', 'testedAt'] as const)(
    'excludes every trial sharing a replayed %s regardless of input order',
    (field) => {
      const first = fixture('replay-1');
      const second = fixture('replay-2');
      const independent = fixture('replay-3');
      second[0][field] = first[0][field];
      for (const rows of [
        [...first, ...second, ...independent],
        [...independent, ...second, ...first],
        [...second, ...first, ...independent].reverse(),
      ]) {
        const result = validateCampusSpatialBenchmarkRows(rows);
        expect(result.valid).toBe(false);
        expect(result.issues.join(' ')).toContain(`reused ${field}`);
        expect(result.completeTrials).toBe(1);
        expect(result.reviewableTasks).toEqual([]);
      }
    },
  );

  it('still allows a shared cross-product video within a single paired trial', () => {
    const rows = fixture('shared-video');
    for (const row of rows) row.evidenceUrl = 'https://evidence.invalid/shared-video';
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(1);
  });

  it('does not accept a correct result without a destination', () => {
    const rows = fixture('synthetic-none');
    rows[0] = { ...rows[0], destinationLevel: 'none' };
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('no verified destination');
  });

  it('rejects a five-product pairing recorded across separate testing sessions', () => {
    const rows = fixture('synthetic-session');
    // Five apps were allegedly paired under identical controls, but one
    // observation occurred 90 minutes later. Do not claim a paired trial.
    rows[4].testedAt = new Date(Date.parse(rows[4].testedAt) + 90 * 60 * 1000).toISOString();
    const separated = validateCampusSpatialBenchmarkRows(rows);
    expect(separated.valid).toBe(false);
    expect(separated.issues.join(' ')).toContain('one-hour paired session');
    expect(separated.completeTrials).toBe(0);
    expect(separated.reviewableTasks).toEqual([]);

    // A genuine single-session fixture remains admissible.
    rows[4].testedAt = new Date(Date.parse(rows[0].testedAt) + 30 * 60 * 1000).toISOString();
    const paired = validateCampusSpatialBenchmarkRows(rows);
    expect(paired.valid).toBe(true);
    expect(paired.completeTrials).toBe(1);
  });

  it('rejects future-dated benchmark captures even when their URLs are present', () => {
    const rows = fixture('synthetic-future');
    rows[0].testedAt = '2099-01-01T00:00:00.000Z';
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('invalid testedAt');
    expect(result.completeTrials).toBe(0);
  });

  it('does not turn missing or unverified observations into a comparative claim', () => {
    expect(validateCampusSpatialBenchmarkRows([]).valid).toBe(false);
    const rows = [...fixture('synthetic-1'), ...fixture('synthetic-2'), ...fixture('synthetic-3')];
    rows[0] = { ...rows[0], outcome: 'unverified', buildingCorrect: null };
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(2);
    expect(result.reviewableTasks).toEqual([]);
  });
});

describe('timetable-to-room benchmark', () => {
  function roomFixture(id: string): CampusSpatialBenchmarkRow[] {
    return fixture(id).map((row) => ({
      ...row, task: 'timetable-to-room', groundTruthLevel: 'room',
      destinationLevel: 'room', roomCorrect: true,
    }));
  }

  it('does not mistake building-only results for room-level success', () => {
    const rows = ['room-1', 'room-2', 'room-3'].flatMap(roomFixture);
    for (const row of rows) {
      row.destinationLevel = 'building';
      row.roomCorrect = null;
    }
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('room task requires room-level ground truth');
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);
  });

  it('keeps verified room failures in the comparison', () => {
    const rows = ['room-1', 'room-2', 'room-3'].flatMap(roomFixture);
    for (const row of rows) {
      if (row.product === 'unitable') {
        row.destinationLevel = 'building';
        row.roomCorrect = false;
        row.outcome = 'incorrect';
      }
    }
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(3);
    expect(result.reviewableTasks).toEqual(['timetable-to-room']);
  });

  it.each([
    { groundTruthLevel: 'building', destinationLevel: 'building', roomCorrect: false, outcome: 'incorrect' },
    { destinationLevel: 'building', roomCorrect: null, outcome: 'incorrect' },
    { destinationLevel: 'room', roomCorrect: true, outcome: 'incorrect' },
  ])('rejects unsupported or contradictory room outcomes (%j)', (overrides) => {
    const rows = roomFixture('room-invalid');
    Object.assign(rows[0], overrides);
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('room task requires room-level ground truth');
    expect(result.completeTrials).toBe(0);
  });

  it('records unverified rooms without counting them as complete observations', () => {
    const rows = roomFixture('room-unknown');
    rows[0] = { ...rows[0], outcome: 'unverified', destinationLevel: 'building', roomCorrect: null };
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(true);
    expect(result.completeTrials).toBe(0);
    expect(result.reviewableTasks).toEqual([]);
  });
});

describe('accessibility benchmark evidence', () => {
  function accessibilityFixture(id: string, mode: 'interface' | 'physical-route'): CampusSpatialBenchmarkRow[] {
    return fixture(id).map((row) => ({
      ...row, task: 'accessibility', accessibilityMode: mode,
      routeVerified: mode === 'physical-route' ? true : null,
    }));
  }

  it('requires the accessibility mode rather than inferring physical access from UI success', () => {
    const rows = accessibilityFixture('access-1', 'interface');
    delete rows[0].accessibilityMode;
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('accessibility requires an explicit');
    expect(result.completeTrials).toBe(0);
  });

  it.each(['correct', 'incorrect', 'unverified'] as const)(
    'rejects physical route claims in an interface observation (%s)',
    (outcome) => {
      const rows = accessibilityFixture('access-interface-only', 'interface');
      rows[0].outcome = outcome;
      for (const routeVerified of [true, false]) {
        rows[0].routeVerified = routeVerified;
        const result = validateCampusSpatialBenchmarkRows(rows);
        expect(result.valid).toBe(false);
        expect(result.issues.join(' ')).toContain('interface accessibility cannot claim physical route verification');
        expect(result.completeTrials).toBe(0);
        expect(result.reviewableTasks).toEqual([]);
      }
      rows[0].routeVerified = null;
      const interfaceOnly = validateCampusSpatialBenchmarkRows(rows);
      expect(interfaceOnly.valid).toBe(true);
      expect(interfaceOnly.completeTrials).toBe(outcome === 'unverified' ? 0 : 1);
    },
  );

  it.each([null, false])('rejects physical-route success with routeVerified=%s', (routeVerified) => {
    const rows = accessibilityFixture('access-1', 'physical-route');
    rows[0].routeVerified = routeVerified;
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.valid).toBe(false);
    expect(result.issues.join(' ')).toContain('physical accessibility requires route ground truth');
    expect(result.completeTrials).toBe(0);
  });

  it('rejects an unknown or contradictory physical-route failure but accepts a measured failure', () => {
    const rows = accessibilityFixture('access-1', 'physical-route');
    Object.assign(rows[0], { outcome: 'incorrect', destinationLevel: 'none', buildingCorrect: null });
    for (const routeVerified of [null, true]) {
      rows[0].routeVerified = routeVerified;
      expect(validateCampusSpatialBenchmarkRows(rows).valid).toBe(false);
    }
    rows[0].routeVerified = false;
    expect(validateCampusSpatialBenchmarkRows(rows).completeTrials).toBe(1);
    rows[0].outcome = 'unverified';
    rows[0].routeVerified = null;
    const unknown = validateCampusSpatialBenchmarkRows(rows);
    expect(unknown.valid).toBe(true);
    expect(unknown.completeTrials).toBe(0);
  });

  it('never pairs different accessibility modes within a trial', () => {
    const rows = accessibilityFixture('access-1', 'interface');
    rows[4].accessibilityMode = 'physical-route';
    rows[4].routeVerified = true;
    const result = validateCampusSpatialBenchmarkRows(rows);
    expect(result.issues.join(' ')).toContain('mismatched accessibilityMode');
    expect(result.completeTrials).toBe(0);
  });

  it('never pools interface and physical-route repetitions, even with identical scene IDs', () => {
    const rows = [
      ...accessibilityFixture('access-1', 'interface'),
      ...accessibilityFixture('access-2', 'interface'),
      ...accessibilityFixture('access-3', 'physical-route'),
    ];
    const mixed = validateCampusSpatialBenchmarkRows(rows);
    expect(mixed.valid).toBe(true);
    expect(mixed.completeTrials).toBe(3);
    expect(mixed.reviewableTasks).toEqual([]);
    for (const row of rows) {
      row.accessibilityMode = 'interface';
      row.routeVerified = null;
    }
    expect(validateCampusSpatialBenchmarkRows(rows).reviewableTasks).toEqual(['accessibility']);
  });
});
