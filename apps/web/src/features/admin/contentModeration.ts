import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import type { CourseVerificationItem, CourseVerificationStatus } from '@campus/shared/src/courseVerification';
import type { OversightKind, OversightState } from '@/lib/server/platformOversight';

export type ModerationItem = {
  id: string;
  kind: OversightKind;
  schoolId: string;
  schoolName: string;
  title: string;
  state: OversightState;
  version: number;
  updatedAt: string | null;
  source?: string;
};

export type DataSourceRow = {
  id: string;
  kind: string;
  label: string;
  url: string;
  enabled: boolean;
};

export type DataSourceBundle = {
  schoolId: string;
  schoolName: string;
  version: number;
  rows: DataSourceRow[];
};

export type AnnouncementItem = {
  id: string;
  schoolId: string;
  title: string;
  body: string;
  source: string | null;
  pinned: boolean;
  visible: boolean;
  publishedAt: string | null;
};

const STATES: OversightState[] = ['pending', 'approved', 'rejected', 'hidden'];
const KINDS: OversightKind[] = ['lost-found', 'clubs', 'events'];
const COURSE_STATUSES: CourseVerificationStatus[] = [
  'unverified',
  'verified_teacher',
  'verified_org',
  'rejected',
];

function invalid(): never {
  throw new NuniError(502, 'INVALID_RESPONSE');
}

export function itemKey(item: Pick<ModerationItem, 'schoolId' | 'id' | 'source'>): string {
  return [item.schoolId, item.source ?? '', item.id].join('::');
}

export function parseItemKey(value: string | null): {
  schoolId: string;
  source: string;
  id: string;
} | null {
  if (!value) return null;
  const [schoolId, source, id] = value.split('::');
  if (!schoolId || !id) return null;
  return { schoolId, source: source ?? '', id };
}

export function parseModerationItems(value: unknown): ModerationItem[] {
  const row = nuniRecord(value);
  if (!Array.isArray(row.items) || row.items.length > 200) invalid();
  return row.items.map((raw) => {
    const item = nuniRecord(raw);
    if (
      typeof item.id !== 'string' ||
      !KINDS.includes(item.kind as OversightKind) ||
      typeof item.schoolId !== 'string' ||
      typeof item.schoolName !== 'string' ||
      typeof item.title !== 'string' ||
      !STATES.includes(item.state as OversightState) ||
      !Number.isSafeInteger(item.version) ||
      (item.version as number) < 1
    ) {
      invalid();
    }
    return {
      id: item.id,
      kind: item.kind as OversightKind,
      schoolId: item.schoolId,
      schoolName: item.schoolName,
      title: item.title,
      state: item.state as OversightState,
      version: item.version as number,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : null,
      source: typeof item.source === 'string' ? item.source : undefined,
    };
  });
}

export function parseDataSources(value: unknown): DataSourceBundle {
  const row = nuniRecord(value);
  if (
    typeof row.schoolId !== 'string' ||
    typeof row.schoolName !== 'string' ||
    !Number.isSafeInteger(row.version) ||
    !Array.isArray(row.rows) ||
    row.rows.length > 40
  ) {
    invalid();
  }
  return {
    schoolId: row.schoolId,
    schoolName: row.schoolName,
    version: row.version as number,
    rows: row.rows.map((raw) => {
      const item = nuniRecord(raw);
      if (
        typeof item.id !== 'string' ||
        typeof item.kind !== 'string' ||
        typeof item.label !== 'string' ||
        typeof item.url !== 'string' ||
        typeof item.enabled !== 'boolean'
      ) {
        invalid();
      }
      return {
        id: item.id,
        kind: item.kind,
        label: item.label,
        url: item.url,
        enabled: item.enabled,
      };
    }),
  };
}

export function parseAnnouncements(value: unknown): AnnouncementItem[] {
  const row = nuniRecord(value);
  if (!Array.isArray(row.items) || row.items.length > 80) invalid();
  return row.items.map((raw) => {
    const item = nuniRecord(raw);
    if (typeof item.id !== 'string' || typeof item.schoolId !== 'string' || typeof item.title !== 'string') {
      invalid();
    }
    return {
      id: item.id,
      schoolId: item.schoolId,
      title: item.title,
      body: typeof item.body === 'string' ? item.body : '',
      source: typeof item.source === 'string' ? item.source : null,
      pinned: item.pinned === true,
      visible: item.visible !== false,
      publishedAt: typeof item.publishedAt === 'string' ? item.publishedAt : null,
    };
  });
}

export function parseCourseVerifications(value: unknown): CourseVerificationItem[] {
  const row = nuniRecord(value);
  if (!Array.isArray(row.courses) || row.courses.length > 200) invalid();
  return row.courses.map((raw) => {
    const item = nuniRecord(raw);
    const verification = nuniRecord(item.verification);
    if (
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      !COURSE_STATUSES.includes(verification.status as CourseVerificationStatus)
    ) {
      invalid();
    }
    return {
      id: item.id,
      name: item.name,
      description: typeof item.description === 'string' ? item.description : null,
      createdBy: typeof item.createdBy === 'string' ? item.createdBy : null,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : null,
      memberCount: Number.isSafeInteger(item.memberCount) ? (item.memberCount as number) : null,
      verification: {
        status: verification.status as CourseVerificationStatus,
        decidedBy: typeof verification.decidedBy === 'string' ? verification.decidedBy : null,
        decidedAt: typeof verification.decidedAt === 'string' ? verification.decidedAt : null,
        note: typeof verification.note === 'string' ? verification.note : null,
        rejectionReason:
          typeof verification.rejectionReason === 'string' ? verification.rejectionReason : null,
      },
    };
  });
}

export const stateLabels: Record<OversightState, string> = {
  pending: '待審核',
  approved: '已核准',
  rejected: '已拒絕',
  hidden: '已隱藏',
};
