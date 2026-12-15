import type {
  MerchantApplicationState,
  NuniMerchantApplication,
  NuniMerchantWorkspace,
} from './nuniMerchant';

/** Navigation guidance only; authorization remains with the workspace APIs. */
export function isMerchantWorkspaceOperational(
  workspace: Pick<NuniMerchantWorkspace, 'activated' | 'merchantStatus' | 'locationStatus' | 'publicAccess'>,
): boolean {
  return (
    workspace.activated &&
    workspace.merchantStatus === 'active' &&
    ((workspace.locationStatus === 'open' && workspace.publicAccess) ||
      (workspace.locationStatus === 'closed' && !workspace.publicAccess))
  );
}

/** First-prep stores that still need opening settings, menu, then activation. */
export function isMerchantWorkspacePreparing(
  workspace: Pick<NuniMerchantWorkspace, 'activated' | 'merchantStatus' | 'locationStatus' | 'publicAccess'>,
): boolean {
  return (
    !workspace.activated &&
    workspace.merchantStatus === 'suspended' &&
    workspace.locationStatus === 'suspended' &&
    !workspace.publicAccess
  );
}

export function merchantApplicationNextStep(state: MerchantApplicationState): string {
  return {
    submitted: '已收到申請，請在這裡查看後續審核進度，不必再次送件。',
    'under-review': '受理單位正在審核；有補件或審核結果時會顯示在這筆申請。',
    'needs-information': '請依審核說明向受理單位提供資料，不必重複建立申請。',
    approved: '核准後，請從已授權門市繼續完成營運設定與菜單。',
    rejected: '請先閱讀審核說明；如需確認原因，請聯絡受理單位。',
    withdrawn: '這筆申請已結束；需要進駐時，可重新提出申請。',
  }[state];
}

/**
 * 待補件怎麼回覆。上游目前只有送出新申請（POST merchant-applications）與讀取申請清單，
 * 沒有修改、補件上傳或重新送出同一筆申請的 API；平台審核端也只有核准與拒絕。
 * 這裡只說明實際存在的途徑，不寫成可以線上補件。
 */
export const MERCHANT_NEEDS_INFORMATION_GUIDE = [
  '目前無法在 nuni 修改這筆申請或上傳補件資料。',
  '請依審核說明，直接向受理單位提供資料；審核人員看得到你申請時填寫的聯絡資料。',
  '不要為同一間門市再送一份申請：重新送出會變成另一筆申請，不會補進這一筆。',
] as const;

/**
 * 菜單建立後的品項與庫存。上游 merchant-workspaces 只有讀取門市、營運設定（PUT settings）、
 * 首次菜單（POST initial-menu，只能一次）、啟用（POST activate）與接單開關（POST availability），
 * 沒有新增品項、修改品項或調整庫存的 API，所以畫面不放會失敗的按鈕，只說明現況。
 */
export const MERCHANT_MENU_CHANGES_UNAVAILABLE =
  '目前無法在 nuni 新增菜單品項或調整庫存：首次菜單只能在啟用前建立一次，平台尚未提供之後修改菜單或庫存的功能。需要調整時，請向場域管理者確認。';

/** 待補件卻沒有審核說明時，不猜要補什麼。 */
export const MERCHANT_NEEDS_INFORMATION_WITHOUT_NOTE =
  '這筆申請沒有附上審核說明。請重新載入；仍沒有說明時，請向受理單位確認需要補哪些資料。';

function sameLocationName(left: string, right: string): boolean {
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  return normalize(left) === normalize(right);
}

/**
 * 同一場域、同一門市名稱且待補件的申請。補件要回覆原申請；為同一間門市再送一份
 * 只會變成重複的一筆，不會補進原申請。
 */
export function findNeedsInformationApplication<
  A extends Pick<NuniMerchantApplication, 'tenantId' | 'locationName' | 'state'>,
>(applications: readonly A[], draft: { tenantId: string; locationName: string }): A | undefined {
  return applications.find(
    (item) =>
      item.state === 'needs-information' &&
      item.tenantId === draft.tenantId &&
      sameLocationName(item.locationName, draft.locationName),
  );
}

/** 擋下重複申請時的說明：指向回覆原申請，不再建立新申請。 */
export function needsInformationDuplicateMessage(
  application: Pick<NuniMerchantApplication, 'locationName'>,
): string {
  return `「${application.locationName}」已有待補件的申請。請依審核說明向受理單位補件，不要重新申請同一間門市。`;
}

/** Call only after both lists have loaded successfully; an error is not an empty list. */
export function merchantOverviewNextStep({
  applications,
  workspaces,
}: {
  applications: NuniMerchantApplication[];
  workspaces: NuniMerchantWorkspace[];
}): { title: string; description: string; section: 'applications' | 'locations' | 'apply' } {
  const needsInformation = applications.filter((item) => item.state === 'needs-information');
  if (needsInformation.length) {
    return {
      title: `${needsInformation.length} 筆申請需要補件`,
      description: '先查看審核說明，依受理單位要求補齊資料；既有門市仍可從下方進入。',
      section: 'applications',
    };
  }
  const preparing = workspaces.filter(isMerchantWorkspacePreparing);
  if (preparing.length) {
    return {
      title: `${preparing.length} 間門市待完成開店準備`,
      description: '選擇門市，依序確認營運方式、建立菜單，再確認啟用。',
      section: 'locations',
    };
  }
  if (workspaces.some(isMerchantWorkspaceOperational)) {
    return {
      title: '開始今天的門市工作',
      description: '選擇要值班的門市，處理訂單、收款與取餐；新門市申請放在下方。',
      section: 'locations',
    };
  }
  if (workspaces.length) {
    return {
      title: '先確認門市營運狀態',
      description: '查看門市目前狀態與待處理項目；需要恢復權限時，請聯絡場域管理者。',
      section: 'locations',
    };
  }
  if (applications.some((item) => item.state === 'approved')) {
    return {
      title: '申請已核准，等待門市權限',
      description: '目前還沒有可管理的門市。請重新載入；仍未出現時，向受理單位確認帳號指派。',
      section: 'applications',
    };
  }
  if (applications.some((item) => ['submitted', 'under-review'].includes(item.state))) {
    return {
      title: '查看這次進駐申請',
      description: '申請已送出，下一步是等候審核或補件通知，無須重新填寫進駐表單。',
      section: 'applications',
    };
  }
  if (applications.length) {
    return {
      title: '查看申請結果',
      description: '先閱讀各筆申請的審核說明，再決定是否提出新申請。',
      section: 'applications',
    };
  }
  return {
    title: '開始申請第一間門市',
    description: '由負責人填寫進駐資料；如果你是店員，請先向負責人確認工作帳號與門市指派。',
    section: 'apply',
  };
}
