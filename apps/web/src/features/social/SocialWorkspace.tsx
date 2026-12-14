'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState, type ReactNode } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button } from '@/components/ui/Button';
import { Select, Textarea } from '@/components/ui/Input';
import { useNuniSession } from '@/features/nuni/Session';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import {
  parseBlocks,
  parseBoards,
  parseFeed,
  parsePost,
  parseReport,
  parseReports,
  reportReasons,
  type PublicBoard,
  type PublicPost,
} from './api';
import { useSocialMutation, useSocialResource } from './hooks';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './Social.module.css';

type Client = { context: string; enabled: boolean; onExpired: () => void };

function date(value: string, locale: string) {
  return new Date(value).toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
function parseAction(value: unknown) {
  const row = nuniRecord(value);
  if (typeof row.id !== 'string' || typeof row.version !== 'number')
    throw new NuniError(502, 'INVALID_RESPONSE');
  return row;
}

export function SocialWorkspace({
  boardHome = false,
  children,
}: {
  boardHome?: boolean;
  children?: ReactNode;
}) {
  const t = useWebLanguage();
  const auth = useNuniSession();
  const params = useSearchParams();
  const schools = useSelectedSchool();
  const campus = params.get('campus') ?? schools.selectedSchoolId;
  const browseQuery = new URLSearchParams();
  if (campus && (campus === 'all' || /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(campus)))
    browseQuery.set('campus', campus);
  // Only this page and its browsing preference survive sign-in; URL return targets are ignored.
  const returnUrl = `${boardHome ? '/connect' : '/social'}${browseQuery.size ? `?${browseQuery}` : ''}`;
  const loginHref = `${boardHome ? '/login' : '/classroom/login'}?returnUrl=${encodeURIComponent(returnUrl)}`;
  // 校內交流 is the 校園 tab of 交流; link there directly instead of bouncing through /community.
  const campusFeed = new URLSearchParams(browseQuery);
  campusFeed.set('tab', 'campus');
  const campusFeedHref = `/connect?${campusFeed}`;
  return (
    <SiteShell title={boardHome ? t('交流', 'Community') : t('跨校公開交流', 'Campus board')}>
      {boardHome && (
        <nav className={styles.tabs} aria-label={t('交流工具', 'Community tools')}>
          <Link className={styles.tabLink} href={'/dms?' + browseQuery}>
            {t('訊息', 'Messages')}
          </Link>
          <Link className={styles.tabLink} href={'/messages?' + browseQuery}>
            {t('通知', 'Notifications')}
          </Link>
        </nav>
      )}
      {children}
      {auth.session ? (
        <Workspace
          boardHome={boardHome}
          key={`${auth.session.platformAccountId}:${auth.session.context}`}
          context={auth.session.context}
          suspended={auth.loading || auth.pendingLogout}
          loginHref={loginHref}
          campusFeedHref={campusFeedHref}
        />
      ) : auth.loading ? (
        <p role="status">{t('正在確認登入狀態…', 'Checking your sign-in\u2026')}</p>
      ) : (
        <section className={styles.panel}>
          <h2>{t('登入後參與公開交流', 'Sign in to join the campus board')}</h2>
          <p>
            {auth.error ||
              t(
                `使用 ${ACCOUNT_TERMS.platformAccount}，閱讀與發表跨校公開貼文。`,
                'Use your platform account to read and publish posts across campuses.',
              )}
          </p>
          <div className={styles.actions}>
            <Link className={styles.link} href={loginHref}>
              {t('登入帳號', 'Sign in')}
            </Link>
            <Link className={styles.link} href={campusFeedHref}>
              {t('前往校內交流', 'School community')}
            </Link>
            {auth.error && (
              <Button onClick={() => void auth.refresh()}>{t('重新確認', 'Check again')}</Button>
            )}
          </div>
        </section>
      )}
    </SiteShell>
  );
}

function Workspace({
  boardHome,
  context,
  suspended,
  loginHref,
  campusFeedHref,
}: {
  boardHome: boolean;
  context: string;
  suspended: boolean;
  loginHref: string;
  campusFeedHref: string;
}) {
  const t = useWebLanguage();
  const [expired, setExpired] = useState(false);
  const onExpired = useCallback(() => setExpired(true), []);
  const client = { context, enabled: !suspended && !expired, onExpired };
  const [tab, setTab] = useState<'feed' | 'safety'>('feed');
  const [revision, setRevision] = useState(0);
  const schools = useSelectedSchool();
  const boards = useSocialResource('boards', context, parseBoards, client.enabled, onExpired);
  const visibleBoards =
    boards.value?.filter(
      (board) => !schools.selectedSchoolId || board.tenantId === schools.selectedSchoolId,
    ) ?? [];
  if (expired)
    return (
      <section className={styles.panel}>
        <h2>{t('請重新確認登入', 'Sign in again')}</h2>
        <p role="alert">
          {t(
            '登入已失效或帳號已變更，這個頁面的資料已清除。',
            'Your session expired or your account changed. Sign in again to load your board.',
          )}
        </p>
        <Link className={styles.link} href={loginHref}>
          {t('回到登入頁', 'Return to sign-in')}
        </Link>
      </section>
    );
  const filter = schools.selectedSchoolId
    ? `?tenantId=${encodeURIComponent(schools.selectedSchoolId)}`
    : '';
  return (
    <div className={styles.stack}>
      {suspended && (
        <p role="status">{t('正在重新確認登入狀態…', 'Checking your session\u2026')}</p>
      )}
      <div hidden={suspended} className={styles.stack}>
        <div className={styles.tabs}>
          <nav className={styles.tabGroup} aria-label={t('公開交流分類', 'Campus board sections')}>
            <button
              type="button"
              className={styles.tabButton}
              aria-pressed={tab === 'feed'}
              onClick={() => setTab('feed')}
            >
              {t('公開動態', 'Board feed')}
            </button>
            <button
              type="button"
              className={styles.tabButton}
              aria-pressed={tab === 'safety'}
              onClick={() => setTab('safety')}
            >
              {t('封鎖與檢舉', 'Blocks and reports')}
            </button>
          </nav>
          {/* 校內交流 is another section (交流), so it sits beside the switch, not in it. */}
          <Link className={styles.tabLink} href={campusFeedHref}>
            {t('校內交流', 'School community')}
          </Link>
        </div>
        {tab === 'feed' ? (
          <div className={styles.stack}>
            <div className={styles.stack}>
              <details className={styles.composePanel} open={boardHome ? undefined : true}>
                <summary>{t('發起討論', 'Start a discussion')}</summary>
                <Composer
                  {...client}
                  boards={visibleBoards}
                  loading={boards.loading}
                  error={boards.error}
                  onRetry={boards.reload}
                  onSaved={() => setRevision((value) => value + 1)}
                />
              </details>
              <Feed
                key={`${filter}:${revision}`}
                {...client}
                filter={filter}
                onChanged={() => setRevision((value) => value + 1)}
              />
            </div>
          </div>
        ) : (
          <Safety {...client} />
        )}
      </div>
    </div>
  );
}

function Composer({
  boards,
  loading,
  error,
  onRetry,
  onSaved,
  ...client
}: Client & {
  boards: PublicBoard[];
  loading: boolean;
  error?: string;
  onRetry: () => void;
  onSaved: () => void;
}) {
  const t = useWebLanguage();
  const [boardKey, setBoardKey] = useState(''),
    [text, setText] = useState(''),
    [success, setSuccess] = useState(false);
  const mutation = useSocialMutation(client.context, client.enabled, client.onExpired);
  const selected = boards.find(
    (board) => `${board.tenantId}/${board.id}` === boardKey && board.canPost,
  );
  return (
    <section className={styles.panel}>
      <h2>{t('分享近況或提出問題', 'Start a discussion')}</h2>
      {loading ? (
        <p role="status">{t('正在載入公開看板…', 'Loading boards\u2026')}</p>
      ) : error ? (
        <>
          <p role="alert" className={styles.error}>
            {error}
          </p>
          <Button onClick={onRetry}>{t('重新載入看板', 'Reload boards')}</Button>
        </>
      ) : boards.length === 0 ? (
        <p className={styles.muted}>
          {t(
            '目前範圍還沒有公開看板。可以切換校園，或選擇「不限校園」。',
            'There are no public boards for this campus. Choose another campus or select all campuses.',
          )}
        </p>
      ) : !boards.some((board) => board.canPost) ? (
        <p className={styles.muted}>
          {t(
            '這些公開看板可供閱讀；發表需要既有成員或管理員資格。',
            'You can read these boards. Only members and administrators can post here.',
          )}
        </p>
      ) : (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || !text.trim()) return;
            void mutation
              .run(
                'posts',
                { tenantId: selected.tenantId, communityId: selected.id, text: text.trim() },
                parsePost,
              )
              .then((result) => {
                if (result) {
                  setText('');
                  setSuccess(true);
                  onSaved();
                }
              });
          }}
        >
          <Select
            label={t('發表看板', 'Post to board')}
            value={selected ? boardKey : ''}
            required
            disabled={mutation.busy || !client.enabled}
            onChange={(event) => {
              setBoardKey(event.target.value);
              setSuccess(false);
            }}
            options={[
              { value: '', label: t('請選擇公開看板', 'Choose a public board') },
              ...boards
                .filter((board) => board.canPost)
                .map((board) => ({
                  value: `${board.tenantId}/${board.id}`,
                  label: `${board.tenantName} · ${board.name}`,
                })),
            ]}
          />
          <Textarea
            label={t('貼文內容', 'Post text')}
            rows={4}
            maxLength={10000}
            required
            value={text}
            disabled={mutation.busy || !client.enabled}
            onChange={(event) => {
              setText(event.target.value);
              setSuccess(false);
            }}
            hint={t(
              '此貼文會公開給跨校讀者。首次發表會加入所選的公開看板。',
              'Students across campuses can read your post. Your first post joins you to the selected board.',
            )}
          />
          <Button
            type="submit"
            variant="primary"
            loading={mutation.busy}
            disabled={!selected || !text.trim() || !client.enabled}
          >
            {t('公開發表', 'Publish post')}
          </Button>
        </form>
      )}
      {mutation.error && (
        <p className={styles.error} role="alert">
          {mutation.error}
        </p>
      )}
      {success && (
        <p className={styles.success} role="status">
          {t('已公開發表。', 'Your post is published.')}
        </p>
      )}
    </section>
  );
}

