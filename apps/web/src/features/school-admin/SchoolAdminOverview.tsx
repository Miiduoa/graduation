'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { inviteRoleLabels, type SchoolInvitesState } from '@/features/admin/AdminSchoolInvites';
import { DeskLink, DeskTime } from '@/features/admin/ManagementDesk';
import { schoolModuleIds, schoolModuleLabels } from '@/features/admin/api';
import {
  locationStatusLabel,
  tenantStateLabel,
  type OversightPeople,
} from '@/features/admin/oversightApi';
import styles from '@/features/admin/ManagementDesk.module.css';
import type { useSchoolSettings } from './SchoolAdminSettings';
import type { useSchoolStores } from './SchoolAdminStores';

type SchoolWork = {
  title: string;
  detail: string;
  deadline?: string;
  state: string;
  href: string;
};

export function SchoolAdminOverview({
  people,
  invites,
  settings,
  stores,
  peopleDirty,
  settingsDirty,
}: {
  people: OversightPeople;
  invites?: SchoolInvitesState;
  settings?: ReturnType<typeof useSchoolSettings>;
  stores?: ReturnType<typeof useSchoolStores>;
  peopleDirty: boolean;
  settingsDirty: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const work: SchoolWork[] = [];
  if (!people.hasRoleAdmin)
    work.push({
      title: '指定管理員',
      detail: people.displayName,
      state: '待指派',
      href: '#school-people',
    });
  if (peopleDirty)
    work.push({
      title: '校方人員',
      detail: people.displayName,
      state: '進行中',
      href: '#school-people',
    });
  if (settings && settingsDirty)
    work.push({
      title: '學校設定',
      detail: people.displayName,
      state: '未儲存',
      href: '#school-settings',
    });
  if (invites?.readError)
    work.push({
      title: '保留身分',
      detail: '名單讀取失敗',
      state: '待重試',
      href: '#school-people',
    });
  if (settings?.error)
    work.push({
      title: '學校設定',
      detail: '資料讀取失敗',
      state: '待重試',
      href: '#school-settings',
    });
  if (stores?.resource.error)
    work.push({
      title: '店家管理',
      detail: '清單讀取失敗',
      state: '待重試',
      href: '#school-stores',
    });
  if (invites && !invites.loading && !invites.readError) {
    const pending = [...invites.invites].sort(
      (a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt),
    );
    for (const invite of pending) {
      work.push({
        title: inviteRoleLabels[invite.role],
        detail: invite.email,
        deadline: invite.expiresAt,
        state: '待登入',
        href: '#school-invite-' + invite.inviteId,
      });
    }
  }
  const loading = invites?.loading || settings?.loading || stores?.resource.loading;
  const active = people.people.filter((person) => person.state === 'active');

  return (
    <div className={styles.desk}>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <section
            id="school-work"
            tabIndex={-1}
            className={styles.card}
            aria-labelledby="school-work-heading"
          >
            <h2 id="school-work-heading">待處理工作</h2>
            {loading && (
              <p role="status" className={styles.message}>
                正在讀取待辦…
              </p>
            )}
            {!loading && work.length === 0 && (
              <p className={styles.message}>目前沒有待處理的工作。</p>
            )}
            {work.length > 0 && (
              <table
                id="school-work-list"
                className={styles.table}
                aria-labelledby="school-work-heading"
              >
                <thead>
                  <tr>
                    <th scope="col">工作</th>
                    <th scope="col">對象</th>
                    <th scope="col">期限</th>
                    <th scope="col">狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {(expanded ? work : work.slice(0, 4)).map((item) => (
                    <tr key={item.href + item.state}>
                      <th scope="row">
                        <a href={item.href} aria-label={item.title + '：' + item.detail}>
                          {item.title}
                        </a>
                      </th>
                      <td>{item.detail}</td>
                      <td>{item.deadline ? <DeskTime value={item.deadline} /> : '—'}</td>
                      <td>
                        <span className={styles.warning}>{item.state}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {work.length > 4 && (
              <Button
                variant="ghost"
                aria-controls="school-work-list"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? '收合工作' : '查看全部工作（' + work.length + '）'}
              </Button>
            )}
          </section>

          {stores ? (
            <section className={styles.card} aria-labelledby="school-directory-heading">
              <div className={styles.header}>
                <h2 id="school-directory-heading">店家服務</h2>
                <a href="#school-stores">全部</a>
              </div>
              {stores.resource.loading ? (
                <p role="status">正在讀取店家服務…</p>
              ) : stores.resource.error ? (
                <p className={styles.error}>店家狀態尚未確認。</p>
              ) : stores.rows.length ? (
                <table className={styles.table} aria-labelledby="school-directory-heading">
                  <thead>
                    <tr>
                      <th scope="col">店家</th>
                      <th scope="col">服務方式</th>
                      <th scope="col">營業狀態</th>
                      <th scope="col">公開狀態</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stores.rows.slice(0, 4).map((store) => (
                      <tr key={store.locationId}>
                        <th scope="row">{store.locationName}</th>
                        <td>{store.merchantModeLabel}</td>
                        <td>{locationStatusLabel(store.locationStatus)}</td>
                        <td>
                          <span className={store.published ? styles.badge : styles.warning}>
                            {store.published ? '已公開' : '未公開'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className={styles.message}>目前沒有已登錄的店家。</p>
              )}
            </section>
          ) : (
            <section className={styles.card} aria-labelledby="school-roster-heading">
              <h2 id="school-roster-heading">成員與權限</h2>
              <dl className={styles.status}>
                <div>
                  <dt>使用中的管理員</dt>
                  <dd>{people.roleAdmins.length} 人</dd>
                </div>
                <div>
                  <dt>使用中的職員</dt>
                  <dd>{active.filter((person) => person.role === 'school_staff').length} 人</dd>
                </div>
              </dl>
            </section>
          )}
        </div>

        <aside className={styles.stack} aria-label="學校服務">
          <section className={styles.card} aria-labelledby="school-status-heading">
            <h2 id="school-status-heading">服務狀態</h2>
            <dl className={styles.status}>
              <div>
                <dt>學校</dt>
                <dd>{tenantStateLabel(people.tenantState)}</dd>
              </div>
              {settings &&
                !settings.loading &&
                !settings.error &&
                settings.value &&
                schoolModuleIds.map((id) => (
                  <div key={id}>
                    <dt>{schoolModuleLabels[id]}</dt>
                    <dd>{settings.value?.modules[id] ? '已啟用' : '未啟用'}</dd>
                  </div>
                ))}
            </dl>
            {settings?.loading && <p role="status">正在讀取服務設定…</p>}
            {settings?.error && <p className={styles.error}>服務設定尚未確認。</p>}
            {settings && (
              <a className={styles.action} href="#school-settings">
                查看服務設定
              </a>
            )}
          </section>

          <nav className={styles.card} aria-labelledby="school-links-heading">
            <h2 id="school-links-heading">校務管理</h2>
            <div className={styles.links}>
              <DeskLink icon="people" href="#school-people">
                學校成員
              </DeskLink>
              {invites && !invites.readError && !invites.loading && invites.invites.length > 0 && (
                <DeskLink icon="profile" href="#school-invites">
                  保留身分
                </DeskLink>
              )}
              {settings && (
                <DeskLink icon="settings" href="#school-settings">
                  服務設定
                </DeskLink>
              )}
              {stores && (
                <DeskLink icon="cafeteria" href="#school-stores">
                  店家管理
                </DeskLink>
              )}
            </div>
          </nav>
        </aside>
      </div>
    </div>
  );
}
