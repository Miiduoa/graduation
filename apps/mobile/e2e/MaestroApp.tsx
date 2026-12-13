import React, { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getAuthInstance } from '../src/firebase';
import { isSchoolSessionReady, waitForSchoolSessionReady } from '../src/app/SchoolSessionBoundary';
import { createMaestroLoginAttempt, maestroLoginErrorMessage } from './loginAttempt';
import {
  assertMaestroEmulatorConfig,
  MAESTRO_STUDENT_EMAIL,
  MAESTRO_STUDENT_UID,
} from './emulatorConfig';

export const SCHOOL_SESSION_READY_TIMEOUT_MS = 80_000;
// A 12pt strip at the screen's left edge, level with the top bar / masthead row
// (iPhone 15: x 0–12, y 68–112). Every leading control starts at x ≥ 12: the
// 「nuni」 wordmark and LoginLanding brand at 20, top-bar and page back buttons at
// 12–16. Wrapping masthead actions on LoginLanding are right-aligned and never reach it.
const TRIGGER_TOP_OFFSET = 6;
const TRIGGER_WIDTH = 12;

const extra = Constants.expoConfig?.extra ?? {};
assertMaestroEmulatorConfig({
  appEnv: extra.appEnv,
  maestro: process.env.EXPO_PUBLIC_MAESTRO,
  useEmulator: process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR,
  projectId: extra.firebase?.projectId,
  host: process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST,
  authPort: process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_AUTH_PORT,
  firestorePort: process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_FIRESTORE_PORT,
  allowMockAuth: extra.allowLocalMockAuth,
  universalDevAccounts: extra.enableUniversalDevAccounts,
});

// Load the real application only after the test entrypoint has failed closed on
// anything except the isolated emulator configuration. No auth/profile mocks.
const App = require('../App').default as React.ComponentType;

export function MaestroApp() {
  return (
    <SafeAreaProvider>
      <MaestroHarness />
    </SafeAreaProvider>
  );
}

