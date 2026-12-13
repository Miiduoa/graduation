import React from 'react';
import { Alert, Linking } from 'react-native';
import { resolveOfficialLostFoundEntry } from '@campus/shared/src/officialLostFound';
import { AnimatedCard, Button } from '../ui/components';

/** 學校公開的失物招領：不登入也顯示，直接在瀏覽器開啟校方頁面。 */
export function OfficialLostFoundCard({ schoolId }: { schoolId: string | null | undefined }) {
  const entry = resolveOfficialLostFoundEntry(schoolId);
  if (!entry) return null;
  const open = async () => {
    try {
      await Linking.openURL(entry.url);
    } catch {
      Alert.alert('無法開啟', '請確認連線後再試一次。');
    }
  };
  return (
    <AnimatedCard title={entry.title}>
      <Button
        kind="primary"
        text={entry.actionLabel}
        accessibilityLabel={`${entry.actionLabel}，在瀏覽器開啟`}
        onPress={open}
      />
    </AnimatedCard>
  );
}