function Feed({
  filter,
  onChanged,
  ...client
}: Client & { filter: string; onChanged: () => void }) {
  const t = useWebLanguage();
  const [cursor, setCursor] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<PublicPost[]>([]);
  const path = `feed${filter}${cursor ? `${filter ? '&' : '?'}cursor=${encodeURIComponent(cursor)}` : ''}`;
  const resource = useSocialResource(
    path,
    client.context,
    parseFeed,
    client.enabled,
    client.onExpired,
  );
  const items = [...earlier, ...(resource.value?.items ?? [])];
  return (
    <section className={styles.stack} aria-label={t('公開貼文', 'Public posts')}>
      <div className={styles.feedHeader}>
        <h2>{t('最新公開動態', 'Latest posts')}</h2>
        <Button variant="ghost" onClick={onChanged} disabled={resource.loading}>
          {t('更新動態', 'Refresh feed')}
        </Button>
      </div>
      {items.length > 0 && (
        <div className={styles.feedStream}>
          {items.map((post) => (
            <Post
              key={`${post.tenantId}/${post.id}`}
              {...client}
              post={post}
              onChanged={onChanged}
            />
          ))}
        </div>
      )}
      {resource.loading && <p role="status">{t('正在載入公開動態…', 'Loading posts\u2026')}</p>}
      {resource.error && (
        <div className={styles.panel}>
          <p className={styles.error} role="alert">
            {resource.error}
          </p>
          <div className={styles.actions}>
            <Button onClick={resource.reload}>{t('重新載入動態', 'Reload feed')}</Button>
          </div>
        </div>
      )}
      {resource.value && items.length === 0 && (
        <div className={styles.emptyStream}>
          <h3>{t('還沒有公開貼文', 'No posts yet')}</h3>
          <p className={styles.muted}>
            {t(
              '有適合跨校分享的消息或問題，可以選一個公開看板開始交流。',
              'Choose a public board to share news or ask students across campuses a question.',
            )}
          </p>
        </div>
      )}
      {resource.value?.nextCursor && (
        <Button
          onClick={() => {
            setEarlier(items);
            setCursor(resource.value!.nextCursor);
          }}
        >
          {t('載入更早的貼文', 'Load older posts')}
        </Button>
      )}
    </section>
  );
}

