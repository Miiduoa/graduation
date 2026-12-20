import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertMaestroEmulatorConfig } from '../../apps/mobile/e2e/emulatorConfig.ts';
import './maestro-school-picker.test.mjs';

const valid = {
  appEnv: 'development', maestro: '1', useEmulator: '1', projectId: 'demo-campus-one',
  host: '127.0.0.1', authPort: '19291', firestorePort: '18291',
  allowMockAuth: false, universalDevAccounts: false,
};

test('permits only the dedicated development emulator build', () => {
  assert.doesNotThrow(() => assertMaestroEmulatorConfig(valid));
});
for (const [key, values] of Object.entries({
  appEnv: [undefined, 'preview', 'production'], maestro: [undefined, '0'],
  useEmulator: [undefined, 'false'], projectId: ['campus-one-tw', 'demo-other'],
  host: ['example.com', '0.0.0.0', '127.0.0.1.example.com'],
  authPort: [undefined, '9099'], firestorePort: [undefined, '8080'],
  allowMockAuth: [undefined, true], universalDevAccounts: [undefined, true],
})) {
  for (const value of values) test(`rejects unsafe ${key}: ${String(value)}`, () => {
    assert.throws(() => assertMaestroEmulatorConfig({ ...valid, [key]: value }));
  });
}
test('normal entrypoint does not import the Maestro authentication harness', () => {
  const app = JSON.parse(readFileSync('apps/mobile/package.json', 'utf8'));
  assert.equal(app.main, 'index.ts');
  assert.doesNotMatch(readFileSync('apps/mobile/index.ts', 'utf8'), /index\.maestro|e2e\/|MaestroApp/);
  assert.doesNotMatch(readFileSync('apps/mobile/App.tsx', 'utf8'), /index\.maestro|MaestroApp|maestro-emulator-login|maestro-open-emulator-login/);
});

test('Maestro entrypoint registers the overlay harness instead of a native modal', () => {
  const entry = readFileSync('apps/mobile/index.maestro.ts', 'utf8');
  const harness = readFileSync('apps/mobile/e2e/MaestroApp.tsx', 'utf8');
  const loginFlow = readFileSync('apps/mobile/.maestro/helpers/open-emulator-login.yaml', 'utf8');
  const linking = readFileSync('apps/mobile/src/app/maestroHarnessLink.ts', 'utf8');
  assert.match(entry, /registerRootComponent\(MaestroApp\)/);
  assert.match(harness, /testID="maestro-emulator-login"/);
  assert.match(harness, /testID="maestro-open-emulator-login"/);
  assert.doesNotMatch(harness, /\bModal\b/);
  assert.doesNotMatch(harness, /expo-linking|addEventListener|getInitialURL/);
  assert.match(loginFlow, /maestro-open-emulator-login/);
  assert.doesNotMatch(loginFlow, /openLink/);
  assert.match(linking, /campus:\/\/maestro\/sign-in/);
});

test('campus link helper confirms iOS custom-scheme sheets and re-opens only then', () => {
  const helper = readFileSync('apps/mobile/.maestro/helpers/open-campus-link.yaml', 'utf8');
  const exact = /^(Open|打開|開啟)$/;
  const title = /^Open in nuni/;
  assert.match(helper, /openLink:/);
  assert.match(helper, /when:\n {6}visible: '\^\(Open\|打開\|開啟\)\$'/);
  assert.match(helper, /when:\n {6}visible: '\^Open in nuni'/);
  assert.match(helper, /waitForAnimationToEnd/);
  assert.doesNotMatch(helper, /clearText/);
  for (const label of ['Open', '打開', '開啟']) assert.match(label, exact);
  assert.doesNotMatch('Open in nuni?', exact);
  assert.match('Open in nuni?', title);
  assert.doesNotMatch('Cancel', exact);
  assert.doesNotMatch('取消', exact);
});

