import React from 'react';
import { isSchoolNavigationReady, rootNavigateNested } from '../app/rootNavigation';
import { AgentNoticedCard } from '../components/agentPerception/AgentNoticedCard';
import { AGENT_SETTINGS_TITLE, AgentPerceptionSettingsSection } from '../components/agentPerception/AgentPerceptionSettingsSection';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';
import { AIDetailScreen } from '../ui/aiFirst';
import { StatePanel } from '../ui/kit';

type Props = {
  navigation?: { goBack?: () => void; navigate?: (screen: string, params?: object) => void };
};

/**
 * 「nuni 注意到」: the list itself, then its settings. Reached from 設定, from the card's
 * 「留意與通知設定」, from 「看看」 on the in-app note and from a tapped notification that has no page of
 * its own, so the list can be reached in every role and in both navigations. Registered in MeStack
 * (school navigation) and PreAuthStack (public navigation). Imports only components and state:
 * storage stays behind the provider.
 */
export function AgentPerceptionSettingsScreen({ navigation }: Props) {
  const perception = useOptionalAgentPerception();
  // Figma LA844 / LA837 / LA838: not in this build, still loading, or no account and school yet.
  const waiting: 'unsupported' | 'loading' | 'identity' | null = !perception
    ? 'unsupported'
    : !perception.ready
      ? perception.identity
        ? 'loading'
        : 'identity'
      : null;
  const back = navigation?.goBack ? { label: '返回', onPress: () => navigation.goBack?.() } : undefined;
  /** A sentence the phone cannot answer by itself becomes a draft in the conversation. */
  const handOn = (question: string): boolean => {
    if (isSchoolNavigationReady()) return rootNavigateNested('Today', 'AIChat', { prompt: question });
    if (!navigation?.navigate) return false;
    navigation.navigate('AIChat', { prompt: question });
    return true;
  };
  return (
    <AIDetailScreen title={AGENT_SETTINGS_TITLE} onBack={() => navigation?.goBack?.()}>
      {waiting === 'unsupported' ? (
        <StatePanel kind="unavailable" title="這個版本尚未提供主動留意" primaryAction={back} />
      ) : waiting === 'loading' ? (
        <StatePanel kind="loading" title="正在讀取這支裝置的設定" secondaryAction={back} />
      ) : waiting === 'identity' ? (
        <StatePanel
          kind="unavailable"
          title="先確認帳號與學校"
          primaryAction={
            navigation?.navigate
              ? { label: '登入帳號', onPress: () => navigation.navigate?.('SSOLogin') }
              : back
          }
        />
      ) : (
        <>
          <AgentPerceptionSettingsSection showTitle={false} />
          {/* Off: the switch below is the one control, so the card's own 「打開持續留意」 is left out. */}
          {perception?.enabled ? (
            <AgentNoticedCard placement="settings" withField onAsk={handOn} />
          ) : null}
        </>
      )}
    </AIDetailScreen>
  );
}

export default AgentPerceptionSettingsScreen;
