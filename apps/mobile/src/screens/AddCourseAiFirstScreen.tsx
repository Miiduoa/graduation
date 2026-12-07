import React, { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { AIDetailScreen, AICard, AIButton } from '../ui/aiFirst';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useHaptics } from '../ui/haptics';
import { isProvidenceSchoolId, resolveOfficialCourseQueryLink } from '@campus/shared/src';
import { useSchool } from '../state/school';
import { safeNavigate } from '../utils/safeNavigate';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';
import { ExternalLinkButton, LearnMore, StatusLine } from './detailParts';

export default function AddCourseAiFirstScreen({ navigation }: ServiceScreenProps) {
  useThemeVersion();
  const haptics = useHaptics();
  const { school } = useSchool();
  const [error, setError] = useState('');
  const officialCatalog = resolveOfficialCourseQueryLink(school.id);
  const openWebsite = async (url: string) => {
    setError('');
    try {
      await Linking.openURL(url);
    } catch {
      // Say what happened; do not guess why.
      haptics.warning();
      setError('校方網站沒有開啟，請再試一次。');
    }
  };
  const body = { ...theme.typography.bodySmall, color: theme.colors.textSecondary };
  return (
    <AIDetailScreen
      title="查課與加退選"
      onBack={() => navigation?.goBack?.()}
      bottomPadding={theme.space.xl}
    >
      <AICard title="課程查詢">
        <View style={{ gap: theme.space.md }}>
          {/* Honesty-critical: stays visible. */}
          <Text style={body}>{/* ui-copy-allow: official record */}正式加退選、候補與審核結果，以校方選課系統為準。</Text>
          <AIButton
            label="查詢課程與安排"
            onPress={() => safeNavigate(navigation, 'AICourseAdvisor')}
          />
          <AIButton
            label="查看我的課表"
            variant="ghost"
            onPress={() => safeNavigate(navigation, 'CourseSchedule')}
          />
          {officialCatalog ? (
            <ExternalLinkButton
              label={`開啟${officialCatalog.label}`}
              onPress={() => void openWebsite(officialCatalog.url)}
            />
          ) : (
            <Text style={body}>這所學校的選課網站連結還沒有提供，請從校方入口網站辦理。</Text>
          )}
          {error ? <StatusLine tone="danger">{error}</StatusLine> : null}
        </View>
      </AICard>
      <AICard title="正式加退選">
        <View style={{ gap: theme.space.sm }}>
          {/* Honesty-critical: stays visible. */}
          <Text style={body}>nuni 不會代送加退選申請，課表上的個人安排也不等於選課完成。</Text>
          <LearnMore topic="正式加退選">
            <Text style={body}>請登入校方入口網站，再進入「教務」的選課系統辦理。</Text>
          </LearnMore>
          {isProvidenceSchoolId(school.id) ? (
            <ExternalLinkButton
              label="開啟校方登入"
              onPress={() =>
                void openWebsite('https://www.pu.edu.tw/app/index.php?Action=mobilelogin')
              }
            />
          ) : null}
        </View>
      </AICard>
    </AIDetailScreen>
  );
}
