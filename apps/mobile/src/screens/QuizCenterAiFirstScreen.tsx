import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useTheme } from '../state/theme';
import { AIDetailScreen, AICard, AIButton } from '../ui/aiFirst';
import { safeNavigate } from '../utils/safeNavigate';
import { loadCourseQuizNotices, type CourseQuizNotices } from '../features/courseQuizzes';
import { FadeIn, useStagger } from '../ui/motion';
import { CardListSkeleton } from './campusServices/ServiceSkeletons';
import { StatusLine } from './detailParts';

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0] & { goBack?: () => void };
  route?: { params?: { groupId?: unknown; courseSpaceId?: unknown; quizId?: unknown } };
};
function parameter(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

export default function QuizCenterAiFirstScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { school } = useSchool();
  const scope = JSON.stringify([user?.uid, school.id]);
  const owner = useRef({ params: route?.params, scope, allowed: true });
  if (owner.current.params !== route?.params)
    owner.current = { params: route?.params, scope, allowed: true };
  else if (owner.current.scope !== scope)
    owner.current = { params: route?.params, scope, allowed: false };
  const params = owner.current.allowed ? route?.params : undefined;
  const groupId = parameter(params?.groupId) || parameter(params?.courseSpaceId);
  const quizId = parameter(params?.quizId);
  return (
    <QuizNotices
      key={JSON.stringify([scope, groupId, quizId])}
      uid={user?.uid ?? ''}
      schoolId={school.id}
      groupId={groupId}
      quizId={quizId}
      navigation={navigation}
    />
  );
}

function QuizNotices({
  uid,
  schoolId,
  groupId,
  quizId,
  navigation,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
  quizId: string;
  navigation: Props['navigation'];
}) {
  const theme = useTheme();
  const [data, setData] = useState<CourseQuizNotices | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!uid || !groupId) return;
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    loadCourseQuizNotices(uid, schoolId, groupId)
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setError('無法讀取測驗通知，請再試一次。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid, schoolId, groupId, attempt]);
  const body = { ...theme.typography.body, color: theme.colors.text };
  const secondary = { ...theme.typography.bodySmall, color: theme.colors.muted };
  const notices = data?.notices.filter((notice) => !quizId || notice.id === quizId) ?? [];
  const stagger = useStagger(notices.length > 0);
  return (
    <AIDetailScreen
      title="課程測驗"
      subtitle={data?.groupName}
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      {!uid ? (
        <AICard title="登入後查看">
          <Text style={body}>請登入學校帳號，查看所屬課程的測驗通知。</Text>
        </AICard>
      ) : !groupId ? (
        <AICard title="先選擇課程">
          <View style={{ gap: theme.space.md }}>
            <Text style={body}>請從我的課程開啟測驗通知。</Text>
            <AIButton label="查看我的課程" onPress={() => safeNavigate(navigation, 'LearnHome')} />
          </View>
        </AICard>
      ) : loading ? (
        <CardListSkeleton label="正在讀取測驗通知" cards={2} lines={3} action />
      ) : error ? (
        <AICard title="暫時無法讀取">
          <View style={{ gap: theme.space.md }}>
            <StatusLine tone="danger">{error}</StatusLine>
            <AIButton label="重新載入" onPress={() => retry((value) => value + 1)} />
          </View>
        </AICard>
      ) : data ? (
        <>
          <AICard title="應試方式">
            <Text style={body}>
              有題目的評量可在 App
              內作答，沒有題目時依教師說明以文字作答；成績以教師發布的結果為準。
            </Text>
          </AICard>
          {!notices.length ? (
            <AICard title={quizId ? '找不到這份測驗通知' : '尚無已發布的測驗通知'}>
              <Text style={secondary}>請確認課程公告，或向授課教師詢問。</Text>
            </AICard>
          ) : (
            notices.map((notice, index) => (
              <FadeIn key={notice.id} {...stagger(index)}>
                <AICard title={notice.title}>
                  <View style={{ gap: theme.space.sm }}>
                    <Text style={secondary}>
                      {notice.type === 'exam' ? '考試' : '測驗'} ·{' '}
                      {notice.dueAt
                        ? `公告截止時間：${new Date(notice.dueAt).toLocaleString('zh-TW')}`
                        : '尚未公告截止時間'}
                    </Text>
                    <Text style={body}>
                      {notice.description || '教師尚未提供應試說明，請查看課程公告。'}
                    </Text>
                    <AIButton
                      label="前往作答"
                      onPress={() =>
                        safeNavigate(navigation, 'QuizTaking', {
                          groupId,
                          quizId: notice.id,
                        })
                      }
                    />
                  </View>
                </AICard>
              </FadeIn>
            ))
          )}
          {data.hasMore ? (
            <AICard>
              <Text style={secondary}>目前只顯示部分通知；完整安排請向授課教師確認。</Text>
            </AICard>
          ) : null}
        </>
      ) : null}
    </AIDetailScreen>
  );
}