test('authentication retry asserts the replacement fixture before the second submit', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/02_authentication.yaml', 'utf8');
  assert.doesNotMatch(flow, /clearText/);
  assert.match(flow, /eraseText: 80/);
  assert.match(flow, /id: maestro-password[\s\S]*text: '\^campus-test-1234\$'/);
  assert.match(flow, /id: tab-Today/);
  assert.match(
    flow,
    /retryTapIfNoChange: true\n- extendedWaitUntil:\n {4}visible:\n {6}id: tab-Today\n {4}timeout: 90000/,
  );
  const profile = flow.slice(flow.indexOf('id: tab-我的'), flow.indexOf('authenticated_seeded_profile'));
  // 2026.12: 我的 shows one identity status; the account status moved to the 設定 account row.
  assert.match(profile, /id: me-home[\s\S]+測試學生甲[\s\S]+id: me-identity-status[\s\S]+校園身分已確認[\s\S]+id: settings-current-account[\s\S]+帳號狀態：TronClass 帳號 已登入[\s\S]+個人資料[\s\S]+基本資訊[\s\S]+測試學生甲/);
  assert.match(profile, /- assertVisible:\n\s+id: settings-current-account\n\s+text: '\^測試學生甲，帳號狀態：TronClass 帳號 已登入\$'/);
  assert.doesNotMatch(profile, /目前登入帳號|optional:/);
});

function maestroYamlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return maestroYamlFiles(path);
    return entry.name.endsWith('.yaml') ? [path] : [];
  });
}

