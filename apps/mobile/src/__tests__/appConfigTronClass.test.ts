/** @jest-environment node */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import createAppConfig from '../../app.config';
import { isTronClassDataFetchEnabled, setTronClassWorkspaceServerEnabled } from '../services/tronClassDataEnabled';

// This bridge supplies only Expo's build output; the runtime gate stays real.
// eslint-disable-next-line no-var
var mockBuildExtras: Record<string, unknown>;
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { get expoConfig() { return { extra: mockBuildExtras }; } },
}));

const releaseEnvironment = {
  EXPO_PUBLIC_FIREBASE_API_KEY: 'firebase-public-test-key',
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'test.firebaseapp.com',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'test-project',
  EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: 'test-project.appspot.com',
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '123456',
  EXPO_PUBLIC_FIREBASE_APP_ID: '1:123456:web:test',
  EXPO_PUBLIC_EAS_PROJECT_ID: '00000000-0000-4000-8000-000000000000',
  EXPO_PUBLIC_LEGAL_BASE_URL: 'https://example.com/legal',
  EXPO_PUBLIC_RELEASED_SCHOOL_IDS: 'pu',
  EXPO_PUBLIC_DEEP_LINK_HOST: 'nuni.tw',
  EXPO_PUBLIC_ERROR_REPORTING_ENABLED: 'false',
  EXPO_PUBLIC_AI_PROVIDER: 'cloud',
  EXPO_PUBLIC_RELEASE_AI_PROVIDER: 'cloud',
  EXPO_PUBLIC_GEMINI_API_KEY: '',
  ANDROID_VERSION_CODE: '9',
};
const clearedKeys = ['EXPO_PUBLIC_TRONCLASS_DATA_ENABLED', 'EXPO_PUBLIC_TRONCLASS_WORKSPACE_ENABLED',
  'EAS_BUILD', 'EAS_BUILD_PLATFORM', 'EXPO_OS', 'GOOGLE_SERVICES_JSON', 'ANDROID_PACKAGE_NAME'];
const controlledKeys = [...Object.keys(releaseEnvironment), 'APP_ENV', ...clearedKeys];

type Scenario = {
  name: string;
  data?: string;
  workspace?: string;
  legacy: boolean;
  workspaceFlag: boolean;
  workspaceGate: boolean;
};
const scenarios: Scenario[] = [
  { name: 'keeps both paths off when unset', legacy: false, workspaceFlag: false, workspaceGate: false },
  { name: 'enables the workspace with an independent explicit opt-in', workspace: 'true', legacy: false, workspaceFlag: true, workspaceGate: true },
  { name: 'honors DATA=false ahead of the workspace opt-in', data: 'false', workspace: 'true', legacy: false, workspaceFlag: false, workspaceGate: false },
  { name: 'keeps a WORKSPACE=false opt-out off', workspace: 'false', legacy: false, workspaceFlag: false, workspaceGate: false },
  { name: 'keeps both explicit false values off', data: 'false', workspace: 'false', legacy: false, workspaceFlag: false, workspaceGate: false },
  { name: 'retains legacy true compatibility without the new setting', data: 'true', legacy: true, workspaceFlag: false, workspaceGate: true },
  { name: 'retains legacy true compatibility with WORKSPACE=false', data: 'true', workspace: 'false', legacy: true, workspaceFlag: false, workspaceGate: true },
  { name: 'accepts both explicit true settings', data: 'true', workspace: 'true', legacy: true, workspaceFlag: true, workspaceGate: true },
  ...['TRUE', '1', 'invalid', ' true '].map(data => ({
    name: `treats nonempty DATA=${JSON.stringify(data)} as the existing offline opt-out`,
    data, workspace: 'true', legacy: false, workspaceFlag: false, workspaceGate: false,
  })),
  ...['TRUE', '1', 'invalid', ' true '].map(workspace => ({
    name: `rejects a nontrue WORKSPACE=${JSON.stringify(workspace)} opt-in`,
    workspace, legacy: false, workspaceFlag: false, workspaceGate: false,
  })),
  ...['', ' \t '].map(data => ({
    name: `treats empty DATA=${JSON.stringify(data)} as unset for a workspace-only build`,
    data, workspace: 'true', legacy: false, workspaceFlag: true, workspaceGate: true,
  })),
  ...['', ' \t '].map(workspace => ({
    name: `keeps empty WORKSPACE=${JSON.stringify(workspace)} off`,
    workspace, legacy: false, workspaceFlag: false, workspaceGate: false,
  })),
];

describe.each(['development', 'preview', 'production'])('TronClass build-to-runtime wiring in %s', environment => {
  let originalEnvironment: Record<string, string | undefined>;
  let projectRoot: string;

  beforeEach(() => {
    originalEnvironment = Object.fromEntries(controlledKeys.map(key => [key, process.env[key]]));
    for (const [key, value] of Object.entries(releaseEnvironment)) process.env[key] = value;
    process.env.APP_ENV = environment;
    for (const key of clearedKeys) delete process.env[key];
    projectRoot = mkdtempSync(join(tmpdir(), 'campus-tronclass-config-'));
    mockBuildExtras = {};
    setTronClassWorkspaceServerEnabled(null);
  });

  afterEach(() => {
    for (const key of controlledKeys) {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    }
    mockBuildExtras = {};
    rmSync(projectRoot, { recursive: true, force: true });
  });

  function build(extra: Record<string, unknown> = {}) {
    const config = createAppConfig({ config: { android: { versionCode: 9 }, extra }, projectRoot });
    mockBuildExtras = config.extra;
    return config;
  }

  test.each(scenarios)('$name', scenario => {
    if (scenario.data !== undefined) process.env.EXPO_PUBLIC_TRONCLASS_DATA_ENABLED = scenario.data;
    if (scenario.workspace !== undefined) process.env.EXPO_PUBLIC_TRONCLASS_WORKSPACE_ENABLED = scenario.workspace;
    const config = build();
    // Release builds open the student workspace by default when neither
    // setting carries a value; explicit settings keep the scenario result.
    const productionDefault = environment === 'production' &&
      (scenario.workspace === undefined || scenario.workspace.trim() === '') &&
      !(scenario.data?.trim() && scenario.data !== 'true');
    expect(config.extra.tronClassDataEnabled).toBe(scenario.legacy);
    expect(config.extra.tronClassWorkspaceEnabled).toBe(scenario.workspaceFlag || productionDefault);
    expect(isTronClassDataFetchEnabled()).toBe(scenario.legacy);
    expect(isTronClassDataFetchEnabled('legacy')).toBe(scenario.legacy);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(scenario.workspaceGate || productionDefault);
  });

  test.each(['false', 'invalid'])('does not let inherited extra flags bypass DATA=%s', data => {
    process.env.EXPO_PUBLIC_TRONCLASS_DATA_ENABLED = data;
    process.env.EXPO_PUBLIC_TRONCLASS_WORKSPACE_ENABLED = 'true';
    const config = build({ tronClassDataEnabled: true, tronClassWorkspaceEnabled: true });
    expect(config.extra).toMatchObject({ tronClassDataEnabled: false, tronClassWorkspaceEnabled: false });
    expect(isTronClassDataFetchEnabled()).toBe(false);
    expect(isTronClassDataFetchEnabled('student-workspace')).toBe(false);
  });
});
