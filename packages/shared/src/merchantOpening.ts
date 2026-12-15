import {
  NUNI_MERCHANT_TERMS_VERSION,
  type NuniMerchantWorkspaceDetail,
} from './nuniMerchantOperations';

export type MerchantOpeningStageId = 'settings' | 'menu' | 'review';

export type MerchantOpeningStage = {
  id: MerchantOpeningStageId;
  label: string;
  complete: boolean;
  blocked: boolean;
};

export type MerchantOpeningPlan = {
  stages: MerchantOpeningStage[];
  nextStage: MerchantOpeningStageId | null;
  readyToActivate: boolean;
  preparing: boolean;
};

export type MerchantOpeningOptions = {
  /** Additional requirements retained by the caller's verified workspace observations. */
  missingRequirements?: readonly string[];
  /** A changed local setting must be saved before reviewing the opening. */
  unsavedSettings?: boolean;
};

const knownRequirements = new Set(['settings', 'menu', 'online-payment']);
const supportedServiceModes = new Set(['pickup', 'dine-in', 'delivery']);

/**
 * Guidance for an already verified workspace detail, never a list row or an authorization grant.
 * The caller still owns session freshness, pending writes and the server's activation response.
 * An omitted legacy requirement list can be derived from the saved fields; a supplied blocker
 * cannot be cleared by a second source returning an empty list.
 */
export function getMerchantOpeningPlan(
  detail: NuniMerchantWorkspaceDetail,
  options: MerchantOpeningOptions = {},
): MerchantOpeningPlan {
  const missing = new Set([
    ...(detail.missingRequirements ?? []),
    ...(options.missingRequirements ?? []),
  ]);
  const preparing =
    !detail.activated &&
    detail.merchantStatus === 'suspended' &&
    detail.locationStatus === 'suspended' &&
    !detail.publicAccess;
  const servicesReady =
    detail.serviceModes.length > 0 &&
    detail.serviceModes.every((mode) => supportedServiceModes.has(mode)) &&
    new Set(detail.serviceModes).size === detail.serviceModes.length;
  const paymentReady =
    detail.paymentMode === 'counter-only' ||
    (detail.paymentMode === 'online-and-counter' &&
      detail.onlinePaymentAvailable &&
      detail.paymentCapabilityState === 'active');
  const settingsComplete =
    detail.managerConfirmed &&
    detail.termsVersion === NUNI_MERCHANT_TERMS_VERSION &&
    servicesReady &&
    paymentReady &&
    !missing.has('settings') &&
    !missing.has('online-payment') &&
    !options.unsavedSettings;
  // The API counts available, published items whose stock exceeds reserved stock.
  // A saved menu receipt alone is not proof that any item can still be sold.
  const menuComplete =
    Number.isSafeInteger(detail.publishedMenuItems) &&
    detail.publishedMenuItems > 0 &&
    !missing.has('menu');
  const hasUnknownRequirement = [...missing].some((item) => !knownRequirements.has(item));
  const readyToActivate = preparing && settingsComplete && menuComplete && !hasUnknownRequirement;

  return {
    preparing,
    readyToActivate,
    nextStage: !preparing
      ? null
      : !settingsComplete
        ? 'settings'
        : !menuComplete
          ? 'menu'
          : 'review',
    stages: [
      {
        id: 'settings',
        label: '營運設定',
        complete: settingsComplete,
        blocked: !preparing,
      },
      {
        id: 'menu',
        label: '建立菜單',
        complete: menuComplete,
        blocked: !preparing || !settingsComplete,
      },
      {
        id: 'review',
        label: '確認開店',
        // Activation is historical; it never makes a paused or suspended store ready to activate.
        complete: detail.activated,
        blocked: !readyToActivate,
      },
    ],
  };
}
