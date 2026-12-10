import type { AssistantWorkContextOptions } from '@campus/shared/src/accountWork';

/**
 * 測試用：帳號已確認擁有每一種工作情境。對話引擎的情境測試（讀取邊界、簡報、地圖…）
 * 要涵蓋伺服器仍接受的每一種任務情境，包括目前沒有證據來源、正式畫面不會提供的社團幹部。
 * 「只提供帳號實際擁有的情境」由 useAssistantWorkContexts 與 AssistantWorkContext 的測試負責。
 *
 * 用法：`vi.mock('@/lib/useAssistantWorkContexts', () => import('@/test/assistantWorkContexts'));`
 */
export const EVERY_ASSISTANT_WORK_CONTEXT: AssistantWorkContextOptions = Object.freeze({
  contexts: Object.freeze(['student', 'teacher', 'merchant', 'club', 'staff', 'operator'] as const),
  settled: true,
});

export function useAssistantWorkContexts(): AssistantWorkContextOptions {
  return EVERY_ASSISTANT_WORK_CONTEXT;
}
