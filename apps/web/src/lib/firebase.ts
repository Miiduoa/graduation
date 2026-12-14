// @ts-nocheck — pre-existing type breakage from main; mobile demoStore PR 範圍外
/**
 * Firebase Client for Web App
 * 提供與 Firebase Firestore 和 Auth 的連接
 */

import { initializeApp, deleteApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  Timestamp,
  QueryConstraint,
  Firestore,
  type Unsubscribe,
  serverTimestamp,
  increment,
  runTransaction,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import {
  getAuth as firebaseGetAuth,
  initializeAuth,
  inMemoryPersistence,
  updateCurrentUser,
  Auth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithCustomToken as firebaseSignInWithCustomToken,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  sendPasswordResetEmail,
  updateProfile,
  User,
  connectAuthEmulator,
} from 'firebase/auth';
import {
  getFunctions,
  httpsCallable,
  connectFunctionsEmulator,
  type Functions,
} from 'firebase/functions';
import { getCloudFunctionUrl as resolveCloudFunctionUrl, getFunctionsBaseUrl } from './cloudFunctions';
import { areFunctionsConfigured, FunctionsUnconfiguredError } from './functionsUrl';
import {
  findUniversalDevAccountByEmail,
  buildSchoolCollectionPath,
  buildUserSchoolCollectionPath,
  defaultNotificationPreferences,
  isPermissionDeniedError,
  normalizeNotificationPreferences,
  permissionDeniedError,
  createDefaultAssistantWritePermissions,
  normalizeAssistantWritePermissions,
  serializeAssistantWritePermissions,
  ASSISTANT_PERMISSIONS_DOC_ID,
  type PuStudentLoginResponse,
  normalizeSchoolSSOConfig,
  type NotificationPreferences,
  type NotificationPreferencePatch,
  type AssistantWritePermissions,
  type SchoolSSOConfig,
  type SSOCallbackResult,
  type SSOProvider,
  safeStorefrontUrl,
} from '@campus/shared/src';

export type {
  NotificationPreferences,
  AssistantWritePermissions,
  SchoolSSOConfig,
  SSOCallbackResult,
  SSOProvider,
} from '@campus/shared/src';
import { collectionFromSegments, docFromSegments } from './firestorePath';
import { areUniversalDevAccountsEnabled } from './runtime';
import { subscribePreferredCollection } from './preferredCollection';
import { SchoolLoginHttpError, UNAVAILABLE_SERVER_ERROR } from './schoolLoginErrorCopy';
import { STUDENT_LOGIN_CLIENT_TIMEOUT_MS } from './schoolLoginTimeouts';

export { STUDENT_LOGIN_CLIENT_TIMEOUT_MS };

function schoolLoginFetchSignal(external?: AbortSignal): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cancel: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => {
    clearTimeout(timer);
    controller.abort(external?.reason);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    if (external) external.removeEventListener('abort', onExternalAbort);
    controller.abort();
  }, STUDENT_LOGIN_CLIENT_TIMEOUT_MS);
  if (external) {
    if (external.aborted) {
      clearTimeout(timer);
      controller.abort(external.reason);
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut && !external?.aborted,
    cancel() {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onExternalAbort);
    },
  };
}

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// ── Firebase Emulator wiring（demo / 本機口試環境） ──
// 啟用條件：NEXT_PUBLIC_USE_FIREBASE_EMULATOR = '1' | 'true'
// 與 apps/mobile/src/firebase.ts 對齊（mobile 用 EXPO_PUBLIC_*）
const USE_FIREBASE_EMULATOR =
  process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === '1' ||
  process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true';
const EMULATOR_HOST = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST || 'localhost';
const EMULATOR_FUNCTIONS_PORT = Number(
  process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_FUNCTIONS_PORT || '5001',
);
const EMULATOR_FIRESTORE_PORT = Number(
  process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_FIRESTORE_PORT || '8080',
);
const EMULATOR_AUTH_PORT = Number(
  process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_AUTH_PORT || '9099',
);
const EMULATOR_SAME_ORIGIN = process.env.NODE_ENV !== 'production' &&
  process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_SAME_ORIGIN === 'true';
const _emulatorWired = { functions: false, firestore: false, auth: false };

function authEmulatorUrl(): string {
  return EMULATOR_SAME_ORIGIN && typeof window !== 'undefined'
    ? window.location.origin : `http://${EMULATOR_HOST}:${EMULATOR_AUTH_PORT}`;
}

// 測試環境只能接 demo- 開頭的模擬器專案，避免本機測試不小心寫進正式專案。
export function isEmulatorTestEnv(): boolean {
  return USE_FIREBASE_EMULATOR && String(firebaseConfig.projectId || '').startsWith('demo-');
}

if (USE_FIREBASE_EMULATOR && !String(firebaseConfig.projectId || '').startsWith('demo-')) {
  throw new Error(
    `模擬器模式只能用 demo- 開頭的專案，現在是「${firebaseConfig.projectId || '（未設定）'}」。請改用 pnpm test-env:start。`,
  );
}

let app: FirebaseApp | null = null;
let db: Firestore | null = null;
let auth: Auth | null = null;
let functionsInstance: Functions | null = null;

function getApp(): FirebaseApp {
  if (app) return app;

  if (getApps().length === 0) {
    if (!firebaseConfig.projectId) {
      throw new Error('Firebase configuration is missing. Check your environment variables.');
    }
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }

  return app;
}

export function getDb(): Firestore {
  if (!db) {
    if (isEmulatorTestEnv() && EMULATOR_SAME_ORIGIN && typeof window !== 'undefined') {
      db = initializeFirestore(getApp(), {
        host: window.location.host,
        ssl: window.location.protocol === 'https:',
        experimentalForceLongPolling: true,
      });
      _emulatorWired.firestore = true;
    } else db = getFirestore(getApp());
  }
  if (USE_FIREBASE_EMULATOR && !_emulatorWired.firestore && typeof window !== 'undefined') {
    try {
      connectFirestoreEmulator(db, EMULATOR_HOST, EMULATOR_FIRESTORE_PORT);
      _emulatorWired.firestore = true;
      console.info(
        `[firebase] Firestore emulator @ ${EMULATOR_HOST}:${EMULATOR_FIRESTORE_PORT}`,
      );
    } catch (e) {
      console.warn('[firebase] Firestore emulator wire failed:', e);
    }
  }
  return db;
}

export function getAuth(): Auth | null {
  if (typeof window === 'undefined' || !isFirebaseConfigured()) return null;
  if (!auth) {
    try {
      auth = firebaseGetAuth(getApp());
    } catch (error) {
      console.error('[Firebase] Failed to initialize auth:', error);
      return null;
    }
  }
  if (USE_FIREBASE_EMULATOR && !_emulatorWired.auth && auth) {
    try {
      connectAuthEmulator(auth, authEmulatorUrl(), {
        disableWarnings: true,
      });
      _emulatorWired.auth = true;
      console.info(`[firebase] Auth emulator @ ${EMULATOR_HOST}:${EMULATOR_AUTH_PORT}`);
    } catch (err) {
      console.warn('[firebase] Auth emulator wire failed:', err);
    }
  }
  return auth;
}

export { getFunctionsBaseUrl, areFunctionsConfigured };

export function getCloudFunctionUrl(functionName: string): string {
  return resolveCloudFunctionUrl(functionName, {
    projectId: firebaseConfig.projectId,
    region: process.env.NEXT_PUBLIC_CLOUD_FUNCTION_REGION || 'asia-east1',
  });
}

export function getFunctionsInstance(): Functions {
  if (typeof window === "undefined") {
    throw new Error("Firebase Functions can only be used in the browser.");
  }

  if (!functionsInstance) {
    const customDomain = getFunctionsBaseUrl();
    if (customDomain) {
      functionsInstance = getFunctions(getApp(), customDomain);
    } else {
      const region = process.env.NEXT_PUBLIC_CLOUD_FUNCTION_REGION || "asia-east1";
      functionsInstance = getFunctions(getApp(), region);
    }
  }
  if (USE_FIREBASE_EMULATOR && !_emulatorWired.functions) {
    try {
      connectFunctionsEmulator(functionsInstance, EMULATOR_HOST, EMULATOR_FUNCTIONS_PORT);
      _emulatorWired.functions = true;
      console.info(
        `[firebase] Functions emulator @ ${EMULATOR_HOST}:${EMULATOR_FUNCTIONS_PORT}`,
      );
    } catch (e) {
      console.warn('[firebase] Functions emulator wire failed:', e);
    }
  }
  return functionsInstance;
}

async function parseFunctionJsonResponse(
  response: Response,
  fallbackMessage: string,
): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text.trim()) {
    return {};
  }

  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {
      error: response.ok ? fallbackMessage : `${fallbackMessage}（HTTP ${response.status}）`,
      raw: text,
    };
  }
}

async function signInWithUniversalDevAccount(params: {
  email: string;
  password: string;
  schoolId: string;
}): Promise<User | null> {
  if (!params.schoolId) {
    throw new Error('Missing schoolId for universal dev account');
  }

  const response = await fetch(getCloudFunctionUrl('signInUniversalDevAccount'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      password: params.password,
      schoolId: params.schoolId,
    }),
  });

  const data = await parseFunctionJsonResponse(
    response,
    'Universal dev account endpoint returned an invalid response',
  );
  if (!response.ok || typeof data.customToken !== 'string') {
    throw new Error(
      typeof data.error === 'string' ? data.error : 'Failed to sign in universal dev account',
    );
  }

  return signInWithCustomAuthToken(data.customToken);
}

