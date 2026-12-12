import React, { useContext, useEffect, useRef, useState } from 'react';
import { AppState, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { webBrowserOpenWithPuTronClassGate } from '../../services/tronClassWebUiGate';
import { aiTokens } from '../../ui/aiFirst';

const lms = 'https://tronclass.pu.edu.tw';
const identity = 'https://identity.pu.edu.tw';
const schoolLogin = lms + '/login?next=/user/index';
export const TronClassSchoolAccount = React.createContext({
  account: null as string | null,
  reviewed: (): boolean => false,
  confirm: () => {},
  clear: () => {},
});

function isLoginPage(raw: string): boolean {
  const origin = schoolOrigin(raw);
  return (
    origin === identity ||
    (origin === lms &&
      /(?:^|\/)(?:log(?:in|out)|sign[-_]?(?:in|out))(?:\/|$)/i.test(new URL(raw).pathname))
  );
}

function isAccountPage(raw: string): boolean {
  if (isLoginPage(raw)) return true;
  if (schoolOrigin(raw) !== lms) return false;
  const location = new URL(raw);
  return (
    ['/', '/user/index', '/user/index/'].includes(location.pathname) &&
    ['', '#', '#/'].includes(location.hash)
  );
}

function isSchoolLanding(raw: string, original: string): boolean {
  if (raw === original || schoolOrigin(raw) !== lms) return false;
  const location = new URL(raw);
  if (location.search || !['', '#', '#/'].includes(location.hash)) return false;
  const course = new URL(original).pathname.match(/^\/course\/([1-9]\d*)(?:\/|$)/)?.[1];
  return (
    ['/', '/user/index', '/user/index/'].includes(location.pathname) ||
    Boolean(
      course && [`/course/${course}`, `/course/${course}/content`].includes(location.pathname),
    )
  );
}

function schoolOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (url.origin === lms || url.origin === identity)
    ) {
      return url.origin;
    }
  } catch {
    /* Only absolute school URLs may navigate. */
  }
  return null;
}

type Props = {
  url: string;
  title: string;
  kind: 'homework' | 'exam' | 'course';
  isCurrent(): boolean;
  onClose(): void;
};