test('authenticated Maestro flows keep the stable tab-Today shell id, never a Chinese label id', () => {
  const files = maestroYamlFiles('apps/mobile/.maestro');
  assert.ok(files.length >= 18, `expected Maestro yaml files, got ${files.length}`);
  for (const file of files) {
    const yaml = readFileSync(file, 'utf8');
    assert.doesNotMatch(yaml, /id: (?:public-)?tab-(?:今天|課務|交流|探索)/);
    // The assistant is a toolbar action. Only negative assertions may reference the old tab.
    const actions = yaml.replace(/- assertNotVisible:\n\s+id: (?:public-)?tab-助理/g, '');
    assert.doesNotMatch(actions, /id: (?:public-)?tab-助理/);
  }
  const helper = readFileSync('apps/mobile/.maestro/helpers/sign-in-student.yaml', 'utf8');
  const nav = readFileSync('apps/mobile/.maestro/flows/11_navigation_ai_first.yaml', 'utf8');
  assert.match(helper, /id: tab-Today/);
  for (const key of ['Today', '學習', '校園', '訊息', '我的']) {
    assert.match(nav, new RegExp(`id: tab-${key}`));
  }
  for (const id of ['nuni-ask', 'nuni-notifications', 'campus-directory', 'explore-screen', 'community-tabs']) {
    assert.match(nav, new RegExp(`id: ${id}`));
  }
  assert.match(nav, /- assertNotVisible:\n\s+id: tab-助理/);
  const shell = readFileSync('apps/mobile/src/components/NuniShell.tsx', 'utf8');
  const topBar = readFileSync('apps/mobile/src/components/AppTopBar.tsx', 'utf8');
  assert.match(shell, /askTestID=\{guest \? 'public-nuni-ask' : 'nuni-ask'\}/);
  assert.match(shell, /notificationsTestID=\{guest \? 'public-nuni-notifications' : 'nuni-notifications'\}/);
  assert.match(topBar, /testID=\{askTestID\}/);
  assert.match(topBar, /testID=\{notificationsTestID\}/);
  assert.doesNotMatch(shell + topBar, /accessibilityRole="tab"/);
  assert.match(nav, /id: me-home/);
  assert.match(nav, /CAMPUS_LINK: campus:\/\/explore/);
  assert.match(nav, /CAMPUS_LINK: campus:\/\/inbox/);
  const inbox = nav.slice(nav.indexOf('CAMPUS_LINK: campus://inbox'), nav.indexOf('navigation_profile_tab'));
  assert.match(inbox, /- tapOn:\n\s+id: messages-back[\s\S]+id: me-home[\s\S]+- assertNotVisible:\n\s+id: messages-back/);
  assert.doesNotMatch(inbox, /- back\b|id: community-tabs|optional:/);
  const sources = [
    readFileSync('apps/mobile/src/app/CampusTabBar.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/MeAiFirstScreen.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/CampusDirectoryScreen.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/MessagesLandingScreen.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/ExploreScreen.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/StudentTodayScreen.tsx', 'utf8'),
    readFileSync('apps/mobile/src/screens/AssistantConversationLayout.tsx', 'utf8'),
    readFileSync('apps/mobile/src/components/HeaderDrawer.tsx', 'utf8'),
    readFileSync('apps/mobile/src/components/HeaderAvatarButton.tsx', 'utf8'),
  ].join('\n');
  assert.match(sources, /testID=\{`tab-\$\{String\(route\.name\)\}`\}/);
  for (const id of [
    'assistant-conversation-scroll', 'explore-screen', 'student-today', 'campus-directory', 'community-tabs',
    'header-avatar-button', 'header-drawer-panel', 'me-home',
  ]) {
    assert.match(sources, new RegExp(`testID=["'\`]${id}\\b`));
  }
  // me-home must sit on the AIScreen ScrollView: a plain View wrapper is
  // not an iOS accessibility element, so Maestro cannot see it.
  assert.match(
    readFileSync('apps/mobile/src/screens/MeAiFirstScreen.tsx', 'utf8'),
    /<AIScreen[\s\S]{0,120}testID="me-home"/,
  );
  assert.match(helper, /runFlow: open-emulator-login.yaml/);
  assert.match(
    readFileSync('apps/mobile/.maestro/flows/12_campus_hub_and_social.yaml', 'utf8'),
    /sign-in-student.yaml/,
  );
  const me = readFileSync('apps/mobile/.maestro/flows/07_me_features.yaml', 'utf8');
  // 頁首頭像選單已移除：QR 碼與成就紀錄要從「我的」實際點入，連結只是路由補充。
  for (const id of ['tab-我的', 'me-friends', 'me-achievements']) {
    assert.match(me, new RegExp(`- tapOn:\\n\\s+id: ${id}`));
  }
  assert.match(me, /tapOn: '\^我的好友 QR\$'[\s\S]+tapOn: '\^掃描加好友\$'[\s\S]+掃描或貼上內容/);
  assert.ok(me.indexOf('id: me-friends') < me.indexOf('campus://qrcode'), 'real QR entry runs before the link');
  assert.ok(me.indexOf('id: me-achievements') < me.indexOf('campus://achievements'), 'real entry runs before the link');
  assert.match(me, /CAMPUS_LINK: campus:\/\/qrcode/);
  assert.match(me, /CAMPUS_LINK: campus:\/\/achievements/);
  const meScreen = readFileSync('apps/mobile/src/screens/MeAiFirstScreen.tsx', 'utf8');
  assert.match(meScreen, /testID="me-achievements"/);
  assert.match(meScreen, /hasPermission\([^)]*'achievements\.view'\)/);
  assert.doesNotMatch(me, /header-avatar-button|header-drawer/);
});

