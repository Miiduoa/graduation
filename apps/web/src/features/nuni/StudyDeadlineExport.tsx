'use client';

import {
  studyDeadlineConflictText,
  type StudyDeadlineSource,
} from '@campus/shared/src/studyDeadlineConflicts';

import { useState } from 'react';
import {
  studyCalendarNotice,
  studyCalendarPartial,
} from '@campus/shared/src/studyAgendaCalendar';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { buildClassroomCalendar, classroomCalendarCandidates } from './classroomDeadlineCalendar';
import type { ClassroomTask } from './unifiedCoursework';
import styles from './StudyDeadlineExport.module.css';

export function downloadStudyCalendar(content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = 'nuni-study-deadlines.ics';
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    // Give the browser time to start the user-requested download before releasing the blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export function StudyDeadlineExport({
  tasks,
  partial,
  retry,
  conflictSources,
}: {
  tasks: readonly ClassroomTask[];
  partial: boolean;
  retry(): void;
  conflictSources?: readonly StudyDeadlineSource[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const candidates = classroomCalendarCandidates(tasks);
  const candidateSnapshot = JSON.stringify(candidates);
  const [observedCandidates, setObservedCandidates] = useState(candidateSnapshot);
  if (observedCandidates !== candidateSnapshot) {
    setObservedCandidates(candidateSnapshot);
    setPreview(null);
    setSelected(selected.filter(key => candidates.some(candidate => candidate.selectionKey === key)));
  }
  const chosen = candidates.filter((task) => selected.includes(task.selectionKey));
  const chosenSnapshot = JSON.stringify(chosen);
  return (
    <section className={styles.panel} aria-label="未繳期限 ICS">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        匯出未繳期限 ICS
      </button>
      {expanded && (
        <>
          <p>
            從目前課程範圍勾選作業或測驗，再預覽匯出。時間皆為台灣時間，已繳、繳交狀態待確認、停止收件或缺少明確期限的項目已略過。
          </p>
          <p>{studyCalendarNotice}</p>
          {partial && <p role="status">{studyCalendarPartial}</p>}
          {!candidates.length && (
            <p>目前沒有可匯出的未繳期限。請更新待辦，或進入課程確認老師是否設定時間。</p>
          )}
          {candidates.map((task) => (
            <label key={task.selectionKey} className={styles.choice}>
              <input
                type="checkbox"
                checked={selected.includes(task.selectionKey)}
                disabled={busy}
                onChange={(event) => {
                  const key = task.selectionKey;
                  setSelected(
                    event.target.checked
                      ? [...selected, key]
                      : selected.filter((item) => item !== key),
                  );
                  setPreview(null);
                  setMessage('');
                }}
              />
              <span>
                {task.sourceLabel} · {task.courseTitle} · {task.kind === 'assignment' ? '作業' : '測驗'} · {task.title}
                <br />
                {formatTaipeiDateTime(task.dueAt!, { seconds: false })}
              </span>
            </label>
          ))}
          <button type="button" disabled={busy} onClick={retry}>
            更新待辦資料
          </button>
          <button
            type="button"
            disabled={!chosen.length || busy}
            onClick={() => {
              setPreview(chosenSnapshot);
              setMessage('');
            }}
          >
            預覽已選 {chosen.length} 項
          </button>
          {preview === chosenSnapshot && chosen.length > 0 && (
            <div aria-label="期限匯出預覽">
              <p>{studyCalendarNotice}</p>
              <p>將匯出 {chosen.length} 項參考期限（台灣時間）：</p>
              {chosen.map((task) => (
                <p key={task.selectionKey}>
                  {task.sourceLabel} · {task.courseTitle} · {task.title} ·{' '}
                  {formatTaipeiDateTime(task.dueAt!, { seconds: false })}
                  {' · '}
                  {studyDeadlineConflictText(task, conflictSources)}
                </p>
              ))}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (busy) return;
                  setBusy(true);
                  setMessage('');
                  try {
                    downloadStudyCalendar(buildClassroomCalendar(tasks, selected));
                    setMessage('已交給瀏覽器下載；請在下載項目中確認 ICS，再匯入行事曆。');
                  } catch {
                    setMessage('下載未能開始，已保留勾選項目，請再按一次下載 ICS。');
                  } finally {
                    window.setTimeout(() => setBusy(false), 1_000);
                  }
                }}
              >
                {busy ? '正在下載…' : '下載 ICS'}
              </button>
            </div>
          )}
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}
