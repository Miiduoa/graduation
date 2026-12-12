import React from 'react';
import { Text } from 'react-native';
import { isSchoolNavigationReady, rootNavigateNested } from '../app/rootNavigation';
import { AgentNoticedCard } from '../components/agentPerception/AgentNoticedCard';
import { AGENT_SETTINGS_TITLE, AgentPerceptionSettingsSection } from '../components/agentPerception/AgentPerceptionSettingsSection';
import { useOptionalAgentPerception } from '../state/agentPerceptionContext';
import { AICard, AIDetailScreen, aiTokens } from '../ui/aiFirst';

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
  const waiting = !perception
    ? '這個版本還沒有提供 nuni 注意到。'
    : !perception.ready
      ? perception.identity
        ? '正在讀取這支手機上的設定…'
        : '選好學校、確認登入狀態後，才能設定這支手機上的 nuni 注意到。'
      : null;
  /** A sentence the phone cannot answer by itself becomes a draft in the conversation. */
  const handOn = (question: string): boolean => {
    if (isSchoolNavigationReady()) return rootNavigateNested('Today', 'AIChat', { prompt: question });
    if (!navigation?.navigate) return false;
    navigation.navigate('AIChat', { prompt: question });
    return true;
  };
  return (
    <AIDetailScreen title={AGENT_SETTINGS_TITLE} onBack={() => navigation?.goBack?.()}>
      {waiting ? (
        <AICard title="nuni 注意到">
          <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
            {waiting}
          </Text>
        </AICard>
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
