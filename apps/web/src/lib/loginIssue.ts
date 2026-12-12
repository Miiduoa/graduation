const loginIssues = {
  consent: {
    title: '登入前確認尚未完成。',
    recovery:
      '請閱讀政策，並由本人勾選條款與已滿 18 歲的確認，再選擇「使用 Google 帳號繼續」。未滿 18 歲可先瀏覽公開資訊，並請法定代理人聯繫我們。',
  },
  cancelled: {
    title: '這次 Google 登入已取消。',
    recovery: '如果仍要登入，請完成下方確認後再選擇 Google 帳號；也可以先瀏覽公開資訊。',
  },
  expired: {
    title: '這次登入已逾期或無法驗證。',
    recovery: '請重新完成下方確認並開始登入，先前的登入連結已無法繼續使用。',
  },
  unavailable: {
    title: '登入服務目前無法完成要求。',
    recovery:
      '請稍後再試；若下方顯示服務尚未可用，可選擇「重新確認」。你也可以先瀏覽公開資訊。',
  },
  session_changed: {
    title: '登入期間的帳號狀態已變更。',
    recovery: '請先確認目前的登入帳號；若要改用另一個帳號，請先完成登出，再重新登入。',
  },
} as const;

/** Display-only reasons. These never establish a session or a consent receipt. */
export type LoginIssue = keyof typeof loginIssues;

export function readLoginIssue(params: Pick<URLSearchParams, 'getAll'>): LoginIssue | undefined {
  const values = params.getAll('issue');
  return values.length === 1 && Object.prototype.hasOwnProperty.call(loginIssues, values[0])
    ? (values[0] as LoginIssue)
    : undefined;
}

export function getLoginIssueCopy(issue?: LoginIssue) {
  return issue && Object.prototype.hasOwnProperty.call(loginIssues, issue)
    ? loginIssues[issue]
    : undefined;
}
