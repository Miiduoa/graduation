import type { PublicCourseAssistantRead } from '@campus/shared/src/publicCourseAssistantClient';

/** One tappable destination. `external` opens the school's or operator's own site. */
export type GuideLink = { label: string; href: string; external?: boolean };

export type GuideCard = {
  id: string;
  title: string;
  /** One short line under the title: place, time or category. */
  meta?: string;
  lines?: string[];
  tags?: string[];
  link?: GuideLink;
};

export type GuideBlock =
  | { kind: 'text'; text: string }
  | {
      kind: 'cards';
      title?: string;
      cards: GuideCard[];
      note?: string;
      /** `rows`: one line per item (a bus, a time), for answers read as a list. */
      layout?: 'rows';
    }
  | { kind: 'links'; links: GuideLink[] }
  | { kind: 'choose-school' }
  | { kind: 'signin'; reason: string }
  | { kind: 'courses'; read: PublicCourseAssistantRead };

export type GuideAnswer = {
  blocks: GuideBlock[];
  /** Next questions the visitor can send with one tap. */
  followups: string[];
  /** The question could not be answered until a campus is chosen. */
  needsSchool?: boolean;
};

export type GuideTopic =
  | 'private'
  | 'schedule'
  | 'dining'
  | 'library'
  | 'bus'
  | 'place'
  | 'events'
  | 'announcements'
  | 'school'
  | 'help'
  | 'greeting';

export type GuideClass = {
  title: string;
  startTime: string;
  endTime: string;
  location?: string;
  teacher?: string;
  status: 'ongoing' | 'upcoming' | 'ended';
};

/** Device-local timetable of the selected day; `none` means nothing is saved here yet. */
export type GuideSchedule =
  { status: 'ready'; classes: GuideClass[] } | { status: 'none' } | { status: 'unavailable' };
