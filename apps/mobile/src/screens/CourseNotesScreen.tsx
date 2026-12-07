/**
 * Course Notes Screen — 課程個人筆記本地化
 *
 * 學生可在每堂課寫筆記、加標籤、附截圖、匯出。
 * 資料經 useAsyncStorage（依帳號／學校 scoped key）寫入本地；未來同步 TronClass 或自家後端。
 */
import React, { useState, useCallback, useMemo } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Share,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useAsyncStorage } from '../hooks/useStorage';
import { getScopedStorageKey } from '../services/scopedStorage';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { FadeIn, useAnimateNextLayout, useStagger } from '../ui/motion';
import { CoursePageSkeleton } from './detailParts';

/** Room for the composer pinned to the bottom, so the last note is never hidden behind it. */
const COMPOSER_CLEARANCE = 200;

type RouteProps = {
  route?: {
    params?: {
      courseId?: string;
      courseName?: string;
    };
  };
};

interface CourseNote {
  id: string;
  text: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

/** One shared default (the storage hook reads it only when a key is loaded). */
const NOTES_STORAGE_OPTIONS: { defaultValue: CourseNote[] } = { defaultValue: [] };

export default function CourseNotesScreen(props: RouteProps) {
  useThemeVersion();
  const haptics = useHaptics();
  const animateNext = useAnimateNextLayout();
  const auth = useAuth();
  const { school } = useSchool();
  const courseId = props.route?.params?.courseId ?? 'default';
  const courseName = props.route?.params?.courseName ?? '課程筆記';

  const storageKey = useMemo(
    () =>
      getScopedStorageKey(`course-notes-${courseId}`, {
        uid: auth.user?.uid ?? null,
        schoolId: school?.id ?? auth.profile?.schoolId ?? null,
      }),
    [courseId, auth.user?.uid, school?.id, auth.profile?.schoolId],
  );

  const [notes, setNotes, notesLoading] = useAsyncStorage<CourseNote[]>(
    storageKey,
    NOTES_STORAGE_OPTIONS,
  );

  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [filterTag, setFilterTag] = useState<string | null>(null);

  // `true` only once this device accepted the write; on failure the list shows what is
  // really stored again.
  const persistNotes = useCallback(
    (updater: (prev: CourseNote[]) => CourseNote[]) => setNotes(updater),
    [setNotes],
  );
  const [saveError, setSaveError] = useState('');

  const tags = useMemo(() => {
    const set = new Set<string>();
    notes.forEach((n) => n.tags.forEach((t) => set.add(t)));
    return Array.from(set);
  }, [notes]);

  // A filter whose last note was deleted or edited away falls back to all notes,
  // instead of showing "no notes" while notes exist.
  const activeTag = filterTag && tags.includes(filterTag) ? filterTag : null;
  const filteredNotes = useMemo(() => {
    if (!activeTag) return notes;
    return notes.filter((n) => n.tags.includes(activeTag));
  }, [notes, activeTag]);

  const extractTags = (text: string): string[] => {
    const matches = text.match(/#[^\s#]+/g) ?? [];
    return matches.map((m) => m.slice(1));
  };

  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!draft.trim() || saving) return;
    haptics.commit();
    setSaving(true);
    const now = new Date().toISOString();
    const newTags = extractTags(draft);
    setSaveError('');
    animateNext();
    try {
      // Clear the draft only after this device accepted the write.
      const saved = editingId
        ? await persistNotes((prev) =>
            prev.map((n) =>
              n.id === editingId ? { ...n, text: draft, tags: newTags, updatedAt: now } : n,
            ),
          )
        : await persistNotes((prev) => [
            { id: `n_${Date.now()}`, text: draft, tags: newTags, createdAt: now, updatedAt: now },
            ...prev,
          ]);
      if (!saved) {
        // The text stays in the box (and the edit stays open) so nothing is lost.
        haptics.warning();
        setSaveError('沒有存到這台手機，內容仍在輸入框，請再試一次。');
        return;
      }
      setEditingId(null);
      setDraft('');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (n: CourseNote) => {
    setEditingId(n.id);
    setDraft(n.text);
  };

  const handleDelete = (id: string) => {
    Alert.alert('刪除筆記', '這則筆記將永久消失。', [
      { text: '取消', style: 'cancel' },
      {
        text: '刪除',
        style: 'destructive',
        onPress: async () => {
          haptics.destructive();
          setSaveError('');
          // The removed row collapses instead of vanishing.
          animateNext();
          const removed = await persistNotes((prev) => prev.filter((n) => n.id !== id));
          if (!removed) {
            // The note is back in the list: say it was not deleted.
            haptics.warning();
            setSaveError('這則筆記沒有刪除，請再試一次。');
          }
        },
      },
    ]);
  };

  const handleExport = async () => {
    // The button is disabled with no notes; this guard only covers a stale press.
    if (notes.length === 0) return;
    const text = notes
      .map(
        (n) =>
          `── ${new Date(n.createdAt).toLocaleString('zh-TW')} ──\n${n.text}\n標籤：${n.tags.map((t) => `#${t}`).join(' ') || '無'}`,
      )
      .join('\n\n');
    try {
      await Share.share({ message: `【${courseName} 筆記】\n\n${text}` });
    } catch {
      /* swallow */
    }
  };

  const canSave = Boolean(draft.trim()) && !notesLoading && !saving;
  const canExport = !notesLoading && notes.length > 0;
  const stagger = useStagger(!notesLoading && filteredNotes.length > 0);
  const chipStyle =
    (active: boolean) =>
    ({ pressed }: { pressed: boolean }) => ({
      paddingHorizontal: theme.space.md,
      minHeight: 44,
      justifyContent: 'center' as const,
      borderRadius: theme.radius.md,
      backgroundColor: active
        ? theme.colors.accent
        : pressed
          ? theme.colors.surfaceInteractive
          : theme.colors.surface,
      borderWidth: 1,
      borderColor: active ? theme.colors.accent : theme.colors.border,
    });
  const chipLabel = (active: boolean) => ({
    ...theme.typography.footnote,
    color: active ? theme.colors.onAccent : theme.colors.text,
    fontWeight: active ? ('700' as const) : ('500' as const),
  });

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View
        style={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingVertical: theme.space.sm,
          backgroundColor: theme.colors.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.separator,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: theme.space.md,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.title3, color: theme.colors.text }}
            numberOfLines={1}
          >
            {courseName}
          </Text>
          <Text
            style={{
              ...theme.typography.caption,
              color: theme.colors.textSecondary,
              marginTop: theme.space.xxs,
            }}
          >
            {notesLoading ? '正在讀取筆記…' : `${notes.length} 則筆記 · 只存在這台裝置`}
          </Text>
        </View>
        <ActionPressable
          onPress={handleExport}
          hitSlop={8}
          pressScale={1}
          disabled={!canExport}
          accessibilityRole="button"
          accessibilityLabel="匯出筆記"
          accessibilityHint={notes.length === 0 ? '還沒有筆記可以匯出' : undefined}
          accessibilityState={{ disabled: !canExport }}
          style={({ pressed }) => ({
            minWidth: 44,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: theme.radius.md,
            backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
          })}
        >
          <Ionicons
            name="share-outline"
            size={22}
            color={canExport ? theme.colors.accent : theme.colors.disabledText}
            accessible={false}
          />
        </ActionPressable>
      </View>

      {notesLoading ? (
        <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
          <CoursePageSkeleton
            label="正在讀取筆記"
            heading={false}
            groups={1}
            rows={3}
            leading={false}
          />
        </View>
      ) : (
        <>
          {tags.length > 0 && (
            <View
              style={{
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.colors.separator,
                backgroundColor: theme.colors.bg,
              }}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  paddingHorizontal: theme.layout.screenHorizontalPadding,
                  paddingVertical: theme.space.sm,
                  gap: theme.space.sm,
                }}
              >
                <ActionPressable
                  onPress={() => {
                    if (!activeTag) return;
                    haptics.selection();
                    setFilterTag(null);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: !activeTag }}
                  style={chipStyle(!activeTag)}
                >
                  <Text style={chipLabel(!activeTag)}>全部</Text>
                </ActionPressable>
                {tags.map((t) => {
                  const active = activeTag === t;
                  return (
                    <ActionPressable
                      key={t}
                      onPress={() => {
                        haptics.selection();
                        setFilterTag(active ? null : t);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={chipStyle(active)}
                    >
                      <Text style={chipLabel(active)}>#{t}</Text>
                    </ActionPressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.layout.screenHorizontalPadding,
              paddingTop: theme.space.md,
              paddingBottom: COMPOSER_CLEARANCE,
            }}
          >
            {filteredNotes.length === 0 ? (
              <View
                style={{
                  paddingVertical: theme.space.xl,
                  alignItems: 'center',
                  gap: theme.space.sm,
                }}
              >
                <Ionicons
                  name="document-text-outline"
                  size={32}
                  color={theme.colors.muted}
                  accessible={false}
                />
                <Text
                  style={{
                    ...theme.typography.bodySmall,
                    color: theme.colors.textSecondary,
                    textAlign: 'center',
                  }}
                >
                  還沒有筆記；在下方輸入第一則，可用 #標籤 分類。
                </Text>
              </View>
            ) : (
              <View style={{ gap: theme.space.sm }}>
                <Text
                  accessibilityRole="header"
                  style={{
                    ...theme.typography.caption,
                    color: theme.colors.textSecondary,
                    fontWeight: '600',
                  }}
                >
                  {activeTag
                    ? `#${activeTag} · ${filteredNotes.length} 則`
                    : `所有筆記（${filteredNotes.length}）`}
                </Text>
                <View
                  style={{
                    backgroundColor: theme.colors.surface,
                    borderRadius: theme.radius.lg,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    overflow: 'hidden',
                  }}
                >
                  {filteredNotes.map((n, idx) => {
                    const slot = stagger(idx);
                    return (
                      <FadeIn
                        key={n.id}
                        delay={slot.delay}
                        disabled={slot.disabled}
                        style={{
                          padding: theme.space.md,
                          borderTopWidth: idx === 0 ? 0 : StyleSheet.hairlineWidth,
                          borderTopColor: theme.colors.separator,
                        }}
                      >
                        <Text style={{ ...theme.typography.bodySmall, color: theme.colors.text }}>
                          {n.text}
                        </Text>
                        {n.tags.length > 0 && (
                          <View
                            style={{
                              flexDirection: 'row',
                              gap: theme.space.xs,
                              flexWrap: 'wrap',
                              marginTop: theme.space.sm,
                            }}
                          >
                            {n.tags.map((t) => (
                              <Text
                                key={t}
                                style={{
                                  ...theme.typography.caption,
                                  fontWeight: '600',
                                  color: theme.colors.accent,
                                  backgroundColor: theme.colors.accentSoft,
                                  paddingHorizontal: theme.space.sm,
                                  paddingVertical: theme.space.xxs,
                                  borderRadius: theme.radius.sm,
                                  overflow: 'hidden',
                                }}
                              >
                                #{t}
                              </Text>
                            ))}
                          </View>
                        )}
                        <View
                          style={{
                            flexDirection: 'row',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginTop: theme.space.xs,
                          }}
                        >
                          <Text style={{ ...theme.typography.caption, color: theme.colors.muted }}>
                            {new Date(n.updatedAt).toLocaleString('zh-TW')}
                          </Text>
                          <View style={{ flexDirection: 'row', gap: theme.space.xs }}>
                            <ActionPressable
                              onPress={() => handleEdit(n)}
                              pressScale={1}
                              accessibilityRole="button"
                              accessibilityLabel={`編輯筆記：${notePreview(n.text)}`}
                              style={({ pressed }) => noteAction(pressed)}
                            >
                              <Text
                                style={{
                                  ...theme.typography.footnote,
                                  fontWeight: '600',
                                  color: theme.colors.accent,
                                }}
                              >
                                編輯
                              </Text>
                            </ActionPressable>
                            <ActionPressable
                              onPress={() => handleDelete(n.id)}
                              pressScale={1}
                              accessibilityRole="button"
                              accessibilityLabel={`刪除筆記：${notePreview(n.text)}`}
                              style={({ pressed }) => noteAction(pressed)}
                            >
                              <Text
                                style={{
                                  ...theme.typography.footnote,
                                  fontWeight: '600',
                                  color: theme.colors.danger,
                                }}
                              >
                                刪除
                              </Text>
                            </ActionPressable>
                          </View>
                        </View>
                      </FadeIn>
                    );
                  })}
                </View>
              </View>
            )}
          </ScrollView>
        </>
      )}

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: theme.colors.surface,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingVertical: theme.space.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.colors.separator,
        }}
      >
        {saveError ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={{
              ...theme.typography.footnote,
              color: theme.colors.danger,
              marginBottom: theme.space.xs,
            }}
          >
            {saveError}
          </Text>
        ) : null}
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="寫筆記…可用 #標籤"
          placeholderTextColor={theme.colors.muted}
          accessibilityLabel={editingId ? '編輯筆記內容' : '新筆記內容'}
          multiline
          editable={!notesLoading && !saving}
          style={{
            ...theme.typography.bodySmall,
            backgroundColor: theme.colors.bg,
            borderRadius: theme.radius.md,
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingHorizontal: theme.space.sm,
            paddingVertical: theme.space.sm,
            color: theme.colors.text,
            minHeight: 48,
            maxHeight: 120,
            textAlignVertical: 'top',
          }}
        />
        <View style={{ flexDirection: 'row', gap: theme.space.sm, marginTop: theme.space.sm }}>
          {editingId ? (
            <ActionPressable
              onPress={() => {
                setEditingId(null);
                setDraft('');
                setSaveError('');
              }}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="取消編輯"
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: theme.space.md,
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              })}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.textSecondary }}>
                取消
              </Text>
            </ActionPressable>
          ) : null}
          <ActionPressable
            onPress={() => void handleSave()}
            disabled={!canSave}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canSave, busy: saving }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              borderRadius: theme.radius.md,
              backgroundColor: !canSave
                ? theme.colors.disabledBg
                : pressed
                  ? theme.colors.accentHover
                  : theme.colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text
              style={{
                ...theme.typography.label,
                color: canSave ? theme.colors.onAccent : theme.colors.disabledText,
              }}
            >
              {saving ? '正在儲存…' : editingId ? '更新筆記' : '加入筆記'}
            </Text>
          </ActionPressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** The first words of a note, so each row's 編輯／刪除 has its own spoken name. */
function notePreview(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 20 ? `${line.slice(0, 20)}…` : line;
}

function noteAction(pressed: boolean) {
  return {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: theme.space.sm,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    borderRadius: theme.radius.sm,
    backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
  };
}
