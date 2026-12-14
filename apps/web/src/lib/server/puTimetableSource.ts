import 'server-only';
import * as puScraper from '../../../../../backend/functions/puScraper.js';
import { createPuCampusGateway, PuCampusError } from './puCampusClient';
import { createPuRelayFetch } from './puEdgeRelay';
import { installCampusRelayFetch, readCampusHttpSetter } from './puCampusRelayInstall';
import type { PuTimetableSource } from './puTimetableHandler';

installCampusRelayFetch(readCampusHttpSetter(puScraper), createPuRelayFetch());

export const puTimetableSource: PuTimetableSource = {
  async connect(studentId, password, signal) {
    const gateway = createPuCampusGateway();
    const deadline = Date.now() + 35_000;
    const attempt = (account: string) => gateway.loginStudentTimetable(account, password, {
      expectedStudentId: studentId, timeoutMs: Math.max(1, deadline - Date.now()),
      hopTimeoutMs: 12_000, signal,
    });
    try {
      return await attempt(studentId);
    } catch (error) {
      // Two documented spellings of the same verified student, only on an
      // explicit credentials rejection. Network errors never repost a password.
      if (!(error instanceof PuCampusError) || error.kind !== 'credentials' ||
          signal?.aborted || Date.now() >= deadline) throw error;
      return attempt(`s${studentId}`);
    }
  },
  read(cookies, studentId, signal) {
    return puScraper.puFetchTimetable(cookies, { expectedStudentId: studentId, signal });
  },
};