function Post({
  post,
  onChanged,
  ...client
}: Client & { post: PublicPost; onChanged: () => void }) {
  const t = useWebLanguage();
  const [action, setAction] = useState<'report' | 'block' | null>(null),
    [reason, setReason] = useState('harassment'),
    [detail, setDetail] = useState(''),
    [reported, setReported] = useState(false);
  const mutation = useSocialMutation(client.context, client.enabled, client.onExpired);
  return (
    <article
      className={styles.post}
      aria-label={t(`${post.author.displayName}的公開貼文`, `Post by ${post.author.displayName}`)}
    >
      <div className={styles.postHeader}>
        <div className={styles.postMeta}>
          <strong className={styles.postAuthor}>
            {post.author.displayName}
            {post.author.isSelf ? t(' · 你', ' · you') : ''}
          </strong>
          <time className={styles.muted} dateTime={post.publishedAt}>
            {date(post.publishedAt, t('zh-TW', 'en-US'))}
          </time>
        </div>
        <p className={styles.postBoard}>
          {post.tenantName} · {post.communityName}
        </p>
      </div>
      <p className={styles.postText}>{post.text}</p>
      {!post.author.isSelf && (
        <>
          <div className={styles.actions}>
            <Button
              aria-expanded={action === 'report'}
              disabled={mutation.busy || reported}
              onClick={() => setAction(action === 'report' ? null : 'report')}
            >
              {reported ? t('已送出檢舉', 'Report submitted') : t('檢舉', 'Report')}
            </Button>
            <Button
              aria-expanded={action === 'block'}
              disabled={mutation.busy}
              onClick={() => setAction(action === 'block' ? null : 'block')}
            >
              {t('封鎖作者', 'Block author')}
            </Button>
          </div>
          {action === 'report' && (
            <form
              className={`${styles.form} ${styles.notice}`}
              onSubmit={(event) => {
                event.preventDefault();
                void mutation
                  .run(
                    'reports',
                    { tenantId: post.tenantId, postId: post.id, reason, detail: detail.trim() },
                    parseReport,
                  )
                  .then((result) => {
                    if (result) {
                      setReported(true);
                      setAction(null);
                      setDetail('');
                    }
                  });
              }}
            >
              <Select
                label={t('檢舉原因', 'Reason for reporting')}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                options={reportReasons(t)}
                disabled={mutation.busy}
              />
              <Textarea
                label={t('補充說明（選填）', 'Additional details (optional)')}
                value={detail}
                onChange={(event) => setDetail(event.target.value)}
                maxLength={2000}
                rows={3}
                disabled={mutation.busy}
              />
              <Button type="submit" loading={mutation.busy}>
                {t('送出檢舉', 'Submit report')}
              </Button>
            </form>
          )}
          {action === 'block' && (
            <div className={styles.notice}>
              <p>
                {t(
                  '封鎖後，你們的貼文將不再出現在彼此的公開動態。可以在「封鎖與檢舉」解除。',
                  'Blocking hides your posts from each other. You can unblock this author under Blocks and reports.',
                )}
              </p>
              <div className={styles.actions}>
                <Button
                  variant="danger"
                  loading={mutation.busy}
                  onClick={() =>
                    void mutation
                      .run('blocks', { tenantId: post.tenantId, postId: post.id }, parseAction)
                      .then((result) => {
                        if (result) onChanged();
                      })
                  }
                >
                  {t('確認封鎖', 'Confirm block')}
                </Button>
                <Button disabled={mutation.busy} onClick={() => setAction(null)}>
                  {t('取消', 'Cancel')}
                </Button>
              </div>
            </div>
          )}
          {reported && (
            <p role="status" className={styles.success}>
              {t(
                '已記錄你的檢舉。處理狀態可在「封鎖與檢舉」查看。',
                'We received your report. Track its status under Blocks and reports.',
              )}
            </p>
          )}
        </>
      )}
      {mutation.error && (
        <p role="alert" className={styles.error}>
          {mutation.error}
        </p>
      )}
    </article>
  );
}

