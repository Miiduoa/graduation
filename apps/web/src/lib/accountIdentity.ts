import type { NuniTransport } from '@campus/shared/src/nuni';
import {
  ACCOUNT_TERMS,
  TEACHING_ROLE_LABEL,
  loadAccountWorkEvidence,
  openMerchantApplications,
  merchantLocationOpen,
  type AccountMerchantLocation,
  type AccountMerchantNextStep,
  type AccountTeachingCourse,
  type AccountWorkLookup,
} from '@campus/shared/src/accountWork';
import { merchantWorkspaceHref } from './merchantWorkspaceNavigation';

export const IDENTITY_LOOKUP_FAILED_COPY = ACCOUNT_TERMS.workLookupFailed;
export const IDENTITY_LOOKUP_FAILED_HINT = ACCOUNT_TERMS.workLookupFailedHint;
export const IDENTITY_RETRY_COPY = ACCOUNT_TERMS.workLookupRetry;
export const IDENTITY_NO_TEACHING_COPY = '這個帳號目前沒有授課課程';
export const IDENTITY_NO_MERCHANT_COPY = '目前沒有店家申請或已核准門市';

export type TeachingIdentity = {
  id: string;
  name: string;
  role: (typeof TEACHING_ROLE_LABEL)[keyof typeof TEACHING_ROLE_LABEL];
  href: string;
};

export type StoreIdentity = {
  tenantId: string;
  locationId: string;
  locationName: string;
  name: string;
  campus: string;
  status: string;
  open: boolean;
  href: string;
};

export type ApplicationIdentity = {
  /** `${tenantId}:${applicationId}`；同品牌、同進度的兩筆申請也各自一行。 */
  id: string;
  brand: string;
  location: string;
  progress: string;
};

export type IdentityPart<T> = AccountWorkLookup<T>;

export type AccountIdentity = {
  teaching: IdentityPart<TeachingIdentity[]>;
  stores: IdentityPart<StoreIdentity[]>;
  applications: IdentityPart<ApplicationIdentity[]>;
  /** Only present when both merchant sources were successfully confirmed. */
  merchantNextStep?: AccountMerchantNextStep;
};

export { merchantLocationOpen };

function storeLine(store: AccountMerchantLocation): StoreIdentity {
  return {
    tenantId: store.tenantId,
    locationId: store.locationId,
    locationName: store.locationName,
    name: store.merchantName,
    campus: store.campusName,
    status: store.statusLabel,
    open: store.open,
    href: merchantWorkspaceHref({ tenantId: store.tenantId, locationId: store.locationId }),
  };
}

function teachingLine(course: AccountTeachingCourse): TeachingIdentity {
  return {
    id: course.courseId,
    name: course.title,
    role: TEACHING_ROLE_LABEL[course.role],
    href: `/classroom/course/${encodeURIComponent(course.courseId)}`,
  };
}

/** 載入與排序規則共用 shared/accountWork；這裡只對應網頁目的地。 */
export async function loadAccountIdentity(
  transport: NuniTransport,
  accountId: string,
  { readTeaching = true }: { readTeaching?: boolean } = {},
): Promise<AccountIdentity> {
  const evidence = await loadAccountWorkEvidence(transport, accountId, { readTeaching });
  return {
    teaching:
      evidence.teaching.status === 'ok'
        ? { status: 'ok', items: evidence.teaching.items.map(teachingLine) }
        : evidence.teaching,
    stores:
      evidence.stores.status === 'ok'
        ? { status: 'ok', items: evidence.stores.items.map(storeLine) }
        : evidence.stores,
    applications:
      evidence.applications.status === 'ok'
        ? {
            status: 'ok',
            // 與 App 共用同一份篩選：已結案申請不算店家工作，
            // 已核准且門市已列出的申請不重複計算。
            items: openMerchantApplications(
              evidence.applications.items,
              evidence.stores.status === 'ok' ? evidence.stores.items : [],
            ).map((item) => ({
              id: `${item.tenantId}:${item.applicationId}`,
              brand: item.brandName,
              location: item.locationName,
              progress: item.stateLabel,
            })),
          }
        : evidence.applications,
    ...(evidence.merchantNextStep ? { merchantNextStep: evidence.merchantNextStep } : {}),
  };
}
