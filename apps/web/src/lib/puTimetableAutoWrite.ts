'use client';

import { createPersonalImportId } from '@campus/shared';
import type { PersonalImportRecord, PersonalImportRow } from '@campus/shared/src/imports/types';
import {
  personalImportsStorageKey,
  readPersonalImports,
  savePersonalImportBatch,
  type PersonalImportScope,
} from './personalImports';

const SCHOOL_ROW = /^auto-pu-ecampus-[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{32}$/;
const SOURCE_NAME = 'E 校園';

type MeetingFields = Pick<PersonalImportRow,
  'academicYear' | 'semester' | 'courseCode' | 'title' | 'dayOfWeek' | 'startPeriod' | 'endPeriod' | 'startTime' | 'endTime'>;

const normalized = (value?: string) => (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function puEcampusWrittenStorageKey(scope: PersonalImportScope) {
  return `${personalImportsStorageKey(scope)}:pu-ecampus-written`;
}

/** One class meeting, independent of room, teacher or any other field the user may edit. */
export function personalMeetingKey(row: MeetingFields): string {
  return JSON.stringify([
    normalized(row.academicYear), normalized(row.semester),
    normalized(row.courseCode) || normalized(row.title),
    row.dayOfWeek ?? null, row.startPeriod ?? null, row.endPeriod ?? null,
    normalized(row.startTime), normalized(row.endTime),
  ]);
}

function courseKey(row: MeetingFields): string {
  return JSON.stringify([normalized(row.academicYear), normalized(row.semester),
    normalized(row.courseCode) || normalized(row.title)]);
}

function writtenRevision(scope: PersonalImportScope): string | null {
  try {
    const raw = localStorage.getItem(puEcampusWrittenStorageKey(scope));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && 'version' in value && value.version === 1 &&
      'revision' in value && typeof value.revision === 'string' && REVISION.test(value.revision)
      ? value.revision : null;
  } catch {
    return null;
  }
}

function rememberRevision(scope: PersonalImportScope, revision: string) {
  try {
    localStorage.setItem(puEcampusWrittenStorageKey(scope), JSON.stringify({ version: 1, revision }));
  } catch {
    // Without the marker the meeting keys still prevent duplicates on the next attempt.
  }
}

/** A plain, editable personal row. It carries no school-owned id, grant or link. */
function toPersonalRow(record: PersonalImportRecord, index: number): PersonalImportRow {
  return {
    id: createPersonalImportId(),
    kind: 'timetable',
    title: record.title,
    schoolId: record.schoolId,
    academicYear: record.academicYear,
    semester: record.semester,
    ...(record.courseCode ? { courseCode: record.courseCode } : {}),
    ...(typeof record.credits === 'number' ? { credits: record.credits } : {}),
    ...(typeof record.dayOfWeek === 'number' ? { dayOfWeek: record.dayOfWeek } : {}),
    ...(typeof record.startPeriod === 'number' ? { startPeriod: record.startPeriod } : {}),
    ...(typeof record.endPeriod === 'number' ? { endPeriod: record.endPeriod } : {}),
    ...(record.startTime ? { startTime: record.startTime } : {}),
    ...(record.endTime ? { endTime: record.endTime } : {}),
    ...(record.location ? { location: record.location } : {}),
    source: { type: 'file', name: SOURCE_NAME, line: index + 1, rawText: '' },
  };
}

/**
 * Adds the school timetable to the user's own timetable without a confirm step.
 *
 * Existing rows are never changed or removed. A meeting already present, even
 * one the user edited later, is kept as it is. Each school revision is written
 * at most once per scope: if the user deletes a written course, the same
 * revision will not add it back, while a new school revision (a new login or
 * connection) may add it again.
 *
 * `added` and `kept` count courses. Any failure returns null so the next
 * revision or a manual update can try again; it never throws.
 */
export async function writeSchoolTimetableToPersonal(
  scope: PersonalImportScope,
  records: readonly PersonalImportRecord[],
  options: { revision: string; signal?: AbortSignal },
): Promise<{ added: number; kept: number } | null> {
  const { revision, signal } = options;
  if (scope.owner === 'guest' || scope.schoolId !== 'pu' || !REVISION.test(revision) || signal?.aborted) return null;
  try {
    if (writtenRevision(scope) === revision) return null;
    const existing = new Set(
      readPersonalImports(scope)
        .filter((row) => row.kind === 'timetable' && row.schoolId === scope.schoolId)
        .map(personalMeetingKey),
    );
    const rows: PersonalImportRow[] = [];
    const added = new Set<string>();
    const kept = new Set<string>();
    records.forEach((record, index) => {
      // Rows without a confirmed term cannot be placed in a semester; they stay school-only.
      if (!SCHOOL_ROW.test(record.id) || record.kind !== 'timetable' || record.schoolId !== scope.schoolId ||
        !record.academicYear || !record.semester) return;
      const row = toPersonalRow(record, index);
      const key = personalMeetingKey(row);
      if (existing.has(key)) {
        kept.add(courseKey(row));
        return;
      }
      existing.add(key);
      added.add(courseKey(row));
      rows.push(row);
    });
    // The import itself runs under the shared Web Lock, so other tabs cannot interleave.
    if (rows.length) await savePersonalImportBatch(scope, rows, () => !signal?.aborted, { signal });
    rememberRevision(scope, revision);
    for (const key of added) kept.delete(key);
    return { added: added.size, kept: kept.size };
  } catch {
    return null;
  }
}
