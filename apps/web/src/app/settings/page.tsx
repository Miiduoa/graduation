'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { type User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import {
  defaultNotificationPreferences,
  libraryDueWatchLabel,
  libraryDueWatchDescription,
  confirmsNotificationPreferences,
  notificationPreferencePatch,
  pickNotificationPreferences,
  quietHoursTimeKeys,
  prepareNotificationPreferencesForSave,
  ASSISTANT_PERMISSIONS_DOC_ID,
  ASSISTANT_WRITE_PERMISSION_DEFINITIONS,
  createDefaultAssistantWritePermissions,
  normalizeAssistantWritePermissions,
  type AssistantWritePermissionKey,
  type AssistantWritePermissions,
  type QuietHoursTimeKey,
} from '@campus/shared/src';
import { DeviceModelSettings } from './DeviceModelSettings';

import { AccountDemoSettings } from '@/components/AccountDemoSettings';
import { PWAInstallSettings } from '@/components/PWAInstallSettings';
import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { buttonClassName } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { CampusIcon } from '@/components/CampusIcon';
import { NuniAccountPanel } from '@/components/NuniAccountPanel';
import { useNuniSession } from '@/features/nuni/Session';
import { useToast } from '@/components/ui';
import { useSignInOptions } from '@/lib/signInOptions';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { loginHref, schoolLoginHref } from '@/lib/navigation';
import { useLocationHash } from '@/lib/useLocationHash';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import {
  getAuth,
  getDb,
  isFirebaseConfigured,
  saveNotificationPreferences,
  saveAssistantWritePermissions,
  type NotificationPreferences,
  type UserProfile,
  updateUserProfile,
} from '@/lib/firebase';
import {
  applyWebAppearancePreferences,
  defaultWebPreferences,
  readStoredWebPreferences,
  writeStoredWebPreferences,
  webPreferencesStorageKey,
  type FontSizePreference,
  type StoredWebPreferences,
  type ThemePreference,
} from '@/lib/webPreferences';
import { useWebLanguage, languageChanged } from '@/lib/useWebLanguage';
import { PlatformServiceControls } from './PlatformServiceControls';
import {
  PlatformAssistantPermissions,
  usePlatformAssistantDraftPending,
} from './PlatformAssistantPermissions';
import { AssignmentWatchEditor } from './AssignmentWatchEditor';
import { LectureWatchEditor } from './LectureWatchEditor';
import { AnnouncementTopicEditor } from './AnnouncementTopicEditor';
import { AgentMemorySettings } from './AgentMemorySettings';
import { TronClassAssistantAccess } from './TronClassAssistantAccess';
import { SaveBar, saveStateOf } from './SaveBar';
import { AgentPerceptionSettings } from './AgentPerceptionSettings';
import { BrowserNotificationRow } from './BrowserNotificationRow';
import { notificationOwner, rememberNotificationPopupPrefs } from '@/lib/notificationCenterStore';
import styles from './settings.module.css';
import {
  currentSettingsSection,
  navigateSettingsSection,
  subscribeSettingsSection,
  validSettingsSection,
  type SettingsSection as Section,
} from './settingsNavigation';

type NotificationToggleKey =
  | 'announcements'
  | 'events'
  | 'groups'
  | 'assignments'
  | 'grades'
  | 'messages'
  | 'libraryDueWatch'
  | 'classReminders'
  | 'assistantReplies';

const QUIET_HOURS_FIELDS: Record<QuietHoursTimeKey, { label: string; error: string }> = {
  quietHoursStart: { label: '開始時間', error: '請輸入完整的勿擾開始時間，例如 22:30。' },
  quietHoursEnd: { label: '結束時間', error: '請輸入完整的勿擾結束時間，例如 08:00。' },
};

type ProfileFormState = {
  displayName: string;
  studentId: string;
  department: string;
  grade: string;
  phone: string;
  bio: string;
};

type SchoolProfileFields = { className: string; program: string };

/** School-supplied display fields are kept outside the editable profile payload. */
function schoolProfileFields(profile?: Record<string, unknown>): SchoolProfileFields {
  return {
    className: typeof profile?.className === 'string' ? profile.className.trim() : '',
    program: typeof profile?.program === 'string' ? profile.program.trim() : '',
  };
}

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: '一般' },
  { id: 'account', label: '帳號' },
  { id: 'notifications', label: '通知' },
  { id: 'assistant', label: '助理權限' },
  { id: 'platform', label: '平台權限' },
  { id: 'appearance', label: '外觀' },
  { id: 'privacy', label: '隱私' },
];

const englishSections: Record<Section, string> = { home: 'Settings', general: 'General', account: 'Account', notifications: 'Notifications', assistant: 'Assistant permissions', platform: 'Platform permissions', appearance: 'Appearance', privacy: 'Privacy' };

const THEME_COLORS = [
  { value: '#314D40', label: '森林綠' },
  { value: '#41646A', label: '湖水藍' },
  { value: '#8B631E', label: '茶褐色' },
  { value: '#983F32', label: '磚紅色' },
  { value: '#665770', label: '暮紫色' },
];

function Toggle({
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const descriptionId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-describedby={description ? descriptionId : undefined}
      aria-checked={value}
      disabled={disabled}
      onClick={() => onChange(!value)}
      className={styles.toggle}
    >
      <span />
      {description ? (
        <span id={descriptionId} className={styles.srOnly}>
          {description}
        </span>
      ) : null}
    </button>
  );
}

function SettingRow({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <div className={styles.rowText}>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

function SectionHeading({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  const headingId = useId();
  const descriptionId = `${headingId}-description`;
  return (
    <div className={styles.sectionHeading}>
      <h2 aria-describedby={description ? descriptionId : undefined}>{title}</h2>
      {description ? (
        <p id={descriptionId} className={styles.srOnly}>
          {description}
        </p>
      ) : null}
      {children && <p>{children}</p>}
    </div>
  );
}

function emptyProfileForm(user: User | null, profile?: UserProfile | null): ProfileFormState {
  return {
    displayName: profile?.displayName ?? user?.displayName ?? '',
    studentId: profile?.studentId ?? '',
    department: profile?.department ?? '',
    grade: profile?.grade ?? '',
    phone: profile?.phone ?? '',
    bio: profile?.bio ?? '',
  };
}

function profileDisplayName(user: User | null, form: ProfileFormState): string {
  const fallback = user?.displayName ?? user?.email?.split('@')[0] ?? '訪客';
  return form.displayName.trim() || fallback;
}

type SaveScope = 'profile' | 'notifications' | 'assistant';

const SAVE_SCOPE_SECTION: Record<SaveScope, Section> = {
  profile: 'account',
  notifications: 'notifications',
  assistant: 'assistant',
};

function sameValues(a: object, b: object): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) if (left[key] !== right[key]) return false;
  return true;
}

function ChevronGlyph() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false">
      <path
        d="m7.75 5.5 4.5 4.5-4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function saveLocalPreferences(prefs: StoredWebPreferences) {
  try {
    const raw = JSON.stringify(prefs);
    if (window.localStorage.getItem(webPreferencesStorageKey) !== raw) {
      writeStoredWebPreferences(window.localStorage, prefs);
    }
    return true;
  } catch {
    return false;
  }
}

