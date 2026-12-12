import React, { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import {
  healthEntryHost,
  resolveSchoolHealthDirectory,
  type SchoolHealthEntry,
} from '@campus/shared/src/schoolHealthServices';
import { AppTopBar, useAppTopBarPresent } from '../components/AppTopBar';
import { useSchool } from '../state/school';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  StatePanel,
  SummaryCard,
  type EntryRowProps,
} from '../ui/kit';

const ICONS: Record<SchoolHealthEntry['id'], EntryRowProps['icon']> = {
  counselling: 'chatbubbles-outline',
  hospitals: 'medkit-outline',
  checkup: 'clipboard-outline',
  aed: 'heart-outline',
  centre: 'business-outline',
};

type Props = {
  navigation?: { goBack?: () => void; navigate?: (route: string) => void };
};

export function HealthScreen({ navigation }: Props) {
  const { school } = useSchool();
  return <HealthDirectory key={school.id} schoolId={school.id} navigation={navigation} />;
}

type Phase = 'idle' | 'opening' | 'failed';

function HealthDirectory({ schoolId, navigation }: Props & { schoolId: string }) {
  const directory = resolveSchoolHealthDirectory(schoolId);
  const topBarPresent = useAppTopBarPresent();
  const bottomPadding = useTabBarContentBottomPadding();
  useThemeVersion();
  const [selectedId, setSelectedId] = useState<SchoolHealthEntry['id'] | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const active = useRef(true);
  const pending = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const goBack = () => navigation?.goBack?.();

  // A school with one verified entry opens straight into its detail.
  const selected =
    directory.kind === 'directory'
      ? (directory.entries.find((entry) => entry.id === selectedId) ?? null)
      : directory.kind === 'single'
        ? directory.entry
        : null;

  const open = async (entry: SchoolHealthEntry) => {
    if (!active.current || pending.current) return;
    pending.current = true;
    setPhase('opening');
    try {
      await Linking.openURL(entry.url);
      // Handing the URL to the browser is not a booking or a record; return to the detail.
      if (active.current) setPhase('idle');
    } catch {
      if (active.current) setPhase('failed');
    } finally {
      pending.current = false;
    }
  };

  const backToList = () => {
    setPhase('idle');
    if (directory.kind === 'directory' && selectedId) setSelectedId(null);
    else goBack();
  };

  let body: React.ReactNode;
  if (directory.kind === 'unsupported') {
    body = (
      <StatePanel
        testID="health-unsupported"
        kind="unavailable"
        title="學校健康服務尚未提供"
        message="目前學校未提供健康服務入口。"
        primaryAction={{ label: '查看學校資訊', onPress: () => navigation?.navigate?.('SchoolInfo') }}
        secondaryAction={{ label: '返回校園', onPress: goBack }}
      />
    );
  } else if (selected && phase === 'failed') {
    body = (
      <StatePanel
        testID="health-link-unavailable"
        kind="error"
        title="校方網頁無法開啟"
        message="請確認網路連線後再試一次。"
        primaryAction={{ label: '重試', onPress: () => void open(selected) }}
        secondaryAction={{
          label: directory.kind === 'directory' ? '返回健康服務' : '返回校園',
          onPress: backToList,
        }}
      />
    );
  } else if (selected) {
    const opening = phase === 'opening';
    const inDirectory = directory.kind === 'directory';
    const isCentre = selected.id === 'centre';
    body = (
      <>
        <PageTitle title={opening ? '正在開啟校方服務' : selected.name} />
        <SummaryCard
          testID="health-detail"
          rows={[
            { label: inDirectory ? '服務學校' : '學校', value: directory.schoolName },
            directory.kind === 'single'
              ? { label: '服務入口', value: directory.label }
              : { label: '開啟位置', value: healthEntryHost(selected.url) },
          ]}
        />
        <View style={{ gap: 12 }}>
          <ActionButton
            label={opening ? '正在開啟' : inDirectory && isCentre ? '開啟中心網站' : '開啟校方服務'}
            loading={opening}
            disabled={opening}
            accessibilityHint={selected.hint}
            onPress={() => void open(selected)}
            testID="health-open"
          />
          <ActionButton
            variant="ghost"
            label={inDirectory ? (isCentre ? '返回健康服務' : '返回') : '返回校園'}
            disabled={opening}
            onPress={backToList}
          />
        </View>
      </>
    );
  } else {
    body = (
      <>
        <PageTitle title="校園健康" />
        <EntryGroup testID="health-services">
          {(directory.kind === 'directory' ? directory.entries : []).map((entry) => (
            <EntryRow
              key={entry.id}
              name={entry.name}
              icon={ICONS[entry.id]}
              accessibilityHint={entry.hint}
              onPress={() => {
                setPhase('idle');
                setSelectedId(entry.id);
              }}
              testID={`health-service-${entry.id}`}
            />
          ))}
        </EntryGroup>
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      {topBarPresent ? null : <AppTopBar leading="back" onBack={goBack} />}
      <ScrollView
        contentContainerStyle={{
          gap: 20,
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: bottomPadding + 20,
        }}
      >
        {body}
      </ScrollView>
    </View>
  );
}
