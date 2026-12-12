import React, { useContext, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { NavigationContext } from '@react-navigation/native';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { webBrowserOpenWithPuTronClassGate } from '../../services/tronClassWebUiGate';
import { AIButton, aiTokens } from '../../ui/aiFirst';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';

const school = 'https://tronclass.pu.edu.tw';
const identity = 'https://identity.pu.edu.tw';
const schoolLogin = school + '/login?next=/user/index';

function schoolOrigin(raw: string): string | null {
  try {
    const value = new URL(raw);
    return value.protocol === 'https:' && !value.username && !value.password &&
      (value.origin === school || value.origin === identity) ? value.origin : null;
  } catch { return null; }
}
function loginPage(raw: string): boolean {
  const origin = schoolOrigin(raw);
  return origin === identity || (origin === school &&
    /(?:^|\/)(?:log(?:in|out)|sign[-_]?(?:in|out))(?:\/|$)/i.test(new URL(raw).pathname));
}
function accountPage(raw: string): boolean {
  if (loginPage(raw)) return true;
  if (schoolOrigin(raw) !== school) return false;
  const value = new URL(raw);
  return ['/', '/user/index', '/user/index/'].includes(value.pathname) &&
    ['', '#', '#/'].includes(value.hash);
}
function accountHome(raw: string): boolean {
  if (schoolOrigin(raw) !== school) return false;
  const value = new URL(raw);
  return ['/user/index', '/user/index/'].includes(value.pathname) && !value.search && accountPage(raw);
}
function schoolLanding(raw: string, original: string): boolean {
  if (raw === original || schoolOrigin(raw) !== school) return false;
  const value = new URL(raw);
  if (value.search || !['', '#', '#/'].includes(value.hash)) return false;
  const course = new URL(original).pathname.match(/^\/course\/([1-9]\d*)(?:\/|$)/)?.[1];
  return ['/', '/user/index', '/user/index/'].includes(value.pathname) ||
    !!(course && [`/course/${course}`, `/course/${course}/content`].includes(value.pathname));
}
function examTarget(raw: string): boolean {
  if (schoolOrigin(raw) !== school) return false;
  const value = new URL(raw);
  return /^\/course\/[1-9]\d*\/content$/.test(value.pathname) &&
    /^#\/exam\/[1-9]\d*$/.test(value.hash) && !value.search;
}

type Props = {
  url: string; title: string; courseName: string | null; account: string | null; expiresAt: string | null;
  isCurrent(): boolean; onClose(): void;
};

/** Opens the original school form. Only the user and school page own its actions. */
export function TronClassSchoolForm({ url, title, courseName, account, expiresAt, isCurrent, onClose }: Props) {
  useThemeVersion();
  const navigation = useContext(NavigationContext);
  const initial = useRef({ url, account, expiresAt });
  const owner = useRef(isCurrent);
  owner.current = isCurrent;
  const mounted = useRef(false);
  const retired = useRef(false);
  const [expired, setExpired] = useState(false);
  const [stage, setStage] = useState<'consent' | 'verify' | 'form'>('consent');
  const stageNow = useRef(stage);
  stageNow.current = stage;
  const [location, setLocation] = useState(schoolLogin);
  const [homeReady, setHomeReady] = useState(false);
  const homeReadyNow = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const [options, setOptions] = useState(false);
  const [landing, setLanding] = useState(false);
  const [problem, setProblem] = useState('');
  const [blockedLoad, setBlockedLoad] = useState(false);
  const [pageOrigin, setPageOrigin] = useState(school);
  const [loading, setLoading] = useState(false);
  const [webEpoch, setWebEpoch] = useState(0);
  const webGeneration = useRef(0);
  const web = useRef<WebView>(null);
  const sameScope = initial.current.url === url && initial.current.account === account &&
    initial.current.expiresAt === expiresAt;
  const scopeNow = useRef(sameScope);
  scopeNow.current = sameScope;
  const foregroundNow = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
  const currentScope = sameScope && owner.current() && isTronClassDataFetchEnabled('student-workspace') &&
    Date.parse(expiresAt ?? '') > Date.now() && navigation?.isFocused() !== false && foregroundNow();
  // Once render observes lost ownership, a fast A→B→A must never revive this page.
  if (!currentScope) retired.current = true;
  const live = () => mounted.current && !retired.current && scopeNow.current &&
    owner.current() && isTronClassDataFetchEnabled('student-workspace') &&
    Date.parse(initial.current.expiresAt ?? '') > Date.now() && navigation?.isFocused() !== false && foregroundNow();
  const currentWeb = () => live() && webGeneration.current === webEpoch;
  function retire() {
    if (retired.current) return;
    retired.current = true;
    homeReadyNow.current = false;
    web.current?.stopLoading?.();
    setExpired(true);
  }
  useLayoutEffect(() => {
    mounted.current = true;
    const verify = () => { if (!live()) retire(); };
    const foreground = AppState.addEventListener('change', state => {
      // Native pages must not survive an account switch performed in another surface.
      if (state !== 'active') retire(); else verify();
    });
    const interval = setInterval(verify, 1000);
    verify();
    return () => {
      mounted.current = false;
      clearInterval(interval);
      foreground.remove();
    };
    // Lifetime callbacks read current ownership refs. Rebinding on each render
    // would retire a page during a normal form update or Strict Effects replay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => navigation?.addListener('blur', retire), [navigation]);
  useLayoutEffect(() => { if (!sameScope) retire(); }, [sameScope]);
  const allowed = examTarget(url);
  const canDisplay = allowed && currentScope && !expired && !retired.current;
  const copy = { color: aiTokens.text, fontSize: 16, lineHeight: 26 };
  const card = { borderWidth: 1, borderColor: aiTokens.border, backgroundColor: aiTokens.surface,
    borderRadius: 14, padding: 16, gap: 12 };
  const button = { minHeight: 48, borderRadius: 14 };
  const accountLabel = account ? `帳號末三碼 ${account.slice(-3)}` : '尚未取得校方帳號';
  function ready(value: boolean) { homeReadyNow.current = value; setHomeReady(value); }
  function verifyAccount() {
    if (!live() || !account) return;
    ready(false);
    setWebEpoch(++webGeneration.current);
    stageNow.current = 'verify';
    setStage('verify');
    setLocation(schoolLogin);
    setBlockedLoad(false);
    setProblem('');
    setLeaving(false);
    setLanding(false);
  }
  function observeLogin(target: string) {
    if (loginPage(target)) {
      ready(false);
      stageNow.current = 'verify';
      setStage('verify');
      setLanding(false);
    }
  }
  function close() {
    if (!mounted.current) return;
    if (!canDisplay || !live() || stageNow.current !== 'form') { onClose(); return; }
    setLeaving(true);
  }
  function blocked() { setProblem('校方要求的其他網站或視窗無法在這裡開啟，請改用校方支援的瀏覽器。'); }
  async function openInBrowser() {
    if (!allowed || !live()) return;
    // Never forward the current CAS callback URL or its one-time credentials.
    const opened = await webBrowserOpenWithPuTronClassGate(url, 'student-workspace');
    if (!opened && live()) setProblem('無法開啟校方頁面，請確認裝置可使用瀏覽器。');
  }
  return <Modal visible presentationStyle="fullScreen" animationType="slide" onRequestClose={close} allowSwipeDismissal={false}>
    <SafeAreaView style={{ flex: 1, backgroundColor: aiTokens.bg }} accessibilityViewIsModal>
      <View style={{ padding: 20, gap: 8 }}>
        <AIButton label="返回" variant="ghost" style={{ ...button, alignSelf: 'flex-start' }} onPress={close} />
        <Text accessibilityRole="header" style={{ ...copy, fontSize: 20, fontWeight: '700', lineHeight: 30 }}>
          {leaving ? '離開校方頁面？' : stage === 'consent' ? '核對校方帳號' : stage === 'verify' ? '確認目前帳號' : '校方測驗頁'}
        </Text>
      </View>
      {!canDisplay ? <View style={{ padding: 20 }}>
        <Text accessibilityRole="alert" style={copy}>{allowed
          ? '目前的課務連線已變更，請返回課務重新確認。'
          : '無法確認這個校方項目。請返回課務重新讀取。'}</Text>
      </View> : <>
        <ScrollView style={{ flexGrow: 0, maxHeight: stage === 'consent' || leaving ? '85%' : '45%' }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16, gap: 16 }}>
          <View style={card} accessibilityRole={leaving ? 'alert' : undefined}>
            <Text style={{ ...copy, fontSize: 17, fontWeight: '600' }}>{leaving ? title : stage === 'consent' ? '開啟校方表單前' : stage === 'verify' ? '校方登入' : title}</Text>
            {courseName && !leaving ? <Text style={copy}>課程：{courseName}</Text> : null}
            {stage === 'consent' && !leaving ? <Text style={copy}>項目：{title}</Text> : null}
            {!leaving ? <Text style={copy}>目前連線帳號：{accountLabel}</Text> : null}
            {leaving ? <>
              <Text style={copy}>離開後會重新查詢校方紀錄。請先確認校方頁面的填寫或交卷狀態。</Text>
              <AIButton label="繼續留在校方頁面" style={button} onPress={() => { if (live()) setLeaving(false); }} />
              <AIButton label="離開並查詢校方紀錄" variant="ghost" style={button} onPress={() => { if (mounted.current) onClose(); }} />
            </> : stage === 'consent' ? <>
              <Text style={copy}>請先在校方登入頁確認目前使用的帳號。</Text>
              <AIButton label="前往校方登入核對帳號" disabled={!account} style={button} onPress={verifyAccount} />
            </> : stage === 'verify' ? <>
              <Text style={copy}>已在校方頁面確認為目前連線帳號後，再前往原項目。</Text>
              <AIButton label="我已確認，前往原項目" disabled={!homeReady || !account || blockedLoad} style={button} onPress={() => {
                if (!live() || !homeReadyNow.current || !account || blockedLoad) return;
                ready(false);
                stageNow.current = 'form';
                setStage('form');
                setLocation(url);
                setProblem('');
              }} />
              <AIButton label="重新核對或切換帳號" variant="ghost" style={button} onPress={verifyAccount} />
            </> : <>
              <Text style={copy}>{pageOrigin === identity ? '靜宜大學身分驗證 · identity.pu.edu.tw' : '校方原頁 · tronclass.pu.edu.tw'}</Text>
              {loading ? <Text accessibilityLiveRegion="polite" style={copy}>校方原頁載入中</Text> : null}
              {landing ? <AIButton label="前往原測驗" style={button} onPress={() => {
                if (live()) { setLocation(url); setLanding(false); }
              }} /> : null}
              <AIButton label="返回課程" variant="ghost" style={button} onPress={close} />
            </>}
          </View>
          {!leaving ? <View style={{ gap: 12 }}>
            {problem ? <Text accessibilityRole="alert" style={copy}>{problem}</Text> : null}
            {stage !== 'consent' ? <AIButton label={options ? '收起開啟方式' : '其他開啟方式'} variant="ghost"
              style={button} onPress={() => { if (live()) setOptions(value => !value); }} /> : null}
            {stage === 'consent' || options || problem ? <AIButton label="用瀏覽器開啟原校方頁面" variant="ghost"
              style={button} onPress={() => void openInBrowser()} /> : null}
            {blockedLoad ? <AIButton label="返回校方登入頁" style={button} onPress={verifyAccount} /> : null}
          </View> : null}
        </ScrollView>
        {stage !== 'consent' && !blockedLoad ? <View style={{ flex: 1, opacity: leaving ? 0 : 1 }}
          pointerEvents={leaving ? 'none' : 'auto'} accessibilityElementsHidden={leaving}
          importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}>
          <WebView key={webEpoch} ref={web} testID="tronclass-school-webview" source={{ uri: location }} accessibilityLabel={title}
            // See every scheme before react-native-webview can send it to Linking.
            originWhitelist={['*']} setSupportMultipleWindows onOpenWindow={() => { if (currentWeb()) blocked(); }}
            onShouldStartLoadWithRequest={request => {
              if (webGeneration.current !== webEpoch) return false;
              if (!live()) { retire(); return false; }
              if (!schoolOrigin(request.url)) { blocked(); return false; }
              observeLogin(request.url);
              if (stageNow.current === 'verify' && !accountPage(request.url)) {
                ready(false);
                setLocation(school + '/user/index');
                setProblem('請先核對目前的校方帳號。');
                return false;
              }
              return true;
            }}
            onNavigationStateChange={navigation => {
              if (!currentWeb() || navigation.loading || !schoolOrigin(navigation.url)) return;
              observeLogin(navigation.url);
              if (stageNow.current === 'verify') {
                const home = accountHome(navigation.url);
                ready(home);
                if (home) setLocation(navigation.url);
              } else if (stageNow.current === 'form') {
                const home = schoolLanding(navigation.url, url);
                setLanding(home);
                if (home) setLocation(navigation.url);
              }
            }}
            onLoadStart={({ nativeEvent }) => {
              if (webGeneration.current !== webEpoch) return;
              if (!live()) { retire(); return; }
              const origin = schoolOrigin(nativeEvent.url);
              if (!origin) { web.current?.stopLoading?.(); setBlockedLoad(true); ready(false); blocked(); return; }
              observeLogin(nativeEvent.url);
              if (stageNow.current === 'verify' && !accountPage(nativeEvent.url)) {
                web.current?.stopLoading?.();
                setBlockedLoad(true);
                ready(false);
                setProblem('請先核對目前的校方帳號。');
                return;
              }
              setPageOrigin(origin);
              setLoading(true);
              if (stageNow.current === 'verify') ready(false);
            }}
            onLoadEnd={() => { if (currentWeb()) setLoading(false); }}
            onError={() => { if (currentWeb()) { ready(false); setProblem('校方頁面載入失敗。請確認網路或改用校方支援的方式。'); } }}
            onHttpError={({ nativeEvent }) => { if (currentWeb() && nativeEvent.statusCode >= 400) { ready(false); setProblem('校方暫時無法顯示這個頁面，請依校方指示操作。'); } }}
            onContentProcessDidTerminate={() => { if (currentWeb()) { ready(false); setBlockedLoad(true); setProblem('校方頁面已停止，請返回課務查詢目前紀錄。'); } }}
            onRenderProcessGone={() => { if (currentWeb()) { ready(false); setBlockedLoad(true); setProblem('校方頁面已停止，請返回課務查詢目前紀錄。'); } }}
            // Android incognito clears the entire app WebView jar; require explicit
            // account review on both platforms without injecting or exporting cookies.
            incognito={Platform.OS === 'ios'} sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false}
            cacheEnabled={false} mixedContentMode="never" allowFileAccess={false} allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false} allowsLinkPreview={false} javaScriptCanOpenWindowsAutomatically={false} />
        </View> : null}
      </>}
    </SafeAreaView>
  </Modal>;
}