test('guest onboarding exposes five tabs, with nuni and notifications in the toolbar', () => {
  const onboarding = readFileSync('apps/mobile/.maestro/flows/01_onboarding.yaml', 'utf8');
  const publicMe = readFileSync('apps/mobile/.maestro/helpers/open-public-me.yaml', 'utf8');
  for (const id of ['public-tab-Today', 'public-tab-學習', 'public-tab-校園', 'public-tab-訊息', 'public-tab-我的', 'public-nuni-ask', 'public-nuni-notifications']) {
    assert.match(onboarding, new RegExp(`id: ${id}`));
  }
  assert.match(onboarding, /- assertNotVisible:\n\s+id: public-tab-助理/);
  assert.match(onboarding, /id: public-learn/);
  assert.match(onboarding, /id: school-connection-card/);
  assert.match(onboarding, /id: school-picker-open/);
  assert.match(onboarding, /id: login-google-account/);
  assert.match(onboarding, /id: public-Map/);
  assert.match(onboarding, /id: campus-directory/);
  assert.match(onboarding, /id: public-connect/);
  assert.match(onboarding, /id: school-connection-required/);
  assert.match(publicMe, /id: public-tab-我的/);
  assert.match(publicMe, /id: public-today/);
  assert.doesNotMatch(publicMe, /id: public-tab-校園|id: public-tab-訊息/);
});

test('profile load retries Firestore offline and Maestro never holds the launch view over the overlay', () => {
  const retry = readFileSync('apps/mobile/src/state/profileLoadRetry.ts', 'utf8');
  const auth = readFileSync('apps/mobile/src/state/auth.tsx', 'utf8');
  const boundary = readFileSync('apps/mobile/src/app/SchoolSessionBoundary.tsx', 'utf8');
  const bar = readFileSync('apps/mobile/src/app/CampusTabBar.tsx', 'utf8');
  assert.match(retry, /PROFILE_LOAD_RETRY_TIMEOUT_MS = 70_000/);
  assert.match(retry, /client is offline/);
  assert.match(auth, /retryTransientFirestoreRead\(\(\) => loadCoreProfile/);
  assert.match(boundary, /EXPO_PUBLIC_MAESTRO === '1'/);
  assert.match(boundary, /!isMaestroHarnessBuild\(\)/);
  assert.match(bar, /testID=\{`tab-\$\{String\(route\.name\)\}`\}/);
});

test('shared student sign-in asserts the fixture password before submit', () => {
  const helper = readFileSync('apps/mobile/.maestro/helpers/sign-in-student.yaml', 'utf8');
  assert.match(helper, /id: maestro-password[\s\S]*text: '\^campus-test-1234\$'/);
  assert.match(helper, /retryTapIfNoChange: true/);
  assert.match(helper, /timeout: 90000/);
  assert.match(helper, /id: tab-Today/);
  assert.match(helper, /id: maestro-login-error/);
  assert.doesNotMatch(helper, /optional:/);
  assert.doesNotMatch(helper, /clearText/);
});

test('emulator login overlay rechecks school session readiness after the waiter', () => {
  const harness = readFileSync('apps/mobile/e2e/MaestroApp.tsx', 'utf8');
  assert.match(harness, /isSchoolSessionReady/);
  assert.match(harness, /SCHOOL_SESSION_READY_TIMEOUT_MS = 80_000/);
});

test('announcements flow still requires the public bulletin copy and detail after the campus link', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/03_announcements.yaml', 'utf8');
  assert.match(flow, /CAMPUS_LINK: campus:\/\/announcements/);
  assert.match(flow, /公開處室公告的摘要與原文連結。一般帳號即可查看。/);
  assert.match(flow, /hideKeyboard/);
  assert.match(flow, /公告詳情/);
  assert.match(flow, /本機模擬器選課公告內容。/);
});

test('PU school picker scroll does not center an already-visible control off screen', () => {
  const helper = readFileSync('apps/mobile/.maestro/helpers/select-pu.yaml', 'utf8');
  assert.doesNotMatch(helper, /centerElement: true/);
  assert.doesNotMatch(helper, /^\s*- scrollUntilVisible:/m);
  assert.match(helper, /notVisible:\n\s+id: school-picker-open/);
  assert.match(helper, /direction: UP/);
  assert.match(helper, /direction: DOWN/);
  assert.match(helper, /id: school-picker-open/);
  assert.match(helper, /目前瀏覽靜宜大學，選擇其他學校/);
});

