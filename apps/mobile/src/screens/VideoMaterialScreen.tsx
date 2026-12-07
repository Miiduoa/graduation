/**
 * Video Material Screen — 本地播放教材影片
 *
 * 取代 webview 看影片的體驗。達到觀看門檻時送出 companion signal。
 * 用 expo-av Video（已隨 Expo SDK 包含）；若不可用 fallback webview。
 */
import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, ActivityIndicator, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import {
  playbackSessionKey,
  playbackSeconds,
  playbackProgressPercent,
  resolvePlaybackDuration,
} from '../utils/videoPlaybackState';
import {
  CourseChipEmpty,
  CourseChipHeader,
  courseChipScrollContentStyle,
} from '../ui/courseChipShell';
import {
  TRONCLASS_DATA_DISABLED_MESSAGE,
  isTronClassDataFetchEnabled,
  isTronClassPuHostedUrl,
} from '../services/tronClassDataEnabled';

type RouteProps = {
  route?: {
    params?: {
      url?: string;
      title?: string;
      courseName?: string;
      materialId?: string;
      durationSeconds?: number;
    };
  };
};

let Video: any = null;
let ResizeMode: any = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const av = require('expo-av');
  Video = av?.Video;
  ResizeMode = av?.ResizeMode;
} catch {
  Video = null;
}

/** Media stays on a black canvas in both themes so video contrast is unchanged. */
const MEDIA_CANVAS = '#000000';
const MEDIA_CANVAS_FOREGROUND = '#FFFFFF';

export default function VideoMaterialScreen(props: RouteProps) {
  const params = props.route?.params;
  return (
    <VideoMaterialSession
      key={playbackSessionKey(params?.url, params?.materialId, params?.courseName)}
      {...props}
    />
  );
}

