import React, { useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { PROVIDENCE_HEALTH_SERVICES } from '@campus/shared/src/schoolHealth';
import { resolveSchoolPublicServices } from '@campus/shared/src/schoolPublicServices';
import { useSchool } from '../state/school';
import { useTheme } from '../state/theme';
import { AIDetailScreen, AICard, AIButton } from '../ui/aiFirst';

type Props = { navigation?: { goBack?: () => void } };
export function HealthScreen({ navigation }: Props) {
  const { school } = useSchool();
  return <HealthDirectory key={school.id} schoolId={school.id} navigation={navigation} />;
}

function HealthDirectory({ schoolId, navigation }: Props & { schoolId: string }) {
  const theme = useTheme();
  const profile = resolveSchoolPublicServices(schoolId);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const active = useRef(true);
  const pending = useRef(false);
  const schoolRef = useRef(schoolId);
  schoolRef.current = schoolId;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const open = async (url: string) => {
    const expectedSchool = schoolId;
    if (!active.current || pending.current || schoolRef.current !== expectedSchool) return;
    pending.current = true;
    setOpening(url);
    setError('');
    try {
      if (!active.current || schoolRef.current !== expectedSchool) return;
      await Linking.openURL(url);
    } catch {
      if (active.current && schoolRef.current === expectedSchool) {
        setError('無法開啟學校網頁，請確認網路連線後再試一次。');
      }
    } finally {
      pending.current = false;
      if (active.current && schoolRef.current === expectedSchool) setOpening(null);
    }
  };
  const body = { ...theme.typography.body, color: theme.colors.muted };
  const health = profile?.services.health;
  return <AIDetailScreen title="校園健康" onBack={() => navigation?.goBack?.()}>
    {!profile || !health ? <AICard title="學校健康服務"><Text style={body}>尚未提供這所學校的健康服務入口，請從學校官網查詢。</Text></AICard> : profile.schoolId === 'pu' ? <>
      {error ? <AICard><Text accessibilityRole="alert" style={{ ...body, color: theme.colors.danger }}>{error}</Text></AICard> : null}
      {PROVIDENCE_HEALTH_SERVICES.map((service) => <AICard key={service.url} title={service.title}>
        <View style={{ gap: theme.space.md }}>
          <Text style={body}>{service.description}</Text>
          <AIButton label={opening === service.url ? '正在開啟…' : service.action} disabled={opening !== null} onPress={() => void open(service.url)} />
        </View>
      </AICard>)}
      <AICard title="諮商暨健康中心">
        <View style={{ gap: theme.space.md }}>
          <Text style={body}>服務時間、聯絡方式與最新消息，請查看中心網站。</Text>
          <AIButton label="前往中心網站" variant="ghost" disabled={opening !== null} onPress={() => void open(health.url)} />
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>來源：{health.sourceLabel}。預約與個人資料查詢在校方服務辦理。</Text>
        </View>
      </AICard>
    </> : <>
      {error ? <AICard><Text accessibilityRole="alert" style={{ ...body, color: theme.colors.danger }}>{error}</Text></AICard> : null}
      <AICard title={health.label}>
        <View style={{ gap: theme.space.md }}>
          <Text style={body}>
            {health.entryKind === 'student-portal-fallback'
              ? '請在臺大學生專區查找諮商相關資訊。'
              : '查看校方諮商服務與聯絡方式，預約請依校方流程辦理。'}
          </Text>
          <AIButton
            label={opening === health.url ? '正在開啟…' : '在瀏覽器開啟'}
            disabled={opening !== null}
            onPress={() => void open(health.url)}
          />
          <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted }}>
            來源：{health.sourceLabel}
          </Text>
        </View>
      </AICard>
    </>}
  </AIDetailScreen>;
}