function MaestroHarness() {
  const insets = useSafeAreaInsets();
  const passwordInputRef = useRef<TextInput>(null);
  const emailValue = useRef('');
  const passwordValue = useRef('');
  const [visible, setVisible] = useState(false);
  const [offerTrigger, setOfferTrigger] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordGeneration, setPasswordGeneration] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt] = useState(createMaestroLoginAttempt);
  // This component is registered only by index.maestro.ts. Production index.ts
  // never imports this file, and campus://maestro/sign-in cannot open it.
  // Keep the control in a thin strip at the left screen edge, outside every
  // back control (top bar 「返回」/「關閉問 nuni」 and page headers) and every
  // masthead action, so no page's own tap can open this harness. Maestro taps
  // it by id at its centre; it has no visible label.

  const setEmailField = (text: string) => {
    emailValue.current = text;
    setEmail(text);
  };
  const setPasswordField = (text: string) => {
    passwordValue.current = text;
    setPassword(text);
  };

  const openHarness = () => {
    setError('');
    setEmailField('');
    setPasswordField('');
    setOfferTrigger(false);
    setVisible(true);
  };

  const login = async () => {
    await attempt({
      onStart: () => {
        Keyboard.dismiss();
        setBusy(true);
        setError('');
      },
      authenticate: async () => {
        // iOS XCTest typeText can fill a field without onChangeText.
        // Read the native event value so login does not submit an empty password.
        if (emailValue.current !== MAESTRO_STUDENT_EMAIL) throw new Error('Not the seeded fixture');
        const auth = getAuthInstance();
        if (auth.app.options.projectId !== 'demo-campus-one' ||
            auth.emulatorConfig?.host !== '127.0.0.1' || auth.emulatorConfig.port !== 19291) {
          throw new Error('Auth is not connected to the configured local emulator');
        }
        const result = await signInWithEmailAndPassword(auth, emailValue.current, passwordValue.current);
        if (result.user.uid !== MAESTRO_STUDENT_UID) {
          await signOut(auth);
          throw new Error('Unexpected fixture identity');
        }
        return result.user;
      },
      refreshToken: (user) => user.getIdToken(true),
      // Keep the overlay until the real authenticated school shell is ready.
      waitForSchoolSession: () => waitForSchoolSessionReady(SCHOOL_SESSION_READY_TIMEOUT_MS),
      isSchoolSessionReady,
      onResult: (result) => {
        setPasswordField('');
        if (result.status === 'ready') {
          setVisible(false);
        } else {
          // Remount an empty native field so retry cannot submit leftover text.
          // Only fixed stage labels are visible; never log credentials or tokens.
          setPasswordGeneration((generation) => generation + 1);
          setError(maestroLoginErrorMessage(result.stage));
        }
      },
      onFinish: () => setBusy(false),
    });
  };

  return <>
    <App />
    {offerTrigger && !visible ? (
      <Pressable
        testID="maestro-open-emulator-login"
        accessibilityRole="button"
        accessibilityLabel="開啟模擬器測試登入"
        collapsable={false}
        onPress={openHarness}
        style={[styles.trigger, { top: Math.max(insets.top, 8) + TRIGGER_TOP_OFFSET, left: insets.left }]}
      />
    ) : null}
    {visible ? (
      <KeyboardAvoidingView
        testID="maestro-emulator-login"
        accessibilityViewIsModal
        collapsable={false}
        pointerEvents="auto"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          contentContainerStyle={styles.form}
        >
          <Pressable onPress={Keyboard.dismiss} accessible={false}>
            <Text style={styles.title}>Firebase 模擬器測試登入</Text>
            <Text style={styles.copy}>僅連線本機 demo-campus-one；登入與權限由 Firebase 驗證。</Text>
          </Pressable>
          <TextInput
            testID="maestro-email"
            accessibilityLabel="測試帳號"
            value={email}
            onChangeText={setEmailField}
            onChange={(event) => setEmailField(event.nativeEvent.text)}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            returnKeyType="next"
            blurOnSubmit={false}
            onSubmitEditing={() => passwordInputRef.current?.focus()}
            style={styles.field}
          />
          <TextInput
            key={`maestro-password-${passwordGeneration}`}
            ref={passwordInputRef}
            testID="maestro-password"
            accessibilityLabel="測試密碼"
            value={password}
            onChangeText={setPasswordField}
            onChange={(event) => setPasswordField(event.nativeEvent.text)}
            // XCTest typeText does not deliver characters to iOS secureTextEntry;
            // this overlay exists only in index.maestro.ts.
            secureTextEntry={false}
            selectTextOnFocus
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            returnKeyType="go"
            blurOnSubmit
            enablesReturnKeyAutomatically
            onSubmitEditing={() => void login()}
            style={styles.field}
          />
          <Pressable
            testID="maestro-sign-in"
            accessibilityRole="button"
            accessibilityLabel="登入測試學生"
            disabled={busy}
            onPress={() => void login()}
            style={styles.submit}
          >
            <Text style={styles.submitLabel}>{busy ? '登入中' : '登入測試學生'}</Text>
          </Pressable>
          {error ? <Text testID="maestro-login-error" accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    ) : null}
  </>;
}

const styles = StyleSheet.create({
  trigger: {
    position: 'absolute',
    zIndex: 20,
    elevation: 20,
    height: 44,
    width: TRIGGER_WIDTH,
    backgroundColor: '#14213d',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#fff',
  },
  form: {
    flexGrow: 1,
    padding: 24,
    paddingTop: 80,
    gap: 20,
  },
  title: { color: '#111', fontSize: 22 },
  copy: { color: '#333' },
  field: { color: '#111', borderWidth: 1, padding: 12, minHeight: 48 },
  submit: { padding: 16, backgroundColor: '#14213d' },
  submitLabel: { color: '#fff' },
  error: { color: '#a00' },
});
