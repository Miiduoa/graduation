'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusView } from '@/components/ui/StatusView';
import { Select } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import { ADMIN_ANNOUNCEMENTS_HREF } from '@/lib/adminNav';
import { parseSchools } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import { parseAnnouncements, type AnnouncementItem } from './contentModeration';
import styles from './Admin.module.css';

export function AdminCampusAnnouncements({
  context,
  suspended,
  selectedId,
  onSelect,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const schools = useAdminResource('schools', context, parseSchools, !suspended);
  const openSchools = (schools.value ?? []).filter(
    (school) => school.kind === 'tenant' && school.tenantId,
  );
  const tenantId = selectedId ?? openSchools[0]?.tenantId ?? null;
  const list = useAdminResource(
    tenantId ? `oversight/announcements?tenantId=${encodeURIComponent(tenantId)}` : null,
    context,
    parseAnnouncements,
    !suspended && !!tenantId,
  );
  const [pending, setPending] = useState<AnnouncementItem | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const mutation = useAdminMutation(context, !suspended && !!tenantId);
  const options = useMemo(
    () =>
      openSchools.flatMap((school) =>
        school.tenantId ? [{ value: school.tenantId, label: school.displayName }] : [],
      ),
    [openSchools],
  );
  const editorHref = tenantId
    ? `${ADMIN_ANNOUNCEMENTS_HREF}?schoolId=${encodeURIComponent(tenantId)}&campus=${encodeURIComponent(tenantId)}`
    : ADMIN_ANNOUNCEMENTS_HREF;

  async function hide() {
    if (!tenantId || !pending) return;
    onDraftChange(true);
    const result = await mutation.run(
      `oversight/announcements/${encodeURIComponent(tenantId)}/${encodeURIComponent(pending.id)}/delete`,
      {},
    );
    onDraftChange(false);
    if (result === undefined) return;
    nuniRecord(result);
    setDone(pending.title);
    setPending(null);
    list.reload();
  }

  if (done) {
    return (
      <section className={styles.panel}>
        <WriteResult
          kind="done"
          title="公告已隱藏"
          items={[{ label: '公告', value: done }]}
          primary={{
            label: '返回清單',
            onClick: () => setDone(null),
          }}
        />
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="announcements-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h2 id="announcements-heading">校園公告</h2>
          <Link className={styles.link} href={editorHref}>
            開啟完整編輯
          </Link>
        </div>
        {options.length > 0 && (
          <Select
            label="學校"
            value={tenantId ?? ''}
            onChange={(event) => onSelect(event.target.value || null)}
            options={options}
          />
        )}
        {list.loading && <StatusView kind="loading" size="inline" title="正在讀取…" />}
        {(schools.error || list.error || mutation.error) && (
          <p role="alert" className={styles.error}>
            {schools.error || list.error || mutation.error}
          </p>
        )}
        {pending ? (
          <ReviewConfirm
            title="確認隱藏公告"
            items={[
              { label: '公告', value: pending.title },
              { label: '學校', value: tenantId ?? '' },
            ]}
            confirmLabel="確認隱藏"
            confirmVariant="danger"
            busy={mutation.busy}
            onConfirm={() => void hide()}
            onBack={() => setPending(null)}
          />
        ) : list.value?.length === 0 && !list.loading ? (
          <StatusView kind="empty" size="compact" headingLevel={3} title="目前沒有公告。" />
        ) : (
          <ul className={styles.resultList}>
            {(list.value ?? []).map((item) => (
              <li key={item.id}>
                <div className={styles.resultMain}>
                  <strong>{item.title}</strong>
                  {item.visible ? (
                    <Button
                      variant="ghost"
                      disabled={mutation.busy}
                      onClick={() => setPending(item)}
                    >
                      隱藏
                    </Button>
                  ) : (
                    <span>已隱藏</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