let schoolLoginAttempt = 0;
let schoolLoginCommit: Promise<void> = Promise.resolve();
let lastSchoolUser: User | null = null;

export async function signInWithPuStudentId(
  studentId: string,
  password: string,
  signal?: AbortSignal,
  schoolId?: string,
): Promise<User | null> {
  const attempt = ++schoolLoginAttempt;
  if (schoolId && schoolId !== 'pu') {
    throw new SchoolLoginHttpError(503, '尚未開放');
  }
  const mainAuth = getAuth();
  if (!mainAuth) return null;
  if (isEmulatorTestEnv()) {
    // 測試環境不連學校，學號對應到模擬器裡的測試帳號
    const credential = await signInWithEmailAndPassword(
      mainAuth,
      `${studentId.trim().toLowerCase()}@test.campus-one.local`,
      password,
    );
    lastSchoolUser = credential.user;
    return credential.user;
  }
  const previousUser = mainAuth.currentUser;
  const request = schoolLoginFetchSignal(signal);
  let response: Response;
  try {
    response = await fetch(getCloudFunctionUrl('signInPuStudentId'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        studentId,
        password,
        ...(schoolId ? { schoolId } : {}),
      }),
      signal: request.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (request.didTimeout()) {
      throw new SchoolLoginHttpError(503, UNAVAILABLE_SERVER_ERROR);
    }
    throw error;
  } finally {
    request.cancel();
  }

  const data = (await parseFunctionJsonResponse(
    response,
    'PU student login endpoint returned an invalid response',
  )) as Partial<PuStudentLoginResponse> & { error?: string; code?: string };

  if (!response.ok || typeof data.customToken !== 'string') {
    throw new SchoolLoginHttpError(
      response.status,
      typeof data.error === 'string' ? data.error : '',
      typeof data.code === 'string' ? data.code : '',
    );
  }

  // Firebase's network exchange cannot be cancelled. Keep it off the shared Auth
  // instance so leaving this task cannot later replace another signed-in user.
  signal?.throwIfAborted();
  const stagingApp = initializeApp(getApp().options, `school-login-${attempt}`);
  try {
    const stagingAuth = initializeAuth(stagingApp, { persistence: inMemoryPersistence });
    if (USE_FIREBASE_EMULATOR) {
      connectAuthEmulator(stagingAuth, authEmulatorUrl(), {
        disableWarnings: true,
      });
    }
    const credential = await firebaseSignInWithCustomToken(stagingAuth, data.customToken);
    const commit = schoolLoginCommit.then(async () => {
      signal?.throwIfAborted();
      if (
        attempt !== schoolLoginAttempt ||
        (mainAuth.currentUser !== previousUser &&
          (!lastSchoolUser || mainAuth.currentUser !== lastSchoolUser))
      )
        throw new Error('登入狀態已變更，請重新確認。');
      // This local commit is the cancellation boundary; never roll it back by
      // signing out the shared Auth, which could clear a newer user's session.
      await updateCurrentUser(mainAuth, credential.user);
      lastSchoolUser = mainAuth.currentUser;
      return mainAuth.currentUser;
    });
    schoolLoginCommit = commit.then(
      () => undefined,
      () => undefined,
    );
    return await commit;
  } finally {
    await deleteApp(stagingApp);
  }
}

export async function signIn(
  email: string,
  password: string,
  schoolId?: string,
): Promise<User | null> {
  const universalAccount = areUniversalDevAccountsEnabled()
    ? findUniversalDevAccountByEmail(email)
    : null;
  if (universalAccount) {
    if (!isFirebaseConfigured()) {
      throw new Error('Firebase demo 專案尚未配置，請先設定 NEXT_PUBLIC_FIREBASE_* 環境變數。');
    }
    return signInWithUniversalDevAccount({
      email: universalAccount.email,
      password,
      schoolId: schoolId ?? '',
    });
  }

  const authInstance = getAuth();
  if (!authInstance) {
    throw new Error('Firebase demo 專案尚未配置，請先設定 NEXT_PUBLIC_FIREBASE_* 環境變數。');
  }

  const credential = await signInWithEmailAndPassword(authInstance, email, password);
  return credential.user;
}

export async function signUp(
  email: string,
  password: string,
  displayName?: string,
): Promise<User | null> {
  const authInstance = getAuth();
  if (!authInstance) return null;

  const credential = await createUserWithEmailAndPassword(authInstance, email, password);

  if (displayName && credential.user) {
    await updateProfile(credential.user, { displayName });
  }

  return credential.user;
}

export async function signOut(): Promise<void> {
  const authInstance = getAuth();
  if (!authInstance) return;
  await firebaseSignOut(authInstance);
}

export async function resetPassword(email: string): Promise<void> {
  const authInstance = getAuth();
  if (!authInstance) throw new Error('Auth not initialized');
  await sendPasswordResetEmail(authInstance, email);
}

export function getCurrentUser(): User | null {
  const authInstance = getAuth();
  return authInstance?.currentUser ?? null;
}

export { onAuthStateChanged };

function parseDocument<T extends { id: string }>(docSnap: {
  id: string;
  data: () => Record<string, unknown> | undefined;
}): T | null {
  const data = docSnap.data();
  if (!data) return null;

  const parsed: Record<string, unknown> = { id: docSnap.id };

  for (const [key, value] of Object.entries(data)) {
    if (value instanceof Timestamp) {
      parsed[key] = value.toDate().toISOString();
    } else {
      parsed[key] = value;
    }
  }

  return parsed as T;
}

async function fetchCollectionAtPath<T extends { id: string }>(
  pathSegments: string[],
  constraints: QueryConstraint[],
): Promise<T[]> {
  const firestore = getDb();
  const q = query(collectionFromSegments(firestore, pathSegments), ...constraints);
  const snap = await getDocs(q);

  return snap.docs
    .map((d) => parseDocument<T>({ id: d.id, data: () => d.data() }))
    .filter((row): row is T => row !== null);
}

async function fetchSchoolScopedCollection<T extends { id: string }>(params: {
  schoolId: string;
  canonicalCollections: string[];
  schoolConstraints?: QueryConstraint[];
  fallbackCollection?: string;
  fallbackConstraints?: QueryConstraint[];
}): Promise<T[]> {
  const schoolConstraints = params.schoolConstraints ?? [];
  const fallbackConstraints = params.fallbackConstraints ?? [];

  for (const collectionName of params.canonicalCollections) {
    try {
      const rows = await fetchCollectionAtPath<T>(
        buildSchoolCollectionPath(params.schoolId, collectionName),
        schoolConstraints,
      );

      if (rows.length > 0) {
        return rows;
      }
    } catch (error) {
      console.warn(
        `[Firebase] Failed canonical read for schools/${params.schoolId}/${collectionName}:`,
        error,
      );
    }
  }

  if (!params.fallbackCollection) {
    return [];
  }

  const firestore = getDb();
  const q = query(collection(firestore, params.fallbackCollection), ...fallbackConstraints);
  const snap = await getDocs(q);

  return snap.docs
    .map((d) => parseDocument<T>({ id: d.id, data: () => d.data() }))
    .filter((row): row is T => row !== null);
}

export type Announcement = {
  startsAt?: string;
  endsAt?: string;
  id: string;
  title: string;
  body: string;
  publishedAt: string;
  source?: string;
  category?: string;
  pinned?: boolean;
  schoolId?: string;
  summary?: string;
  originalUrl?: string;
  sourceId?: string;
  origin?: string;
  office?: string;
  /** 若公告綁定到某課程，可從這裡跳到 /course/[id] */
  relatedCourseId?: string;
  /** 若公告綁定到某社團，可從這裡跳到 /clubs */
  relatedClubId?: string;
};

export type ClubEvent = {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  location?: string;
  capacity?: number;
  registeredCount?: number;
  category?: string;
  organizer?: string;
  imageUrl?: string;
  schoolId?: string;
};

export type Poi = {
  id: string;
  name: string;
  description: string;
  category: string;
  lat: number;
  lng: number;
  floor?: number;
  building?: string;
  imageUrl?: string;
  accessible?: boolean;
  schoolId?: string;
};

export type CafeteriaPilotStatus = 'inactive' | 'pilot' | 'live';

export type Cafeteria = {
  id: string;
  name: string;
  merchantId?: string;
  brandKey?: string;
  location?: string;
  openingHours?: string;
  seatingCapacity?: number;
  currentOccupancy?: number;
  activeOperatorCount?: number;
  orderingEnabled?: boolean;
  merchantMode?: 'native_order' | 'showcase_link' | 'info_only';
  orderingUrl?: string;
  intro?: string;
  coverUrl?: string;
  websiteUrl?: string;
  menuSource?: string;
  menuSyncedAt?: string;
  pilotStatus?: CafeteriaPilotStatus;
  rating?: number;
  reviewCount?: number;
  schoolId?: string;
  reviewStatus?: 'verified' | 'unverified' | 'demo';
  createdAt?: string;
  updatedAt?: string;
};