export default function SettingsPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; section?: string }>;
}) {
  const t = useWebLanguage();
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { schoolSearch } = useBrowsingSchoolPageContext(searchParams);
  const { user, loading } = useAuth();
  if (loading)
    return (
      <SiteShell title={t('設定', 'Settings')}>
        <StatusView kind="loading" size="inline" title="正在確認帳號…" />
      </SiteShell>
    );
  return (
    <SettingsContent
      key={user?.uid ?? 'guest'}
      user={user}
      schoolSearch={schoolSearch}
      initialSection={validSettingsSection(searchParams?.section)}
    />
  );
}

function SettingsContent({
  user,
  schoolSearch,
  initialSection,
}: {
  user: User | null;
  schoolSearch: string;
  initialSection: Section;
}) {
  const { signOutUser } = useAuth();
  const nuni = useNuniSession();
  const selection = useOptionalSelectedSchool();
  // The device mirror of the pop-up switches is named the way the attention layer names its owner.
  const popupOwner = notificationOwner(nuni.session?.platformAccountId, user?.uid);
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params ?? new URLSearchParams(schoolSearch));
  const hash = useLocationHash();
  const schoolReady = !selection || (
    !selection.loading && selection.catalogStatus === 'ready' && Boolean(selection.selectedSchoolId)
  );
  const schoolSignIn = useSignInOptions(selection?.selectedSchoolId ?? null, schoolReady, 'school');
  // 靜宜的 TronClass 登入也是學校帳號。
  const schoolLoginReady = schoolSignIn.studentId || schoolSignIn.campusAccountLogin;
  const mounted = useRef(true);
  const profileLock = useRef(false);
  const pendingProfile = useRef<ProfileFormState | null>(null);
  const notificationLock = useRef(false);
  const signOutLock = useRef(false);
  const [profileLoadError, setProfileLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Which explicit save ended without a verified receipt, and which were verified.
  const [unconfirmedScope, setUnconfirmedScope] = useState<SaveScope | null>(null);
  const [savedScopes, setSavedScopes] = useState<Partial<Record<SaveScope, boolean>>>({});
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrent = useCallback(
    () => mounted.current && !!user && getAuth()?.currentUser?.uid === user.uid,
    [user],
  );
  const { success, error, info } = useToast();
  const activeSection = useSyncExternalStore(
    subscribeSettingsSection,
    currentSettingsSection,
    () => initialSection,
  );
  const sectionHref = (section: Section, anchor = '') =>
    campusServiceHref(section === 'home' ? '/settings' : `/settings?section=${section}`, campusSearch) + anchor;
  const settingsReturn = sectionHref(activeSection, hash);
  const sectionContent = useRef<HTMLDivElement>(null);
  const focusSection = useRef(false);
  useEffect(() => {
    if (focusSection.current) {
      focusSection.current = false;
      sectionContent.current?.focus();
    }
  }, [activeSection]);
  /** A panel reached by anchor focuses itself (useSettingsAnchor); otherwise the section content takes focus. */
  function openSection(section: Section, anchor?: string) {
    focusSection.current = !anchor;
    navigateSettingsSection(section, anchor);
  }
  /**
   * Settings links stay real URLs (open in a new tab, copy); a plain click on one switches
   * the section in place. Runs in the capture phase so the link's own navigation is skipped.
   */
  function openSettingsLinkInPlace(event: ReactMouseEvent<HTMLElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.('a[href]');
    if (!anchor || anchor.getAttribute('target')) return;
    const url = new URL(anchor.getAttribute('href') ?? '', window.location.href);
    if (url.origin !== window.location.origin || url.pathname !== '/settings') return;
    event.preventDefault();
    openSection(validSettingsSection(url.searchParams.get('section')), url.hash || undefined);
  }
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [checkingProfile, setCheckingProfile] = useState(false);
  const [savingNotifications, setSavingNotifications] = useState(false);
  const [savingAssistantPermissions, setSavingAssistantPermissions] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const assistantLock = useRef(false);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(emptyProfileForm(null));
  const [schoolProfile, setSchoolProfile] = useState<SchoolProfileFields>(() => schoolProfileFields());
  // The last values read back from the server; a group is dirty when its form differs.
  const [baselines, setBaselines] = useState<{
    profile: ProfileFormState;
    notifications: NotificationPreferences;
    assistant: AssistantWritePermissions;
  }>(() => ({
    profile: emptyProfileForm(null),
    notifications: defaultNotificationPreferences,
    assistant: createDefaultAssistantWritePermissions(),
  }));
  const [generalPrefs, setGeneralPrefs] = useState(defaultWebPreferences.general);
  const t = useWebLanguage();
  const [appearancePrefs, setAppearancePrefs] = useState(defaultWebPreferences.appearance);
  const [privacyPrefs, setPrivacyPrefs] = useState(defaultWebPreferences.privacy);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(
    defaultNotificationPreferences,
  );
  const notificationBaseline = useRef<NotificationPreferences>(defaultNotificationPreferences);
  const quietHoursInputs = useRef<Record<QuietHoursTimeKey, HTMLInputElement | null>>({
    quietHoursStart: null,
    quietHoursEnd: null,
  });
  const [invalidTimes, setInvalidTimes] = useState<QuietHoursTimeKey[]>([]);
  const [assistantWritePrefs, setAssistantWritePrefs] = useState<AssistantWritePermissions>(
    createDefaultAssistantWritePermissions(),
  );
  const [localPrefsReady, setLocalPrefsReady] = useState(false);
  const [localPrefsSaved, setLocalPrefsSaved] = useState(true);
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const load = () => {
      let stored = defaultWebPreferences;
      try {
        stored = readStoredWebPreferences(window.localStorage);
      } catch {
        setLocalPrefsSaved(false);
      }
      setGeneralPrefs(stored.general);
      setAppearancePrefs(stored.appearance);
      setPrivacyPrefs(stored.privacy);
      setLocalPrefsReady(true);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === webPreferencesStorageKey) load();
    };
    load();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (!localPrefsReady) {
      return;
    }

    applyWebAppearancePreferences(document, appearancePrefs);
  }, [appearancePrefs, localPrefsReady]);

  useEffect(() => {
    if (!localPrefsReady) {
      return;
    }

    setLocalPrefsSaved(
      saveLocalPreferences({
        general: generalPrefs,
        appearance: appearancePrefs,
        privacy: privacyPrefs,
      }),
    );
    window.dispatchEvent(new Event(languageChanged));
  }, [appearancePrefs, generalPrefs, localPrefsReady, privacyPrefs]);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!user) {
        if (!active) {
          return;
        }

        const emptyProfile = emptyProfileForm(null);
        const defaultAssistant = createDefaultAssistantWritePermissions();
        setBaselines((current) => ({ ...current, profile: emptyProfile }));
        setProfileForm(emptyProfile);
        setSchoolProfile(schoolProfileFields());
        notificationBaseline.current = defaultNotificationPreferences;
        setBaselines((current) => ({ ...current, notifications: defaultNotificationPreferences }));
        setInvalidTimes([]);
        setNotificationPrefs(defaultNotificationPreferences);
        setBaselines((current) => ({ ...current, assistant: defaultAssistant }));
        setAssistantWritePrefs(defaultAssistant);
        setLoadingProfile(false);
        return;
      }

      setLoadingProfile(true);
      setProfileLoadError('');
      setUnconfirmedScope(null);
      setSavedScopes({});

      try {
        if (!isFirebaseConfigured()) throw new Error('Account service is unavailable');
        const [profileDoc, prefsDoc, assistantDoc] = await Promise.all([
          getDocFromServer(doc(getDb(), 'users', user.uid)),
          getDocFromServer(doc(getDb(), 'users', user.uid, 'settings', 'notifications')),
          getDocFromServer(
            doc(getDb(), 'users', user.uid, 'settings', ASSISTANT_PERMISSIONS_DOC_ID),
          ),
        ]);
        if (!active || !isCurrent()) return;
        if (!profileDoc.exists()) throw new Error('Account profile is missing');
        const loadedProfile = emptyProfileForm(user, profileDoc.data() as UserProfile);
        setBaselines((current) => ({ ...current, profile: loadedProfile }));
        setProfileForm(loadedProfile);
        setSchoolProfile(schoolProfileFields(profileDoc.data()));
        const loadedPrefs = pickNotificationPreferences(
          prefsDoc.exists() ? prefsDoc.data() : defaultNotificationPreferences,
        );
        notificationBaseline.current = loadedPrefs;
        setBaselines((current) => ({ ...current, notifications: loadedPrefs }));
        setInvalidTimes([]);
        setNotificationPrefs(loadedPrefs);
        const loadedAssistant = normalizeAssistantWritePermissions(
          assistantDoc.exists() ? assistantDoc.data() : null,
        );
        setBaselines((current) => ({ ...current, assistant: loadedAssistant }));
        setAssistantWritePrefs(loadedAssistant);
      } catch (loadError) {
        if (!active) {
          return;
        }

        console.error('Failed to load settings data:', loadError);
        setProfileLoadError('暫時無法讀取帳號設定。重新讀取成功後才能儲存變更。');
        const fallbackProfile = emptyProfileForm(user);
        const fallbackAssistant = createDefaultAssistantWritePermissions();
        setBaselines((current) => ({ ...current, profile: fallbackProfile }));
        setProfileForm(fallbackProfile);
        setSchoolProfile(schoolProfileFields());
        notificationBaseline.current = defaultNotificationPreferences;
        setBaselines((current) => ({ ...current, notifications: defaultNotificationPreferences }));
        setInvalidTimes([]);
        setNotificationPrefs(defaultNotificationPreferences);
        setBaselines((current) => ({ ...current, assistant: fallbackAssistant }));
        setAssistantWritePrefs(fallbackAssistant);
      } finally {
        if (active) {
          setLoadingProfile(false);
        }
      }
    }

    load();

    return () => {
      active = false;
    };
  }, [user, loadAttempt, isCurrent]);

  const currentDisplayName = useMemo(
    () => profileDisplayName(user, profileForm),
    [profileForm, user],
  );
  const cloudEnabled =
    Boolean(user) && isFirebaseConfigured() && !loadingProfile && !profileLoadError && !signingOut;
  const dirty: Record<SaveScope, boolean> = {
    profile: Boolean(user) && !sameValues(profileForm, baselines.profile),
    notifications: Boolean(user) && !sameValues(notificationPrefs, baselines.notifications),
    assistant: Boolean(user) && !sameValues(assistantWritePrefs, baselines.assistant),
  };
  // The Google editor unmounts with its section; its draft is tracked outside it.
  const platformDraftPending = usePlatformAssistantDraftPending();
  const sectionDirty: Partial<Record<Section, boolean>> = {
    account: dirty.profile,
    notifications: dirty.notifications,
    assistant: dirty.assistant || platformDraftPending,
    platform: platformDraftPending,
  };
  const anyDirty = Object.values(sectionDirty).some(Boolean);
  const saveState = (scope: SaveScope, saving: boolean) =>
    saveStateOf({
      saving,
      unconfirmed: unconfirmedScope === scope,
      dirty: dirty[scope],
      saved: Boolean(savedScopes[scope]),
    });
  const markSaved = (scope: SaveScope) =>
    setSavedScopes((previous) => ({ ...previous, [scope]: true }));
  const markUnconfirmed = (scope: SaveScope, message: string) => {
    setProfileLoadError(message);
    setUnconfirmedScope(scope);
    setSavedScopes((previous) => ({ ...previous, [scope]: false }));
  };
  async function readProfileReceipt(owner: User, expected: ProfileFormState) {
    const snapshot = await getDocFromServer(doc(getDb(), 'users', owner.uid));
    if (!snapshot.exists() || snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) {
      throw new Error('Profile is unavailable on the server');
    }
    const data = snapshot.data();
    return {
      stored: emptyProfileForm(owner, data as UserProfile),
      schoolFields: schoolProfileFields(data),
      matches: Object.entries(expected).every(([key, value]) => data[key] === value),
    };
  }

  const reloadAccountSettings = async () => {
    const expected = pendingProfile.current;
    if (!expected) {
      setLoadAttempt((value) => value + 1);
      return;
    }
    if (!user || !isCurrent() || profileLock.current || signOutLock.current) return;
    profileLock.current = true;
    setCheckingProfile(true);
    try {
      const { stored, schoolFields, matches } = await readProfileReceipt(user, expected);
      if (!isCurrent()) return;
      setBaselines((current) => ({ ...current, profile: stored }));
      setSchoolProfile(schoolFields);
      if (matches) {
        setProfileForm(stored);
        markSaved('profile');
      } else {
        info('伺服器上的個人資料與這次修改不同。你可以繼續編輯。');
      }
      pendingProfile.current = null;
      setUnconfirmedScope(null);
      setProfileLoadError('');
    } catch {
      if (isCurrent()) markUnconfirmed('profile', '暫時無法確認儲存結果，請重新讀取個人資料。');
    } finally {
      profileLock.current = false;
      if (isCurrent()) setCheckingProfile(false);
    }
  };
  // Unsaved drafts survive switching sections; warn before leaving the page.
  useEffect(() => {
    if (!anyDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [anyDirty]);

  const updateProfileField = (field: keyof ProfileFormState, value: string) => {
    setProfileForm((prev) => ({ ...prev, [field]: value }));
  };

  const updateAppearance = <K extends keyof typeof appearancePrefs>(
    key: K,
    value: (typeof appearancePrefs)[K],
  ) => {
    setAppearancePrefs((prev) => ({ ...prev, [key]: value }));
  };

  const handleSaveNotifications = async () => {
    if (!user) {
      info('請先登入後再儲存通知設定');
      return;
    }

    if (!isFirebaseConfigured()) {
      info('目前無法連線帳號服務，通知設定尚未儲存');
      return;
    }

    if (
      !isCurrent() ||
      loadingProfile ||
      profileLoadError ||
      notificationLock.current ||
      signOutLock.current
    )
      return;
    const prepared = prepareNotificationPreferencesForSave(
      notificationPrefs,
      notificationBaseline.current,
    );
    if (!prepared.ok) {
      setInvalidTimes(prepared.invalidTimes);
      quietHoursInputs.current[prepared.invalidTimes[0]]?.focus();
      return;
    }
    notificationLock.current = true;
    const expected = notificationPreferencePatch(
      prepared.preferences,
      prepared.preferences.libraryDueWatch !== notificationBaseline.current?.libraryDueWatch,
    );
    setInvalidTimes([]);
    setSavingNotifications(true);

    try {
      await saveNotificationPreferences(user.uid, expected);
      if (!isCurrent()) return;
      const saved = await getDocFromServer(
        doc(getDb(), 'users', user.uid, 'settings', 'notifications'),
      );
      if (!isCurrent()) return;
      const receipt = saved.exists() ? saved.data() : null;
      if (!confirmsNotificationPreferences(receipt, expected))
        throw new Error('Notification settings were not confirmed');
      const confirmed = pickNotificationPreferences(receipt);
      notificationBaseline.current = confirmed;
      rememberNotificationPopupPrefs(popupOwner, confirmed);
      setBaselines((current) => ({ ...current, notifications: confirmed }));
      setNotificationPrefs(confirmed);
      markSaved('notifications');
    } catch (saveError) {
      console.error('Failed to save notification settings:', saveError);
      if (isCurrent()) {
        markUnconfirmed('notifications', '通知設定的儲存結果尚未確認。請重新讀取後檢查。');
      }
    } finally {
      notificationLock.current = false;
      if (isCurrent()) setSavingNotifications(false);
    }
  };

  const handleSaveAssistantPermissions = async () => {
    if (!user) {
      info('請先登入後再儲存助理權限');
      return;
    }

    if (!isFirebaseConfigured()) {
      info('目前無法連線帳號服務，助理權限尚未儲存');
      return;
    }

    if (
      !isCurrent() ||
      loadingProfile ||
      profileLoadError ||
      assistantLock.current ||
      signOutLock.current
    )
      return;
    assistantLock.current = true;
    const expected = assistantWritePrefs;
    setSavingAssistantPermissions(true);

    try {
      await saveAssistantWritePermissions(user.uid, expected);
      if (!isCurrent()) return;
      const saved = await getDocFromServer(
        doc(getDb(), 'users', user.uid, 'settings', ASSISTANT_PERMISSIONS_DOC_ID),
      );
      if (!isCurrent()) return;
      const actual = saved.exists() ? normalizeAssistantWritePermissions(saved.data()) : null;
      if (
        !actual ||
        JSON.stringify(actual) !== JSON.stringify(normalizeAssistantWritePermissions(expected))
      )
        throw new Error('Assistant permission settings were not confirmed');
      setBaselines((current) => ({ ...current, assistant: actual }));
      setAssistantWritePrefs(actual);
      markSaved('assistant');
    } catch (saveError) {
      console.error('Failed to save assistant permissions:', saveError);
      if (isCurrent()) {
        markUnconfirmed('assistant', '助理權限的儲存結果尚未確認。請重新讀取後檢查。');
      }
    } finally {
      assistantLock.current = false;
      if (isCurrent()) setSavingAssistantPermissions(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!user) {
      info('請先登入後再儲存個人資料');
      return;
    }

    if (!isFirebaseConfigured()) {
      info('目前無法連線帳號服務，個人資料尚未儲存');
      return;
    }

    if (
      !isCurrent() ||
      loadingProfile ||
      profileLoadError ||
      profileLock.current ||
      signOutLock.current
    )
      return;
    profileLock.current = true;
    const expected = Object.fromEntries(
      Object.entries(profileForm).map(([key, value]) => [key, value.trim()]),
    ) as ProfileFormState;
    setSavingProfile(true);

    try {
      const result = await updateUserProfile(user.uid, expected);
      if (!isCurrent()) return;

      if (!result.success) {
        throw new Error(result.error ?? 'Unknown profile update error');
      }

      const { stored: savedProfile, schoolFields, matches } = await readProfileReceipt(user, expected);
      if (!isCurrent()) return;
      setSchoolProfile(schoolFields);
      if (!matches) throw new Error('Profile changes were not confirmed');
      setBaselines((current) => ({ ...current, profile: savedProfile }));
      setProfileForm(savedProfile);
      markSaved('profile');
    } catch (saveError) {
      console.error('Failed to save profile:', saveError);
      if (isCurrent()) {
        pendingProfile.current = expected;
        markUnconfirmed('profile', '個人資料的儲存結果尚未確認。請重新讀取後檢查。');
      }
    } finally {
      profileLock.current = false;
      if (isCurrent()) setSavingProfile(false);
    }
  };

  const handleSignOut = async () => {
    if (
      signOutLock.current ||
      nuni.loading ||
      savingProfile ||
      checkingProfile ||
      savingNotifications ||
      (user && !isCurrent()) ||
      (!user && !nuni.session && !nuni.pendingLogout)
    )
      return;
    signOutLock.current = true;
    setSigningOut(true);
    const hasCourseSession = !!nuni.session || nuni.pendingLogout;
    try {
      const results = await Promise.allSettled([
        ...(user ? [signOutUser()] : []),
        ...(hasCourseSession ? [nuni.logout()] : []),
      ]);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      // Course logout reports an unconfirmed result through pendingLogout, not a rejection.
      if (!hasCourseSession && mounted.current && !getAuth()?.currentUser) success('已登出帳號');
    } catch (signOutError) {
      console.error('Failed to sign out:', signOutError);
      if (mounted.current && (!user || isCurrent())) error('登出失敗', '請稍後再試一次');
    } finally {
      signOutLock.current = false;
      if (mounted.current) setSigningOut(false);
    }
  };

  /** Figma M37: one list of settings, then 登出 and the assistant settings as buttons. */
  function renderHome() {
    if (signingOut)
      return (
        <div className={styles.stack} role="status">
          <SectionHeading title="正在登出">
            正在結束此瀏覽器的登入，帳號資料已隱藏。
          </SectionHeading>
        </div>
      );
    const notificationKinds: Array<[keyof NotificationPreferences, string]> = [
      ['assignments', '作業'],
      ['grades', '成績'],
      ['announcements', '公告'],
      ['events', '活動'],
      ['groups', '群組'],
      ['messages', '訊息'],
    ];
    const enabledKinds = notificationKinds.filter(([key]) => notificationPrefs[key]).map(([, label]) => label);
    const notificationValue = !user || loadingProfile || profileLoadError
      ? null
      : !notificationPrefs.enabled
        ? t('已關閉', 'Off')
        : enabledKinds.length === notificationKinds.length
          ? t('全部類型', 'All types')
          : enabledKinds.length === 0
            ? t('未選類型', 'No types')
            : t(`${enabledKinds.slice(0, 2).join('與')}${enabledKinds.length > 2 ? '等' : ''}`, 'On');
    const themeValue =
      appearancePrefs.theme === 'light'
        ? t('淺色', 'Light')
        : appearancePrefs.theme === 'dark'
          ? t('深色', 'Dark')
          : t('依裝置設定', 'Device setting');
    const languageValue = generalPrefs.language === 'en-US' ? 'English' : '繁體中文';
    const value = (text: string | null) => (text ? <span className={styles.homeValue}>{text}</span> : null);
    const canSignOut = Boolean(user || nuni.session || nuni.pendingLogout);
    const memoryInPlatform = !user || !!nuni.session || nuni.loading || !!nuni.error || nuni.pendingLogout;
    return (
      <div className={styles.home} onClickCapture={openSettingsLinkInPlace}>
        <EntryGroup label={t('設定', 'Settings')}>
          <EntryRow name={t('帳號', 'Account')} icon={<CampusIcon name="profile" />} href={sectionHref('account')} />
          <EntryRow
            name={t('通知偏好', 'Notification preferences')}
            icon={<CampusIcon name="announcements" />}
            href={sectionHref('notifications')}
            trailing={value(notificationValue)}
          />
          <EntryRow
            name={t('外觀', 'Appearance')}
            icon={<CampusIcon name="settings" />}
            href={sectionHref('appearance')}
            trailing={value(themeValue)}
          />
          <EntryRow
            name={t('語言', 'Language')}
            icon={<CampusIcon name="home" />}
            href={sectionHref('general')}
            trailing={value(languageValue)}
          />
          <EntryRow name={t('資料與隱私', 'Data and privacy')} icon={<CampusIcon name="services" />} href={sectionHref('privacy')} />
          <EntryRow name={t('平台權限', 'Platform permissions')} icon={<CampusIcon name="import" />} href={sectionHref('platform')} />
          <EntryRow
            name={t('說明與支援', 'Help and support')}
            icon={<CampusIcon name="support" />}
            href={campusServiceHref('/support', campusSearch)}
          />
        </EntryGroup>
        <EntryGroup label={t('助理', 'Assistant')}>
          <EntryRow
            name={t('助理權限', 'Assistant permissions')}
            icon={<CampusIcon name="social" />}
            href={sectionHref('assistant')}
          />
          <EntryRow
            name={t('持續留意', 'Keep an eye on')}
            icon={<CampusIcon name="bell" />}
            href={sectionHref('assistant', '#agent-perception-settings')}
          />
          <EntryRow
            name={t('記憶', 'Memory')}
            icon={<CampusIcon name="library" />}
            href={sectionHref('assistant', memoryInPlatform ? '#agent-memory-settings' : '#agent-perception-memory')}
          />
        </EntryGroup>
        <div className={styles.homeActions}>
          {canSignOut ? (
            <button
              type="button"
              className={`${buttonClassName({ variant: 'ghost', size: 'action', fullWidth: true })} ${styles.signOutAction}`}
              onClick={() => void handleSignOut()}
              disabled={nuni.loading || savingProfile || checkingProfile || savingNotifications}
            >
              {t('登出', 'Sign out')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  function renderGeneral() {
    return (
      <div className={styles.stack}>
        <SectionHeading title={t('一般設定', 'General settings')} />
        <section className={styles.group} aria-label="語言與外觀">
          <SettingRow title={t('介面語言', 'Language')}>
            <select aria-label="介面語言 / Language" value={generalPrefs.language} onChange={(event) => setGeneralPrefs({ ...generalPrefs, language: event.target.value === 'en-US' ? 'en-US' : 'zh-TW' })}>
              <option value="zh-TW">繁體中文</option>
              <option value="en-US">English</option>
            </select>
          </SettingRow>
          <SettingRow title={t('此瀏覽器的外觀', 'Browser appearance')}>
            <button type="button" className="btn" onClick={() => openSection('appearance')}>
              {t('調整外觀', 'Customize appearance')}
            </button>
          </SettingRow>
        </section>
        <PWAInstallSettings />
        <section aria-labelledby="service-information">
          <h3 className={styles.groupHeading} id="service-information">
            {t('服務資訊', 'Service information')}
          </h3>
          <div className={styles.group}>
            <Link
              href={`/terms${schoolSearch}`}
              className={styles.linkRow}
              transitionTypes={['nav-forward']}
            >
              <strong>服務條款</strong>
              <ChevronGlyph />
            </Link>
            <Link
              href={`/privacy${schoolSearch}`}
              className={styles.linkRow}
              transitionTypes={['nav-forward']}
            >
              <strong>隱私政策</strong>
              <ChevronGlyph />
            </Link>
          </div>
        </section>
      </div>
    );
  }

  function renderNotifications() {
    if (!user)
      return (
        <div className={styles.stack}>
          <SectionHeading title="通知設定" />
          <NuniAccountPanel />
          {nuni.loading || nuni.pendingLogout || nuni.error ? null : nuni.session ? (
            <section className={styles.notice}>
              <h3>課程通知尚未提供偏好設定</h3>
              <p>你已登入課程空間。目前請直接到課程查看作業、測驗與老師回饋。</p>
              <Link href="/classroom" className="btn primary">
                前往課程查看更新
              </Link>
            </section>
          ) : (
            <section className={styles.notice}>
              <h3>登入後查看通知</h3>
              <p>課程更新與學校通知使用各自的帳號。外觀設定不需要登入。</p>
              <Link href={loginHref(settingsReturn)} className="btn primary">
                登入課程空間
              </Link>
            </section>
          )}
          {schoolLoginReady ? (
            <SignInPrompt headingLevel={3}>
              <section className={styles.notice}>
                <h3>學校通知</h3>
                <p>連線 TronClass 後，可以調整學校公告、成績與校園訊息的通知偏好。</p>
                <Link href={schoolLoginHref(settingsReturn)} className="btn">
                  連線 TronClass
                </Link>
              </section>
            </SignInPrompt>
          ) : null}
        </div>
      );
    const notificationRows: Array<{
      key: NotificationToggleKey;
      title: string;
      description?: string;
    }> = [
      { key: 'classReminders', title: '上課提醒' },
      { key: 'assignments', title: '作業' },
      { key: 'grades', title: '成績' },
      { key: 'announcements', title: '公告' },
      { key: 'events', title: '活動' },
      { key: 'groups', title: '群組' },
      { key: 'messages', title: '訊息' },
      { key: 'assistantReplies', title: '助理回覆' },
      { key: 'libraryDueWatch', title: libraryDueWatchLabel, description: libraryDueWatchDescription },
    ];
    return (
      <div className={styles.stack}>
        <SectionHeading
          title="TronClass 帳號通知"
          description="選擇要接收的內容，儲存到目前的 TronClass 帳號。這些設定不會變更課程空間的通知。"
        />
        {!user && (
          <SignInPrompt headingLevel={3}>
            <div className={styles.notice}>
              <h3>登入後設定通知</h3>
              <p>通知偏好會跟著帳號保留。</p>
              <Link href={`/login${schoolSearch}`} className="btn primary">
                前往登入
              </Link>
            </div>
          </SignInPrompt>
        )}
        {user && !isFirebaseConfigured() && (
          <div className={styles.notice} role="status">
            <h3>目前無法連線帳號服務</h3>
            <p>連線恢復後才能讀取與儲存通知設定。</p>
          </div>
        )}
        <div className={styles.group}>
          <SettingRow
            title="推播通知"
          >
            <Toggle
              label="推播通知"
              disabled={!cloudEnabled || savingNotifications}
              value={notificationPrefs.enabled}
              onChange={(enabled) => {
                setInvalidTimes([]);
                setNotificationPrefs((prev) => ({ ...prev, enabled }));
              }}
            />
          </SettingRow>
        </div>
        {notificationPrefs.enabled && (
          <>
            <section aria-labelledby="notification-types">
              <h3 className={styles.groupHeading} id="notification-types">
                通知類型
              </h3>
              <div className={styles.group}>
                {notificationRows.map((row) => (
                  <SettingRow key={row.key} title={row.title} subtitle={row.description}>
                    <Toggle
                      label={row.title}
                      disabled={!cloudEnabled || savingNotifications}
                      value={notificationPrefs[row.key]}
                      onChange={(value) =>
                        setNotificationPrefs((prev) => ({ ...prev, [row.key]: value }))
                      }
                    />
                  </SettingRow>
                ))}
              </div>
            </section>
            <BrowserNotificationRow />
            <section className={styles.group} aria-label="勿擾時段">
              <SettingRow title="勿擾時段">
                <Toggle
                  label="勿擾時段"
                  disabled={!cloudEnabled || savingNotifications}
                  value={notificationPrefs.quietHoursEnabled}
                  onChange={(quietHoursEnabled) => {
                    setInvalidTimes([]);
                    setNotificationPrefs((prev) => ({ ...prev, quietHoursEnabled }));
                  }}
                />
              </SettingRow>
              <div className={styles.timeFields}>
                {quietHoursTimeKeys.map((key) => {
                  const fieldError = invalidTimes.includes(key)
                    ? QUIET_HOURS_FIELDS[key].error
                    : undefined;
                  return (
                    <label key={key} className={styles.field}>
                      <span>{QUIET_HOURS_FIELDS[key].label}</span>
                      <input
                        ref={(node) => {
                          quietHoursInputs.current[key] = node;
                        }}
                        className="input"
                        type="time"
                        aria-label={QUIET_HOURS_FIELDS[key].label}
                        value={notificationPrefs[key]}
                        aria-invalid={fieldError ? true : undefined}
                        aria-describedby={fieldError ? `quiet-hours-error-${key}` : undefined}
                        disabled={
                          !cloudEnabled ||
                          savingNotifications ||
                          !notificationPrefs.quietHoursEnabled
                        }
                        onChange={(event) => {
                          const value = event.target.value;
                          setInvalidTimes((fields) => fields.filter((field) => field !== key));
                          setNotificationPrefs((prev) => ({ ...prev, [key]: value }));
                        }}
                      />
                      {fieldError && (
                        <span
                          id={`quiet-hours-error-${key}`}
                          role="alert"
                          style={{ color: 'var(--danger)' }}
                        >
                          {fieldError}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              <p className={styles.groupNote}>依通知服務使用的台北時間（UTC+8）計算。</p>
            </section>
          </>
        )}
        <SaveBar
          id="notification-save-status"
          state={saveState('notifications', savingNotifications)}
          detail="請重新讀取後檢查，不會自動重送。"
          verify={{ label: '重新讀取帳號設定', onClick: reloadAccountSettings, disabled: loadingProfile }}
        >
          <button
            type="button"
            className="btn primary"
            aria-describedby="notification-save-status"
            disabled={!cloudEnabled || savingNotifications}
            onClick={handleSaveNotifications}
          >
            {savingNotifications ? '儲存中…' : '儲存通知設定'}
          </button>
        </SaveBar>
        {cloudEnabled && (
          <div id="announcement-topics">
            <AnnouncementTopicEditor uid={user.uid} schoolId={selection?.selectedSchoolId ?? ''} />
          </div>
        )}
        {cloudEnabled && (
          <section id="watch-rules" className={styles.stack} aria-labelledby="watch-rules-title">
            <div className={styles.sectionHeading}>
              <h2 id="watch-rules-title">我的提醒條件</h2>
              <p>講座與未交作業可分開設定，修改只作用在選定規則。</p>
            </div>
            <div id="lecture-watch">
              <LectureWatchEditor schoolId={selection?.selectedSchoolId ?? ''} />
            </div>
            <div id="assignment-due-watch">
              <AssignmentWatchEditor schoolId={selection?.selectedSchoolId ?? ''} />
            </div>
          </section>
        )}
      </div>
    );
  }

  function renderAssistant() {
    const showPlatform = !user || !!nuni.session || nuni.loading || !!nuni.error || nuni.pendingLogout;
    const updateAssistantPermission = (key: AssistantWritePermissionKey, value: boolean) => {
      setAssistantWritePrefs((prev) => ({ ...prev, [key]: value }));
    };
    return (
      <div className={styles.stack}>
        <SectionHeading
          title="助理權限"
          description="管理記憶、持續留意的來源、提醒時機與代辦動作。"
        />
        <AgentPerceptionSettings />
        {showPlatform && <AgentMemorySettings />}
        {showPlatform && <TronClassAssistantAccess />}
        {showPlatform && <PlatformAssistantPermissions returnUrl={settingsReturn} />}
        {user && (
          <section className={styles.stack} aria-labelledby="assistant-write-permissions">
            <div className={styles.sectionHeading}>
              <h3
                className={styles.groupHeading}
                id="assistant-write-permissions"
                aria-describedby="assistant-default-off"
              >
                校內助理寫入動作
              </h3>
              <p id="assistant-default-off" className={styles.srOnly}>
                預設關閉。若你尚未設定過，或後端讀取失敗，一律視為不允許寫入。
              </p>
            </div>
            <details className={styles.learnMore}>
              <summary>了解更多</summary>
              <p>
                規劃與執行階段都會檢查；關閉後助理不會提出對應確認卡，直接呼叫也會被擋下。學餐頁一般下單不受「餐廳下單」開關影響。若仍看到舊確認卡，送出時會顯示權限說明並引導至此頁。
              </p>
            </details>
            {!isFirebaseConfigured() && (
              <div className={styles.notice} role="status">
                <h3>目前無法連線帳號服務</h3>
                <p>連線恢復後才能讀取與儲存助理權限。</p>
              </div>
            )}
            <div className={styles.group}>
              {ASSISTANT_WRITE_PERMISSION_DEFINITIONS.map((row) => (
                <SettingRow key={row.key} title={row.label}>
                  <Toggle
                    label={row.label}
                    description={row.description}
                    disabled={!cloudEnabled || savingAssistantPermissions}
                    value={assistantWritePrefs[row.key]}
                    onChange={(value) => updateAssistantPermission(row.key, value)}
                  />
                </SettingRow>
              ))}
            </div>
            <SaveBar
              id="assistant-save-status"
              state={saveState('assistant', savingAssistantPermissions)}
              idleText="儲存到目前的 TronClass 帳號。"
              detail="請重新讀取後檢查，不會自動重送。"
              verify={{
                label: '重新讀取帳號設定',
                onClick: reloadAccountSettings,
                disabled: loadingProfile,
              }}
            >
              <button
                type="button"
                className="btn primary"
                aria-describedby="assistant-save-status"
                disabled={!cloudEnabled || savingAssistantPermissions}
                onClick={() => void handleSaveAssistantPermissions()}
              >
                {savingAssistantPermissions ? '儲存中…' : '儲存助理權限'}
              </button>
            </SaveBar>
          </section>
        )}
      </div>
    );
  }

  function renderAppearance() {
    return (
      <div className={styles.stack}>
        <SectionHeading title={t('外觀設定', 'Appearance settings')} />
        <div className={styles.savedNotice} role="status">
          <span>
            {!localPrefsReady
              ? '正在讀取外觀設定…'
              : localPrefsSaved
                ? '變更會自動儲存在此瀏覽器'
                : '目前無法儲存外觀設定'}
          </span>
          <button
            type="button"
            className="btn"
            onClick={() => setAppearancePrefs(defaultWebPreferences.appearance)}
          >
            {t('還原預設', 'Restore defaults')}
          </button>
        </div>
        <div className={styles.group}>
          <SettingRow title={t('色彩模式', 'Color mode')}>
            <div className={styles.segmented} role="group" aria-label="色彩模式">
              {(
                [
                  { value: 'system', label: t('系統', 'System') },
                  { value: 'light', label: t('淺色', 'Light') },
                  { value: 'dark', label: t('深色', 'Dark') },
                ] as Array<{ value: ThemePreference; label: string }>
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={appearancePrefs.theme === option.value}
                  onClick={() => updateAppearance('theme', option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow title={t('字體大小', 'Text size')}>
            <div className={styles.segmented} role="group" aria-label="字體大小">
              {(
                [
                  { value: 'small', label: t('小', 'Small') },
                  { value: 'medium', label: t('中', 'Medium') },
                  { value: 'large', label: t('大', 'Large') },
                  { value: 'xlarge', label: t('特大', 'Extra large') },
                ] as Array<{ value: FontSizePreference; label: string }>
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={appearancePrefs.fontSize === option.value}
                  onClick={() => updateAppearance('fontSize', option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow title={t('緊湊模式', 'Compact mode')}>
            <Toggle
              label="緊湊模式"
              value={appearancePrefs.compactMode}
              onChange={(value) => updateAppearance('compactMode', value)}
            />
          </SettingRow>
          <SettingRow title={t('動畫效果', 'Animation effects')}>
            <Toggle
              label="動畫效果"
              value={appearancePrefs.animations}
              onChange={(value) => updateAppearance('animations', value)}
            />
          </SettingRow>
        </div>
        <section aria-labelledby="accent-color">
          <h3 className={styles.groupHeading} id="accent-color">
            {t('重點色彩', 'Accent color')}
          </h3>
          <div className={styles.colorPanel}>
            <div className={styles.swatches} role="group" aria-label="重點色彩">
              {THEME_COLORS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  className={styles.swatch}
                  aria-label={`選擇${label}`}
                  aria-pressed={appearancePrefs.themeColor === value}
                  onClick={() => updateAppearance('themeColor', value)}
                  style={{ background: value }}
                  title={label}
                >
                  {appearancePrefs.themeColor === value && <span aria-hidden="true">✓</span>}
                </button>
              ))}
              <label className={styles.customColor}>
                <span>{t('自訂色彩', 'Custom color')} · {appearancePrefs.themeColor}</span>
                <input
                  type="color"
                  aria-label={t('自訂色彩', 'Custom color')}
                  value={appearancePrefs.themeColor}
                  onChange={(event) =>
                    updateAppearance('themeColor', event.target.value.toUpperCase())
                  }
                />
              </label>
            </div>
            <div className={styles.preview} data-testid="accent-preview">
              <span className={styles.previewLabel}>{t('色彩預覽', 'Color preview')}</span>
              <div className={styles.previewApp} aria-hidden="true">
                <div className={styles.previewRail}>
                  <strong>nuni</strong>
                  <span className={styles.previewActive}>今天</span>
                  <span>課務</span>
                  <span>校園</span>
                </div>
                <div className={styles.previewBody}>
                  <span className={styles.previewTitle}>今天</span>
                  <div className={styles.previewCard}>
                    <span className={styles.previewTag}>10:10</span>
                    <b>資料結構</b>
                    <span className={styles.previewAccent}>開啟課程</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    );
  }

  function renderPrivacy() {
    return (
      <div className={styles.stack}>
        <SectionHeading title="隱私與個人資料" />
        <div className={styles.group}>
          <SettingRow
            title="個人資料"
          >
            <button type="button" className="btn" onClick={() => openSection('account')}>
              查看資料
            </button>
          </SettingRow>
          <SettingRow
            title="課程與訊息"
          >
            <span className={styles.value}>依成員資格</span>
          </SettingRow>
          <SettingRow title="外觀偏好">
            <span className={styles.value}>僅存於此瀏覽器</span>
          </SettingRow>
          <SettingRow title="Cookie 與裝置儲存">
            <Link className="btn" href="/cookies">管理 Cookie</Link>
          </SettingRow>
          <SettingRow title="查詢、匯出與刪除資料">
            <Link className="btn" href="/privacy/requests">申請管理或刪除資料</Link>
          </SettingRow>
          <SettingRow title="取消通知訂閱">
            <Link className="btn" href="/unsubscribe">取消通知訂閱</Link>
          </SettingRow>
          <DeviceModelSettings />
        </div>
        <div>
          <Link className="btn" href={`/privacy${schoolSearch}`}>
            查看隱私政策
          </Link>
        </div>
      </div>
    );
  }

  function renderAccount() {
    if (signingOut)
      return (
        <div className={styles.stack} role="status">
          <SectionHeading title="正在登出">
            正在結束此瀏覽器的登入，帳號資料已隱藏。
          </SectionHeading>
        </div>
      );
    const logoutControl = (user || nuni.session || nuni.pendingLogout) && (
      <div className={styles.signOut}>
        <div>
          <h3>登出此瀏覽器</h3>
          <p>結束目前的課程空間與 TronClass 登入。</p>
        </div>
        <button
          type="button"
          className={`btn ${styles.signOutButton}`}
          onClick={() => void handleSignOut()}
          disabled={nuni.loading || savingProfile || checkingProfile || savingNotifications}
        >
          登出帳號
        </button>
      </div>
    );
    if (!user)
      return (
        <div className={styles.stack}>
          <SectionHeading title="帳號設定" />
          <NuniAccountPanel />
          {!nuni.loading && !nuni.pendingLogout && !nuni.error && !nuni.session && (
            <section className={styles.notice}>
              <h3>登入課程空間</h3>
              <p>登入後可開啟已加入的課程、作業與課堂回饋。你也可以先調整外觀。</p>
              <Link href={loginHref(settingsReturn)} className="btn primary">
                登入課程空間
              </Link>
            </section>
          )}
          {schoolLoginReady ? (
            <SignInPrompt headingLevel={3}>
              <section className={styles.notice}>
                <h3>校園個人資料</h3>
                <p>
                  {nuni.session?.courseworkRevision
                    ? 'TronClass 已登入，校園身分同步中。同步完成後可查看與編輯校園個人資料。'
                    : 'TronClass 帳號尚未連線。連線後可查看與編輯校園個人資料；填寫學號或系所不會取得學校權限。'}
                </p>
                <Link href={schoolLoginHref(settingsReturn)} className="btn">
                  連線 TronClass
                </Link>
              </section>
            </SignInPrompt>
          ) : null}
          {logoutControl}
        </div>
      );
    const providerIds = user?.providerData?.map((provider) => provider.providerId) ?? [];
    const loginMethod = providerIds.some((providerId) => providerId === 'google.com')
      ? 'Google 帳號'
      : providerIds.includes('password')
        ? '電子郵件與密碼'
        : providerIds.some((provider) => provider.startsWith('saml.'))
          ? '學校單一登入'
          : user
            ? '已登入 TronClass'
            : '尚未登入';
    return (
      <div className={styles.stack}>
        <SectionHeading title="帳號設定" />
        <NuniAccountPanel />
        <h3 className={styles.groupHeading}>TronClass 帳號個人資料</h3>
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">
            {user ? Array.from(currentDisplayName)[0] : '—'}
          </span>
          <div>
            <h3>{currentDisplayName}</h3>
            <p>{user?.email || loginMethod}</p>
          </div>
          <span className={styles.accountStatus}>
            {signingOut ? '正在登出' : cloudEnabled ? '資料已讀取' : user ? '等待讀取資料' : '訪客'}
          </span>
        </div>
        {!user && (
          <SignInPrompt headingLevel={3}>
            <div className={styles.notice}>
              <h3>登入後可編輯個人資料</h3>
              <p>你可以先調整外觀；登入後再編輯個人資料與通知設定。</p>
              <Link href={`/login${schoolSearch}`} className="btn primary">
                前往登入
              </Link>
            </div>
          </SignInPrompt>
        )}
        <div className={styles.group}>
          <SettingRow title="登入方式">
            <Link className={styles.value} href="/account/sign-in-methods">
              {user ? loginMethod : '尚未登入'}
            </Link>
          </SettingRow>
        </div>
        <form
          className={styles.profileForm}
          onSubmit={(event) => {
            event.preventDefault();
            void handleSaveProfile();
          }}
        >
          <div>
            <h3 className={styles.groupHeading}>個人資料</h3>
            <p className={styles.description}>
              學號、系所、年級、電話與自我介紹都是選填；不填不影響瀏覽與帳號登入。
              只有需要聯絡的服務才需提供電話。請勿填入身分證字號、住址或健康資料；課程與成績依學校紀錄顯示。
            </p>
          </div>
          <div className={styles.fields}>
            <label className={styles.field}>
              <span>姓名</span>
              <input
                className="input"
                autoComplete="name"
                value={profileForm.displayName}
                onChange={(event) => updateProfileField('displayName', event.target.value)}
                disabled={!cloudEnabled || savingProfile}
                placeholder="你的姓名"
              />
            </label>
            <label className={styles.field}>
              <span>學號</span>
              <input
                className="input"
                value={profileForm.studentId}
                onChange={(event) => updateProfileField('studentId', event.target.value)}
                disabled={!cloudEnabled || savingProfile}
                placeholder="你的學號"
              />
            </label>
            <label className={styles.field}>
              <span>系所</span>
              <input
                className="input"
                value={profileForm.department}
                onChange={(event) => updateProfileField('department', event.target.value)}
                disabled={!cloudEnabled || savingProfile}
                placeholder="就讀系所"
              />
            </label>
            <label className={styles.field}>
              <span>年級</span>
              <input
                className="input"
                value={profileForm.grade}
                onChange={(event) => updateProfileField('grade', event.target.value)}
                disabled={!cloudEnabled || savingProfile}
                placeholder="目前年級"
              />
            </label>
            <Input
              label="班級"
              value={schoolProfile.className}
              readOnly
              disabled={!cloudEnabled}
              placeholder={!loadingProfile && !profileLoadError ? '學校尚未提供' : undefined}
            />
            <Input
              label="學程"
              value={schoolProfile.program}
              readOnly
              disabled={!cloudEnabled}
              placeholder={!loadingProfile && !profileLoadError ? '學校尚未提供' : undefined}
            />
            <label className={styles.field}>
              <span>電話</span>
              <input
                className="input"
                type="tel"
                autoComplete="tel"
                value={profileForm.phone}
                onChange={(event) => updateProfileField('phone', event.target.value)}
                disabled={!cloudEnabled || savingProfile}
                placeholder="聯絡電話（選填）"
              />
            </label>
            <label className={styles.field}>
              <span>電子郵件</span>
              <input className="input" type="email" value={user?.email ?? ''} disabled />
            </label>
          </div>
          <label className={styles.field}>
            <span>自我介紹</span>
            <textarea
              className="input"
              value={profileForm.bio}
              onChange={(event) => updateProfileField('bio', event.target.value)}
              disabled={!cloudEnabled || savingProfile}
              placeholder="分享你的興趣或目前在做的事（選填）"
            />
          </label>
          <SaveBar
            id="profile-save-status"
            state={saveState('profile', savingProfile)}
            detail="請重新讀取後檢查，不會自動重送。"
            verify={{
              label: checkingProfile ? '讀取中…' : '重新讀取帳號設定',
              onClick: reloadAccountSettings,
              disabled: loadingProfile || checkingProfile,
            }}
          >
            <button
              type="submit"
              className="btn primary"
              aria-describedby="profile-save-status"
              disabled={!cloudEnabled || savingProfile}
            >
              {savingProfile ? '儲存中…' : '儲存資料'}
            </button>
          </SaveBar>
        </form>
        {logoutControl}
      </div>
    );
  }

  const contentMap: Record<Section, () => ReactNode> = {
    home: renderHome,
    general: renderGeneral,
    notifications: renderNotifications,
    assistant: renderAssistant,
    platform: () => <PlatformServiceControls returnUrl={settingsReturn} />,
    appearance: renderAppearance,
    privacy: renderPrivacy,
    account: renderAccount,
  };

  return (
    <SiteShell title={t('設定', 'Settings')}>
      <div className={styles.layout} data-view={activeSection === 'home' ? 'home' : 'section'}>
        <aside className={styles.sidebar}>
          <nav
            aria-label="設定分類"
            className={styles.navigation}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey)
                return;
              const target = event.target;
              if (!(target instanceof HTMLButtonElement)) return;
              const index = SECTIONS.findIndex((section) => section.id === target.dataset.section);
              if (index < 0) return;
              let next = index;
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
                next = (index + 1) % SECTIONS.length;
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
                next = (index + SECTIONS.length - 1) % SECTIONS.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = SECTIONS.length - 1;
              else return;
              event.preventDefault();
              const button = event.currentTarget.querySelector<HTMLButtonElement>(
                `[data-section="${SECTIONS[next].id}"]`,
              );
              button?.focus({ preventScroll: true });
              button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
              navigateSettingsSection(SECTIONS[next].id);
            }}
          >
            {SECTIONS.map((section) => (
              <button
                key={section.id}
                id={`settings-nav-${section.id}`}
                data-section={section.id}
                type="button"
                aria-label={t(section.label, englishSections[section.id])}
                aria-describedby={sectionDirty[section.id] ? 'settings-unsaved-note' : undefined}
                aria-current={activeSection === section.id ? 'page' : undefined}
                aria-controls="settings-section"
                onClick={() => navigateSettingsSection(section.id)}
              >
                <strong>{t(section.label, englishSections[section.id])}</strong>
                {sectionDirty[section.id] && (
                  <span className={styles.navDirty} aria-hidden="true" title="有未儲存的變更" />
                )}
              </button>
            ))}
          </nav>
          {/* Read with a category that holds unsaved changes (the dot is decorative). */}
          <span id="settings-unsaved-note" hidden>
            有未儲存的變更
          </span>
          {activeSection !== 'home' && (
            <Link
              className={styles.profileLink}
              href={campusServiceHref('/profile', campusSearch)}
              transitionTypes={['nav-back']}
            >
              <span aria-hidden="true">←</span> 返回個人資料
            </Link>
          )}
          <Link
            className={styles.profileLink}
            href={campusServiceHref('/support', campusSearch)}
            transitionTypes={['nav-forward']}
          >
            支援
          </Link>
        </aside>
        <div
          ref={sectionContent}
          className={styles.content}
          id="settings-section"
          role="region"
          aria-label={activeSection === 'home' ? t('設定', 'Settings') : undefined}
          aria-labelledby={activeSection === 'home' ? undefined : `settings-nav-${activeSection}`}
          tabIndex={-1}
        >
          <Link
            className={styles.backToSettings}
            href={activeSection === 'home'
              ? campusServiceHref('/profile', campusSearch)
              : sectionHref('home')}
            onClickCapture={activeSection === 'home' ? undefined : openSettingsLinkInPlace}
            transitionTypes={['nav-back']}
          >
            <span aria-hidden="true">←</span>{' '}
            {activeSection === 'home'
              ? t('返回個人資料', 'Back to profile')
              : t('返回設定', 'Back to settings')}
          </Link>
          {!localPrefsSaved && (
            <p role="alert" className={styles.notice}>
              此瀏覽器無法儲存外觀設定，這次調整只會保留到關閉頁面。
            </p>
          )}
          {/* An unconfirmed save is reported beside its own save button; other
              sections (and a failed read) explain here why writes are paused. */}
          {profileLoadError &&
            !(unconfirmedScope && SAVE_SCOPE_SECTION[unconfirmedScope] === activeSection) && (
              <section className={styles.notice} role="alert">
                <p>{profileLoadError}</p>
                <button className="btn" onClick={reloadAccountSettings} disabled={checkingProfile}>
                  {checkingProfile ? '讀取中…' : '重新讀取帳號設定'}
                </button>
              </section>
            )}
          {contentMap[activeSection]()}
          {activeSection === 'platform' ? <AccountDemoSettings /> : null}
        </div>
      </div>
    </SiteShell>
  );
}
