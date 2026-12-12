import React, { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import {
  CAREER_JOBS_UNAVAILABLE,
  CAREER_LINKS,
  careerCalendarUrl,
  careerSoon,
  CAREER_FEED_UNAVAILABLE,
  CAREER_SOURCES_STALE,
  fetchCareerFeed,
  type CareerFeed,
} from '../../../../packages/shared/src/career';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import { CareerHost } from '../components/career/CareerHost';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { useSchool } from '../state/school';
import { AIDetailScreen, AICard, AIButton, aiTokens } from '../ui/aiFirst';
import { safeNavigate } from '../utils/safeNavigate';
function Body({ children }: { children: React.ReactNode }) {
  return <Text style={{ color: aiTokens.text, fontSize: 16, lineHeight: 25 }}>{children}</Text>;
}
function Content({ schoolId }: { schoolId: string }) {
  const [feed, setFeed] = useState<CareerFeed | null>(null);
  const [feedFailed, setFeedFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const official = resolveSchoolPublicServices(schoolId)?.services.career;
  useEffect(() => {
    const controller = new AbortController();
    fetchCareerFeed(schoolId, 'https://nuni.tw', controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setFeed(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFeedFailed(true);
      });
    return () => controller.abort();
  }, [schoolId, retry]);
  function open(url: string) {
    void Linking.openURL(url).catch(() => setError('無法開啟連結，請稍後重試。'));
  }
  return (
    <View style={{ gap: 18 }}>
      <AICard title="接下來">
        {feedFailed ? (
          <Text accessibilityRole="alert">{CAREER_FEED_UNAVAILABLE}</Text>
        ) : !feed ? (
          <Body>正在讀取公開職涯資訊…</Body>
        ) : !feed.timeline.length ? (
          <Body>目前沒有可確認日期的近期截止日或活動。</Body>
        ) : (
          feed.timeline.map((item) => (
            <Pressable
              key={item.url}
              accessibilityRole="link"
              accessibilityLabel={`${item.date} ${item.title}，加入行事曆`}
              accessibilityHint="開啟 Google 日曆確認後才會加入"
              onPress={() => open(careerCalendarUrl(item))}
              style={{
                height: 56,
                flexDirection: 'row',
                alignItems: 'center',
                borderBottomWidth: 1,
                borderColor: aiTokens.border,
              }}
            >
              <Text
                style={{
                  width: 52,
                  color: careerSoon(item.date) ? aiTokens.ai : aiTokens.text,
                  fontWeight: careerSoon(item.date) ? '700' : '400',
                }}
              >
                {item.date.slice(5).replace('-', '/')}
              </Text>
              <View style={{ flex: 1 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: careerSoon(item.date) ? aiTokens.ai : aiTokens.text,
                    fontWeight: careerSoon(item.date) ? '700' : '400',
                  }}
                >
                  {item.title}
                </Text>
                <Text style={{ color: aiTokens.muted, fontSize: 12 }}>{item.source}</Text>
              </View>
            </Pressable>
          ))
        )}
        {feed?.sourceSettingsStale && <Body>{CAREER_SOURCES_STALE}</Body>}
        {feed?.announcementsUnavailable && <Body>部分校方公告暫時讀不到，仍可前往官方網站。</Body>}
        <AIButton
          label="重新整理"
          onPress={() => {
            setFeed(null);
            setFeedFailed(false);
            setRetry((v) => v + 1);
          }}
        />
      </AICard>
      <AICard title="校內工讀與實習">
        {official && (
          <AIButton label={`前往${official.label}`} onPress={() => open(official.url)} />
        )}
        <CareerHost schoolId={schoolId} />
      </AICard>
      <AICard title="校方職涯公告">
        {feed && !feed.supported && (
          <Body>目前尚未接上這所學校的公告來源，請從校方職涯入口查詢。</Body>
        )}
        {feed?.announcements.length
          ? feed.announcements.map((a) => (
              <View key={a.url} style={{ gap: 6, paddingVertical: 10 }}>
                <Text style={{ color: aiTokens.muted, fontSize: 14, lineHeight: 22 }}>
                  {a.source} · {a.date || '未提供公告日期'}
                </Text>
                <AIButton label={a.title} onPress={() => open(a.url)} />
              </View>
            ))
          : feed && <Body>目前沒有可顯示的公告。</Body>}
        {official && <AIButton label="前往校方職涯資源" onPress={() => open(official.url)} />}
      </AICard>
      <AICard title="附近職缺補充">
        <AIButton
          label="台灣就業通開放資料"
          onPress={() => open('https://data.gov.tw/dataset/44062')}
        />
        {feed?.supported !== false ? (
          <Text style={{ color: aiTokens.muted, fontSize: 14, lineHeight: 22 }}>沙鹿（433）</Text>
        ) : (
          <Body>這所學校尚未提供附近職缺。</Body>
        )}
        {feed?.jobsUnavailable ? (
          <Body>{CAREER_JOBS_UNAVAILABLE}</Body>
        ) : feed?.supported && !feed.jobs.length ? (
          <Body>目前沒有沙鹿地區的補充職缺。</Body>
        ) : null}
        {feed?.jobs.map((j) => (
          <View key={j.url}>
            <Body>台灣就業通 · {j.company}</Body>
            <AIButton label={j.title} onPress={() => open(j.url)} />
          </View>
        ))}
        {CAREER_LINKS.map((link) => (
          <AIButton key={link.url} label={link.label} onPress={() => open(link.url)} />
        ))}
      </AICard>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>
          {error}
        </Text>
      )}
    </View>
  );
}
export function CareerScreen({
  navigation,
}: {
  navigation?: Parameters<typeof safeNavigate>[0] & { goBack?: () => void };
}) {
  const { school, selectionReady } = useSchool();
  const topBarPresent = useAppTopBarPresent();
  return (
    <AIDetailScreen
      title="職涯與實習"
      onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}
    >
      <AIButton label="查看校方公告" onPress={() => safeNavigate(navigation, '公告總覽')} />
      {selectionReady !== false && school.id ? (
        <Content key={school.id} schoolId={school.id} />
      ) : (
        <Body>請先選擇學校，再查看該校的職涯資訊。</Body>
      )}
    </AIDetailScreen>
  );
}
