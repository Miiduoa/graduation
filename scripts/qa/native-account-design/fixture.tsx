import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { View } from 'react-native';
import MeAiFirstScreen from '../../../apps/mobile/src/screens/MeAiFirstScreen';
import { AssistantPermissionsScreen } from '../../../apps/mobile/src/screens/AssistantPermissionsScreen';
import { AgentPerceptionSettingsScreen } from '../../../apps/mobile/src/screens/AgentPerceptionSettingsScreen';
import { AgentAwarenessEditor } from '../../../apps/mobile/src/components/AgentAwarenessSettings';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../../../apps/mobile/src/state/agentPerceptionContext';
import { AIDetailScreen } from '../../../apps/mobile/src/ui/aiFirst';
import { applyTheme } from '../../../apps/mobile/src/ui/theme';
import { createDefaultAssistantWritePermissions } from '../../../packages/shared/src/assistantPermissions';
import { createDefaultPlatformAssistantPermissions } from '../../../packages/shared/src/platformAssistantPermissions';
import { defaultAgentAwarenessPreferences, type AgentAwarenessSnapshot } from '../../../packages/shared/src/agentAwareness';
import { emptyAgentSourceSnapshots } from '../../../packages/shared/src/agentAttentionPolicy';
import { createAgentMind } from '../../../packages/shared/src/agentMind';

const params = new URLSearchParams(location.search);
const page = params.get('page') ?? 'me';
const scenario = params.get('scenario') ?? 'ready';
const now = new Date('2026-12-12T10:00:00+08:00').getTime();
const account = 'pa_11111111-1111-4111-8111-111111111111';
const events: unknown[] = [];
const navigate = (...args: unknown[]) => { events.push({ navigate: args }); return true; };
const unavailable = async () => { throw new Error('Preview write disabled'); };
let reads = 0;
const auth = {
  user: { uid: 'synthetic-student', email: 'student@example.invalid' },
  profile: scenario === 'profile-error' ? null : {
    uid: 'synthetic-student', schoolId: 'pu', role: 'student', studentId: 'S0000000',
    displayName: scenario === 'long-name' ? '陳同學與很長的測試顯示名稱' : '陳同學', department: '資訊管理學系',
  },
  profileLoading: false, error: scenario === 'profile-error' ? '暫時讀不到資料，請稍後再試' : null,
  signOutWithWarning: unavailable,
};
const navigation = { navigate, goBack: () => navigate('back') };
const preview = {
  auth, navigation, navigate, events,
  platform: {
    session: { platformAccountId: account, context: 'synthetic-context' },
    loading: false, pendingLogout: false, error: null, logout: unavailable, refresh: unavailable,
    isSessionCurrent: () => true,
    bffRequest: async (_path: string, _context: string, input?: object) => {
      if (input) { events.push({ platformWrite: input }); throw new Error('Preview write disabled'); }
      return { scope: 'platform-account', accountId: account, revision: 1, permissions: createDefaultPlatformAssistantPermissions() };
    },
  },
  loadSchool: async () => ({ permissions: createDefaultAssistantWritePermissions(), source: scenario === 'load-error' && reads++ === 0 ? 'unavailable' : 'server' }),
  saveSchool: async (...args: unknown[]) => { events.push({ schoolWrite: args }); throw new Error('Preview write disabled'); },
};
Object.assign(globalThis, { __nativeAccountPreview: preview });
applyTheme(params.get('theme') === 'dark' ? 'dark' : 'light');

const snapshot: AgentAwarenessSnapshot = {
  version: 1, accountId: account, schoolId: 'pu', revision: 1,
  serverTime: new Date(now).toISOString(), preferences: defaultAgentAwarenessPreferences(),
  memories: [], sources: emptyAgentSourceSnapshots(), observations: [], notifications: [],
  runtime: { status: 'paused', lastCheckedAt: null, nextCheckAt: null },
};
const client = {
  scope: { accountId: account, schoolId: 'pu' },
  read: async () => snapshot,
  mutate: async (_previous: unknown, command: unknown) => { events.push({ awarenessWrite: command }); throw new Error('Preview write disabled'); },
};

function DevicePreview() {
  const [state, setState] = useState(() => createAgentMind('pu', now));
  const value: AgentPerceptionValue = {
    ready: true, identity: { owner: 'guest:device', schoolId: 'pu', kind: 'guest', firebaseUid: null, platformAccountId: null },
    state, now, enabled: state.settings.enabled, brief: null, active: [], newCount: 0, badgeCount: 0, nudge: null, coverage: [],
    canAnswer: () => false, grounded: () => false, ask: async () => null, heard: () => {}, learn: () => [], act: () => {}, open: () => {},
    markSeen: () => {}, forget: () => {}, unwatch: () => {}, cancelReminders: () => {}, pause: () => {}, situation: () => '',
    updateSettings: patch => { events.push({ deviceUpdate: patch }); setState(current => ({ ...current, settings: { ...current.settings, ...patch } })); },
    refresh: async () => {}, erase: unavailable, dismissNudge: () => {}, notificationPermission: 'undetermined',
    requestSystemNotifications: async () => 'undetermined',
  };
  return <AgentPerceptionContext.Provider value={value}><AgentPerceptionSettingsScreen navigation={navigation} /></AgentPerceptionContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<View style={{ height: '100%', width: '100%' }}>
  {page === 'permissions' ? <AssistantPermissionsScreen navigation={navigation} />
    : page === 'awareness' ? <AIDetailScreen title="持續留意" onBack={() => navigate('back')}><AgentAwarenessEditor client={client} section="awareness" /></AIDetailScreen>
      : page === 'device' ? <DevicePreview /> : <MeAiFirstScreen />}
</View>);
