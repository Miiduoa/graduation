'use client';

import { useEffect, useState } from 'react';
import type { NuniWorkspace } from '@campus/shared/src/nuni';
import { Button } from '@/components/ui/Button';
import type { CourseNotesScope } from '@/lib/courseNotes';
import { CourseNotes } from './CourseNotes';

type Props = {
  scope: CourseNotesScope;
  read: () => Promise<NuniWorkspace>;
  onBack: () => void;
};

export function PlatformCourseNotes({ scope, read, onBack }: Props) {
  const [workspace, setWorkspace] = useState<NuniWorkspace | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let latest = 0;
    async function verify() {
      const request = ++latest;
      try {
        const result = await read();
        if (active && request === latest) {
          const matches = result.id === scope.courseId;
          setWorkspace(matches ? result : null);
          setFailed(!matches);
        }
      } catch {
        if (active && request === latest) {
          setWorkspace(null);
          setFailed(true);
        }
      }
    }
    void verify();
    window.addEventListener('focus', verify);
    window.addEventListener('pageshow', verify);
    return () => {
      active = false;
      window.removeEventListener('focus', verify);
      window.removeEventListener('pageshow', verify);
    };
  }, [attempt, read, scope.courseId]);
  if (workspace) return <CourseNotes scope={scope} courseName={workspace.title} onBack={onBack} />;
  if (failed)
    return (
      <>
        <p role="alert">無法確認這門課的存取權限。</p>
        <Button
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          重新確認
        </Button>
        <Button onClick={onBack}>返回課程</Button>
      </>
    );
  return <p role="status">正在確認課程權限…</p>;
}
