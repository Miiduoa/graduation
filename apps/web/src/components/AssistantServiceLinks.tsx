import { useCampusLmsMode } from './SchoolLmsReadonlyProvider';
import { campusLmsServicePath, TRONCLASS_WORKSPACE_SERVICE } from '@/lib/campusServices';
import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import {
  assistantServiceHref,
  ASSISTANT_SERVICE_CATEGORY_LABELS,
  getAssistantService,
  type AssistantServiceId,
} from '@campus/shared/src/assistantServices';
import { useAuth } from './AuthGuard';
import { AssignmentWatchEditor } from '@/app/settings/AssignmentWatchEditor';
import { LectureWatchEditor } from '@/app/settings/LectureWatchEditor';
import { AnnouncementTopicEditor } from '@/app/settings/AnnouncementTopicEditor';
import { assistantCourseworkSourcePath } from '@/lib/assistantCoursework';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { courseWorkOpenLabel } from '@/lib/courseWorkLanding';
import type { LocalAssistantResult } from '@/lib/assistantLocalActions';
import styles from './AssistantServiceLinks.module.css';

export function AssistantServiceLinks({
  serviceIds,
  schoolId,
  audience = 'school',
}: {
  serviceIds: readonly AssistantServiceId[];
  schoolId: string;
  audience?: 'school' | 'platform';
}) {
  const scope = new URLSearchParams({ schoolId }).toString();
  const mode = useCampusLmsMode(scope);
  let hasWorkspace = false;
  const services = [...new Set(serviceIds)].flatMap((id) => {
    const service = getAssistantService(id);
    const href = assistantServiceHref(id, schoolId, audience);
    if (!service || !href) return [];
    if (campusLmsServicePath(service.href, mode) === '/tronclass') {
      if (hasWorkspace) return [];
      hasWorkspace = true;
      return [{ ...service, label: TRONCLASS_WORKSPACE_SERVICE.name, href: campusServiceHref(TRONCLASS_WORKSPACE_SERVICE.href, scope) }];
    }
    return [{ ...service, href }];
  });
  if (!services.length) return null;
  const links = (items: typeof services) => (
    <nav className={styles.grid} aria-label="接續服務">
      {items.map((service) => (
        <AssistantReplyLink
          className={styles.link}
          href={service.href}
          key={service.id}
          aria-label={`開啟${service.label}`}
        >
          {service.label}
          <span aria-hidden="true">›</span>
        </AssistantReplyLink>
      ))}
    </nav>
  );
  return services.length > 6 ? (
    <details className={styles.catalog} open>
      <summary>服務總覽</summary>
      {Object.entries(ASSISTANT_SERVICE_CATEGORY_LABELS).map(([id, label], index) => {
        const group = services.filter((service) => service.category === id);
        return group.length ? (
          <details className={styles.category} key={id} open={index === 0}>
            <summary>{label}</summary>
            {links(group)}
          </details>
        ) : null;
      })}
    </details>
  ) : links(services);
}

function SchoolTopicDraft({ schoolId, topic }: { schoolId: string; topic: string }) {
  const { user, loading } = useAuth();
  if (loading || !user) return null;
  return <AnnouncementTopicEditor key={JSON.stringify([user.uid, schoolId, topic])}
    uid={user.uid} schoolId={schoolId} initialTopic={topic} />;
}

export function LocalAssistantLinks({ result, schoolId, audience = 'school' }: {
  result: LocalAssistantResult;
  schoolId: string;
  audience?: 'school' | 'platform';
}) {
  const calendarEvents = result.calendarEvents ?? [];
  const candidates = audience === 'platform' && result.kind === 'personal'
    ? result.courseworkSources === undefined ? (result.sourceCoursework ? [result.sourceCoursework] : [])
      : Array.isArray(result.courseworkSources) && result.courseworkSources.length <= 12 ? result.courseworkSources : []
    : [];
  const seen = new Set<string>();
  const tasks = candidates.slice(0, 12).flatMap(task => {
    const href = assistantCourseworkSourcePath(task);
    if (!href || seen.has(href)) return [];
    if (task.source === 'tronclass' && !isProvidenceSchoolId(schoolId)) return [];
    seen.add(href);
    return [{ task, href: task.source === 'tronclass' ? href
      : campusServiceHref(href, new URLSearchParams({ schoolId }).toString()) }];
  });
  return <>
    {audience === 'school' && result.kind === 'services' && result.serviceIds.length === 1 && (
      <>
        {(result.lectureWatch || result.lectureWatchEdit || result.serviceIds[0] === 'watch-rules') && (
          <LectureWatchEditor schoolId={schoolId} suggestion={result.lectureWatch} edit={result.lectureWatchEdit} />
        )}
        {(result.assignmentWatchRequested || result.serviceIds[0] === 'assignment-due-watch' || result.serviceIds[0] === 'watch-rules') &&
          <AssignmentWatchEditor schoolId={schoolId} />}
      </>
    )}
    {audience === 'school' && result.announcementTopic && (
      <SchoolTopicDraft schoolId={schoolId} topic={result.announcementTopic} />
    )}
    {tasks.map(({ task, href }) => <AssistantReplyLink key={href} className={styles.link} prefetch={false} href={href}>
      {task.source === 'tronclass' ? '查看作業' : courseWorkOpenLabel(href)} · {task.title}
    </AssistantReplyLink>)}
    {calendarEvents.length > 0 && (
      <nav className={styles.grid} aria-label="重疊的個人行程">
        {calendarEvents.map(event => (
          <AssistantReplyLink key={event.id} className={styles.link} prefetch={false}
            href={'/calendar?' + new URLSearchParams({ schoolId, eventId: event.id })}>
            查看行程「{event.title}」
          </AssistantReplyLink>
        ))}
      </nav>
    )}
    <AssistantServiceLinks serviceIds={result.serviceIds} schoolId={schoolId} audience={audience} />
  </>;
}
