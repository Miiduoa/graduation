'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryList } from '@/components/ui/Summary';
import { adminError, parseBoard, parseBoards, parseSchools } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import styles from './Admin.module.css';

export function AdminBoards({
  context,
  suspended,
  creating,
  onCreating,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  creating: boolean;
  onCreating: (value: boolean) => boolean | void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const boards = useAdminResource('boards', context, parseBoards, !suspended);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const schools = useAdminResource(
    `schools${search ? `?q=${encodeURIComponent(search)}` : ''}`,
    context,
    parseSchools,
    !suspended && creating,
  );
  const eligible =
    schools.value?.filter(
      (school) =>
        school.tenantId && (school.lifecycle === 'open' || school.lifecycle === 'provisioned'),
    ) ?? [];
  const [tenantId, setTenantId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  // R305: shown only after the server returns the board it created.
  const [receipt, setReceipt] = useState<{
    school: string;
    name: string;
    description: string;
  } | null>(null);
  const [responseError, setResponseError] = useState('');
  const mutation = useAdminMutation(
    context,
    !suspended && creating && !schools.loading && !schools.error,
  );
  const dirty = creating && (Boolean(name.trim()) || Boolean(description.trim()) || mutation.busy);
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);
  async function create() {
    if (!eligible.some((school) => school.tenantId === tenantId) || name.trim().length < 2) return;
    setReceipt(null);
    setResponseError('');
    const result = await mutation.run('boards', {
      tenantId,
      name: name.trim(),
      description: description.trim(),
    });
    if (result === undefined) return;
    try {
      const board = parseBoard(result);
      if (
        board.tenantId !== tenantId ||
        board.joinPolicy !== 'open' ||
        board.postingPolicy !== 'members'
      )
        throw new Error('Unexpected board response');
      setReceipt({
        school: eligible.find((school) => school.tenantId === tenantId)?.displayName ?? tenantId,
        name: board.name,
        description: board.description ?? '',
      });
      setName('');
      setDescription('');
      boards.reload();
    } catch (failure) {
      setResponseError(adminError(failure));
    }
  }
  return (
    <div className={styles.stack}>
      <section className={styles.panel} aria-labelledby="boards-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <div className={styles.sectionIntro}>
              <h2 id="boards-heading">公開看板</h2>
            </div>
            <div className={styles.actions}>
              <Button onClick={boards.reload} disabled={boards.loading}>
                重新讀取看板
              </Button>
              {!creating && (
                <Button variant="primary" onClick={() => onCreating(true)}>
                  建立公開看板
                </Button>
              )}
            </div>
          </div>
          {boards.loading && <StatusView kind="loading" size="compact" title="正在讀取公開看板…" />}
          {boards.error && (
            <StatusView
              kind="error"
              size="compact"
              title="無法讀取公開看板"
              details={[{ label: '錯誤', value: boards.error, tone: 'danger' }]}
              onRetry={boards.reload}
              retryLabel="重新讀取看板"
            />
          )}
          {boards.value?.length === 0 && (
            <StatusView kind="empty" size="compact" title="目前沒有公開看板" />
          )}
          {!!boards.value?.length && (
            <ul className={styles.resultList}>
              {boards.value.map((board) => (
                <li key={`${board.tenantId}:${board.id}`}>
                  <div className={styles.resultMain}>
                    <div>
                      <strong>{board.name}</strong>
                      <p className={styles.muted}>
                        <span className={styles.srOnly}>所屬校園：</span>
                        {board.tenantName}
                      </p>
                    </div>
                    <span className={styles.badge}>
                      {board.postingPolicy === 'moderators'
                        ? '限管理員發文'
                        : board.joinPolicy === 'open'
                          ? '加入後可發文'
                          : board.joinPolicy === 'request'
                            ? '申請加入後可發文'
                            : '受邀加入後可發文'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {creating && (
        <section className={styles.panel} aria-labelledby="board-create-heading">
          <div className={styles.stack}>
            <div className={styles.toolbar}>
              <h2 id="board-create-heading">
                {mutation.error || responseError ? '建立公開看板未完成' : '建立公開看板'}
              </h2>
              <Button
                disabled={mutation.busy}
                onClick={() => {
                  if (onCreating(false) === false) return;
                  setName('');
                  setDescription('');
                  setReceipt(null);
                  setResponseError('');
                }}
              >
                取消建立
              </Button>
            </div>
            <p id="board-policy" className={styles.srOnly}>
              看板內容跨校公開可見，採自由加入、成員發文。請勿放入成績、請假或其他校務個資。
            </p>
            <form
              className={styles.filterRow}
              onSubmit={(event) => {
                event.preventDefault();
                setTenantId('');
                setSearch(query.trim());
                schools.reload();
              }}
            >
              <Input
                label="尋找看板所屬學校"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={80}
                placeholder="學校名稱或代號"
                disabled={mutation.busy}
              />
              <Button type="submit" disabled={schools.loading || mutation.busy}>
                搜尋學校
              </Button>
            </form>
            {schools.loading && <p role="status">正在讀取可用學校…</p>}
            {schools.error && (
              <div className={styles.stack}>
                <p role="alert" className={styles.error}>
                  {schools.error}
                </p>
                <Button onClick={schools.reload}>重新讀取學校</Button>
              </div>
            )}
            {!schools.loading && !schools.error && eligible.length === 0 && (
              <p className={styles.muted} role="status">
                目前沒有可選擇的學校，請搜尋學校名稱。
              </p>
            )}
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void create();
              }}
            >
              <fieldset
                disabled={
                  suspended ||
                  mutation.busy ||
                  schools.loading ||
                  !!schools.error ||
                  eligible.length === 0
                }
              >
                <Select
                  label="看板所屬學校"
                  required
                  value={tenantId}
                  onChange={(event) => setTenantId(event.target.value)}
                  options={[
                    { value: '', label: '請選擇學校', disabled: true },
                    ...eligible.map((school) => ({
                      value: school.tenantId!,
                      label: school.displayName,
                    })),
                  ]}
                />
                <Input
                  label="看板名稱"
                  required
                  minLength={2}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <Textarea
                  label="看板說明"
                  aria-describedby="board-policy"
                  maxLength={400}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
                <Button
                  type="submit"
                  variant="primary"
                  disabled={!tenantId || name.trim().length < 2}
                >
                  建立公開看板
                </Button>
              </fieldset>
              {mutation.error || responseError ? (
                <div className={styles.stack}>
                  <p role="alert" className={styles.error}>
                    {mutation.error || responseError}
                  </p>
                  <SummaryList
                    items={[
                      {
                        label: '處理狀態',
                        value: '資料未確認儲存，已保留本次填寫內容。',
                        tone: 'danger',
                      },
                    ]}
                  />
                </div>
              ) : null}
              {receipt && (
                <section
                  role="status"
                  className={styles.receipt}
                  aria-labelledby="board-receipt-heading"
                >
                  <h3 id="board-receipt-heading">公開看板已建立</h3>
                  <SummaryList
                    items={[
                      { label: '所屬學校', value: receipt.school },
                      { label: '看板名稱', value: receipt.name },
                      { label: '看板說明', value: receipt.description || '—' },
                      { label: '處理狀態', value: '公開看板已建立' },
                    ]}
                  />
                </section>
              )}
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
