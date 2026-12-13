/**
 * 到店付款點餐總開關。只在伺服器 runtime 讀，必須是字面 true 才開。
 * 與 SUPABASE_URL／SUPABASE_SERVICE_ROLE_KEY、ONLINE_ORDERING_ENABLED 無關。
 * 用括號取值，避免 Next 在建置時把值內聯進客戶端。
 */
export const FOOD_COUNTER_SERVER_FLAG = 'FOOD_COUNTER_ENABLED';

export function isFoodCounterEnabled(
  env: NodeJS.Dict<string | undefined> = process.env,
): boolean {
  return env[FOOD_COUNTER_SERVER_FLAG] === 'true';
}
