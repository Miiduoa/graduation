import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { subscribeNuniAssignmentChanges } from '../services/nuniAssignmentChanges';
import { cancelSubmittedNuniAssignmentReminder, retainNuniAssignmentReminders } from '../services/nuniAssignmentReminders';
import { nuniPlatformRequest } from '../services/nuniClient';
import { requestGoogleCredential, clearGoogleCredentialState } from '../services/nuniGoogle';
import { NuniSessionController, type NativeNuniState } from '../services/nuniSessionController';
import {
  beginSavedCampusPlansSignOutCleanup,
  endSavedCampusPlansSignOutCleanup,
} from '../services/savedCampusPlans';
import { NuniDraftScopeProvider, NuniDraftScopeStore } from './nuniDrafts';
import { clearTronClassCoursework } from '../services/tronClassCourseworkStore';
import { forgetTronClassLogin } from '../services/tronClassRememberedLogin';
import { SchoolSessionOwnerContext } from './schoolSessionOwner';

const KEY = 'campus-one.nuni.native-session.v1';
type Auth = NativeNuniState &
  Pick<NuniSessionController, 'refresh' | 'signIn' | 'logout' | 'request' | 'upload' | 'bffRequest' | 'tronClassDownload' | 'tronClassSubmissionDownload' | 'isSessionCurrent' | 'recognizeImportImage'>;
const Context = createContext<Auth | null>(null);

function createController(drafts: NuniDraftScopeStore) {
  return new NuniSessionController({
    storage: {
      async read() {
        if (!(await SecureStore.isAvailableAsync())) throw new Error('Secure storage unavailable');
        return SecureStore.getItemAsync(KEY);
      },
      write: (value) =>
        SecureStore.setItemAsync(KEY, value, {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        }),
      clear: () => SecureStore.deleteItemAsync(KEY),
    },
    // This key contains only a logout intent flag, never credentials or an account ID.
    logoutFence: {
      read: async () => (await AsyncStorage.getItem(`${KEY}.logout-pending`)) !== null,
      mark: () => AsyncStorage.setItem(`${KEY}.logout-pending`, '1'),
      clear: () => AsyncStorage.removeItem(`${KEY}.logout-pending`),
    },
    savedPlansCleanup: {
      begin: beginSavedCampusPlansSignOutCleanup,
      end: endSavedCampusPlansSignOutCleanup,
    },
    invalidateLocalDrafts: drafts.clear,
    request: nuniPlatformRequest,
    credential: requestGoogleCredential,
    clearCredential: clearGoogleCredentialState,
  });
}

export function NuniSessionProvider({ children }: { children: ReactNode }) {
  const reference = useRef<NuniSessionController | null>(null);
  const drafts = useRef<NuniDraftScopeStore | null>(null);
  if (!drafts.current) {
    drafts.current = new NuniDraftScopeStore(
      (accountId) => reference.current?.canRetainLocalDrafts(accountId) ?? false,
    );
  }
  if (!reference.current) reference.current = createController(drafts.current);
  const controller = reference.current;
  const [state, setState] = useState(controller.state);
  // Signing out of nuni also drops TronClass coursework and any remembered school login.
  const [logout] = useState(() => async () => {
    try {
      await controller.logout();
    } finally {
      clearTronClassCoursework();
      await forgetTronClassLogin().catch(() => undefined);
    }
  });
  useEffect(() => {
    controller.activate();
    const unsubscribe = controller.subscribe((next) => {
      setState(next);
      const owner = controller.localReminderOwner();
      if (owner !== undefined) void retainNuniAssignmentReminders(owner).catch(() => undefined);
    });
    const unsubscribeChanges = subscribeNuniAssignmentChanges((change) => {
      if (change.submitted && controller.isSessionCurrent(change.accountId, change.context)) {
        void cancelSubmittedNuniAssignmentReminder(change);
      }
    });
    void controller.refresh();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void controller.refresh();
    });
    return () => {
      unsubscribe();
      unsubscribeChanges();
      subscription.remove();
      controller.dispose();
    };
  }, [controller]);
  return (
    <Context.Provider
      value={{
        ...state,
        isSessionCurrent: controller.isSessionCurrent,
        refresh: controller.refresh,
        signIn: controller.signIn,
        logout,
        request: controller.request,
        upload: controller.upload,
        bffRequest: controller.bffRequest,
        tronClassDownload: controller.tronClassDownload,
        tronClassSubmissionDownload: controller.tronClassSubmissionDownload,
        recognizeImportImage: controller.recognizeImportImage,
      }}
    >
      <SchoolSessionOwnerContext.Provider value={state.session && !state.loading && !state.error && !state.pendingLogout
        ? JSON.stringify([state.session.platformAccountId, state.session.context]) : null}>
        <NuniDraftScopeProvider store={drafts.current}>{children}</NuniDraftScopeProvider>
      </SchoolSessionOwnerContext.Provider>
    </Context.Provider>
  );
}

export function useNuniSession(): Auth;
export function useNuniSession(optional: true): Auth | null;
export function useNuniSession(optional = false): Auth | null {
  const value = useOptionalNuniSession();
  if (!value && !optional) throw new Error('NuniSessionProvider is required');
  return value;
}

/** A guest-compatible reader for screens also mounted outside the Nuni account flow. */
export function useOptionalNuniSession(): Auth | null {
  return useContext(Context);
}
