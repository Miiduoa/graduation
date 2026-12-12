'use client';

import { use, useState } from 'react';
import {
  healthEntryHost,
  resolveSchoolHealthDirectory,
  type SchoolHealthEntry,
} from '@campus/shared/src/schoolHealthServices';
import { SiteShell } from '@/components/SiteShell';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { Button } from '@/components/ui/Button';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useCampusBrowseContext, type CampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './campusHealth.module.css';

export default function CampusHealthPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const context = useCampusBrowseContext(searchParams);
  // Remount on school change so a selection or failure never carries over.
  const contentKey = [context.status, context.schoolId ?? ''].join('|');
  return <CampusHealthContent key={contentKey} {...context} />;
}

function CampusHealthContent({ schoolId, status, schoolSearch }: CampusBrowseContext) {
  const [selectedId, setSelectedId] = useState<SchoolHealthEntry['id'] | null>(null);
  const [failed, setFailed] = useState(false);

  if (status !== 'ready' || !schoolId) {
    return (
      <SiteShell title="校園健康">
        {status === 'loading' ? (
          <StatusView kind="loading" title="正在讀取所選校園…" />
        ) : status === 'error' ? (
          <StatusView
            kind="error"
            title="目前無法確認學校"
            details={[{ label: '狀態', value: '校園目錄讀取失敗' }]}
            onRetry={() => window.location.reload()}
            retryLabel="重新讀取"
            secondaryAction={{ label: '返回校園', href: '/life' }}
          />
        ) : (
          <SchoolQuickPicker label="選擇學校" />
        )}
      </SiteShell>
    );
  }

  const directory = resolveSchoolHealthDirectory(schoolId);
  if (directory.kind === 'unsupported') {
    return (
      <SiteShell title="校園健康">
        <div className={styles.page}>
          <StatusView
            kind="unavailable"
            title="學校健康服務尚未提供"
            details={[{ label: '狀態', value: '目前學校未提供健康服務入口' }]}
            action={{ label: '查看學校資訊', href: `/school-info${schoolSearch}` }}
          />
        </div>
      </SiteShell>
    );
  }

  const selected =
    directory.kind === 'single'
      ? directory.entry
      : (directory.entries.find((entry) => entry.id === selectedId) ?? null);
  const inDirectory = directory.kind === 'directory';

  const open = (entry: SchoolHealthEntry) => {
    setFailed(false);
    // A blocked pop-up returns null; nothing is claimed beyond handing the page to the browser.
    const opened = window.open(entry.url, '_blank');
    if (!opened) {
      setFailed(true);
      return;
    }
    try {
      opened.opener = null;
    } catch {
      // Cross-origin windows may refuse the assignment; the tab is already open.
    }
  };

  const back = () => {
    setFailed(false);
    setSelectedId(null);
  };

  if (selected && failed) {
    return (
      <SiteShell title="校園健康" schoolName={directory.schoolName}>
        <div className={styles.page}>
          <StatusView
            kind="error"
            title="校方網頁無法開啟"
            details={[{ label: '錯誤', value: '瀏覽器未開啟新分頁，請允許彈出視窗後再試一次' }]}
            onRetry={() => open(selected)}
            retryLabel="重試"
            secondaryAction={
              inDirectory ? { label: '返回健康服務', onClick: back } : { label: '返回校園', href: '/life' }
            }
          />
        </div>
      </SiteShell>
    );
  }

  if (selected) {
    const isCentre = selected.id === 'centre';
    return (
      <SiteShell title="校園健康" schoolName={directory.schoolName}>
        <div className={styles.page}>
          <SummaryCard
            title={selected.name}
            items={[
              { label: inDirectory ? '服務學校' : '學校', value: directory.schoolName },
              directory.kind === 'single'
                ? { label: '服務入口', value: directory.label }
                : { label: '開啟位置', value: healthEntryHost(selected.url) },
            ]}
          />
          <div className={styles.actions}>
            <Button
              variant="primary"
              size="action"
              fullWidth
              aria-describedby="campus-health-hint"
              onClick={() => open(selected)}
            >
              {inDirectory && isCentre ? '開啟中心網站' : '開啟校方服務'}
            </Button>
            <span id="campus-health-hint" className={styles.srOnly}>
              {selected.hint}
            </span>
            {inDirectory ? (
              <Button variant="default" size="action" fullWidth onClick={back}>
                {isCentre ? '返回健康服務' : '返回'}
              </Button>
            ) : null}
          </div>
        </div>
      </SiteShell>
    );
  }

  return (
    <SiteShell title="校園健康" schoolName={directory.schoolName}>
      <div className={styles.page}>
        <EntryGroup label="校園健康">
          {(directory.kind === 'directory' ? directory.entries : []).map((entry) => (
            <EntryRow
              key={entry.id}
              name={entry.name}
              srHint={entry.hint}
              onClick={() => {
                setFailed(false);
                setSelectedId(entry.id);
              }}
            />
          ))}
        </EntryGroup>
      </div>
    </SiteShell>
  );
}
