import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { TODAY_COPY, type TodayClass } from '@campus/shared/src/pickNextAction';
import { normalizeCampusClassroomQuery } from '@campus/shared/src/campusClassroomLookup';
import {
  courseWorkNavForClass,
  todayCourseWorkNavigateTarget,
  type TimetableClassroomDestination,
} from '../hooks/timetableClassroomNav';
import { useTodayTimetableData, type TodayTimetableClass } from '../hooks/useTodayTimetableData';
import { ClassroomMapButton } from './ClassroomMapButton';
import { NextTimetableDayPreview } from './NextTimetableDayPreview';
import { todayClassTimeLabels } from '../utils/scheduleDisplayDays';
import { safeNavigate } from '../utils/safeNavigate';
import { AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { SkeletonPulse } from '../ui/motion';

export function nextLearningClass(
  classes: readonly (TodayClass & { courseWorkNav?: TimetableClassroomDestination })[],
  now: Date,
): (TodayClass & { courseWorkNav?: TimetableClassroomDestination }) | null {
  const current = now.getTime();
  if (!Number.isFinite(current)) return null;
  return (
    [...classes]
      .filter(
        (entry) =>
          Number.isFinite(entry.startAt) &&
          Number.isFinite(entry.endAt) &&
          entry.endAt > current &&
          entry.endAt > entry.startAt,
      )
      .sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt || a.id.localeCompare(b.id))[0] ??
    null
  );
}

type Props = {
  onOpenTimetable: () => void;
  onImportTimetable: () => void;
};

export function LearningNextClassCard({ onOpenTimetable, onImportTimetable }: Props) {
  const navigation = useNavigation();
  const [now, setNow] = useState(() => new Date());
  const { status, classes, retry, scope, refreshing, nextDay, unplacedCount } =
    useTodayTimetableData(now);
  useFocusEffect(
    useCallback(() => {
      setNow(new Date());
      const timer = setInterval(() => setNow(new Date()), 60_000);
      return () => clearInterval(timer);
    }, []),
  );
  const next = status === 'ready' ? nextLearningClass(classes as TodayTimetableClass[], now) : null;
  const time = next && todayClassTimeLabels(next, now);
  const current = next && next.startAt <= now.getTime();
  const courseWorkLabel = next?.courseId ? '作業與教材' : TODAY_COPY.findCourse;
  const roomQuery = next ? normalizeCampusClassroomQuery(next.location) : null;
  const body = { color: aiTokens.textSecondary, fontSize: 13, lineHeight: 20 } as const;
  const muted = { color: aiTokens.muted, fontSize: 12, lineHeight: 18 } as const;
  const bar = { borderRadius: 4, backgroundColor: aiTokens.panel } as const;
  const openCourseWork = () => {
    if (!next) return;
    const target = todayCourseWorkNavigateTarget(courseWorkNavForClass(next));
    safeNavigate(navigation, target.screen, target.params);
  };

  return (
    <AICard title="今天的課表" badge="個人課表" badgeTone="muted">
      <View style={{ gap: 10 }}>
        {status === 'ready' && unplacedCount > 0 && (
          <Text style={body}>部分課程還沒有上課時間，可到完整課表核對。</Text>
        )}
        {status === 'loading' ? (
          // Same lines as the loaded class: title, time and room, source note.
          <View accessible accessibilityLabel="正在讀取課表" accessibilityState={{ busy: true }}>
            <SkeletonPulse style={{ gap: 10 }}>
              <View style={[bar, { width: '58%', height: 18, marginVertical: 4 }]} />
              <View style={[bar, { width: '44%', height: 13, marginVertical: 3.5 }]} />
              <View style={[bar, { width: '72%', height: 12, marginVertical: 3 }]} />
            </SkeletonPulse>
          </View>
        ) : status === 'error' ? (
          <>
            <Text style={body} accessibilityRole="alert">
              課表暫時無法讀取，並不代表今天沒有課。
            </Text>
            <AIButton label="重新讀取課表" onPress={() => void retry()} />
          </>
        ) : status === 'empty' ? (
          <>
            <Text style={body}>尚未建立個人課表，匯入後就能快速查看下一堂課。</Text>
            <AIButton label="匯入課表" onPress={onImportTimetable} />
          </>
        ) : next && time ? (
          <>
            <Text style={{ color: aiTokens.text, fontWeight: '700', fontSize: 18, lineHeight: 26 }}>
              {next.title}
            </Text>
            <Text style={body}>
              {time.start}–{time.end}
              {next.location.trim() ? ' · ' + next.location.trim() : ' · 教室未填'}
            </Text>
            <Text style={muted}>
              {current ? '目前是這堂課的上課時段' : '下一堂課'}
              {' · '}
              依你自行編輯或匯入的課表顯示
            </Text>
            {roomQuery && scope ? (
              refreshing ? (
                // Keep the room link's row while the timetable re-reads, so the actions don't jump.
                <View accessible={false} style={{ minHeight: 44 }} />
              ) : (
                <ClassroomMapButton location={next.location} scope={scope} />
              )
            ) : null}
            {/* One primary and one secondary action; the room link above belongs to the fact. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <AIButton label={courseWorkLabel} onPress={openCourseWork} style={{ flexGrow: 1 }} />
              <AIButton
                label="開啟我的課表"
                variant="ghost"
                onPress={onOpenTimetable}
                style={{ flexGrow: 1 }}
              />
            </View>
          </>
        ) : (
          <>
            {!unplacedCount && (
              <Text style={body}>
                {classes.length
                  ? '今天的上課時段已結束。'
                  : '這份個人課表今天沒有可確認時間的課程。'}
              </Text>
            )}
            <NextTimetableDayPreview day={nextDay} scope={scope} />
            <AIButton label="查看整週課表" variant="ghost" onPress={onOpenTimetable} />
          </>
        )}
        {status === 'ready' ? (
          <Text style={muted}>停課、調課及補課請以學校最新公告為準。</Text>
        ) : null}
      </View>
    </AICard>
  );
}