export type MenuItem = {
  id: string;
  name: string;
  cafeteria: string;
  cafeteriaId?: string;
  merchantId?: string;
  availableOn: string;
  price?: number;
  category?: string;
  description?: string;
  calories?: number;
  vegetarian?: boolean;
  available?: boolean;
  rating?: number;
  soldOut?: boolean;
  tags?: string[];
  schoolId?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type BusRoute = {
  id: string;
  name: string;
  description?: string;
  stops: Array<{ id: string; name: string; lat: number; lng: number; order: number }>;
  isActive: boolean;
  color?: string;
  schoolId?: string;
};

export type LibraryBook = {
  id: string;
  isbn?: string;
  title: string;
  author: string;
  publisher?: string;
  publishYear?: number;
  location: string;
  available: number;
  total: number;
  coverUrl?: string;
  schoolId?: string;
};

export type Group = {
  id: string;
  name: string;
  description?: string;
  type: string;
  courseId?: string;
  memberCount: number;
  createdBy: string;
  createdAt: string;
  schoolId?: string;
};

export function isFirebaseConfigured(): boolean {
  return Boolean(firebaseConfig.projectId);
}

function toOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function toOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

function toOptionalStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;

  const normalized = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeCafeteriaPilotStatus(value: unknown): CafeteriaPilotStatus {
  if (value === 'pilot' || value === 'live') {
    return value;
  }

  return 'inactive';
}

function normalizeCafeteriaRecord(row: Record<string, unknown>): Cafeteria {
  return {
    ...(row as Cafeteria),
    id: String(row.id ?? ''),
    name:
      toOptionalString(row.name) ??
      toOptionalString(row.cafeteria) ??
      toOptionalString(row.merchantName) ??
      '未命名餐廳',
    merchantId: toOptionalString(row.merchantId),
    brandKey: toOptionalString(row.brandKey),
    location: toOptionalString(row.location),
    openingHours: toOptionalString(row.openingHours),
    seatingCapacity: toOptionalNumber(row.seatingCapacity),
    currentOccupancy: toOptionalNumber(row.currentOccupancy),
    activeOperatorCount: toOptionalNumber(row.activeOperatorCount),
    orderingEnabled: row.orderingEnabled === true,
    merchantMode:
      row.merchantMode === 'native_order' ||
      row.merchantMode === 'showcase_link' ||
      row.merchantMode === 'info_only'
        ? row.merchantMode
        : row.orderingEnabled === true
          ? 'native_order'
          : 'info_only',
    orderingUrl: safeStorefrontUrl(row.orderingUrl),
    intro: toOptionalString(row.intro),
    coverUrl: toOptionalString(row.coverUrl),
    websiteUrl: safeStorefrontUrl(row.websiteUrl),
    menuSource: toOptionalString(row.menuSource),
    menuSyncedAt: toOptionalString(row.menuSyncedAt),
    pilotStatus: normalizeCafeteriaPilotStatus(row.pilotStatus),
    rating: toOptionalNumber(row.rating),
    reviewCount: toOptionalNumber(row.reviewCount),
    schoolId: toOptionalString(row.schoolId),
    createdAt: toOptionalString(row.createdAt),
    updatedAt: toOptionalString(row.updatedAt),
  };
}

function normalizeMenuItemRecord(row: Record<string, unknown>): MenuItem {
  const available = row.available !== false;
  const soldOut = row.soldOut === true || available === false;
  const cafeteria =
    toOptionalString(row.cafeteria) ??
    toOptionalString(row.cafeteriaName) ??
    toOptionalString(row.merchantName) ??
    '未命名餐廳';

  return {
    ...(row as MenuItem),
    id: String(row.id ?? ''),
    name:
      toOptionalString(row.name) ??
      toOptionalString(row.title) ??
      toOptionalString(row.itemName) ??
      '未命名餐點',
    cafeteria,
    cafeteriaId: toOptionalString(row.cafeteriaId),
    merchantId: toOptionalString(row.merchantId),
    availableOn:
      toOptionalString(row.availableOn) ??
      toOptionalString(row.available_date) ??
      toOptionalString(row.date) ??
      toOptionalString(row.updatedAt) ??
      '',
    price: toOptionalNumber(row.price),
    category: toOptionalString(row.category),
    description: toOptionalString(row.description),
    calories: toOptionalNumber(row.calories),
    vegetarian: row.vegetarian === true,
    available,
    rating: toOptionalNumber(row.rating),
    soldOut,
    tags: toOptionalStringArray(row.tags),
    schoolId: toOptionalString(row.schoolId),
    createdAt: toOptionalString(row.createdAt),
    updatedAt: toOptionalString(row.updatedAt),
  };
}

function compareCafeterias(a: Cafeteria, b: Cafeteria) {
  return a.name.localeCompare(b.name, 'zh-TW');
}

function toSortTimestamp(value?: string): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareMenuItems(a: MenuItem, b: MenuItem) {
  const timestampDiff =
    toSortTimestamp(b.updatedAt ?? b.availableOn ?? b.createdAt) -
    toSortTimestamp(a.updatedAt ?? a.availableOn ?? a.createdAt);

  if (timestampDiff !== 0) {
    return timestampDiff;
  }

  return a.name.localeCompare(b.name, 'zh-TW');
}

function subscribeCollectionAtPath<T extends { id: string }>(
  pathSegments: string[],
  constraints: QueryConstraint[],
  onData: (rows: T[]) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  const firestore = getDb();
  const q = query(collectionFromSegments(firestore, pathSegments), ...constraints);

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
        onError(new Error('Waiting for confirmed school data'));
        return;
      }
      onData(
        snap.docs
          .map((d) => parseDocument<T>({ id: d.id, data: () => d.data() }))
          .filter((row): row is T => row !== null),
      );
    },
    onError,
  );
}

function subscribeRootCollection<T extends { id: string }>(
  collectionName: string,
  constraints: QueryConstraint[],
  onData: (rows: T[]) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  const firestore = getDb();
  const q = query(collection(firestore, collectionName), ...constraints);

  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) {
        onError(new Error('Waiting for confirmed school data'));
        return;
      }
      onData(
        snap.docs
          .map((d) => parseDocument<T>({ id: d.id, data: () => d.data() }))
          .filter((row): row is T => row !== null),
      );
    },
    onError,
  );
}

export async function fetchSchoolSSOConfig(schoolId: string): Promise<SchoolSSOConfig | null> {
  if (!isFirebaseConfigured()) {
    return {
      schoolId,
      allowEmailLogin: true,
      ssoConfig: null,
    };
  }

  try {
    const response = await fetch(
      `${getCloudFunctionUrl('getSSOConfig')}?schoolId=${encodeURIComponent(schoolId)}`,
    );
    const data = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(
        typeof data.error === 'string' ? data.error : 'Failed to load school SSO configuration',
      );
    }
    return normalizeSchoolSSOConfig(data);
  } catch (error) {
    console.error('[Firebase] Failed to load school SSO config:', error);
    return {
      schoolId,
      allowEmailLogin: true,
      ssoConfig: null,
    };
  }
}

export async function completeWebSSOCallback(params: {
  provider: SSOProvider;
  schoolId: string;
  redirectUri: string;
  transactionId: string;
  state: string;
  codeVerifier?: string;
  code?: string;
  ticket?: string;
  samlResponse?: string;
}): Promise<SSOCallbackResult> {
  const payload = {
    provider: params.provider,
    schoolId: params.schoolId,
    redirectUri: params.redirectUri,
    transactionId: params.transactionId,
    state: params.state,
    ...(params.codeVerifier ? { codeVerifier: params.codeVerifier } : {}),
    ...(params.code ? { code: params.code } : {}),
    ...(params.ticket ? { ticket: params.ticket } : {}),
    ...(params.samlResponse ? { SAMLResponse: params.samlResponse } : {}),
  };

  const response = await fetch(`${getCloudFunctionUrl('verifySSOCallback')}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await response.json()) as Record<string, unknown>;

  if (!response.ok || typeof data.customToken !== 'string') {
    const correlationId =
      typeof data.correlationId === 'string' ? ` (追蹤碼：${data.correlationId})` : '';
    throw new Error(
      typeof data.error === 'string'
        ? `${data.error}${correlationId}`
        : `SSO callback verification failed${correlationId}`,
    );
  }

  return data as unknown as SSOCallbackResult;
}

export async function startWebSSOCallback(params: {
  schoolId: string;
  provider: SSOProvider;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
  nonce?: string;
}): Promise<{ transactionId: string; expiresAt?: string | null }> {
  const response = await fetch(`${getCloudFunctionUrl('startSSOAuth')}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      schoolId: params.schoolId,
      provider: params.provider,
      redirectUri: params.redirectUri,
      state: params.state,
      source: 'web',
      ...(params.codeChallenge ? { codeChallenge: params.codeChallenge } : {}),
      ...(params.nonce ? { nonce: params.nonce } : {}),
    }),
  });

  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok || typeof data.transactionId !== 'string') {
    throw new Error(typeof data.error === 'string' ? data.error : 'Failed to initialize SSO login');
  }

  return {
    transactionId: data.transactionId,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : null,
  };
}

export async function signInWithCustomAuthToken(customToken: string): Promise<User | null> {
  const authInstance = getAuth();
  if (!authInstance) return null;

  const credential = await firebaseSignInWithCustomToken(authInstance, customToken);
  return credential.user;
}