function Safety(client: Client) {
  const t = useWebLanguage();
  const reportState = {
    open: t('待處理', 'Pending'),
    hidden: t('已隱藏貼文', 'Post hidden'),
    dismissed: t('已結案，未隱藏貼文', 'Closed · post remains visible'),
  };
  const blocks = useSocialResource(
    'blocks',
    client.context,
    parseBlocks,
    client.enabled,
    client.onExpired,
  );
  const reports = useSocialResource(
    'reports',
    client.context,
    parseReports,
    client.enabled,
    client.onExpired,
  );
  const mutation = useSocialMutation(client.context, client.enabled, client.onExpired);
  return (
    <div className={styles.layout}>
      <section className={styles.safetySection}>
        <h2>{t('我的檢舉', 'My reports')}</h2>
        <p className={styles.muted}>
          {t(
            '顯示最近 100 筆檢舉。待處理代表已收到，並不表示已有處理結果。',
            'Your latest 100 reports appear here. Pending reports are awaiting a decision.',
          )}
        </p>
        <div className={styles.actions}>
          <Button onClick={reports.reload} disabled={reports.loading}>
            {t('更新處理狀態', 'Refresh report status')}
          </Button>
        </div>
        {reports.loading && <p role="status">{t('正在讀取檢舉…', 'Loading reports\u2026')}</p>}
        {reports.error && (
          <p role="alert" className={styles.error}>
            {reports.error}
          </p>
        )}
        {reports.value?.length === 0 && (
          <p className={styles.muted}>
            {t('目前沒有送出的檢舉。', 'You have not submitted any reports.')}
          </p>
        )}
        <ul className={styles.list}>
          {reports.value?.map((report) => (
            <li key={report.id}>
              <strong>
                {reportReasons(t).find((reason) => reason.value === report.reason)?.label ||
                  t('內容檢舉', 'Content report')}{' '}
                · {reportState[report.state]}
              </strong>
              <p className={styles.muted}>{date(report.createdAt, t('zh-TW', 'en-US'))}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.safetySection}>
        <h2>{t('已封鎖的帳號', 'Blocked accounts')}</h2>
        {blocks.loading && (
          <p role="status">{t('正在讀取封鎖名單…', 'Loading blocked accounts\u2026')}</p>
        )}
        {blocks.error && (
          <>
            <p role="alert" className={styles.error}>
              {blocks.error}
            </p>
            <Button onClick={blocks.reload}>
              {t('重新載入封鎖名單', 'Reload blocked accounts')}
            </Button>
          </>
        )}
        {blocks.value?.length === 0 && (
          <p className={styles.muted}>
            {t('目前沒有封鎖任何帳號。', 'You have not blocked any accounts.')}
          </p>
        )}
        <ul className={styles.list}>
          {blocks.value?.map((block) => (
            <li key={block.id}>
              <strong>{block.displayName}</strong>
              <div className={styles.actions}>
                <Button
                  disabled={mutation.busy}
                  onClick={() =>
                    void mutation
                      .run(
                        `blocks/${encodeURIComponent(block.id)}/revoke`,
                        { expectedVersion: block.version },
                        parseAction,
                      )
                      .then((result) => {
                        if (result) blocks.reload();
                      })
                  }
                >
                  {t('解除封鎖', 'Unblock')} {block.displayName}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {mutation.error && (
          <p role="alert" className={styles.error}>
            {mutation.error}
          </p>
        )}
      </section>
    </div>
  );
}
