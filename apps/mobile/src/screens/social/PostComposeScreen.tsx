/* eslint-disable */
/**
 * 校園社群 — 發文 Compose
 *
 * 變更（vs. 舊版）：
 *  - 加入圖片附件（最多 4 張）：透過 storage.pickImage → uploadCampusMedia 寫 Firebase Storage
 *  - 加入標籤輸入（逗號分隔、最多 5 個）
 *  - 顯示已選看板的「預設匿名」chip，並依此 default 預填 anonymous switch
 *  - 內文字數限制與顯示 counter
 *
 * 維持：
 *  - createCampusPost 既有寫入格式
 *  - emitPostCreated 通知校園事件匯流
 *  - 匿名時用 getOrCreateBoardAlias 取 stable alias
 */
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { usePreventRemove } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { keepPostDraft, postDraftScope, readPostDraft, removePostDraft, type CampusPostDraft } from '@campus/shared/src/campusPostDraft';
import {
  View,
  Text,
  Switch,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../state/auth';
import { fetchSchoolDirectoryProfiles } from '../../services/memberDirectory';
import { useSchool } from '../../state/school';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../../ui/navigationTheme';
import { isFirebaseMockMode } from '../../firebase';
import { createCampusPost } from '../../services/feed';
import { getOrCreateBoardAlias } from '../../services/aliasService';
import { getBoardById, listBoards, type CampusBoard } from '../../services/boards';
import { storage } from '../../services/storage';
import { uploadCampusMedia } from '../../services/campusMedia';
import {
  ActionButton,
  EntryRow,
  FieldInput,
  FieldPicker,
  FieldTextarea,
  StatePanel,
} from '../../ui/kit';
import { ActionSheet } from '../../ui/social';

const MAX_MEDIA = 4;
const MAX_TITLE = 60;
const MAX_BODY = 1500;
const MAX_TAGS = 5;

type LocalDraft = {
  uri: string;
  width?: number;
  height?: number;
  mime?: string;
  uploaded?: string;
  uploading?: boolean;
};

export function PostComposeScreen(props: any) {
  const auth = useAuth();
  const { school } = useSchool();
  // A different account, school, board or entry route gets a fresh editor.
  const key = JSON.stringify([auth.user?.uid, school?.id, props.route?.params?.boardId, props.route?.name]);
  return <PostEditor key={key} {...props} />;
}

function PostEditor(props: any) {
  const styles = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const navigation = props?.navigation;
  const routeBoardId = props?.route?.params?.boardId as string | undefined;
  const fromCreatorProfile = props?.route?.name === 'CreatorPostCompose';
  const routeDefaultAnon =
    props?.route?.params?.defaultAnonymous === true || props?.route?.params?.defaultAnonymous === false
      ? (props.route.params.defaultAnonymous as boolean)
      : !fromCreatorProfile;

  const [boardId, setBoardId] = useState(routeBoardId ?? '');
  const [boards, setBoards] = useState<CampusBoard[]>([]);
  const [boardsState, setBoardsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [boardsAttempt, setBoardsAttempt] = useState(0);
  const selectedBoard = useMemo(() => boards.find((b) => b.id === boardId), [boards, boardId]);
  const signedOnly = selectedBoard?.requiresSignedPosts === true;
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [byline, setByline] = useState({ boardId: routeBoardId ?? '', anonymous: routeDefaultAnon, explicit: false });
  const anonymous = byline.explicit && byline.boardId === boardId
    ? byline.anonymous
    : (!fromCreatorProfile && !signedOnly ? selectedBoard?.defaultAnonymous : undefined) ?? byline.anonymous;
  const [bylineEdited, setBylineEdited] = useState(false);
  const [tagsRaw, setTagsRaw] = useState('');
  const [drafts, setDrafts] = useState<LocalDraft[]>([]);
  const [sending, setSending] = useState(false);
  const [boardSheet, setBoardSheet] = useState(false);
  const [formError, setFormError] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [uploadFailed, setUploadFailed] = useState(false);
  const [publishedId, setPublishedId] = useState<string | null>(null);
  const [exitSheet, setExitSheet] = useState(false);
  const [availableDraft, setAvailableDraft] = useState<CampusPostDraft | null>(null);
  const pendingExit = useRef<any>(null);
  // Set once the draft decision is done; the next render lifts the exit guard, then leaves.
  const [leaving, setLeaving] = useState<{ action: any } | null>(null);
  const restored = useRef<CampusPostDraft | null>(null);
  const active = useRef(false);
  const lock = useRef(false);
  const prompting = useRef(false);
  const published = !!publishedId;

  const scope = postDraftScope(auth.user?.uid ?? '', school?.id ?? '', fromCreatorProfile);
  const dirty = Boolean(title || content || tagsRaw || bylineEdited || drafts.length || restored.current);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  // A kept draft is offered, never applied on its own.
  useEffect(() => {
    setAvailableDraft(null);
    let live = true;
    if (auth.user?.uid && school?.id && !isFirebaseMockMode()) {
      void readPostDraft(AsyncStorage, scope, boardId || undefined)
        .then(async (draft) => {
          if (!live || !draft) return;
          if (draft.boardId && !boards.some((board) => board.id === draft.boardId)) {
            const visible = await getBoardById(school.id, draft.boardId);
            if (!live || visible?.id !== draft.boardId) return;
            setBoards((previous) => (previous.some((board) => board.id === visible.id) ? previous : [...previous, visible]));
          }
          setAvailableDraft(draft);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [auth.user?.uid, school?.id, scope, boardId, boards, routeBoardId]);

  function resumeDraft(draft: CampusPostDraft) {
    restored.current = draft;
    setBoardId(draft.boardId);
    setTitle(draft.title);
    setContent(draft.content);
    setTagsRaw(draft.tagsRaw);
    setByline({ boardId: draft.boardId, anonymous: draft.anonymous, explicit: true });
  }

  function changeBoard(nextId: string) {
    setByline({ boardId: nextId, anonymous, explicit: false });
    setBoardId(nextId);
  }

  useEffect(() => {
    if (isFirebaseMockMode() || !school?.id) {
      setBoards([]);
      setBoardsState('ready');
      return;
    }
    let live = true;
    setBoardsState('loading');
    void (async () => {
      try {
        const rows = await listBoards(school.id, 80);
        if (routeBoardId && !rows.some((board) => board.id === routeBoardId)) {
          const explicit = await getBoardById(school.id, routeBoardId);
          if (explicit) rows.push(explicit);
        }
        if (!live || !active.current) return;
        setBoards(rows);
        setBoardsState('ready');
      } catch {
        if (!live || !active.current) return;
        setBoards([]);
        setBoardsState('error');
      }
    })();
    return () => {
      live = false;
    };
  }, [school?.id, routeBoardId, boardsAttempt]);

  const [publicByline, setPublicByline] = useState('');
  useEffect(() => {
    const uid = auth.user?.uid;
    if (!signedOnly || !uid || !school?.id) return;
    let live = true;
    void fetchSchoolDirectoryProfiles(school.id, [uid])
      .then((profiles) => {
        if (live) setPublicByline(profiles.find((profile) => profile.uid === uid)?.displayName?.trim() || uid.slice(0, 8));
      })
      .catch(() => {
        if (live) setPublicByline(uid.slice(0, 8));
      });
    return () => {
      live = false;
    };
  }, [signedOnly, school?.id, auth.user?.uid]);

  // Dirty-exit guard: ask before discarding an unsaved post.
  usePreventRemove(!published && !leaving && (dirty || sending), ({ data }) => {
    if (lock.current || prompting.current || !active.current) return;
    prompting.current = true;
    pendingExit.current = data.action;
    setExitSheet(true);
  });

  useEffect(() => {
    if (!leaving || !active.current) return;
    if (leaving.action) navigation?.dispatch?.(leaving.action);
    else navigation?.goBack?.();
  }, [leaving, navigation]);

  const closeExitSheet = () => {
    prompting.current = false;
    pendingExit.current = null;
    setExitSheet(false);
  };

  const leave = async (keep: boolean) => {
    if (!prompting.current || lock.current || !active.current) return;
    const action = pendingExit.current;
    closeExitSheet();
    lock.current = true;
    try {
      if (keep) {
        if (!auth.user?.uid || !school?.id) throw new Error('missing-draft-owner');
        await keepPostDraft(AsyncStorage, scope, { boardId, title, content, tagsRaw, anonymous });
      } else {
        await removePostDraft(AsyncStorage, scope, restored.current);
      }
      if (active.current) setLeaving({ action });
    } catch {
      if (active.current) setFormError('無法更新這台裝置的草稿，內容仍在編輯器中。');
    } finally {
      lock.current = false;
    }
  };

  const keepAndLeave = async () => {
    if (lock.current || !active.current) return;
    lock.current = true;
    try {
      if (!auth.user?.uid || !school?.id) throw new Error('missing-draft-owner');
      await keepPostDraft(AsyncStorage, scope, { boardId, title, content, tagsRaw, anonymous });
      if (active.current) setLeaving({ action: null });
    } catch {
      if (active.current) setFormError('無法更新這台裝置的草稿，內容仍在編輯器中。');
    } finally {
      lock.current = false;
    }
  };

  const pickImage = async () => {
    setMediaError('');
    if (drafts.length >= MAX_MEDIA) {
      setMediaError(`最多 ${MAX_MEDIA} 張照片`);
      return;
    }
    try {
      const file = await storage.pickImage({ quality: 0.85 });
      if (!file || !active.current) return;
      setDrafts((prev) => [...prev, { uri: file.uri, mime: file.type, uploading: false }]);
    } catch {
      if (active.current) setMediaError('無法開啟相簿');
    }
  };

  const removeDraft = (uri: string) => {
    setDrafts((prev) => prev.filter((d) => d.uri !== uri));
    setUploadFailed(false);
  };

  const uploadDrafts = async (uid: string, sid: string): Promise<string[]> => {
    const out: string[] = [];
    for (let i = 0; i < drafts.length; i++) {
      if (!active.current) throw new Error('editor-changed');
      const d = drafts[i];
      if (d.uploaded) {
        out.push(d.uploaded);
        continue;
      }
      setDrafts((prev) => prev.map((x) => (x.uri === d.uri ? { ...x, uploading: true } : x)));
      try {
        const res = await uploadCampusMedia({ scope: 'posts', schoolId: sid, uid, uri: d.uri, mime: d.mime });
        out.push(res.url);
        setDrafts((prev) =>
          prev.map((x) => (x.uri === d.uri ? { ...x, uploaded: res.url, uploading: false } : x)),
        );
      } catch (e) {
        setDrafts((prev) => prev.map((x) => (x.uri === d.uri ? { ...x, uploading: false } : x)));
        throw Object.assign(new Error('upload'), { upload: true });
      }
    }
    return out;
  };

  const requireSignedBoard = (board: CampusBoard, bid: string) => {
    setBoardId(bid);
    setBoards((previous) => [...previous.filter((item) => item.id !== bid), board]);
  };

  const submit = async () => {
    setFormError('');
    setUploadFailed(false);
    const uid = auth.user?.uid;
    const sid = school?.id;
    if (isFirebaseMockMode() || !uid || !sid) {
      setFormError('目前無法發表，請確認登入與學校。');
      return;
    }
    const bid = boardId.trim();
    if (!bid) {
      setFormError('請選擇發表到的看板');
      return;
    }
    // A signed-only board never accepts an anonymous post: switch the byline first.
    if (signedOnly && anonymous) {
      setByline({ boardId, anonymous: false, explicit: true });
      setBylineEdited(true);
      return;
    }
    if (!title.trim()) {
      setFormError('請填寫標題');
      return;
    }
    if (!content.trim() && drafts.length === 0) {
      setFormError('請填寫內容或加入照片');
      return;
    }
    const tags = tagsRaw
      .split(/[,，、\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, MAX_TAGS);

    if (lock.current || !active.current || published) return;
    lock.current = true;
    setSending(true);
    try {
      if (!selectedBoard) {
        // An unlisted board code: confirm the board and its posting policy first.
        const board = await getBoardById(sid, bid);
        if (!active.current) return;
        if (!board || board.id !== bid) {
          setFormError('這個看板已不存在或無法使用。');
          return;
        }
        if (board.requiresSignedPosts === true) {
          requireSignedBoard(board, bid);
          return;
        }
      }
      if (!active.current) return;
      const mediaUrls = drafts.length > 0 ? await uploadDrafts(uid, sid) : [];
      if (!active.current) return;
      let aliasSnap: string | undefined;
      if (anonymous) {
        try {
          aliasSnap = await getOrCreateBoardAlias(uid, sid, bid);
        } catch {
          aliasSnap = '匿名使用者';
        }
      }
      if (!active.current) return;
      const postRef = await createCampusPost({
        schoolId: sid,
        boardId: bid,
        title: title.trim(),
        content: content.trim(),
        anonymous,
        tags,
        mediaUrls,
        ...(anonymous ? { aliasSnapshot: aliasSnap } : { authorUid: uid }),
      });
      try {
        await removePostDraft(AsyncStorage, scope, restored.current);
      } catch {
        // A failed local cleanup cannot reverse a confirmed publication.
      }
      if (!active.current) return;
      try {
        const { emitPostCreated } = await import('../../services/campusEventBus');
        emitPostCreated({ userId: uid, groupId: bid, postId: postRef.id });
      } catch {
        /* bus is optional */
      }
      if (!active.current) return;
      restored.current = null;
      setTitle('');
      setContent('');
      setTagsRaw('');
      setDrafts([]);
      setPublishedId(postRef.id);
    } catch (e: any) {
      if (active.current && anonymous && e?.code?.endsWith?.('permission-denied')) {
        const latest = await getBoardById(sid, bid).catch(() => null);
        if (!active.current) return;
        if (latest?.requiresSignedPosts === true) {
          requireSignedBoard(latest, bid);
          return;
        }
      }
      if (!active.current) return;
      if (e?.upload) setUploadFailed(true);
      else setFormError('貼文未發表，內容仍保留，請重試。');
    } finally {
      lock.current = false;
      if (active.current) setSending(false);
    }
  };

  const page = { flex: 1, backgroundColor: theme.colors.bg };
  const pad = { padding: 20, gap: 20, paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 32 };

  if (publishedId) {
    return (
      <View style={[page, { padding: 20 }]}>
        <StatePanel
          kind="done"
          title="貼文已發布"
          testID="post-published"
          primaryAction={{
            label: '返回交流',
            onPress: () => {
              if (active.current && navigation?.isFocused?.() !== false) navigation?.goBack?.();
            },
          }}
          secondaryAction={{
            label: '查看貼文',
            onPress: () => {
              const next = { postId: publishedId, schoolId: school?.id };
              if (navigation?.replace) navigation.replace('PostDetail', next);
              else navigation?.navigate?.('PostDetail', next);
            },
          }}
        />
      </View>
    );
  }

  const noBoards = !routeBoardId && boardsState === 'ready' && boards.length === 0 && !boardId;
  if (noBoards) {
    return (
      <View style={[page, { padding: 20 }]}>
        <StatePanel
          kind="empty"
          title="尚無可發表的看板"
          primaryAction={{ label: '返回交流', onPress: () => navigation?.goBack?.() }}
          secondaryAction={{ label: '重新讀取看板', onPress: () => setBoardsAttempt((n) => n + 1) }}
        />
      </View>
    );
  }

  const boardLabel = selectedBoard?.name ?? (boardId || '');
  const lockedBoard = !!routeBoardId;
  const showDraftOffer =
    availableDraft && !dirty && (!boardId || boardId === availableDraft.boardId) ? availableDraft : null;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={page}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={pad}>
        {signedOnly ? (
          <Text accessibilityRole="header" style={styles.signedHeading}>此看板使用署名發表</Text>
        ) : null}
        {showDraftOffer ? (
          <EntryRow
            name={`繼續上次草稿${showDraftOffer.title ? ' · ' + showDraftOffer.title : ''}`}
            icon="document-text-outline"
            onPress={() => resumeDraft(showDraftOffer)}
          />
        ) : null}
        {boardsState === 'error' && !lockedBoard ? (
          <StatePanel
            kind="error"
            title="看板讀取失敗"
            variant="plain"
            secondaryAction={{ label: '重新讀取看板', onPress: () => setBoardsAttempt((n) => n + 1) }}
          />
        ) : null}
        <FieldPicker
          label="發表到"
          value={boardLabel}
          placeholder={boardsState === 'loading' ? '讀取中…' : '選擇看板'}
          onPress={lockedBoard || sending ? undefined : () => setBoardSheet(true)}
          testID="compose-board"
        />
        <FieldInput
          label="標題"
          value={title}
          onChangeText={(t) => setTitle(t.slice(0, MAX_TITLE))}
          placeholder="一句話描述你的貼文"
          maxLength={MAX_TITLE}
          editable={!sending}
          testID="compose-title"
        />
        <FieldTextarea
          label="內容"
          value={content}
          onChangeText={(t) => setContent(t.slice(0, MAX_BODY))}
          placeholder="想分享什麼？"
          rows={8}
          maxLength={MAX_BODY}
          editable={!sending}
          testID="compose-content"
        />
        <View style={{ gap: 12 }}>
          <EntryRow
            name="加入照片或檔案"
            icon="image-outline"
            disabled={sending || drafts.length >= MAX_MEDIA}
            onPress={() => void pickImage()}
            accessibilityHint={`最多 ${MAX_MEDIA} 張照片`}
          />
          {drafts.length > 0 ? (
            <View style={styles.mediaWrap}>
              {drafts.map((d, index) => (
                <View key={d.uri} style={styles.mediaCell}>
                  <Image source={{ uri: d.uri }} style={styles.mediaImg} accessibilityLabel={`照片 ${index + 1}`} />
                  {d.uploading ? (
                    <View style={styles.mediaOverlay}>
                      <ActivityIndicator color={theme.colors.onAccent} />
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`移除照片 ${index + 1}`}
                    hitSlop={10}
                    disabled={sending}
                    style={styles.mediaRemove}
                    onPress={() => removeDraft(d.uri)}
                  >
                    <Ionicons name="close" size={14} color={theme.colors.onAccent} />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          {mediaError ? <Text accessibilityRole="alert" style={styles.error}>{mediaError}</Text> : null}
        </View>
        {uploadFailed ? (
          <StatePanel
            kind="error"
            title="貼文圖片上傳失敗"
            variant="plain"
            secondaryAction={{ label: '重新上傳', onPress: () => void submit() }}
          />
        ) : null}
        <FieldPicker label="誰可以看到" value="同校成員" />
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>匿名發表</Text>
          <Switch
            accessibilityLabel="匿名發表"
            accessibilityHint={
              fromCreatorProfile && !signedOnly
                ? anonymous
                  ? '匿名貼文不會出現在個人作品中'
                  : '以你的帳號署名發表，並顯示在你的個人作品中'
                : undefined
            }
            value={!signedOnly && anonymous}
            disabled={signedOnly || sending}
            onValueChange={(value) => {
              setBylineEdited(true);
              setByline({ boardId, anonymous: value, explicit: true });
            }}
          />
        </View>
        {signedOnly ? (
          <Text accessibilityLiveRegion="polite" style={styles.byline}>
            發表署名：{publicByline || '正在讀取校園署名…'}
          </Text>
        ) : null}
        <FieldInput
          label="標籤"
          value={tagsRaw}
          onChangeText={setTagsRaw}
          editable={!sending}
          accessibilityHint={`以逗號分隔，最多 ${MAX_TAGS} 個`}
        />
        {formError ? <Text accessibilityRole="alert" style={styles.error}>{formError}</Text> : null}
        <View style={{ gap: 12 }}>
          <ActionButton
            label={sending ? '發表中…' : signedOnly && anonymous ? '改為署名發表' : '發表'}
            loading={sending}
            disabled={sending}
            onPress={submit}
            testID="compose-submit"
          />
          <ActionButton
            label="保留草稿"
            variant="secondary"
            disabled={sending}
            onPress={() => void keepAndLeave()}
          />
        </View>
      </ScrollView>

      <ActionSheet
        visible={boardSheet}
        title="發表到"
        items={[]}
        cancelLabel="返回"
        onClose={() => setBoardSheet(false)}
      >
        <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8 }}>
          {boards.map((b) => (
            <EntryRow
              key={b.id}
              name={b.name}
              selected={b.id === boardId}
              onPress={() => {
                changeBoard(b.id);
                setBoardSheet(false);
              }}
            />
          ))}
          <FieldInput
            label="看板代碼"
            value={boardId}
            onChangeText={changeBoard}
            placeholder="看板編號（例：general）"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!sending}
          />
        </ScrollView>
      </ActionSheet>

      <ActionSheet
        visible={exitSheet}
        title="保留這篇貼文草稿？"
        items={[
          { label: '離開並保留草稿', onPress: () => void leave(true) },
          { label: '放棄草稿', danger: true, onPress: () => void leave(false) },
        ]}
        cancelLabel="繼續編輯"
        onClose={closeExitSheet}
      />
    </KeyboardAvoidingView>
  );
}

const createStyles = () => StyleSheet.create({
  error: { color: theme.colors.danger, fontSize: 14, lineHeight: 22 },
  signedHeading: { fontSize: 18, lineHeight: 28, fontWeight: '600', color: theme.colors.text },
  byline: { fontSize: 14, lineHeight: 22, color: theme.colors.textSecondary },
  switchRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 12 },
  switchLabel: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text },
  mediaWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mediaCell: {
    width: 80,
    height: 80,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: theme.colors.surface2,
  },
  mediaImg: { width: '100%', height: '100%' },
  mediaOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: theme.colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaRemove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: theme.colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default PostComposeScreen;