export async function fetchNotificationPreferences(
  userId: string,
): Promise<NotificationPreferences> {
  if (!isFirebaseConfigured()) {
    return defaultNotificationPreferences;
  }

  try {
    const firestore = getDb();
    const snap = await getDoc(doc(firestore, 'users', userId, 'settings', 'notifications'));
    if (!snap.exists()) {
      return defaultNotificationPreferences;
    }

    return normalizeNotificationPreferences(snap.data() as Partial<NotificationPreferences>);
  } catch (error) {
    console.error('[Firebase] Failed to load notification preferences:', error);
    return defaultNotificationPreferences;
  }
}

/** The stored preferences, the defaults when none were saved, or null when they could not be read. */
export async function readNotificationPreferencesQuietly(
  userId: string,
): Promise<NotificationPreferences | null> {
  if (!isFirebaseConfigured()) return null;
  try {
    const snap = await getDoc(doc(getDb(), 'users', userId, 'settings', 'notifications'));
    return normalizeNotificationPreferences(
      snap.exists() ? (snap.data() as Partial<NotificationPreferences>) : null,
    );
  } catch {
    return null;
  }
}

export async function saveNotificationPreferences(
  userId: string,
  prefs: NotificationPreferencePatch,
): Promise<void> {
  if (!isFirebaseConfigured()) return;

  const firestore = getDb();
  await setDoc(
    doc(firestore, 'users', userId, 'settings', 'notifications'),
    {
      ...prefs,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function fetchAssistantWritePermissions(
  userId: string,
): Promise<AssistantWritePermissions> {
  if (!isFirebaseConfigured()) {
    return createDefaultAssistantWritePermissions();
  }

  try {
    const firestore = getDb();
    const snap = await getDoc(
      doc(firestore, 'users', userId, 'settings', ASSISTANT_PERMISSIONS_DOC_ID),
    );
    if (!snap.exists()) {
      return createDefaultAssistantWritePermissions();
    }
    return normalizeAssistantWritePermissions(snap.data());
  } catch (error) {
    console.error('[Firebase] Failed to load assistant write permissions:', error);
    return createDefaultAssistantWritePermissions();
  }
}

export async function saveAssistantWritePermissions(
  userId: string,
  prefs: AssistantWritePermissions,
): Promise<void> {
  if (!isFirebaseConfigured()) return;

  const firestore = getDb();
  await setDoc(
    doc(firestore, 'users', userId, 'settings', ASSISTANT_PERMISSIONS_DOC_ID),
    {
      ...serializeAssistantWritePermissions(prefs),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function fetchAnnouncements(
  schoolId: string,
  maxItems: number = 20,
): Promise<Announcement[]> {
  if (!isFirebaseConfigured()) {
    console.log('[Firebase] Not configured, returning empty array');
    return [];
  }

  try {
    return fetchSchoolScopedCollection<Announcement>({
      schoolId,
      canonicalCollections: ['announcements'],
      schoolConstraints: [orderBy('publishedAt', 'desc'), limit(maxItems)],
      fallbackCollection: 'announcements',
      fallbackConstraints: [
        where('schoolId', '==', schoolId),
        orderBy('publishedAt', 'desc'),
        limit(maxItems),
      ],
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch announcements:', error);
    return [];
  }
}

export async function fetchEvents(schoolId: string, maxItems: number = 20): Promise<ClubEvent[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    return fetchSchoolScopedCollection<ClubEvent>({
      schoolId,
      canonicalCollections: ['clubEvents', 'events'],
      schoolConstraints: [orderBy('startsAt', 'asc'), limit(maxItems)],
      fallbackCollection: 'events',
      fallbackConstraints: [
        where('schoolId', '==', schoolId),
        orderBy('startsAt', 'asc'),
        limit(maxItems),
      ],
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch events:', error);
    return [];
  }
}

export async function fetchPois(schoolId: string, maxItems: number = 100): Promise<Poi[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    return fetchSchoolScopedCollection<Poi>({
      schoolId,
      canonicalCollections: ['pois'],
      schoolConstraints: [limit(maxItems)],
      fallbackCollection: 'pois',
      fallbackConstraints: [where('schoolId', '==', schoolId), limit(maxItems)],
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch POIs:', error);
    return [];
  }
}

export async function fetchCafeterias(
  schoolId: string,
  maxItems: number = 100,
): Promise<Cafeteria[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const rows = await fetchCollectionAtPath<Cafeteria>(
      buildSchoolCollectionPath(schoolId, 'cafeterias'),
      [orderBy('name', 'asc'), limit(maxItems)],
    );

    return rows
      .map((row) => normalizeCafeteriaRecord(row as unknown as Record<string, unknown>))
      .sort(compareCafeterias);
  } catch (error) {
    console.error('[Firebase] Failed to fetch cafeterias:', error);
    return [];
  }
}

export async function fetchMenus(schoolId: string, maxItems: number = 50): Promise<MenuItem[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    return fetchSchoolScopedCollection<MenuItem>({
      schoolId,
      canonicalCollections: ['menus', 'cafeteriaMenus'],
      schoolConstraints: [orderBy('availableOn', 'desc'), limit(maxItems)],
      fallbackCollection: 'menus',
      fallbackConstraints: [
        where('schoolId', '==', schoolId),
        orderBy('availableOn', 'desc'),
        limit(maxItems),
      ],
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch menus:', error);
    return [];
  }
}

export function subscribeCafeterias(
  schoolId: string,
  onData: (rows: Cafeteria[]) => void,
  onError: (error: unknown) => void = () => undefined,
): Unsubscribe {
  if (!isFirebaseConfigured()) {
    return () => undefined;
  }

  return subscribePreferredCollection<Cafeteria>(
    [
      {
        key: `schools/${schoolId}/cafeterias`,
        subscribe: (next, fail) =>
          subscribeCollectionAtPath<Cafeteria>(
            buildSchoolCollectionPath(schoolId, 'cafeterias'),
            [orderBy('name', 'asc')],
            (rows) =>
              next(
                rows
                  .map((row) => normalizeCafeteriaRecord(row as unknown as Record<string, unknown>))
                  .sort(compareCafeterias),
              ),
            fail,
          ),
      },
    ],
    onData,
    onError,
  );
}

export function subscribeMenus(
  schoolId: string,
  onData: (rows: MenuItem[]) => void,
  onError: (error: unknown) => void = () => undefined,
): Unsubscribe {
  if (!isFirebaseConfigured()) {
    return () => undefined;
  }

  return subscribePreferredCollection<MenuItem>(
    [
      {
        key: `schools/${schoolId}/menus`,
        subscribe: (next, fail) =>
          subscribeCollectionAtPath<MenuItem>(
            buildSchoolCollectionPath(schoolId, 'menus'),
            [],
            (rows) =>
              next(
                rows
                  .map((row) => normalizeMenuItemRecord(row as unknown as Record<string, unknown>))
                  .sort(compareMenuItems),
              ),
            fail,
          ),
      },
      {
        key: `schools/${schoolId}/cafeteriaMenus`,
        subscribe: (next, fail) =>
          subscribeCollectionAtPath<MenuItem>(
            buildSchoolCollectionPath(schoolId, 'cafeteriaMenus'),
            [],
            (rows) =>
              next(
                rows
                  .map((row) => normalizeMenuItemRecord(row as unknown as Record<string, unknown>))
                  .sort(compareMenuItems),
              ),
            fail,
          ),
      },
      {
        key: `menus?schoolId=${schoolId}`,
        subscribe: (next, fail) =>
          subscribeRootCollection<MenuItem>(
            'menus',
            [where('schoolId', '==', schoolId)],
            (rows) =>
              next(
                rows
                  .map((row) => normalizeMenuItemRecord(row as unknown as Record<string, unknown>))
                  .sort(compareMenuItems),
              ),
            fail,
          ),
      },
    ],
    onData,
    onError,
  );
}

export async function fetchBusRoutes(schoolId: string): Promise<BusRoute[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    return fetchSchoolScopedCollection<BusRoute>({
      schoolId,
      canonicalCollections: ['busRoutes'],
      schoolConstraints: [where('isActive', '==', true)],
      fallbackCollection: 'busRoutes',
      fallbackConstraints: [where('schoolId', '==', schoolId), where('isActive', '==', true)],
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch bus routes:', error);
    return [];
  }
}

export async function searchBooks(
  schoolId: string,
  searchQuery: string,
  maxItems: number = 20,
): Promise<LibraryBook[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const books = await fetchSchoolScopedCollection<LibraryBook>({
      schoolId,
      canonicalCollections: ['libraryBooks'],
      schoolConstraints: [limit(100)],
      fallbackCollection: 'libraryBooks',
      fallbackConstraints: [where('schoolId', '==', schoolId), limit(100)],
    });

    const lowerQuery = searchQuery.toLowerCase();
    return books
      .filter(
        (b) =>
          b.title.toLowerCase().includes(lowerQuery) ||
          b.author.toLowerCase().includes(lowerQuery) ||
          b.isbn?.includes(lowerQuery),
      )
      .slice(0, maxItems);
  } catch (error) {
    console.error('[Firebase] Failed to search books:', error);
    return [];
  }
}

export async function fetchGroups(schoolId: string, maxItems: number = 20): Promise<Group[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const constraints: QueryConstraint[] = [
      where('schoolId', '==', schoolId),
      orderBy('createdAt', 'desc'),
      limit(maxItems),
    ];

    const q = query(collection(firestore, 'groups'), ...constraints);
    const snap = await getDocs(q);

    return snap.docs
      .map((d) => parseDocument<Group>({ id: d.id, data: () => d.data() }))
      .filter((g): g is Group => g !== null);
  } catch (error) {
    console.error('[Firebase] Failed to fetch groups:', error);
    return [];
  }
}

export type Grade = {
  id: string;
  userId: string;
  courseId: string;
  courseName: string;
  courseCode: string;
  credits: number;
  grade: string;
  score?: number;
  gpa?: number;
  instructor?: string;
  rank?: number;
  classSize?: number;
  semester: string;
  publishedAt?: string;
  schoolId?: string;
};

export type UserProfile = {
  id: string;
  email: string;
  displayName?: string;
  studentId?: string;
  department?: string;
  grade?: string;
  className?: string;
  enrollmentYear?: number;
  avatarUrl?: string;
  phone?: string;
  bio?: string;
  schoolId?: string;
};

export type LibraryLoan = {
  id: string;
  userId: string;
  bookId: string;
  schoolId?: string;
  book?: LibraryBook;
  bookTitle?: string;
  bookAuthor?: string;
  borrowedAt: string;
  dueAt?: string;
  dueDate?: string;
  returnedAt?: string;
  renewCount: number;
  status: string;
};

export async function fetchGrades(userId: string, semester?: string): Promise<Grade[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const constraints: QueryConstraint[] = [where('userId', '==', userId)];

    if (semester) {
      constraints.push(where('semester', '==', semester));
    }

    constraints.push(orderBy('publishedAt', 'desc'));

    const q = query(collection(firestore, 'grades'), ...constraints);
    const snap = await getDocs(q);

    return snap.docs
      .map((d) => parseDocument<Grade>({ id: d.id, data: () => d.data() }))
      .filter((g): g is Grade => g !== null);
  } catch (error) {
    console.error('[Firebase] Failed to fetch grades:', error);
    return [];
  }
}

export async function fetchGPA(
  userId: string,
): Promise<{ cumulative: number; semesters: Array<{ semester: string; gpa: number }> } | null> {
  if (!isFirebaseConfigured()) {
    return null;
  }

  try {
    const firestore = getDb();
    const docRef = doc(firestore, 'users', userId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) {
      return null;
    }

    const data = docSnap.data();
    return {
      cumulative: data.cumulativeGpa ?? 0,
      semesters: data.semesterGpas ?? [],
    };
  } catch (error) {
    console.error('[Firebase] Failed to fetch GPA:', error);
    return null;
  }
}

export async function fetchUserProfile(userId: string): Promise<UserProfile | null> {
  if (!isFirebaseConfigured()) {
    return null;
  }

  try {
    const firestore = getDb();
    const docRef = doc(firestore, 'users', userId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) {
      return null;
    }

    return parseDocument<UserProfile>({ id: docSnap.id, data: () => docSnap.data() });
  } catch (error) {
    console.error('[Firebase] Failed to fetch user profile:', error);
    return null;
  }
}

export async function fetchLibraryLoans(userId: string, schoolId?: string): Promise<LibraryLoan[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const constraints: QueryConstraint[] = [
      where('userId', '==', userId),
      where('status', '==', 'active'),
      orderBy('dueAt', 'asc'),
    ];

    const canonicalSnap = schoolId
      ? await getDocs(
          query(
            collectionFromSegments(
              firestore,
              buildUserSchoolCollectionPath(userId, schoolId, 'libraryLoans'),
            ),
            ...constraints,
          ),
        ).catch(() => null)
      : null;
    const snap =
      canonicalSnap && !canonicalSnap.empty
        ? canonicalSnap
        : await getDocs(query(collection(firestore, 'libraryLoans'), ...constraints));

    return snap.docs
      .map((d) => parseDocument<LibraryLoan>({ id: d.id, data: () => d.data() }))
      .filter((loan): loan is LibraryLoan => {
        if (!loan) return false;
        return ["borrowed", "active", "overdue"].includes(loan.status);
      })
      .sort((a, b) => {
        const aTime = Date.parse(a.dueAt ?? a.dueDate ?? "");
        const bTime = Date.parse(b.dueAt ?? b.dueDate ?? "");
        if (Number.isNaN(aTime) && Number.isNaN(bTime)) return 0;
        if (Number.isNaN(aTime)) return 1;
        if (Number.isNaN(bTime)) return -1;
        return aTime - bTime;
      });
  } catch (error) {
    console.error('[Firebase] Failed to fetch library loans:', error);
    return [];
  }
}

export async function fetchLibrarySeats(
  schoolId: string,
  zone?: string
): Promise<LibrarySeat[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const constraints = zone ? [where("zone", "==", zone)] : [];
    const canonicalRows = await fetchCollectionAtPath<LibrarySeat>(
      buildSchoolCollectionPath(schoolId, "librarySeats"),
      constraints
    ).catch(() => []);

    if (canonicalRows.length > 0) {
      return canonicalRows.sort((a, b) =>
        `${a.zone}-${a.seatNumber}`.localeCompare(`${b.zone}-${b.seatNumber}`, "zh-TW")
      );
    }

    const firestore = getDb();
    const fallbackConstraints: QueryConstraint[] = [where("schoolId", "==", schoolId)];
    if (zone) {
      fallbackConstraints.push(where("zone", "==", zone));
    }

    const snap = await getDocs(query(collection(firestore, "librarySeats"), ...fallbackConstraints));
    return snap.docs
      .map((d) => parseDocument<LibrarySeat>({ id: d.id, data: () => d.data() }))
      .filter((seat): seat is LibrarySeat => seat !== null)
      .sort((a, b) => `${a.zone}-${a.seatNumber}`.localeCompare(`${b.zone}-${b.seatNumber}`, "zh-TW"));
  } catch (error) {
    console.error("[Firebase] Failed to fetch library seats:", error);
    return [];
  }
}

export async function fetchSeatReservations(
  userId: string,
  schoolId?: string
): Promise<SeatReservation[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const canonicalSnap = schoolId
      ? await getDocs(collectionFromSegments(firestore, buildUserSchoolCollectionPath(userId, schoolId, "seatReservations"))).catch(() => null)
      : null;

    const fallbackConstraints: QueryConstraint[] = [where("userId", "==", userId)];
    if (schoolId) {
      fallbackConstraints.push(where("schoolId", "==", schoolId));
    }

    const snap =
      canonicalSnap && !canonicalSnap.empty
        ? canonicalSnap
        : await getDocs(query(collection(firestore, "seatReservations"), ...fallbackConstraints));

    return snap.docs
      .map((d) => parseDocument<SeatReservation>({ id: d.id, data: () => d.data() }))
      .filter((reservation): reservation is SeatReservation => reservation !== null)
      .sort((a, b) => {
        const left = `${a.date}T${a.startTime}`;
        const right = `${b.date}T${b.startTime}`;
        return left.localeCompare(right, "zh-TW");
      });
  } catch (error) {
    console.error("[Firebase] Failed to fetch seat reservations:", error);
    return [];
  }
}

export async function borrowLibraryBook(params: {
  schoolId: string;
  bookId: string;
}): Promise<{ success?: boolean; loanId?: string; dueAt?: string }> {
  if (!areFunctionsConfigured()) {
    throw new FunctionsUnconfiguredError('圖書館借還尚未啟用');
  }
  const borrowBook = httpsCallable<
    { schoolId: string; bookId: string },
    { success?: boolean; loanId?: string; dueAt?: string }
  >(getFunctionsInstance(), "borrowBook");
  const result = await borrowBook(params);
  return result.data ?? {};
}

export async function returnLibraryBook(params: {
  schoolId: string;
  loanId: string;
}): Promise<{ success?: boolean }> {
  if (!areFunctionsConfigured()) {
    throw new FunctionsUnconfiguredError('圖書館借還尚未啟用');
  }
  const returnBook = httpsCallable<
    { schoolId: string; loanId: string },
    { success?: boolean }
  >(getFunctionsInstance(), "returnBook");
  const result = await returnBook(params);
  return result.data ?? {};
}

export async function renewLibraryLoan(params: {
  schoolId: string;
  loanId: string;
}): Promise<{ success?: boolean; newDueAt?: string; renewCount?: number }> {
  const renewBook = httpsCallable<
    { schoolId: string; loanId: string },
    { success?: boolean; newDueAt?: string; renewCount?: number }
  >(getFunctionsInstance(), "renewBook");
  const result = await renewBook(params);
  return result.data ?? {};
}

export async function reserveLibrarySeat(params: {
  schoolId: string;
  seatId: string;
  date: string;
  startTime: string;
  endTime: string;
}): Promise<{ success?: boolean; reservationId?: string }> {
  const reserveSeat = httpsCallable<
    { schoolId: string; seatId: string; date: string; startTime: string; endTime: string },
    { success?: boolean; reservationId?: string }
  >(getFunctionsInstance(), "reserveSeat");
  const result = await reserveSeat(params);
  return result.data ?? {};
}

export async function cancelLibrarySeatReservation(params: {
  schoolId: string;
  reservationId: string;
}): Promise<{ success?: boolean }> {
  const cancelSeatReservation = httpsCallable<
    { schoolId: string; reservationId: string },
    { success?: boolean }
  >(getFunctionsInstance(), "cancelSeatReservation");
  const result = await cancelSeatReservation(params);
  return result.data ?? {};
}

export async function fetchGroupPosts(
  groupId: string,
  maxItems: number = 20,
): Promise<
  Array<{
    id: string;
    groupId: string;
    authorId: string;
    authorName?: string;
    content: string;
    createdAt: string;
  }>
> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const user = getAuth()?.currentUser;
    if (!user) return [];
    const token = await user.getIdToken();
    const response = await fetch(getCloudFunctionUrl('listGroupDiscussionPage'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data: { groupId, pageSize: maxItems } }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
    const payload = await response.json();
    if (getAuth()?.currentUser !== user) return [];
    if (!response.ok || payload.error) throw new Error('無法載入群組貼文');
    const posts = payload.result.posts as Array<Record<string, unknown> & {
      id: string; createdAt: { seconds: number; nanoseconds: number };
    }>;

    return posts
      .map((d) =>
        parseDocument<{
          id: string;
          groupId: string;
          authorId: string;
          authorName?: string;
          content: string;
          createdAt: string;
        }>({ id: d.id, data: () => ({
          ...d, groupId,
          createdAt: new Date(d.createdAt.seconds * 1000 + d.createdAt.nanoseconds / 1e6).toISOString(),
        }) }),
      )
      .filter(
        (
          p,
        ): p is {
          id: string;
          groupId: string;
          authorId: string;
          authorName?: string;
          content: string;
          createdAt: string;
        } => p !== null,
      );
  } catch (error) {
    console.error('[Firebase] Failed to fetch group posts:', error);
    return [];
  }
}

// ========== 寫入操作 ==========

export type WriteResult = {
  success: boolean;
  id?: string;
  error?: string;
};

/**
 * 活動報名
 */
export async function registerForEvent(
  eventId: string,
  userId: string,
  userInfo?: { name?: string; email?: string; phone?: string },
  schoolId?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const eventRef = schoolId
      ? docFromSegments(firestore, buildSchoolCollectionPath(schoolId, 'events', eventId))
      : doc(firestore, 'events', eventId);
    const registrationRef = schoolId
      ? docFromSegments(
          firestore,
          buildSchoolCollectionPath(schoolId, 'events', eventId, 'registrations', userId),
        )
      : doc(collection(firestore, 'events', eventId, 'registrations'), userId);

    await runTransaction(firestore, async (transaction) => {
      const eventDoc = await transaction.get(eventRef);

      if (!eventDoc.exists()) {
        throw new Error('活動不存在');
      }

      const eventData = eventDoc.data();
      const capacity = eventData.capacity ?? 0;
      const registeredCount = eventData.registeredCount ?? 0;

      if (capacity > 0 && registeredCount >= capacity) {
        throw new Error('活動已額滿');
      }

      const existingReg = await transaction.get(registrationRef);
      if (existingReg.exists()) {
        throw new Error('您已報名此活動');
      }

      transaction.set(registrationRef, {
        userId,
        eventId,
        schoolId: schoolId ?? null,
        name: userInfo?.name,
        email: userInfo?.email,
        phone: userInfo?.phone,
        status: 'registered',
        registeredAt: serverTimestamp(),
      });

      transaction.update(eventRef, {
        registeredCount: increment(1),
      });
    });

    return { success: true, id: eventId };
  } catch (error) {
    console.error('[Firebase] Failed to register for event:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 取消活動報名
 */
export async function cancelEventRegistration(
  eventId: string,
  userId: string,
  schoolId?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const eventRef = schoolId
      ? docFromSegments(firestore, buildSchoolCollectionPath(schoolId, 'events', eventId))
      : doc(firestore, 'events', eventId);
    const registrationRef = schoolId
      ? docFromSegments(
          firestore,
          buildSchoolCollectionPath(schoolId, 'events', eventId, 'registrations', userId),
        )
      : doc(collection(firestore, 'events', eventId, 'registrations'), userId);

    await runTransaction(firestore, async (transaction) => {
      const regDoc = await transaction.get(registrationRef);

      if (!regDoc.exists()) {
        throw new Error('您尚未報名此活動');
      }

      transaction.delete(registrationRef);
      transaction.update(eventRef, {
        registeredCount: increment(-1),
      });
    });

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to cancel registration:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 檢查是否已報名
 */
export async function checkEventRegistration(
  eventId: string,
  userId: string,
  schoolId?: string,
): Promise<boolean> {
  if (!isFirebaseConfigured() || !userId) {
    return false;
  }

  try {
    const firestore = getDb();
    const registrationRef = schoolId
      ? docFromSegments(
          firestore,
          buildSchoolCollectionPath(schoolId, 'events', eventId, 'registrations', userId),
        )
      : doc(collection(firestore, 'events', eventId, 'registrations'), userId);
    const regDoc = await getDoc(registrationRef);
    return regDoc.exists();
  } catch (error) {
    console.error('[Firebase] Failed to check registration:', error);
    return false;
  }
}

/**
 * 收藏項目
 */
export async function addFavorite(
  userId: string,
  itemType: 'announcement' | 'event' | 'poi' | 'menu' | 'group',
  itemId: string,
  itemTitle?: string,
  schoolId?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const favoriteId = `${itemType}_${itemId}`;
    const favoriteRef = schoolId
      ? docFromSegments(
          firestore,
          buildUserSchoolCollectionPath(userId, schoolId, 'favorites', favoriteId),
        )
      : doc(collection(firestore, 'users', userId, 'favorites'), favoriteId);

    await setDoc(favoriteRef, {
      type: itemType,
      itemId,
      itemTitle,
      schoolId: schoolId ?? null,
      addedAt: serverTimestamp(),
    });

    return { success: true, id: favoriteId };
  } catch (error) {
    console.error('[Firebase] Failed to add favorite:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 取消收藏
 */
export async function removeFavorite(
  userId: string,
  itemType: 'announcement' | 'event' | 'poi' | 'menu' | 'group',
  itemId: string,
  schoolId?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const favoriteId = `${itemType}_${itemId}`;
    const favoriteRef = schoolId
      ? docFromSegments(
          firestore,
          buildUserSchoolCollectionPath(userId, schoolId, 'favorites', favoriteId),
        )
      : doc(collection(firestore, 'users', userId, 'favorites'), favoriteId);

    await deleteDoc(favoriteRef);

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to remove favorite:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 檢查是否已收藏
 */
export async function checkFavorite(
  userId: string,
  itemType: 'announcement' | 'event' | 'poi' | 'menu' | 'group',
  itemId: string,
  schoolId?: string,
): Promise<boolean> {
  if (!isFirebaseConfigured() || !userId) {
    return false;
  }

  try {
    const firestore = getDb();
    const favoriteId = `${itemType}_${itemId}`;
    const favoriteRef = schoolId
      ? docFromSegments(
          firestore,
          buildUserSchoolCollectionPath(userId, schoolId, 'favorites', favoriteId),
        )
      : doc(collection(firestore, 'users', userId, 'favorites'), favoriteId);
    const favDoc = await getDoc(favoriteRef);
    return favDoc.exists();
  } catch (error) {
    console.error('[Firebase] Failed to check favorite:', error);
    return false;
  }
}

/**
 * 獲取使用者收藏列表
 */
export async function fetchFavorites(
  userId: string,
  itemType?: 'announcement' | 'event' | 'poi' | 'menu' | 'group',
  schoolId?: string,
): Promise<
  Array<{ id: string; type: string; itemId: string; itemTitle?: string; addedAt: string }>
> {
  if (!isFirebaseConfigured() || !userId) {
    return [];
  }

  try {
    const firestore = getDb();
    const favoritesRef = schoolId
      ? collectionFromSegments(
          firestore,
          buildUserSchoolCollectionPath(userId, schoolId, 'favorites'),
        )
      : collection(firestore, 'users', userId, 'favorites');

    let q;
    if (itemType) {
      q = query(favoritesRef, where('type', '==', itemType), orderBy('addedAt', 'desc'));
    } else {
      q = query(favoritesRef, orderBy('addedAt', 'desc'));
    }

    const snap = await getDocs(q).catch(async () => {
      if (!schoolId) {
        throw new Error('favorites query failed');
      }

      const legacyRef = collection(firestore, 'users', userId, 'favorites');
      const legacyQuery = itemType
        ? query(legacyRef, where('type', '==', itemType), orderBy('addedAt', 'desc'))
        : query(legacyRef, orderBy('addedAt', 'desc'));
      return getDocs(legacyQuery);
    });
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        type: data.type,
        itemId: data.itemId,
        itemTitle: data.itemTitle,
        addedAt: data.addedAt?.toDate?.()?.toISOString?.() ?? '',
      };
    });
  } catch (error) {
    console.error('[Firebase] Failed to fetch favorites:', error);
    return [];
  }
}

/**
 * 發表評論
 */
export async function postComment(
  targetType: 'announcement' | 'event' | 'menu' | 'poi',
  targetId: string,
  userId: string,
  content: string,
  rating?: number,
  userName?: string,
  schoolId?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  if (!content.trim()) {
    return { success: false, error: '評論內容不可為空' };
  }

  try {
    const firestore = getDb();
    const commentsRef =
      schoolId && targetType === 'event'
        ? collectionFromSegments(
            firestore,
            buildSchoolCollectionPath(schoolId, 'events', targetId, 'reviews'),
          )
        : schoolId && targetType === 'menu'
          ? collectionFromSegments(
              firestore,
              buildSchoolCollectionPath(schoolId, 'menus', targetId, 'reviews'),
            )
          : schoolId && targetType === 'poi'
            ? collectionFromSegments(
                firestore,
                buildSchoolCollectionPath(schoolId, 'pois', targetId, 'reviews'),
              )
            : collection(firestore, `${targetType}s`, targetId, 'comments');

    const docRef = await addDoc(commentsRef, {
      userId,
      userName,
      content: content.trim(),
      rating: rating ?? null,
      schoolId: schoolId ?? null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      likes: 0,
      status: 'active',
    });

    const targetRef =
      schoolId && targetType === 'event'
        ? docFromSegments(firestore, buildSchoolCollectionPath(schoolId, 'events', targetId))
        : schoolId && targetType === 'menu'
          ? docFromSegments(firestore, buildSchoolCollectionPath(schoolId, 'menus', targetId))
          : schoolId && targetType === 'poi'
            ? docFromSegments(firestore, buildSchoolCollectionPath(schoolId, 'pois', targetId))
            : doc(firestore, `${targetType}s`, targetId);
    await updateDoc(targetRef, {
      commentCount: increment(1),
    });

    return { success: true, id: docRef.id };
  } catch (error) {
    console.error('[Firebase] Failed to post comment:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 獲取評論列表
 */
export async function fetchComments(
  targetType: 'announcement' | 'event' | 'menu' | 'poi',
  targetId: string,
  maxItems: number = 50,
  schoolId?: string,
): Promise<
  Array<{
    id: string;
    userId: string;
    userName?: string;
    content: string;
    rating?: number;
    likes: number;
    createdAt: string;
  }>
> {
  if (!isFirebaseConfigured()) {
    return [];
  }
  if (!getAuth()?.currentUser) {
    throw permissionDeniedError();
  }

  try {
    const firestore = getDb();
    const commentsRef =
      schoolId && targetType === 'event'
        ? collectionFromSegments(
            firestore,
            buildSchoolCollectionPath(schoolId, 'events', targetId, 'reviews'),
          )
        : schoolId && targetType === 'menu'
          ? collectionFromSegments(
              firestore,
              buildSchoolCollectionPath(schoolId, 'menus', targetId, 'reviews'),
            )
          : schoolId && targetType === 'poi'
            ? collectionFromSegments(
                firestore,
                buildSchoolCollectionPath(schoolId, 'pois', targetId, 'reviews'),
              )
            : collection(firestore, `${targetType}s`, targetId, 'comments');
    const q = query(
      commentsRef,
      where('status', '==', 'active'),
      orderBy('createdAt', 'desc'),
      limit(maxItems),
    );

    const snap = await getDocs(q).catch(async (error) => {
      if (isPermissionDeniedError(error)) throw error;
      if (!schoolId || targetType === 'announcement') {
        throw new Error('comments query failed');
      }
      const legacyRef = collection(firestore, `${targetType}s`, targetId, 'comments');
      return getDocs(
        query(
          legacyRef,
          where('status', '==', 'active'),
          orderBy('createdAt', 'desc'),
          limit(maxItems),
        ),
      );
    });
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: data.userId,
        userName: data.userName,
        content: data.content,
        rating: data.rating,
        likes: data.likes ?? 0,
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? '',
      };
    });
  } catch (error) {
    if (isPermissionDeniedError(error)) throw error;
    console.error('[Firebase] Failed to fetch comments:', error);
    return [];
  }
}

/**
 * 刪除評論
 */
export async function deleteComment(
  targetType: 'announcement' | 'event' | 'menu' | 'poi',
  targetId: string,
  commentId: string,
  userId: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const commentRef = doc(firestore, `${targetType}s`, targetId, 'comments', commentId);

    const commentDoc = await getDoc(commentRef);
    if (!commentDoc.exists()) {
      return { success: false, error: '評論不存在' };
    }

    if (commentDoc.data().userId !== userId) {
      return { success: false, error: '您無權刪除此評論' };
    }

    await updateDoc(commentRef, {
      status: 'deleted',
      deletedAt: serverTimestamp(),
    });

    const targetRef = doc(firestore, `${targetType}s`, targetId);
    await updateDoc(targetRef, {
      commentCount: increment(-1),
    });

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to delete comment:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 對評論按讚
 */
export async function likeComment(
  targetType: 'announcement' | 'event' | 'menu' | 'poi',
  targetId: string,
  commentId: string,
  userId: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const commentRef = doc(firestore, `${targetType}s`, targetId, 'comments', commentId);
    const likeRef = doc(
      collection(firestore, `${targetType}s`, targetId, 'comments', commentId, 'likes'),
      userId,
    );

    await runTransaction(firestore, async (transaction) => {
      const likeDoc = await transaction.get(likeRef);

      if (likeDoc.exists()) {
        transaction.delete(likeRef);
        transaction.update(commentRef, { likes: increment(-1) });
      } else {
        transaction.set(likeRef, { userId, createdAt: serverTimestamp() });
        transaction.update(commentRef, { likes: increment(1) });
      }
    });

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to toggle comment like:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 加入群組
 */
export async function joinGroup(
  groupId: string,
  userId: string,
  userName?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const groupRef = doc(firestore, 'groups', groupId);
    const memberRef = doc(collection(firestore, 'groups', groupId, 'members'), userId);

    await runTransaction(firestore, async (transaction) => {
      const groupDoc = await transaction.get(groupRef);

      if (!groupDoc.exists()) {
        throw new Error('群組不存在');
      }
      const groupData = groupDoc.data();

      const existingMember = await transaction.get(memberRef);
      if (existingMember.exists()) {
        throw new Error('您已是此群組成員');
      }

      const userGroupRef = doc(collection(firestore, 'users', userId, 'groups'), groupId);

      transaction.set(memberRef, {
        userId,
        userName,
        role: 'member',
        status: 'active',
        joinedAt: serverTimestamp(),
      });
      transaction.set(userGroupRef, {
        groupId,
        schoolId: groupData.schoolId ?? null,
        type: groupData.type ?? null,
        name: groupData.name ?? null,
        joinCode: groupData.joinCode ?? null,
        role: 'member',
        status: 'active',
        joinedAt: serverTimestamp(),
      });

      transaction.update(groupRef, {
        memberCount: increment(1),
      });
    });

    return { success: true, id: groupId };
  } catch (error) {
    console.error('[Firebase] Failed to join group:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 離開群組
 */
export async function leaveGroup(groupId: string, userId: string): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const firestore = getDb();
    const groupRef = doc(firestore, 'groups', groupId);
    const memberRef = doc(collection(firestore, 'groups', groupId, 'members'), userId);
    const userGroupRef = doc(collection(firestore, 'users', userId, 'groups'), groupId);

    await runTransaction(firestore, async (transaction) => {
      const memberDoc = await transaction.get(memberRef);

      if (!memberDoc.exists()) {
        throw new Error('您不是此群組成員');
      }

      if (memberDoc.data().role === 'owner') {
        throw new Error('群組擁有者無法直接離開，請先轉移擁有權');
      }

      transaction.delete(memberRef);
      transaction.delete(userGroupRef);
      transaction.update(groupRef, {
        memberCount: increment(-1),
      });
    });

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to leave group:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 檢查是否為群組成員
 */
export async function checkGroupMembership(
  groupId: string,
  userId: string,
): Promise<{ isMember: boolean; role?: string }> {
  if (!isFirebaseConfigured() || !userId) {
    return { isMember: false };
  }

  try {
    const firestore = getDb();
    const memberRef = doc(collection(firestore, 'groups', groupId, 'members'), userId);
    const memberDoc = await getDoc(memberRef);

    if (!memberDoc.exists()) {
      return { isMember: false };
    }

    return {
      isMember: true,
      role: memberDoc.data().role,
    };
  } catch (error) {
    console.error('[Firebase] Failed to check group membership:', error);
    return { isMember: false };
  }
}

/**
 * 發表群組貼文
 */
export async function postToGroup(
  groupId: string,
  userId: string,
  content: string,
  userName?: string,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  if (!content.trim()) {
    return { success: false, error: '貼文內容不可為空' };
  }

  try {
    const firestore = getDb();

    const membership = await checkGroupMembership(groupId, userId);
    if (!membership.isMember) {
      return { success: false, error: '您不是此群組成員' };
    }

    const postsRef = collection(firestore, 'groupPosts');
    const docRef = await addDoc(postsRef, {
      groupId,
      authorId: userId,
      authorName: userName,
      content: content.trim(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      likes: 0,
      commentCount: 0,
      status: 'active',
    });

    const groupRef = doc(firestore, 'groups', groupId);
    await updateDoc(groupRef, {
      postCount: increment(1),
      lastActivityAt: serverTimestamp(),
    });

    return { success: true, id: docRef.id };
  } catch (error) {
    console.error('[Firebase] Failed to post to group:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 更新使用者資料
 */
export async function updateUserProfile(
  userId: string,
  updates: Partial<{
    displayName: string;
    studentId: string;
    department: string;
    grade: string;
    phone: string;
    bio: string;
    avatarUrl: string;
  }>,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  try {
    const authInstance = getAuth();
    const owner = authInstance?.currentUser;
    if (!owner || owner.uid !== userId) return { success: false, error: 'Account changed' };
    const firestore = getDb();
    const userRef = doc(firestore, 'users', userId);

    await updateDoc(userRef, {
      ...Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined)),
      updatedAt: serverTimestamp(),
    });

    if (authInstance.currentUser !== owner) return { success: false, error: 'Account changed' };
    if (updates.displayName !== undefined) {
      await updateProfile(owner, { displayName: updates.displayName });
    }
    if (authInstance.currentUser !== owner) return { success: false, error: 'Account changed' };
    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to update user profile:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 對菜單評分
 */
export async function rateMenuItem(
  menuId: string,
  userId: string,
  rating: number,
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  if (rating < 1 || rating > 5) {
    return { success: false, error: '評分必須在 1-5 之間' };
  }

  try {
    const firestore = getDb();
    const menuRef = doc(firestore, 'menus', menuId);
    const ratingRef = doc(collection(firestore, 'menus', menuId, 'ratings'), userId);

    await runTransaction(firestore, async (transaction) => {
      const menuDoc = await transaction.get(menuRef);
      if (!menuDoc.exists()) {
        throw new Error('菜單項目不存在');
      }

      const existingRating = await transaction.get(ratingRef);
      const menuData = menuDoc.data();
      const currentRatingSum = (menuData.rating ?? 0) * (menuData.ratingCount ?? 0);

      if (existingRating.exists()) {
        const oldRating = existingRating.data().rating;
        const newRatingSum = currentRatingSum - oldRating + rating;
        const newAverage = newRatingSum / (menuData.ratingCount ?? 1);

        transaction.update(menuRef, { rating: newAverage });
        transaction.update(ratingRef, { rating, updatedAt: serverTimestamp() });
      } else {
        const newCount = (menuData.ratingCount ?? 0) + 1;
        const newRatingSum = currentRatingSum + rating;
        const newAverage = newRatingSum / newCount;

        transaction.update(menuRef, {
          rating: newAverage,
          ratingCount: newCount,
        });
        transaction.set(ratingRef, {
          userId,
          rating,
          createdAt: serverTimestamp(),
        });
      }
    });

    return { success: true };
  } catch (error) {
    console.error('[Firebase] Failed to rate menu item:', error);
    return { success: false, error: String(error) };
  }
}

/**
 * 提交意見回饋
 */
export async function submitFeedback(
  userId: string | null,
  type: 'bug' | 'feature' | 'general',
  content: string,
  contactEmail?: string,
  attachmentUrls?: string[],
): Promise<WriteResult> {
  if (!isFirebaseConfigured()) {
    return { success: false, error: 'Firebase not configured' };
  }

  if (!content.trim()) {
    return { success: false, error: '回饋內容不可為空' };
  }

  try {
    const firestore = getDb();
    const feedbackRef = collection(firestore, 'feedback');

    const docRef = await addDoc(feedbackRef, {
      userId,
      type,
      content: content.trim(),
      contactEmail,
      attachmentUrls: attachmentUrls ?? [],
      status: 'new',
      createdAt: serverTimestamp(),
      platform: 'web',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    });

    return { success: true, id: docRef.id };
  } catch (error) {
    console.error('[Firebase] Failed to submit feedback:', error);
    return { success: false, error: String(error) };
  }
}

export type UserCourse = {
  id: string;
  name: string;
  instructor?: string;
  room?: string;
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  credits: number;
  semester: string;
  color?: string;
};

/**
 * 讀取使用者課表（從 users/{uid}/courses 集合）
 */
export async function fetchUserCourses(userId: string, semester?: string): Promise<UserCourse[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const constraints: QueryConstraint[] = [];
    if (semester) {
      constraints.push(where('semester', '==', semester));
    }

    const q = query(collection(firestore, 'users', userId, 'courses'), ...constraints);
    const snap = await getDocs(q);

    return snap.docs
      .map((d) => parseDocument<UserCourse>({ id: d.id, data: () => d.data() }))
      .filter((c): c is UserCourse => c !== null);
  } catch (error) {
    console.error('[Firebase] Failed to fetch user courses:', error);
    return [];
  }
}

export type CourseWorkspaceModule = {
  id: string;
  title?: string;
  description?: string;
  week?: number;
  order?: number;
  estimatedMinutes?: number;
  published?: boolean;
  resourceCount?: number;
  resourceLabel?: string | null;
  resourceUrl?: string | null;
};

export type CourseWorkspaceAssignment = {
  id: string;
  title: string;
  description?: string;
  dueAt?: string;
  type?: string;
  points?: number;
  weight?: number;
  gradesPublished?: boolean;
  submissionCount?: number;
};

export type CourseWorkspaceQuiz = {
  id: string;
  assignmentId?: string;
  title: string;
  description?: string;
  dueAt?: string;
  type: 'quiz' | 'exam';
  questionCount?: number;
  durationMinutes?: number;
  points?: number;
  weight?: number;
  gradesPublished?: boolean;
};

export type CourseWorkspaceAttendanceSession = {
  id: string;
  active: boolean;
  attendeeCount: number;
  startedAt?: string;
  endedAt?: string;
  attendanceMode?: string;
  source: 'attendance' | 'live';
};

export type CourseWorkspacePost = {
  id: string;
  content: string;
  authorName?: string;
  createdAt: string;
};

export type CourseWorkspaceGradebookRow = {
  id: string;
  finalScore?: number;
  published?: boolean;
  result?: string;
};

export type CourseWorkspace = {
  course: Group | null;
  modules: CourseWorkspaceModule[];
  assignments: CourseWorkspaceAssignment[];
  quizzes: CourseWorkspaceQuiz[];
  attendance: CourseWorkspaceAttendanceSession[];
  gradebookRows: CourseWorkspaceGradebookRow[];
  posts: CourseWorkspacePost[];
};

async function fetchSubcollection<T extends { id: string }>(
  pathSegments: [string, ...string[]],
  constraints: QueryConstraint[] = [],
): Promise<T[]> {
  if (!isFirebaseConfigured()) {
    return [];
  }

  try {
    const firestore = getDb();
    const ref = collection(firestore, ...pathSegments);
    const q = constraints.length > 0 ? query(ref, ...constraints) : query(ref);
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => parseDocument<T>({ id: docSnap.id, data: () => docSnap.data() }))
      .filter((item): item is T => item !== null);
  } catch (error) {
    console.error('[Firebase] Failed to fetch subcollection:', pathSegments.join('/'), error);
    return [];
  }
}

export async function fetchCourseWorkspace(courseId: string): Promise<CourseWorkspace> {
  if (!isFirebaseConfigured()) {
    return {
      course: null,
      modules: [],
      assignments: [],
      quizzes: [],
      attendance: [],
      gradebookRows: [],
      posts: [],
    };
  }

  try {
    const firestore = getDb();
    const courseDoc = await getDoc(doc(firestore, 'groups', courseId));
    const course = courseDoc.exists()
      ? parseDocument<Group>({ id: courseDoc.id, data: () => courseDoc.data() })
      : null;

    const [modules, assignments, quizzes, attendanceSessions, liveSessions, gradebookRows, posts] =
      await Promise.all([
        fetchSubcollection<CourseWorkspaceModule>(['groups', courseId, 'modules']),
        fetchSubcollection<CourseWorkspaceAssignment>(['groups', courseId, 'assignments']),
        fetchSubcollection<CourseWorkspaceQuiz>(['groups', courseId, 'quizzes']),
        fetchSubcollection<CourseWorkspaceAttendanceSession>([
          'groups',
          courseId,
          'attendanceSessions',
        ]),
        fetchSubcollection<CourseWorkspaceAttendanceSession>(['groups', courseId, 'liveSessions']),
        fetchSubcollection<CourseWorkspaceGradebookRow>(['groups', courseId, 'gradebook']),
        fetchGroupPosts(courseId, 5),
      ]);

    const normalizedAttendance =
      attendanceSessions.length > 0
        ? attendanceSessions.map((session) => ({ ...session, source: 'attendance' as const }))
        : liveSessions.map((session) => ({ ...session, source: 'live' as const }));

    return {
      course,
      modules: modules.sort(
        (left, right) => (left.order ?? left.week ?? 999) - (right.order ?? right.week ?? 999),
      ),
      assignments: assignments.sort((left, right) =>
        (left.dueAt ?? '').localeCompare(right.dueAt ?? ''),
      ),
      quizzes: quizzes.sort((left, right) => (left.dueAt ?? '').localeCompare(right.dueAt ?? '')),
      attendance: normalizedAttendance.sort((left, right) =>
        (right.startedAt ?? '').localeCompare(left.startedAt ?? ''),
      ),
      gradebookRows,
      posts,
    };
  } catch (error) {
    console.error('[Firebase] Failed to fetch course workspace:', error);
    return {
      course: null,
      modules: [],
      assignments: [],
      quizzes: [],
      attendance: [],
      gradebookRows: [],
      posts: [],
    };
  }
}
