'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { CampusIcon } from '@/components/CampusIcon';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { Input } from '@/components/ui/Input';
import { StatusView } from '@/components/ui/StatusView';
import { loadTeachingCourses, type TeachingCourse } from '@/lib/teacherDesk';
import local from '@/app/teacher/teacherDesk.module.css';

const ROLE_LABEL: Record<string, string> = {
  owner: '課程負責老師',
  admin: '課程負責老師',
  instructor: '任課教師',
  moderator: '共同授課教師',
};

type State =
  | { status: 'loading' }
  | { status: 'ready'; courses: TeachingCourse[] }
  | { status: 'error'; denied: boolean };

/**
 * 授課課程 (R001D): choose one taught course, then open `hrefFor(course)`.
 * With `autoOpenSingle`, a single taught course opens directly.
 */
export function TeachingCourseChooser({
  title,
  hrefFor,
  autoOpenSingle = false,
  returnPath,
}: {
  title: string;
  hrefFor: (course: TeachingCourse) => string;
  autoOpenSingle?: boolean;
  returnPath: string;
}) {
  const { user, loading: authLoading } = useAuth();
  const school = useSelectedSchool();
  const schoolId = school.selectedSchoolId;

  if (authLoading) {
    return (
      <SiteShell title={title}>
        <p role="status">正在確認登入狀態…</p>
      </SiteShell>
    );
  }
  if (
    school.loading ||
    school.catalogStatus === 'loading' ||
    school.catalogStatus === 'error' ||
    !schoolId
  ) {
    return (
      <SiteShell title={title}>
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }
  if (!user) {
    return (
      <SiteShell title={title}>
        <SchoolAccountRequired
          returnUrl={`${returnPath}${returnPath.includes('?') ? '&' : '?'}schoolId=${encodeURIComponent(schoolId)}`}
        />
      </SiteShell>
    );
  }
  return (
    <ChooserContent
      key={`${user.uid}:${schoolId}`}
      uid={user.uid}
      schoolId={schoolId}
      title={title}
      hrefFor={hrefFor}
      autoOpenSingle={autoOpenSingle}
    />
  );
}

function ChooserContent({
  uid,
  schoolId,
  title,
  hrefFor,
  autoOpenSingle,
}: {
  uid: string;
  schoolId: string;
  title: string;
  hrefFor: (course: TeachingCourse) => string;
  autoOpenSingle: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [query, setQuery] = useState('');
  const mounted = useRef(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const run = ++generation.current;
    setState({ status: 'loading' });
    try {
      const courses = await loadTeachingCourses(uid, schoolId);
      if (mounted.current && run === generation.current) setState({ status: 'ready', courses });
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (mounted.current && run === generation.current)
        setState({
          status: 'error',
          denied: typeof code === 'string' && code.includes('permission-denied'),
        });
    }
  }, [uid, schoolId]);

  useLayoutEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(load);
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  const single =
    autoOpenSingle && state.status === 'ready' && state.courses.length === 1
      ? hrefFor(state.courses[0])
      : null;
  useEffect(() => {
    if (single) router.replace(single);
  }, [single, router]);

  let body;
  if (state.status === 'loading' || single) {
    body = <StatusView kind="loading" title="正在讀取授課課程…" />;
  } else if (state.status === 'error') {
    body = state.denied ? (
      <StatusView
        kind="error"
        title="授課權限已變更"
        details={[{ label: '存取狀態', value: '此帳號目前無法管理這門課。', tone: 'danger' }]}
        onRetry={() => void load()}
        retryLabel="重新確認權限"
        secondaryAction={{ label: '返回工作台', href: '/teacher' }}
      />
    ) : (
      <StatusView
        kind="error"
        title="無法讀取授課課程"
        onRetry={() => void load()}
        retryLabel="重新讀取"
      />
    );
  } else if (state.courses.length === 0) {
    body = (
      <StatusView
        kind="empty"
        title="尚未取得授課課程"
        details={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]}
        action={{ label: '返回工作台', href: '/teacher' }}
      />
    );
  } else {
    const needle = query.trim().toLowerCase();
    const shown = needle
      ? state.courses.filter((course) => course.name.toLowerCase().includes(needle))
      : state.courses;
    body = (
      <div className={local.chooser}>
        <div className={local.search}>
          <Input
            type="search"
            inputSize="xl"
            label="搜尋課程"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {needle ? (
          <p className={local.stateLine} role="status">
            找到 {shown.length} 門課程
          </p>
        ) : null}
        {shown.length === 0 ? (
          <StatusView
            kind="empty"
            title="目前沒有符合條件的資料。"
            action={{ label: '清除篩選', onClick: () => setQuery('') }}
          />
        ) : (
          <EntryGroup label={title}>
            {shown.map((course) => (
              <EntryRow
                key={course.id}
                name={course.name}
                icon={<CampusIcon name="course" />}
                href={hrefFor(course)}
                srHint={ROLE_LABEL[course.role]}
              />
            ))}
          </EntryGroup>
        )}
      </div>
    );
  }
  return <SiteShell title={title}>{body}</SiteShell>;
}
