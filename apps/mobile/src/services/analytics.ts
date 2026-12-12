import AsyncStorage from '@react-native-async-storage/async-storage';

// ===== Types =====

export type AnalyticsEvent = {
  name: string;
  params?: Record<string, string | number | boolean>;
  timestamp: number;
};

export type ScreenView = {
  screenName: string;
  screenClass?: string;
  timestamp: number;
};

export type UserProperties = {
  userId?: string;
  schoolId?: string;
  role?: string;
  language?: string;
  theme?: string;
  appVersion?: string;
  platform?: string;
  [key: string]: string | undefined;
};

export type AnalyticsConfig = {
  enabled: boolean;
  debugMode: boolean;
  batchSize: number;
  flushInterval: number;
  userId?: string;
};

/**
 * This app version does not collect optional usage analytics. There is no
 * versioned, revocable in-app analytics consent flow, so ordinary configuration
 * calls cannot enable it. Keep the public API for existing screens without
 * retaining event payloads, search terms, account IDs or a background queue.
 *
 * Native automatic collection is separately deactivated in firebase.json and
 * Info.plist. Those native changes require a rebuilt app; an OTA is insufficient.
 */
export const ANALYTICS_COLLECTION_ENABLED = false;
const LEGACY_QUEUE_KEY = '@analytics_queue';

async function purgeLegacyQueue(): Promise<void> {
  try {
    await AsyncStorage.removeItem(LEGACY_QUEUE_KEY);
  } catch {
    // A storage failure must not fall back to reading or uploading old events.
  }
}

class AnalyticsService {
  constructor() {
    void purgeLegacyQueue();
  }

  // Compatibility methods intentionally ignore legacy opt-in/configuration.
  configure(_config: Partial<AnalyticsConfig>): void {}
  setEnabled(_enabled: boolean): void {}
  setUserId(_userId: string | null): void {}
  setUserProperty(_key: string, _value: string | null): void {}
  setUserProperties(_properties: UserProperties): void {}
  setFirebaseUserId(_userId: string | null): void {}
  setFirebaseUserProperties(_properties: Record<string, string>): void {}
  logScreenView(_screenName: string, _screenClass?: string): void {}
  logEvent(_name: string, _params?: Record<string, string | number | boolean>): void {}
  logLogin(_method: string): void {}
  logSignUp(_method: string): void {}
  logSearch(_searchTerm: string): void {}
  logSelectContent(_contentType: string, _itemId: string): void {}
  logShare(_contentType: string, _itemId: string, _method: string): void {}
  logAddToFavorites(_itemType: string, _itemId: string): void {}
  logRemoveFromFavorites(_itemType: string, _itemId: string): void {}
  logViewItem(_itemType: string, _itemId: string, _itemName?: string): void {}
  logBeginCheckout(_value: number, _currency: string = 'TWD'): void {}
  logPurchase(_transactionId: string, _value: number, _currency: string = 'TWD'): void {}
  logError(_errorType: string, _errorMessage: string): void {}
  logFeatureUsed(_featureName: string, _details?: Record<string, string | number | boolean>): void {}

  async flush(): Promise<void> {
    await purgeLegacyQueue();
  }

  destroy(): void {
    void purgeLegacyQueue();
  }
}

export const analytics = new AnalyticsService();

export function trackEvent(name: string, params?: Record<string, string | number | boolean>) {
  analytics.logEvent(name, params);
}

export function useAnalytics() {
  return analytics;
}
