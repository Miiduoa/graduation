import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { School } from '@campus/shared/src';
import {
  matchingSchoolEnglishName,
  normalizeSchoolQuery,
  searchSchools,
} from '@campus/shared/src/schools';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useSchool } from '../state/school';
import { fetchSchoolDirectory } from '../services/schoolDirectory';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useHaptics } from '../ui/haptics';
import { StatePanel } from '../ui/kit';
import { useEffectiveFontScale } from '../ui/useEffectiveFontScale';

export function SchoolBrowsingControl({
  compact = false,
  variant,
  destination,
}: {
  compact?: boolean;
  /**
   * `masthead`: a one-line school pill for a page header; the switching note moves into the sheet.
   * `scope`: the 校園 tab's campus row (map icon + school name, 16/24), no caption.
   */
  variant?: 'masthead' | 'scope';
  destination?: { title: string; onChoose: (schoolId: string) => void; onCancel: () => void };
}) {
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const s = useThemeStyleSheet(createStyles);
  const { school, setSelection } = useSchool();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<School[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [searchFocused, setSearchFocused] = useState(false);
  const { height } = useWindowDimensions();
  const fontScale = useEffectiveFontScale();
  const compactSearch = searchFocused && (fontScale >= 1.5 || height < 520);
  const searchInput = useRef<TextInput>(null);
  const resultsList = useRef<FlatList<School>>(null);
  const picking = useRef(false);

  const visible = open || !!destination;
  useEffect(() => {
    if (!visible) return;
    let active = true;
    void fetchSchoolDirectory().then(
      (schools) => {
        if (active) setDirectory(schools);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [visible, attempt]);

  const matches = useMemo(() => {
    const found = searchSchools(query, directory ?? []);
    return normalizeSchoolQuery(query)
      ? found
      : [...found].sort((a, b) => Number(b.id === school.id) - Number(a.id === school.id));
  }, [query, directory, school.id]);
  useEffect(() => {
    resultsList.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query]);
  const closePicker = () => {
    if (picking.current) return;
    Keyboard.dismiss();
    if (destination) destination.onCancel();
    else setOpen(false);
  };

  const closeControl = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={destination ? `取消開啟${destination.title}` : '關閉校園選擇'}
      onPress={closePicker}
      style={({ pressed }) => [s.button, pressed && s.pressed]}
    >
      <Text style={s.buttonText}>{destination ? '取消' : '關閉'}</Text>
    </Pressable>
  );

  const picker = (
    <SafeAreaView style={s.modal}>
      <KeyboardAvoidingView
        style={s.modalContent}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {!compactSearch && (
          <View style={s.modalHeading}>
            <Text accessibilityRole="header" style={s.modalTitle}>
              {destination ? `選擇校園 · ${destination.title}` : '選擇瀏覽校園'}
            </Text>
            {closeControl}
          </View>
        )}
        <View style={compactSearch && s.compactSearchBar}>
          <View
            style={[
              s.searchBox,
              compactSearch && s.compactSearchBox,
              searchFocused && s.searchFocused,
            ]}
          >
            <TextInput
              testID="school-picker-search"
              ref={searchInput}
              accessibilityLabel="搜尋學校"
              accessibilityHint={
                destination
                  ? `選擇學校後，直接開啟該校的${destination.title}。`
                  : '切換公開校園資訊，已登入的學校帳號與個人資料權限會維持原設定。'
              }
              placeholder="搜尋學校名稱或代碼"
              placeholderTextColor={theme.colors.muted}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onSubmitEditing={() => Keyboard.dismiss()}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
              selectionColor={theme.colors.accent}
              returnKeyType="search"
              style={s.search}
            />
            {query.length ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除學校搜尋"
                onPress={() => {
                  setQuery('');
                  searchInput.current?.focus();
                }}
                style={({ pressed }) => [s.clearSearch, pressed && s.pressed]}
              >
                <Text style={s.buttonText}>{compactSearch ? '×' : '清除'}</Text>
              </Pressable>
            ) : null}
          </View>
          {compactSearch && closeControl}
        </View>
        {directory === null && !error ? (
          <View style={{ padding: 28, gap: 12 }}>
            <ActivityIndicator color={theme.colors.accent} />
            <Text style={{ color: theme.colors.muted, textAlign: 'center' }}>
              正在讀取學校目錄…
            </Text>
          </View>
        ) : error ? (
          <View style={{ padding: 20 }}>
            <StatePanel
              kind="error"
              variant="plain"
              title="學校目錄暫時無法讀取"
              message="請檢查網路後重試。"
              primaryAction={{
                label: '重新讀取',
                onPress: () => {
                  setDirectory(null);
                  setError(false);
                  setAttempt((value) => value + 1);
                },
              }}
            />
          </View>
        ) : (
          <View style={s.results}>
            <Text
              accessibilityLiveRegion="polite"
              accessibilityLabel={
                compactSearch
                  ? `${matches.length} 所學校`
                  : `${matches.length} 所學校，點選後切換公開資訊`
              }
              style={s.resultCaption}
            >
              {matches.length} 所學校
            </Text>
            <FlatList
              ref={resultsList}
              data={matches}
              keyExtractor={(entry) => entry.id}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.resultList}
              ListEmptyComponent={
                <Text style={s.emptyResult}>找不到符合的學校</Text>
              }
              renderItem={({ item: entry }) => {
                const englishName = matchingSchoolEnglishName(entry, query);
                return (
                  <Pressable
                    accessibilityRole="button"
                    testID={`school-picker-option-${entry.id}`}
                    accessibilityLabel={`選擇${entry.name}`}
                    accessibilityHint={englishName ?? undefined}
                    accessibilityState={{ selected: entry.id === school.id }}
                    onPress={() => {
                      if (picking.current) return;
                      picking.current = true;
                      // Tick only when the campus actually changes.
                      if (entry.id !== school.id) haptics.selection();
                      destination?.onChoose(entry.id);
                      setSelection({
                        schoolId: entry.id,
                        code: entry.code,
                        schoolName: entry.name,
                        shortName: entry.shortName ?? null,
                        themeColor: entry.themeColor ?? null,
                        domains: entry.domains ?? null,
                      });
                      Keyboard.dismiss();
                      setOpen(false);
                    }}
                    style={({ pressed }) => [
                      s.schoolRow,
                      entry.id === school.id && s.selectedSchool,
                      pressed && s.pressed,
                    ]}
                  >
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text style={{ color: theme.colors.text, fontWeight: '600', fontSize: 15 }}>
                        {entry.name}
                      </Text>
                      {englishName && <Text style={s.englishName}>{englishName}</Text>}
                      {!!entry.code && <Text style={s.schoolCode}>{entry.code}</Text>}
                    </View>
                    {entry.id === school.id ? (
                      <Text style={s.selectedLabel}>目前選擇</Text>
                    ) : (
                      <Text
                        style={s.rowArrow}
                        accessibilityElementsHidden
                        importantForAccessibility="no"
                      >
                        →
                      </Text>
                    )}
                  </Pressable>
                );
              }}
            />
          </View>
        )}
        {!destination && !compactSearch && (
          <View style={s.modalFooter}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="完成校園選擇"
              onPress={closePicker}
              style={({ pressed }) => [s.doneButton, pressed && s.donePressed]}
            >
              <Text style={s.doneText}>完成</Text>
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
  if (destination) return picker;

  const openPicker = () => {
    picking.current = false;
    setQuery('');
    setDirectory(null);
    setError(false);
    setSearchFocused(false);
    setOpen(true);
  };
  const sheet = (
    <Modal
      visible={open}
      animationType={reducedMotion ? 'none' : 'slide'}
      presentationStyle="pageSheet"
      onRequestClose={closePicker}
    >
      {picker}
    </Modal>
  );

  if (variant === 'scope') {
    return (
      <>
        <Pressable
          accessibilityRole="button"
          accessible
          collapsable={false}
          testID="school-picker-open"
          accessibilityLabel={school.id ? `目前瀏覽${school.name}，選擇其他學校` : '選擇我的學校'}
          hitSlop={{ top: 4, bottom: 4 }}
          onPress={openPicker}
          style={({ pressed }) => [s.scopeChoice, pressed && s.mastheadPressed]}
        >
          <Ionicons name="map-outline" size={20} color={theme.colors.accent} />
          <Text numberOfLines={1} style={s.scopeName}>
            {school.id ? school.name : '選擇學校'}
          </Text>
        </Pressable>
        {sheet}
      </>
    );
  }

  if (variant === 'masthead') {
    return (
      <>
        {/* Pressable, not ActionPressable: a native-driver scale transform makes iOS
            hit-testing miss this 44pt control after a scroll (Maestro hideKeyboard). */}
        <Pressable
          accessibilityRole="button"
          accessible
          collapsable={false}
          testID="school-picker-open"
          accessibilityLabel={school.id ? `目前瀏覽${school.name}，選擇其他學校` : '選擇我的學校'}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 12 }}
          onPress={openPicker}
          style={({ pressed }) => [s.mastheadChoice, pressed && s.mastheadPressed]}
        >
          <Ionicons name="school-outline" size={15} color={theme.colors.accent} />
          <Text numberOfLines={1} style={s.mastheadName}>
            {school.id ? school.name : '選擇學校'}
          </Text>
          <Ionicons name="chevron-down" size={14} color={theme.colors.textSecondary} />
        </Pressable>
        {sheet}
      </>
    );
  }

  return (
    <>
      <View style={compact ? s.compactBrowsing : s.browsing}>
        <Pressable
          accessibilityRole="button"
          accessible
          collapsable={false}
          testID="school-picker-open"
          accessibilityLabel={school.id ? `目前瀏覽${school.name}，選擇其他學校` : '選擇我的學校'}
          accessibilityHint={
            compact
              ? undefined
              : '切換後，公開校園資訊會依學校更新。已登入的帳號、課班資格及校務資料權限不會跟著改變。'
          }
          onPress={openPicker}
          style={({ pressed }) => [
            s.schoolChoice,
            compact && s.compactChoice,
            pressed && s.pressed,
          ]}
        >
          <Text style={[s.schoolName, compact && s.compactSchoolName]}>
            {school.id ? school.name : '選擇我的學校'}
          </Text>
          <Text style={s.changeSchool}>
            {school.id ? (compact ? '切換' : '選擇其他學校') : '搜尋學校'}
          </Text>
        </Pressable>
      </View>
      {sheet}
    </>
  );
}

const createStyles = () =>
  StyleSheet.create({
    browsing: {
      paddingVertical: 14,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: theme.colors.border,
    },
    compactBrowsing: { flex: 1, minWidth: 0 },
    compactChoice: {
      minHeight: 44,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    compactSchoolName: { fontSize: 14, lineHeight: 22, flex: 1 },
    mastheadChoice: {
      minHeight: 44,
      alignSelf: 'stretch',
      maxWidth: 240,
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingLeft: 12,
      paddingRight: 10,
      borderRadius: theme.radius.full,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    scopeChoice: {
      minHeight: 44,
      alignSelf: 'flex-start',
      maxWidth: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    scopeName: { flexShrink: 1, color: theme.colors.text, fontSize: 16, lineHeight: 24, fontWeight: '500' },
    mastheadPressed: { backgroundColor: theme.colors.surfaceInteractive },
    mastheadName: {
      flexShrink: 1,
      color: theme.colors.text,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
    },
    eyebrow: { color: theme.colors.muted, fontSize: 12, fontWeight: '500' },
    schoolChoice: {
      minHeight: 50,
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 8,
      borderRadius: 6,
    },
    schoolName: {
      color: theme.colors.text,
      fontSize: 19,
      lineHeight: 28,
      fontWeight: '600',
      flexShrink: 1,
    },
    changeSchool: { color: theme.colors.accent, fontSize: 13, lineHeight: 22, fontWeight: '600' },
    browsingNote: { color: theme.colors.muted, fontSize: 12, lineHeight: 21 },
    pressed: { backgroundColor: theme.colors.surfaceInteractive },
    modal: { flex: 1, backgroundColor: theme.colors.bg },
    modalContent: { flex: 1 },
    modalHeading: {
      padding: 18,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    modalTitle: {
      color: theme.colors.text,
      fontSize: 22,
      lineHeight: 30,
      fontWeight: '600',
      flex: 1,
    },
    pickerNote: {
      paddingHorizontal: 20,
      paddingBottom: 14,
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 20,
    },
    button: {
      minHeight: 44,
      justifyContent: 'center',
      alignSelf: 'flex-start',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 6,
    },
    buttonText: { color: theme.colors.accent, fontSize: 14, lineHeight: 22, fontWeight: '600' },
    compactSearchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      paddingVertical: 8,
      gap: 4,
    },
    compactSearchBox: { flex: 1, minWidth: 0, marginHorizontal: 0 },
    searchBox: {
      marginHorizontal: 18,
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      borderRadius: 10,
      borderColor: theme.colors.border,
      borderWidth: 1,
      backgroundColor: theme.colors.surface,
    },
    searchFocused: { borderColor: theme.colors.accent },
    search: {
      flex: 1,
      minWidth: 0,
      minHeight: 50,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: theme.colors.text,
    },
    clearSearch: {
      minHeight: 44,
      minWidth: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 7,
      marginRight: 4,
    },
    results: { flex: 1 },
    resultCaption: {
      marginHorizontal: 20,
      paddingTop: 14,
      paddingBottom: 8,
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 20,
    },
    resultList: { paddingHorizontal: 18, paddingBottom: 20 },
    emptyResult: { color: theme.colors.muted, fontSize: 14, lineHeight: 23, paddingVertical: 20 },
    schoolRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 14,
      paddingHorizontal: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
      minHeight: 64,
    },
    englishName: { color: theme.colors.textSecondary, marginTop: 4, fontSize: 14, lineHeight: 21 },
    schoolCode: { color: theme.colors.muted, marginTop: 3, fontSize: 12 },
    selectedSchool: { borderLeftWidth: 2, borderLeftColor: theme.colors.accent, backgroundColor: theme.colors.surface2 },
    selectedLabel: { color: theme.colors.accent, fontSize: 12, fontWeight: '600', flexShrink: 1 },
    rowArrow: { color: theme.colors.muted, fontSize: 21 },
    modalFooter: {
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 12,
      marginTop: 'auto',
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    doneButton: {
      minHeight: 50,
      padding: 14,
      backgroundColor: theme.colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
    },
    donePressed: { backgroundColor: theme.colors.accentHover },
    doneText: { color: theme.colors.onAccent, fontSize: 15, lineHeight: 23, fontWeight: '600' },
  });
