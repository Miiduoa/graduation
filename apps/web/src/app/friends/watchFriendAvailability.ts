import { doc, onSnapshot, type DocumentSnapshot } from 'firebase/firestore';
import {
  cleanCourse,
  meetupWindows,
  periodCount,
  periodProfileForSchool,
  personalTimetableTerms,
  WEEKDAY_LABELS,
  type MeetupWindow,
  type PersonalCourse,
} from '@campus/shared';
import { isReadAccessDeniedError } from '@campus/shared/src/signedInSocialReads';
import { planningReadiness } from '@/components/timetable/timetableMovement';
import { getAuth, getDb } from '@/lib/firebase';
import { loadAcademicRecords } from '@/lib/academicClient';
import { isOfficialAcademicSchool } from '@/lib/academicOfficialSchool';
import { readPersonalImports } from '@/lib/personalImports';
import { loadPersonalTimetable } from '@/lib/timetable/store';

export type Availability =
  | { status: 'loading' | 'private' | 'incomplete' | 'differentTerm' | 'failed' }
  | { status: 'ready'; windows: MeetupWindow[] };

async function ownSchedule(uid: string, schoolId: string) {
  const owner = `school:${uid}`;
  const mine = await loadPersonalTimetable(uid, schoolId, owner);
  if (mine.schoolId !== schoolId) throw new Error('scope');
  const rows = readPersonalImports({ owner, schoolId });
  const term = personalTimetableTerms(rows, schoolId)[0];
  const courses =
    !term || term.key === `${mine.meta.year}|${mine.meta.semester}` ? [...mine.courses] : [];
  for (const row of rows) {
    if (
      row.schoolId !== schoolId ||
      row.kind !== 'timetable' ||
      `${row.academicYear}|${row.semester}` !== term?.key
    )
      continue;
    courses.push(
      cleanCourse({
        id: row.id,
        day: row.startPeriod && row.endPeriod ? row.dayOfWeek : 0,
        start: row.startPeriod,
        end: row.endPeriod,
      }),
    );
  }

  // Include the same course feed used by the timetable when the school supports it.
  if (isOfficialAcademicSchool(schoolId)) {
    const snapshot = await loadAcademicRecords('courses', uid, schoolId).catch((error) => {
      if (error?.reason === 'unconfigured' || error?.reason === 'reconnect') return null;
      throw error;
    });
    if (snapshot) {
      if (snapshot.schoolId !== schoolId || snapshot.ownerUid !== uid) throw new Error('scope');
      for (const course of snapshot.records.courses) {
        courses.push(
          cleanCourse({
            id: course.id,
            day: course.periods.length ? course.dayOfWeek : 0,
            start: course.periods[0],
            end: course.periods.at(-1),
          }),
        );
      }
    }
  }
  return {
    courses,
    year: term?.academicYear || mine.meta.year,
    semester: term?.semester || mine.meta.semester,
  };
}

// Unlike a one-off cached get, a live read lets us remove windows on revocation.
// Never fall back to a legacy document after denial, a private record or a cache miss.
export function watchFriendAvailability(
  uid: string,
  schoolId: string,
  peer: string,
  emit: (state: Availability) => void,
) {
  try {
    return subscribe(uid, schoolId, peer, emit);
  } catch {
    emit({ status: 'failed' });
    return () => {};
  }
}

function subscribe(
  uid: string,
  schoolId: string,
  peer: string,
  emit: (state: Availability) => void,
) {
  const profile = periodProfileForSchool(schoolId);
  if (
    !profile ||
    !peer ||
    peer === uid ||
    peer.includes('/') ||
    getAuth()?.currentUser?.uid !== uid
  ) {
    emit({ status: 'failed' });
    return () => {};
  }
  const db = getDb();
  const max = periodCount(profile);
  let active = true;
  let generation = 0;
  let awaitingServer: ReturnType<typeof setTimeout> | undefined;
  const waitForServer = () => {
    clearTimeout(awaitingServer);
    emit({ status: 'loading' });
    awaitingServer = setTimeout(() => {
      if (active) emit({ status: 'failed' });
    }, 10000);
  };
  let stopLegacy: (() => void) | undefined;
  const clear = () => {
    clearTimeout(awaitingServer);
    ++generation;
    stopLegacy?.();
    stopLegacy = undefined;
  };
  const fail = (error: unknown) => {
    clear();
    if (active) emit({ status: isReadAccessDeniedError(error) ? 'private' : 'failed' });
  };

  const compare = (snap: DocumentSnapshot) => {
    const run = ++generation;
    clearTimeout(awaitingServer);
    if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
      waitForServer();
      return;
    }
    if (getAuth()?.currentUser?.uid !== uid) {
      emit({ status: 'private' });
      return;
    }
    const data = snap.data();
    if (data?.schoolId !== schoolId || data.shareWithFriends !== true) {
      emit({ status: 'private' });
      return;
    }
    if (
      !Array.isArray(data.courses) ||
      data.courses.length > 80 ||
      data.courses.some((row) => !row || typeof row !== 'object')
    ) {
      emit({ status: 'incomplete' });
      return;
    }
    // Keep only the weekly time coordinates, never a friend's titles or rooms.
    const busy: PersonalCourse[] = data.courses.map(({ day, start, end }, i) => ({
      ...cleanCourse({ id: String(i) }),
      day,
      start,
      end,
    }));
    if (!planningReadiness(busy, max, WEEKDAY_LABELS.length).ready) {
      emit({ status: 'incomplete' });
      return;
    }
    const { year, semester } = data.meta ?? {};
    emit({ status: 'loading' });
    void ownSchedule(uid, schoolId)
      .then((mine) => {
        if (!active || generation !== run) return;
        if (getAuth()?.currentUser?.uid !== uid) return emit({ status: 'private' });
        if (
          (year && mine.year && year !== mine.year) ||
          (semester && mine.semester && semester !== mine.semester)
        ) {
          emit({ status: 'differentTerm' });
        } else if (!planningReadiness(mine.courses, max, WEEKDAY_LABELS.length).ready) {
          emit({ status: 'incomplete' });
        } else {
          emit({ status: 'ready', windows: meetupWindows(mine.courses, busy, profile) });
        }
      })
      .catch(() => {
        if (active && generation === run) emit({ status: 'failed' });
      });
  };

  const stop = onSnapshot(
    doc(db, 'users', peer, 'schools', schoolId, 'personalTimetable', 'current'),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!active) return;
      clear();
      if (snapshot.exists() || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        compare(snapshot);
        return;
      }
      waitForServer();
      const legacy = onSnapshot(
        doc(db, 'users', peer, 'personalTimetable', 'current'),
        { includeMetadataChanges: true },
        (previous) => {
          if (active && stopLegacy === legacy) compare(previous);
        },
        (error) => {
          if (active && stopLegacy === legacy) fail(error);
        },
      );
      stopLegacy = legacy;
    },
    fail,
  );
  waitForServer();
  return () => {
    active = false;
    clear();
    stop();
  };
}
