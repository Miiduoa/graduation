import React from 'react';
import { AgentAwarenessSettings } from '../components/AgentAwarenessSettings';
import { AIDetailScreen } from '../ui/aiFirst';
import type { ServiceScreenProps } from './UnavailableFeatureScreen';

export function AssistantAwarenessScreen({ navigation }: ServiceScreenProps) {
  return (
    <AIDetailScreen title="持續留意" onBack={() => navigation?.goBack?.()}>
      <AgentAwarenessSettings initiallyOpen section="awareness" />
    </AIDetailScreen>
  );
}

export function AssistantMemoryScreen({ navigation }: ServiceScreenProps) {
  return (
    <AIDetailScreen title="記憶" onBack={() => navigation?.goBack?.()}>
      <AgentAwarenessSettings initiallyOpen section="memory" />
    </AIDetailScreen>
  );
}