test('settings flow still requires the campus picker on the signed-in settings screen', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/08_settings.yaml', 'utf8');
  assert.match(flow, /id: school-picker-open/);
  assert.match(flow, /目前瀏覽靜宜大學，選擇其他學校/);
  assert.doesNotMatch(flow, /assertVisible: '靜宜大學'/);
  assert.match(flow, /id: settings-current-account/);
  assert.match(flow, /id: settings-export-data/);
});

test('PU school picker is lifted out of the tab-bar and home-indicator band before tap', () => {
  const helper = readFileSync('apps/mobile/.maestro/helpers/select-pu.yaml', 'utf8');
  // 起點要在底部分頁列上方（iPhone 15 約 y 784 起），否則這一下不會捲動。
  assert.match(helper, /start: 50%, 78%/);
  assert.match(helper, /end: 50%, 58%/);
  assert.doesNotMatch(helper, /start: 50%, 8\d%/);
  assert.match(helper, /id: school-picker-search/);
});

test('cafeteria flow submits the native search key and still checks filtering and reset', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/06_cafeteria.yaml', 'utf8');
  const screen = readFileSync('apps/mobile/src/screens/CafeteriaAiFirstScreen.tsx', 'utf8');
  assert.doesNotMatch(flow, /^\s*- hideKeyboard\s*$/m);
  assert.match(flow, /inputText: 'maestro-no-match'\n(?:#.*\n)*- pressKey: Enter/);
  assert.match(flow, /eraseText: 40\n\s+- pressKey: Enter/);
  assert.match(flow, /visible: '沒有符合的餐廳\|尚無餐廳'/);
  assert.match(flow, /tapOn: '清除篩選'/);
  assert.match(flow, /assertNotVisible: 'maestro-no-match'\n- assertVisible:\n\s+id: restaurant-segments-all/);
  assert.match(screen, /testID="cafeteria-search"[\s\S]*?returnKeyType="search"[\s\S]*?blurOnSubmit[\s\S]*?onSubmitEditing=\{Keyboard\.dismiss\}/);
});

test('guest return to Today retries only from the learning tab and requires the actual destination', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/01_onboarding.yaml', 'utf8');
  const segment = flow.slice(flow.indexOf('guest_school_connection'), flow.indexOf('guest_startup'));
  assert.match(segment, /- retry:\n\s+maxRetries: 2/);
  assert.match(segment, /visible:\n\s+id: public-learn\n\s+notVisible:\n\s+id: public-today/);
  assert.match(segment, /id: public-tab-Today\n\s+enabled: true\n\s+retryTapIfNoChange: true/);
  assert.match(segment, /extendedWaitUntil:\n\s+visible:\n\s+id: public-today\n\s+timeout: 20000\n- runFlow: \.\.\/helpers\/open-public-me\.yaml/);
});

test('sign-out anchors scrolling above the button and preserves the confirmation boundary', () => {
  const flow = readFileSync('apps/mobile/.maestro/flows/02_authentication.yaml', 'utf8');
  const segment = flow.slice(flow.indexOf('authenticated_seeded_profile'), flow.indexOf('signed_out_before_private_link'));
  assert.match(segment, /id: settings-support\n\s+direction: DOWN\n\s+visibilityPercentage: 100\n\s+centerElement: true/);
  assert.match(segment, /id: settings-sign-out\n\s+direction: DOWN\n\s+visibilityPercentage: 100\n\s+timeout: 20000/);
  assert.match(segment, /takeScreenshot: settings_sign_out_before_confirmation[\s\S]+tapOn:\n\s+id: settings-sign-out\n\s+enabled: true/);
  assert.match(segment, /visible: '確定要登出 TronClass 帳號嗎？不會登出 Google 帳號。'\n\s+timeout: 10000\n- tapOn:\n\s+text: '\^確定登出\$'/);
  assert.match(segment, /assertNotVisible:\n\s+id: tab-Today[\s\S]+assertNotVisible:\n\s+id: student-today/);
  assert.doesNotMatch(segment, /optional: true/);
});
