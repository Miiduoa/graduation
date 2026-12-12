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
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../state/auth';
import { useSchool } from '../../state/school';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../../ui/navigationTheme';
import { isFirebaseMockMode } from '../../firebase';
import { createCampusPost } from '../../services/feed';
import { getOrCreateBoardAlias } from '../../services/aliasService';
import { listBoards, type CampusBoard } from '../../services/boards';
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

type SavedDraft = { boardId: string; title: string; content: string; anonymous: boolean; tagsRaw: string };

function draftKey(uid: string | undefined, schoolId: string | undefined, creator: boolean) {
  if (!uid || !schoolId) return null;
  return `nuni.postComposeDraft.v1:${uid}:${schoolId}:${creator ? 'creator' : 'general'}`;
}

export function PostComposeScreen(props: any) {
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
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [anonymous, setAnonymous] = useState(routeDefaultAnon);
  const [tagsRaw, setTagsRaw] = useState('');
  const [drafts, setDrafts] = useState<LocalDraft[]>([]);
  const [sending, setSending] = useState(false);
  const [boardSheet, setBoardSheet] = useState(false);
  const [formError, setFormError] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [uploadFailed, setUploadFailed] = useState(false);
  const [publishedId, setPublishedId] = useState<string | null>(null);
  const [exitSheet, setExitSheet] = useState(false);
  const pendingExit = useRef<any>(null);
  const allowLeave = useRef(false);

  const key = draftKey(auth.user?.uid, school?.id, fromCreatorProfile);
  const dirty =
    !publishedId &&
    (title.trim().length > 0 || content.trim().length > 0 || drafts.length > 0 || tagsRaw.trim().length > 0);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (!live || !raw) return;
        const saved = JSON.parse(raw) as Partial<SavedDraft>;
        if (typeof saved.title === 'string') setTitle(saved.title);
        if (typeof saved.content === 'string') setContent(saved.content);
        if (typeof saved.tagsRaw === 'string') setTagsRaw(saved.tagsRaw);
        if (typeof saved.anonymous === 'boolean') setAnonymous(saved.anonymous);
        if (!routeBoardId && typeof saved.boardId === 'string') setBoardId(saved.boardId);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key, routeBoardId]);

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
        if (!live) return;
        setBoards(rows);
        setBoardsState('ready');
      } catch {
        if (!live) return;
        setBoards([]);
        setBoardsState('error');
      }
    })();
    return () => {
      live = false;
    };
  }, [school?.id, boardsAttempt]);

  const selectedBoard = useMemo(() => boards.find((b) => b.id === boardId), [boards, boardId]);

  useEffect(() => {
    if (!fromCreatorProfile && selectedBoard?.defaultAnonymous != null) {
      setAnonymous(selectedBoard.defaultAnonymous);
    }
  }, [fromCreatorProfile, selectedBoard?.defaultAnonymous]);

  // Dirty-exit guard: ask before discarding an unsaved post.
  useEffect(() => {
    const unsubscribe = navigation?.addListener?.('beforeRemove', (event: any) => {
      if (!dirty || allowLeave.current || sending) return;
      event.preventDefault();
      pendingExit.current = event.data?.action;
      setExitSheet(true);
    });
    return unsubscribe;
  }, [navigation, dirty, sending]);

  const leave = useCallback(() => {
    allowLeave.current = true;
    const action = pendingExit.current;
    pendingExit.current = null;
    setExitSheet(false);
    if (action) navigation?.dispatch?.(action);
    else navigation?.goBack?.();
  }, [navigation]);

  const saveDraft = async () => {
    if (key) {
      const value: SavedDraft = { boardId, title, content, anonymous, tagsRaw };
      await AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
    }
  };

  const clearDraft = async () => {
    if (key) await AsyncStorage.removeItem(key).catch(() => {});
  };

  const pickImage = async () => {
    setMediaError('');
    if (drafts.length >= MAX_MEDIA) {
      setMediaError(`最多 ${MAX_MEDIA} 張照片`);
      return;
    }
    try {
      const file = await storage.pickImage({ quality: 0.85 });
      if (!file) return;
      setDrafts((prev) => [...prev, { uri: file.uri, mime: file.type, uploading: false }]);
    } catch {
      setMediaError('無法開啟相簿');
    }
  };

  const removeDraft = (uri: string) => {
    setDrafts((prev) => prev.filter((d) => d.uri !== uri));
    setUploadFailed(false);
  };

  const uploadDrafts = async (uid: string, sid: string): Promise<string[]> => {
    const out: string[] = [];
    for (let i = 0; i < drafts.length; i++) {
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

    setSending(true);
    try {
      const mediaUrls = drafts.length > 0 ? await uploadDrafts(uid, sid) : [];
      let aliasSnap: string | undefined;
      if (anonymous) {
        try {
          aliasSnap = await getOrCreateBoardAlias(uid, sid, bid);
        } catch {
          aliasSnap = '匿名使用者';
        }
      }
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
        const { emitPostCreated } = await import('../../services/campusEventBus');
        emitPostCreated({ userId: uid, groupId: bid, postId: postRef.id });
      } catch {
        /* bus is optional */
      }
      await clearDraft();
      setTitle('');
      setContent('');
      setTagsRaw('');
      setDrafts([]);
      setPublishedId(postRef.id);
    } catch (e: any) {
      if (e?.upload) setUploadFailed(true);
      else setFormError('貼文未發表，內容仍保留，請重試。');
    } finally {
      setSending(false);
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
          primaryAction={{ label: '返回交流', onPress: () => navigation?.goBack?.() }}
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

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={page}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={pad}>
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
          onPress={lockedBoard || boards.length === 0 ? undefined : () => setBoardSheet(true)}
          testID="compose-board"
        />
        <FieldInput
          label="標題"
          value={title}
          onChangeText={(t) => setTitle(t.slice(0, MAX_TITLE))}
          maxLength={MAX_TITLE}
          editable={!sending}
          testID="compose-title"
        />
        <FieldTextarea
          label="內容"
          value={content}
          onChangeText={(t) => setContent(t.slice(0, MAX_BODY))}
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
            value={anonymous}
            onValueChange={setAnonymous}
            disabled={sending}
          />
        </View>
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
            label={sending ? '發表中…' : '發表'}
            loading={sending}
            disabled={sending}
            onPress={submit}
            testID="compose-submit"
          />
          <ActionButton
            label="保留草稿"
            variant="secondary"
            disabled={sending}
            onPress={async () => {
              await saveDraft();
              allowLeave.current = true;
              navigation?.goBack?.();
            }}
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
                setBoardId(b.id);
                setBoardSheet(false);
              }}
            />
          ))}
        </ScrollView>
      </ActionSheet>

      <ActionSheet
        visible={exitSheet}
        title="保留這篇貼文草稿？"
        items={[
          {
            label: '離開並保留草稿',
            onPress: async () => {
              await saveDraft();
              leave();
            },
          },
          {
            label: '放棄草稿',
            danger: true,
            onPress: async () => {
              await clearDraft();
              leave();
            },
          },
        ]}
        cancelLabel="繼續編輯"
        onClose={() => {
          pendingExit.current = null;
          setExitSheet(false);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const createStyles = () => StyleSheet.create({
  error: { color: theme.colors.danger, fontSize: 14, lineHeight: 22 },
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
