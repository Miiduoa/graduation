/**
 * Course Material Viewer — 本地 in-app 開教材檔案／PDF／HTML 連結。
 *
 * 目標：把所有「請到 TronClass 查看」的跳出行為，改成在 APP 內直接看。
 * 使用 `PuWebView`（react-native-webview）載入；內含 LMS／玩課雲請求過濾。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  TRONCLASS_DATA_DISABLED_MESSAGE,
  isTronClassPuHostedUrl,
  isTronClassDataFetchEnabled,
} from '../services/tronClassDataEnabled';
import { materialFailureMessage } from '@campus/shared/src/materialAccess';
import { PuWebView } from '../ui/PuWebView';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { StatusLine } from './detailParts';

type RouteProps = {
  route?: {
    params?: {
      url?: string;
      title?: string;
      /** material / quiz / score / homework */
      kind?: 'material' | 'quiz' | 'score' | 'homework' | 'attempt';
      courseName?: string;
    };
  };
  /** 少用：測試或極簡宿主未掛 NavigationContainer 時，可傳 `{ goBack }` 備援。 */
  navigation?: { goBack: () => void };
};

export default function CourseMaterialViewerScreen(props: RouteProps) {
  useThemeVersion();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const url = props.route?.params?.url ?? '';
  const title = props.route?.params?.title ?? '教材';
  const kind = props.route?.params?.kind ?? 'material';
  const courseName = props.route?.params?.courseName;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const activeRevision = useRef(0);
  const loadFailed = useRef(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => {
      // Unknown result: do not guess the cause; keep retry and the way back.
      setError('載入等得有點久，請再試一次，或返回課程。');
      setLoading(false);
    }, 30000);
    return () => clearTimeout(timer);
  }, [loading, revision]);
  // Shown in place once a blocked LMS link is tapped inside the page.
  const [tronClassNavBlocked, setTronClassNavBlocked] = useState(false);

  const kindIcon = useMemo(() => {
    switch (kind) {
      case 'quiz':
      case 'attempt':
        return 'help-circle-outline';
      case 'score':
        return 'stats-chart-outline';
      case 'homework':
        return 'document-text-outline';
      default:
        return 'albums-outline';
    }
  }, [kind]);

  const handleShare = async () => {
    Alert.alert(
      '請從課程分享教材',
      '為了保護課程檔案，這裡不分享可能含有存取憑證的網址。請回教材清單分享教材入口；需要另存時，請使用校方系統的下載功能。',
    );
  };

  const goLeave = useCallback(() => {
    if (typeof navigation.canGoBack === 'function' && navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    if (props.navigation?.goBack) {
      props.navigation.goBack();
      return;
    }
    const tabNav = typeof navigation.getParent === 'function' ? navigation.getParent() : undefined;
    if (tabNav) {
      tabNav.navigate('學習', { screen: 'LearnHome' });
    }
  }, [navigation, props.navigation]);

  const solidButton = ({ pressed }: { pressed: boolean }) => ({
    minHeight: 44,
    paddingHorizontal: theme.space.lg,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
    borderRadius: theme.radius.md,
  });
  const solidLabel = { ...theme.typography.label, color: theme.colors.onAccent };
  const iconButton = ({ pressed }: { pressed: boolean }) => ({
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderRadius: theme.radius.md,
    backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
  });

  if (!url) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.bg,
          padding: theme.space.lg,
          paddingTop: Math.max(insets.top, theme.space.lg),
          gap: theme.space.md,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.h3, color: theme.colors.text, textAlign: 'center' }}
        >
          無法開啟這份教材
        </Text>
        <Text
          style={{
            ...theme.typography.bodySmall,
            color: theme.colors.textSecondary,
            textAlign: 'center',
          }}
        >
          沒有提供檔案連結。
        </Text>
        <ActionPressable
          onPress={goLeave}
          accessibilityRole="button"
          accessibilityLabel="返回上一頁"
          style={solidButton}
        >
          <Text style={solidLabel}>返回</Text>
        </ActionPressable>
      </View>
    );
  }

  if (isTronClassPuHostedUrl(url) && !isTronClassDataFetchEnabled()) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.bg,
          padding: theme.space.lg,
          paddingTop: Math.max(insets.top, theme.space.lg),
          gap: theme.space.md,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.h3, color: theme.colors.text, textAlign: 'center' }}
        >
          LMS（TronClass）已關閉
        </Text>
        <Text
          style={{
            ...theme.typography.bodySmall,
            color: theme.colors.textSecondary,
            textAlign: 'center',
          }}
        >
          {TRONCLASS_DATA_DISABLED_MESSAGE}
        </Text>
        <ActionPressable
          onPress={goLeave}
          accessibilityRole="button"
          accessibilityLabel="返回上一頁"
          style={solidButton}
        >
          <Text style={solidLabel}>返回</Text>
        </ActionPressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      {/* 頂部資訊條（此畫面 headerShown: false，需自帶返回與 Safe Area） */}
      <View
        style={{
          backgroundColor: theme.colors.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.separator,
          paddingTop: Math.max(insets.top, theme.space.sm),
          paddingBottom: theme.space.sm,
          paddingHorizontal: theme.space.sm,
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space.xs,
        }}
      >
        <ActionPressable
          onPress={goLeave}
          hitSlop={8}
          pressScale={1}
          accessibilityRole="button"
          accessibilityLabel="返回上一頁"
          style={iconButton}
        >
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} accessible={false} />
        </ActionPressable>
        <Ionicons
          name={kindIcon as never}
          size={20}
          color={theme.colors.accent}
          accessible={false}
        />
        <View style={{ flex: 1 }}>
          <Text
            accessibilityRole="header"
            style={{ ...theme.typography.h3, color: theme.colors.text }}
            numberOfLines={1}
          >
            {title}
          </Text>
          {courseName ? (
            <Text
              style={{ ...theme.typography.caption, color: theme.colors.textSecondary }}
              numberOfLines={1}
            >
              {courseName}
            </Text>
          ) : null}
        </View>
        <ActionPressable
          onPress={handleShare}
          hitSlop={8}
          pressScale={1}
          accessibilityRole="button"
          accessibilityLabel="分享此教材連結"
          style={iconButton}
        >
          <Ionicons name="share-outline" size={20} color={theme.colors.accent} accessible={false} />
        </ActionPressable>
      </View>

      <View
        style={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingVertical: theme.space.sm,
          backgroundColor: theme.colors.surfaceMuted,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.separator,
          gap: theme.space.xs,
        }}
      >
        {/* Honesty-critical: reading here never counts as finishing coursework. */}
        <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
          這裡只供閱讀，不算完成作業；繳交與正式紀錄請到校方系統。
        </Text>
        {tronClassNavBlocked ? (
          <StatusLine
            tone="warning"
            live={false}
          >{`${TRONCLASS_DATA_DISABLED_MESSAGE}，頁面裡的 LMS 連結無法開啟。`}</StatusLine>
        ) : null}
      </View>
      {/* 主內容（PuWebView 內建 LMS／玩課雲請求過濾） */}
      <View style={{ flex: 1 }}>
        {loading && (
          // A slim status strip over the page; the web content keeps its own layout.
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="正在載入教材"
            accessibilityState={{ busy: true }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              minHeight: 36,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: theme.space.sm,
              paddingHorizontal: theme.space.md,
              backgroundColor: theme.colors.accentSoft,
              zIndex: 2,
            }}
          >
            <ActivityIndicator size="small" color={theme.colors.accent} />
            <Text style={{ ...theme.typography.footnote, color: theme.colors.textSecondary }}>
              正在載入教材…
            </Text>
          </View>
        )}
        <PuWebView
          key={revision}
          source={{ uri: url }}
          originWhitelist={['*']}
          sharedCookiesEnabled
          onTronClassNavigationBlocked={() => setTronClassNavBlocked(true)}
          onLoadStart={() => {
            if (revision !== activeRevision.current) return;
            loadFailed.current = false;
            setLoading(true);
          }}
          onLoad={() => {
            if (revision !== activeRevision.current || loadFailed.current) return;
            setError(null);
            setLoading(false);
          }}
          onLoadEnd={() => {
            if (revision !== activeRevision.current) return;
            setLoading(false);
          }}
          onError={(e: { nativeEvent?: { description?: string } }) => {
            if (revision !== activeRevision.current) return;
            loadFailed.current = true;
            setError(materialFailureMessage(new TypeError(e?.nativeEvent?.description)));
            setLoading(false);
          }}
          onHttpError={(event: { nativeEvent: { statusCode: number } }) => {
            if (revision !== activeRevision.current) return;
            loadFailed.current = true;
            setError(materialFailureMessage({ status: event.nativeEvent.statusCode }));
            setLoading(false);
          }}
          style={{ flex: 1 }}
        />
        {error && (
          <View
            style={{
              position: 'absolute',
              bottom: Math.max(insets.bottom ?? 0, theme.space.lg),
              left: theme.layout.screenHorizontalPadding,
              right: theme.layout.screenHorizontalPadding,
              padding: theme.space.md,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.lg,
              borderWidth: 1,
              borderColor: theme.colors.danger,
              gap: theme.space.md,
            }}
          >
            <StatusLine tone="danger">{error}</StatusLine>
            <View style={{ flexDirection: 'row', gap: theme.space.sm }}>
              <ActionPressable
                accessibilityRole="button"
                onPress={() => {
                  activeRevision.current += 1;
                  loadFailed.current = false;
                  setError(null);
                  setLoading(true);
                  setRevision(activeRevision.current);
                }}
                style={(state) => ({ ...solidButton(state), flex: 1 })}
              >
                <Text style={solidLabel}>再試一次</Text>
              </ActionPressable>
              <ActionPressable
                accessibilityRole="button"
                onPress={goLeave}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 44,
                  justifyContent: 'center',
                  alignItems: 'center',
                  borderRadius: theme.radius.md,
                  backgroundColor: pressed
                    ? theme.colors.surfaceInteractive
                    : theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                })}
              >
                <Text style={{ ...theme.typography.label, color: theme.colors.text }}>
                  返回課程
                </Text>
              </ActionPressable>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}
