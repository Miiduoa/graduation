import React, { useEffect, useState } from 'react';
import { Alert, Linking, StyleSheet, Text, View } from 'react-native';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { useOptionalNuniSession } from '../../state/nuniSession';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';

export function openPublicSocial() {
  void Linking.openURL('https://nuni.tw/social').catch(() =>
    Alert.alert('無法開啟跨校交流', '請稍後再試，或使用瀏覽器前往 https://nuni.tw/social。'),
  );
}

function required(value: unknown, max = 300): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new NuniError(502, 'INVALID_RESPONSE');
  return value;
}

function publicPost(input: unknown) {
  const post = nuniRecord(input);
  const author = nuniRecord(post.author);
  const publishedAt = required(post.publishedAt);
  if (
    !Number.isFinite(Date.parse(publishedAt)) ||
    typeof author.isSelf !== 'boolean' ||
    typeof post.version !== 'number' ||
    !Number.isSafeInteger(post.version) ||
    post.version < 1
  )
    throw new NuniError(502, 'INVALID_RESPONSE');
  return {
    key: JSON.stringify([required(post.tenantId), required(post.communityId), required(post.id)]),
    school: required(post.tenantName),
    board: required(post.communityName),
    author: required(author.displayName),
    text: required(post.text, 10000),
    publishedAt,
  };
}

type Session = NonNullable<ReturnType<typeof useOptionalNuniSession>>;
type Post = ReturnType<typeof publicPost>;

function LinkButton({ title, onPress }: { title: string; onPress: () => void }) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <ActionPressable accessibilityRole="button" onPress={onPress} style={s.button}>
      <Text style={s.link}>{title}</Text>
    </ActionPressable>
  );
}

/** Only the platform's authenticated public feed can supply cross-campus posts. */
export function PublicSocialFeed({ onCampus }: { onCampus: () => void }) {
  const auth = useOptionalNuniSession();
  const s = useThemeStyleSheet(createStyles);
  const session = auth?.session;
  if (auth?.loading || auth?.pendingLogout)
    return (
      <Text accessibilityLiveRegion="polite" style={s.message}>
        正在確認登入狀態…
      </Text>
    );
  if (
    !auth ||
    !session ||
    auth.error ||
    !auth.isSessionCurrent(session.platformAccountId, session.context)
  ) {
    const retry = auth && (auth.error || session);
    return (
      <View style={s.card}>
        <Text style={s.title}>{retry ? '請重新確認帳號' : '登入 nuni 查看跨校交流'}</Text>
        {auth ? (
          <LinkButton
            title={retry ? '重新確認' : '登入 nuni'}
            onPress={() => {
              void (retry ? auth.refresh() : auth.signIn()).catch(() =>
                Alert.alert('目前無法登入，請稍後再試。'),
              );
            }}
          />
        ) : null}
        <LinkButton title="開啟跨校交流網頁" onPress={openPublicSocial} />
        <LinkButton title="回到校園" onPress={onCampus} />
      </View>
    );
  }
  return (
    <PublicPosts
      key={JSON.stringify([session.platformAccountId, session.context])}
      account={session.platformAccountId}
      context={session.context}
      request={auth.request}
      isCurrent={auth.isSessionCurrent}
    />
  );
}

function PublicPosts({
  account,
  context,
  request,
  isCurrent,
}: {
  account: string;
  context: string;
  request: Session['request'];
  isCurrent: Session['isSessionCurrent'];
}) {
  const s = useThemeStyleSheet(createStyles);
  const [query, setQuery] = useState<{ cursor?: string; seen: string[] }>({ seen: [] });
  const [posts, setPosts] = useState<Post[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  function load(nextQuery: typeof query) {
    setLoading(true);
    setFailure('');
    setQuery(nextQuery);
    if (!nextQuery.cursor) setPosts([]);
  }
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const data = nuniRecord(
          await request('social/feed', context, undefined, undefined, {
            limit: '20',
            ...(query.cursor ? { cursor: query.cursor } : {}),
          }),
        );
        if (!active) return;
        if (!isCurrent(account, context)) throw new NuniError(409, 'SESSION_CHANGED');
        if (!Array.isArray(data.items) || data.items.length > 20)
          throw new NuniError(502, 'INVALID_RESPONSE');
        const items = data.items.map(publicPost);
        const cursor = data.nextCursor === null ? null : required(data.nextCursor, 2048);
        if (cursor && query.seen.includes(cursor)) throw new NuniError(502, 'INVALID_RESPONSE');
        setPosts((previous) =>
          Array.from(new Map([...previous, ...items].map((post) => [post.key, post])).values()),
        );
        setNext(cursor);
      } catch (error) {
        if (!active) return;
        const denied =
          error instanceof NuniError &&
          (error.status === 401 || error.status === 403 || error.code === 'SESSION_CHANGED');
        if (denied) setPosts([]);
        setFailure(denied ? '目前沒有瀏覽權限，請重新確認登入帳號。' : '目前無法讀取跨校貼文。');
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => {
      active = false;
    };
  }, [account, context, request, isCurrent, query]);
  return (
    <View style={s.list}>
      {posts.map((post) => (
        <View style={s.card} key={post.key}>
          <Text style={s.title}>
            {post.school} · {post.board}
          </Text>
          <Text style={s.info}>
            {post.author} ·{' '}
            {new Date(post.publishedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
          </Text>
          <Text selectable style={s.body}>
            {post.text}
          </Text>
        </View>
      ))}
      {loading ? (
        <Text accessibilityLiveRegion="polite" style={s.message}>
          正在讀取公開貼文…
        </Text>
      ) : failure ? (
        <View style={s.card}>
          <Text accessibilityRole="alert" style={s.body}>
            {failure}
          </Text>
          <LinkButton
            title="重試"
            onPress={() => load(posts.length ? { ...query } : { seen: [] })}
          />
          <LinkButton title="開啟跨校交流網頁" onPress={openPublicSocial} />
        </View>
      ) : (
        <>
          {!posts.length && !next ? <Text style={s.message}>目前沒有公開貼文。</Text> : null}
          {next && next.length > 500 ? (
            <LinkButton title="在網頁繼續瀏覽" onPress={openPublicSocial} />
          ) : next ? (
            <LinkButton
              title="載入更多"
              onPress={() => load({ cursor: next, seen: [...query.seen, next] })}
            />
          ) : null}
          <LinkButton title="更新動態" onPress={() => load({ seen: [] })} />
        </>
      )}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    list: { gap: 12, paddingBottom: 20 },
    card: {
      marginHorizontal: 20,
      backgroundColor: theme.colors.surface,
      padding: 16,
      gap: 8,
      borderRadius: 20,
    },
    title: { color: theme.colors.text, fontSize: 18, fontWeight: '700' },
    info: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 22 },
    body: { color: theme.colors.text, fontSize: 16, lineHeight: 25 },
    message: {
      marginHorizontal: 20,
      color: theme.colors.textSecondary,
      fontSize: 16,
      lineHeight: 24,
    },
    button: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    link: { color: theme.colors.accent, fontSize: 16, fontWeight: '600' },
  });