// A different material must not inherit the previous native player or completion state.
function VideoMaterialSession(props: RouteProps) {
  useThemeVersion();
  const navigation = useNavigation<any>();
  const url = props.route?.params?.url ?? '';
  const title = props.route?.params?.title ?? '影片教材';
  const courseName = props.route?.params?.courseName;
  const materialId = props.route?.params?.materialId;
  const expectedDuration = props.route?.params?.durationSeconds ?? 0;

  const goLeave = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    const tabNav = navigation.getParent();
    if (tabNav) {
      (tabNav as { navigate: (a: string, b?: object) => void }).navigate('學習', {
        screen: 'LearnHome',
      });
    }
  }, [navigation]);

  const [position, setPosition] = useState(0);
  const [nativeDuration, setNativeDuration] = useState(0);
  // Metadata estimates are display-only; only player-confirmed timing can mark completion.
  const duration = resolvePlaybackDuration(undefined, nativeDuration, expectedDuration);
  const [loaded, setLoaded] = useState(false);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [completedReported, setCompletedReported] = useState(false);

  // 觀看進度 ≥ 90% 視為達到門檻；companion signal 不提供持久化確認。
  useEffect(() => {
    if (completedReported || playbackFailed) return;
    if (playbackProgressPercent(position, nativeDuration) >= 90) {
      setCompletedReported(true);
      // 紀錄 companion signal
      (async () => {
        try {
          // Keep the lazy, asynchronous signal boundary without relying on native dynamic import support.
          await Promise.resolve();
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { onMaterialRead } =
            require('../services/companionHooks') as typeof import('../services/companionHooks');
          // Playback position can jump on seek; duration is not elapsed study time.
          // Do not create a study_session_logged event from unmeasured minutes.
          onMaterialRead({ materialId });
        } catch {
          /* swallow */
        }
      })();
    }
  }, [position, nativeDuration, completedReported, materialId, playbackFailed]);

  if (!url) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.colors.bg }}
        contentContainerStyle={[
          courseChipScrollContentStyle(false),
          { flexGrow: 1, paddingTop: theme.space.xl },
        ]}
      >
        <CourseChipHeader emoji="" eyebrow="影片教材" title="尚無有效播放網址" meta={courseName} />
        <CourseChipEmpty
          title="無法解析影片連結"
          body="請回到課程教材清單重新開啟這部影片。"
          primaryLabel="離開此頁"
          onPrimary={goLeave}
        />
      </ScrollView>
    );
  }

  if (isTronClassPuHostedUrl(url) && !isTronClassDataFetchEnabled()) {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.colors.bg }}
        contentContainerStyle={[
          courseChipScrollContentStyle(false),
          { flexGrow: 1, paddingTop: theme.space.xl },
        ]}
      >
        <CourseChipHeader emoji="" eyebrow="LMS" title="連線已關閉" meta={courseName} />
        <CourseChipEmpty
          title={TRONCLASS_DATA_DISABLED_MESSAGE}
          body="這部影片放在校方 LMS，目前無法在這裡播放；請到校方 LMS 觀看。"
          primaryLabel="離開此頁"
          onPrimary={goLeave}
        />
      </ScrollView>
    );
  }

  if (!Video || playbackFailed) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: theme.space.lg,
          gap: theme.space.sm,
          backgroundColor: theme.colors.bg,
        }}
      >
        <Ionicons
          name="videocam-off-outline"
          size={48}
          color={theme.colors.muted}
          accessible={false}
        />
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.h3, color: theme.colors.text, textAlign: 'center' }}
        >
          {playbackFailed ? '影片無法播放' : '本機播放器目前無法使用'}
        </Text>
        <Text
          style={{ ...theme.typography.bodySmall, color: theme.colors.muted, textAlign: 'center' }}
        >
          {playbackFailed
            ? '可以再試一次，或改用一般檢視器開啟。'
            : '可以改用一般檢視器開啟這部影片。'}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: theme.space.sm,
            marginTop: theme.space.sm,
          }}
        >
          {playbackFailed ? (
            <ActionPressable
              accessibilityRole="button"
              onPress={() => {
                // Remount the player; progress already confirmed stays as it was.
                setLoaded(false);
                setPlaybackFailed(false);
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: theme.space.md,
                justifyContent: 'center',
                borderRadius: theme.radius.md,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surfaceInteractive : theme.colors.surface,
              })}
            >
              <Text style={{ ...theme.typography.label, color: theme.colors.text }}>再試一次</Text>
            </ActionPressable>
          ) : null}
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="用一般檢視器開啟"
            onPress={() =>
              navigation.replace('CourseMaterialViewer', {
                url,
                title,
                kind: 'material',
                courseName,
              })
            }
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: theme.space.md,
              justifyContent: 'center',
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.accentHover : theme.colors.accent,
            })}
          >
            <Text style={{ ...theme.typography.label, color: theme.colors.onAccent }}>
              用一般檢視器開啟
            </Text>
          </ActionPressable>
        </View>
      </View>
    );
  }

  const progressPct = playbackProgressPercent(position, duration);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      {/* 影片區：維持純黑高對比媒體畫布 */}
      <View style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: MEDIA_CANVAS }}>
        <Video
          source={{ uri: url }}
          useNativeControls
          resizeMode={ResizeMode?.CONTAIN ?? 'contain'}
          shouldPlay
          onError={() => setPlaybackFailed(true)}
          onLoad={(s: { durationMillis?: number }) => {
            setNativeDuration((current) => resolvePlaybackDuration(s.durationMillis, current, 0));
            setLoaded(true);
          }}
          onPlaybackStatusUpdate={(s: {
            positionMillis?: number;
            durationMillis?: number;
            isLoaded?: boolean;
            error?: string;
          }) => {
            // Native playback can report a fatal error through an unloaded status as well as onError.
            if (s.isLoaded === false && s.error) {
              setPlaybackFailed(true);
              return;
            }
            if (s.isLoaded) {
              // A loaded native status is sufficient even if onLoad is delayed or omitted.
              setLoaded(true);
              const nextPosition = playbackSeconds(s.positionMillis);
              if (nextPosition !== undefined) setPosition(nextPosition);
              setNativeDuration((current) => resolvePlaybackDuration(s.durationMillis, current, 0));
            }
          }}
          style={{ flex: 1 }}
        />
        {!loaded && (
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: theme.colors.overlay,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ActivityIndicator
              testID="video-loading-indicator"
              accessibilityLabel="影片載入中"
              color={MEDIA_CANVAS_FOREGROUND}
            />
          </View>
        )}
      </View>

      {/* 進度與資訊 */}
      <View
        style={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingVertical: theme.space.md,
          backgroundColor: theme.colors.surface,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.separator,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ ...theme.typography.title3, color: theme.colors.text }}
        >
          {title}
        </Text>
        {courseName ? (
          <Text
            style={{
              ...theme.typography.footnote,
              color: theme.colors.textSecondary,
              marginTop: theme.space.xxs,
            }}
          >
            {courseName}
          </Text>
        ) : null}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="觀看進度"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(progressPct) }}
          style={{
            marginTop: theme.space.md,
            height: 6,
            backgroundColor: theme.colors.surface2,
            borderRadius: theme.radius.xs,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: 6,
              width: `${progressPct}%`,
              backgroundColor: completedReported ? theme.colors.success : theme.colors.accent,
              borderRadius: theme.radius.xs,
            }}
          />
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: theme.space.sm,
          }}
        >
          <Text
            style={{
              ...theme.typography.caption,
              color: theme.colors.muted,
              fontVariant: ['tabular-nums'],
            }}
          >
            進度 {Math.round(progressPct)}%
          </Text>
          {completedReported ? (
            <View
              accessibilityLiveRegion="polite"
              style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.xs }}
            >
              <Ionicons
                name="checkmark-circle"
                size={14}
                color={theme.colors.success}
                accessible={false}
              />
              <Text
                style={{
                  ...theme.typography.caption,
                  color: theme.colors.success,
                  fontWeight: '600',
                }}
              >
                已達觀看門檻
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