function FormButton({ label, onPress }: { label: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 8 }}
    >
      <Text style={{ color: aiTokens.ai, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

/** The school owns this top-level page, its authentication, and every form action. */
export function TronClassSchoolForm({ url, title, kind, isCurrent, onClose }: Props) {
  const web = useRef<WebView>(null);
  const review = useContext(TronClassSchoolAccount);
  const account = review.account;
  const needsReview = Platform.OS === 'android' && !review.reviewed();
  const [stage, renderStage] = useState<'consent' | 'verify' | 'form'>(
    needsReview ? 'consent' : 'form',
  );
  const stageNow = useRef(stage);
  function setStage(next: typeof stage) {
    stageNow.current = next;
    renderStage(next);
  }
  const [location, setLocation] = useState(needsReview ? schoolLogin : url);
  const [landing, setLanding] = useState(false);
  const [schoolHomeReady, setSchoolHomeReady] = useState(false);
  const owner = useRef(isCurrent);
  owner.current = isCurrent;
  const mounted = useRef(false);
  const live = () => isTronClassDataFetchEnabled('student-workspace') && owner.current();
  const [expired, setExpired] = useState(false);
  const [untrustedLoad, setUntrustedLoad] = useState(false);
  const [leaving, setLeaving] = useState<'close' | 'switch' | null>(null);
  const [problem, setProblem] = useState('');
  const [options, setOptions] = useState(false);
  const [pageOrigin, setPageOrigin] = useState(lms);
  const initialAllowed = schoolOrigin(url) === lms;
  useEffect(() => {
    mounted.current = true;
    const verify = () => {
      if (!live()) {
        web.current?.stopLoading?.();
        setExpired(true);
      }
    };
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') verify();
    });
    const timer = setInterval(verify, 5000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
      foreground.remove();
    };
  }, []);
  const canDisplay = initialAllowed && !expired && live();
  const close = () => {
    if (stage !== 'form' || !canDisplay) onClose();
    else setLeaving('close');
  };
  function switchAccount() {
    review.clear();
    setSchoolHomeReady(false);
    setProblem('');
    setLeaving(null);
    setOptions(false);
    setLanding(false);
    setStage('verify');
    setLocation(schoolLogin);
  }
  function observeLogin(target: string) {
    if (Platform.OS === 'android' && isLoginPage(target)) {
      review.clear();
      if (stageNow.current === 'form') {
        setSchoolHomeReady(false);
        setLanding(false);
        setStage('verify');
      }
    }
  }
  const blocked = () => setProblem('這個步驟使用其他網站或視窗。請依校方要求選擇支援的開啟方式。');
  async function openInBrowser() {
    if (!initialAllowed || !live()) return;
    // Always start at the original course item. A CAS callback may contain a one-time credential.
    const opened = await webBrowserOpenWithPuTronClassGate(url, 'student-workspace');
    if (!opened && mounted.current && live())
      setProblem('無法開啟校方頁面，請確認裝置可使用瀏覽器。');
  }
  return (
    <Modal
      visible
      presentationStyle="fullScreen"
      animationType="slide"
      onRequestClose={close}
      allowSwipeDismissal={false}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: aiTokens.surface }} accessibilityViewIsModal>
        <View style={{ paddingHorizontal: 12 }}>
          <Text
            accessibilityRole="header"
            style={{ color: aiTokens.text, fontWeight: '700', fontSize: 18 }}
          >
            {title}
          </Text>
          <Text style={{ color: aiTokens.muted }}>
            {pageOrigin === identity
              ? '靜宜大學身分驗證 · identity.pu.edu.tw'
              : '校方原頁 · tronclass.pu.edu.tw'}
          </Text>
          {account && <Text style={{ color: aiTokens.muted }}>nuni 連線帳號：{account}</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <FormButton label="返回課務" onPress={close} />
            {canDisplay && (
              <FormButton
                label={options ? '收起開啟方式' : '其他開啟方式'}
                onPress={() => setOptions(!options)}
              />
            )}
          </View>
          {leaving && canDisplay ? (
            <View accessibilityRole="alert">
              <Text style={{ color: aiTokens.text }}>
                {leaving === 'switch'
                  ? '切換帳號會離開這個校方頁面。請先依校方指示完成或儲存目前操作。'
                  : kind === 'exam'
                    ? '要離開這份測驗嗎？請先依校方規定完成作答與送出。離開後會查詢校方紀錄。'
                    : kind === 'homework'
                      ? '要離開校方作業頁嗎？請先在校方頁面儲存或送出。離開後會查詢校方紀錄。'
                      : '要離開這個校方頁面嗎？若正在填寫資料，請先依校方指示儲存或完成操作。'}
              </Text>
              <FormButton label="繼續留在校方頁面" onPress={() => setLeaving(null)} />
              {leaving === 'switch' ? (
                <FormButton label="離開表單並核對帳號" onPress={switchAccount} />
              ) : (
                <FormButton
                  label={kind === 'course' ? '離開校方頁面' : '離開並查詢校方紀錄'}
                  onPress={onClose}
                />
              )}
            </View>
          ) : null}
        </View>
        {!canDisplay ? (
          <Text accessibilityRole="alert" style={{ color: aiTokens.text, padding: 12 }}>
            {initialAllowed
              ? '目前的課務連線已變更，請返回課務重新確認。'
              : '無法確認這個校方項目。請返回課務重新讀取。'}
          </Text>
        ) : stage === 'consent' ? (
          <View style={{ paddingHorizontal: 12, gap: 8 }}>
            <Text style={{ color: aiTokens.text }}>
              Android 裝置可能保留先前使用者的校方登入。請先到校方首頁核對帳號，再開啟這份課務。
            </Text>
            {account ? (
              <>
                <Text style={{ color: aiTokens.text }}>目前連接的校方帳號：{account}</Text>
                <FormButton label="前往校方登入以核對帳號" onPress={() => setStage('verify')} />
              </>
            ) : (
              <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>
                請先重新連接玩課雲，取得校方帳號。
              </Text>
            )}
          </View>
        ) : (
          <>
            {stage === 'verify' ? (
              <View style={{ paddingHorizontal: 12 }}>
                <Text style={{ color: aiTokens.text }}>
                  請在校方頁面查看目前登入帳號。若顯示其他帳號，請從校方帳號選單登出，再使用{' '}
                  {account} 登入。
                </Text>
                {schoolHomeReady ? (
                  <>
                    <FormButton
                      label="前往校方登入或切換帳號"
                      onPress={() => {
                        setSchoolHomeReady(false);
                        setLocation(schoolLogin);
                      }}
                    />
                  </>
                ) : null}
                {schoolHomeReady && account && (
                  <FormButton
                    label={`我已在校方頁面確認為 ${account}，前往原項目`}
                    onPress={() => {
                      if (!live()) {
                        setExpired(true);
                        return;
                      }
                      review.confirm();
                      setProblem('');
                      setLocation(url);
                      setLanding(false);
                      setStage('form');
                    }}
                  />
                )}
              </View>
            ) : null}
            {stage === 'form' && landing && !leaving ? (
              <FormButton
                label={
                  kind === 'homework'
                    ? '前往原作業'
                    : kind === 'exam'
                      ? '前往原測驗'
                      : '前往原課程項目'
                }
                onPress={() => {
                  if (live()) {
                    setLocation(url);
                    setLanding(false);
                  }
                }}
              />
            ) : null}
            {(problem || options) && !leaving ? (
              <ScrollView
                style={{ flexGrow: 0, maxHeight: '35%' }}
                contentContainerStyle={{ paddingHorizontal: 12 }}
              >
                {problem ? (
                  <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>
                    {problem}
                  </Text>
                ) : null}
                <Text style={{ color: aiTokens.text }}>
                  請核對頁面上的校方帳號。若此活動要求指定瀏覽器、監考工具或官方
                  App，請依校方指示操作。
                </Text>
                {stage === 'form' && (
                  <FormButton label="重新核對或切換校方帳號" onPress={() => setLeaving('switch')} />
                )}
                {stage === 'verify' && untrustedLoad && (
                  <FormButton
                    label="返回校方登入頁"
                    onPress={() => {
                      setProblem('');
                      setLocation(schoolLogin);
                      setUntrustedLoad(false);
                    }}
                  />
                )}
                <FormButton label="用瀏覽器開啟原校方頁面" onPress={() => void openInBrowser()} />
              </ScrollView>
            ) : null}
            <View
              style={{ flex: 1 }}
              pointerEvents={leaving ? 'none' : 'auto'}
              accessibilityElementsHidden={!!leaving}
              importantForAccessibility={leaving ? 'no-hide-descendants' : 'auto'}
            >
              {!untrustedLoad && (
                <WebView
                  ref={web}
                  testID="tronclass-school-webview"
                  source={{ uri: location }}
                  accessibilityLabel={title}
                  // Let our exact-origin policy see every requested scheme. The library automatically
                  // sends unmatched originWhitelist entries to Linking, before the application callback.
                  originWhitelist={['*']}
                  setSupportMultipleWindows
                  onOpenWindow={blocked}
                  onShouldStartLoadWithRequest={(request) => {
                    if (!live()) {
                      setExpired(true);
                      return false;
                    }
                    if (!schoolOrigin(request.url)) {
                      blocked();
                      return false;
                    }
                    observeLogin(request.url);
                    if (stageNow.current === 'verify' && !isAccountPage(request.url)) {
                      setLocation(lms + '/user/index');
                      setProblem('請先核對目前的校方帳號。');
                      return false;
                    }
                    return true;
                  }}
                  onNavigationStateChange={(navigation) => {
                    if (navigation.loading || !live()) return;
                    const origin = schoolOrigin(navigation.url);
                    observeLogin(navigation.url);
                    if (stageNow.current === 'verify') {
                      const home =
                        origin === lms &&
                        ['/user/index', '/user/index/'].includes(
                          new URL(navigation.url).pathname,
                        ) &&
                        !new URL(navigation.url).search &&
                        isAccountPage(navigation.url);
                      setSchoolHomeReady(home);
                      if (home) setLocation(navigation.url);
                    }
                    if (stageNow.current === 'form') {
                      const home = isSchoolLanding(navigation.url, url);
                      setLanding(home);
                      // The native view is already at this exact clean URL. Keeping its source in sync
                      // lets an explicit tap navigate back to the original item without remounting it.
                      if (home) setLocation(navigation.url);
                    }
                  }}
                  onLoadStart={({ nativeEvent }) => {
                    const origin = schoolOrigin(nativeEvent.url);
                    if (origin && live()) {
                      observeLogin(nativeEvent.url);
                      if (stageNow.current === 'verify' && !isAccountPage(nativeEvent.url)) {
                        web.current?.stopLoading?.();
                        setUntrustedLoad(true);
                        setSchoolHomeReady(false);
                        setLocation(schoolLogin);
                        setProblem('請先核對目前的校方帳號。');
                        return;
                      }
                      setPageOrigin(origin);
                      if (stageNow.current === 'verify') {
                        setSchoolHomeReady(false);
                      }
                    } else {
                      web.current?.stopLoading?.();
                      if (live()) {
                        setUntrustedLoad(true);
                        blocked();
                      } else setExpired(true);
                    }
                  }}
                  onError={() => setProblem('校方頁面載入失敗。請確認網路或改用校方支援的方式。')}
                  onHttpError={({ nativeEvent }) => {
                    if (nativeEvent.statusCode >= 400)
                      setProblem('校方暫時無法顯示這個頁面，請依校方指示操作。');
                  }}
                  onContentProcessDidTerminate={() =>
                    setProblem('校方頁面已停止，請返回課務查詢目前紀錄。')
                  }
                  onRenderProcessGone={() => setProblem('校方頁面已停止，請返回課務查詢目前紀錄。')}
                  // Android's incognito prop clears the entire app WebView cookie jar on mount.
                  incognito={Platform.OS === 'ios'}
                  sharedCookiesEnabled={false}
                  thirdPartyCookiesEnabled={false}
                  cacheEnabled={false}
                  mixedContentMode="never"
                  allowFileAccess={false}
                  allowFileAccessFromFileURLs={false}
                  allowUniversalAccessFromFileURLs={false}
                  allowsLinkPreview={false}
                  javaScriptCanOpenWindowsAutomatically={false}
                />
              )}
            </View>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}
