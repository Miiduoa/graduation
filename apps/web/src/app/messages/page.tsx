'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { findSchoolById } from '@campus/shared/src/schools';
import { MessagingShell, PrivateNotifications } from '@/components/messaging/Messaging';
import {
  resolveBrowseQuerySchoolId,
  useOptionalSelectedSchool,
} from '@/components/SelectedSchoolProvider';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigation';
import { notificationInboxPath, notificationInboxView } from '@/lib/notificationInboxNavigation';
import styles from '@/components/messaging/messaging.module.css';

export default function MessagesPage() {
  const params = useSearchParams();
  const school = useOptionalSelectedSchool();
  const view = notificationInboxView(params?.get('view'));
  const path = notificationInboxPath(view);
  const requestedSchool = resolveBrowseQuerySchoolId(
    school?.schools ?? [],
    {
      campus: params?.get('campus'),
      schoolId: params?.get('schoolId'),
      school: params?.get('school'),
    },
    school?.selectedSchoolId ?? null,
  );
  return (
    <MessagingShell title="通知" section="notifications" returnUrl={path}>
      {(session) => {
        const memberSchool = toPublicSchoolId(session.schoolId);
        if (memberSchool && requestedSchool && memberSchool !== toPublicSchoolId(requestedSchool)) {
          const ownInbox = campusServiceHref(
            path,
            buildCampusNavigationSearch(null, { id: memberSchool }, true),
          );
          return (
            <section className={styles.notice}>
              <h2>通知屬於其他學校</h2>
              <p>請切換到對應學校後再開啟。</p>
              <Link className={styles.button} href={ownInbox}>
                查看{findSchoolById(memberSchool)?.name || '所屬校園'}的通知
              </Link>
            </section>
          );
        }
        return <PrivateNotifications session={session} />;
      }}
    </MessagingShell>
  );
}
