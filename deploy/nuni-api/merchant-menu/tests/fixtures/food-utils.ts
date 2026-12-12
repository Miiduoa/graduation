import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { DomainError } from "../domain-error";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

export function foodRequestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}

export function encodeFoodCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), "utf8").toString("base64url");
}

export function decodeFoodCursor(cursor: string): { createdAt: string; id: string } {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("shape");
    const { createdAt, id } = value as { createdAt?: unknown; id?: unknown };
    if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) throw new Error("createdAt");
    if (typeof id !== "string" || id.length < 1 || id.length > 100) throw new Error("id");
    return { createdAt: new Date(createdAt).toISOString(), id };
  } catch {
    throw new DomainError("FOOD_CURSOR_INVALID", "清單位置已失效，請重新整理後再看", 422);
  }
}

export function pickupToken(
  secret: string,
  tenantId: string,
  orderId: string,
  expiresAt: string,
  keyVersion: number,
): string {
  return createHmac("sha256", secret)
    .update(`food-pickup:v${keyVersion}:${tenantId}:${orderId}:${new Date(expiresAt).toISOString()}`)
    .digest("base64url");
}

export function pickupTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function constantTimeHashEqual(candidateToken: string, expectedHash: string): boolean {
  const candidate = Buffer.from(pickupTokenHash(candidateToken), "hex");
  const expected = /^[a-f0-9]{64}$/i.test(expectedHash)
    ? Buffer.from(expectedHash, "hex")
    : Buffer.alloc(candidate.length);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export interface FoodTableTokenClaims {
  tenantId: string;
  locationId: string;
  tableCode: string;
}

function constantTimeTextEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signFoodTableToken(secret: string, claims: FoodTableTokenClaims): string {
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    t: claims.tenantId,
    l: claims.locationId,
    c: claims.tableCode,
  }), "utf8").toString("base64url");
  const signature = createHmac("sha256", secret).update(`food-table:v1:${payload}`).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyFoodTableToken(secret: string, token: string): FoodTableTokenClaims {
  const separator = token.lastIndexOf(".");
  if (separator < 8) throw new DomainError("FOOD_TABLE_NOT_FOUND", "找不到這個桌號", 404);
  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  const expected = createHmac("sha256", secret).update(`food-table:v1:${payload}`).digest("base64url");
  if (!constantTimeTextEqual(signature, expected)) {
    throw new DomainError("FOOD_TABLE_NOT_FOUND", "找不到這個桌號", 404);
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      v?: unknown; t?: unknown; l?: unknown; c?: unknown;
    };
    if (parsed.v !== 1
      || typeof parsed.t !== "string" || parsed.t.trim().length < 1 || parsed.t.length > 100
      || typeof parsed.l !== "string" || parsed.l.trim().length < 1 || parsed.l.length > 100
      || typeof parsed.c !== "string" || parsed.c.trim().length < 1 || parsed.c.length > 32) {
      throw new Error("shape");
    }
    return { tenantId: parsed.t.trim(), locationId: parsed.l.trim(), tableCode: parsed.c.trim() };
  } catch {
    throw new DomainError("FOOD_TABLE_NOT_FOUND", "找不到這個桌號", 404);
  }
}

export interface FoodGuestIdentityInput {
  tenantId: string;
  tableSessionId: string;
  guestInstanceNonce: string;
}

/**
 * 桌邊訪客的身分是**帶金鑰**推導出來的，不是公開雜湊。
 *
 * 這件事重要，是因為訪客身分同時就是「這張單是誰的」的判斷依據：
 * 只要有人能算出同一個 person id，他就變成同一位客人。輸入裡的
 * `guestInstanceNonce` 由客戶端提供，所以推導必須用只有伺服器知道的金鑰，
 * 而且與桌次 QR 簽章分屬不同用途前綴，避免兩邊互相推得出來。
 */
export function deriveFoodGuestPersonId(secret: string, input: FoodGuestIdentityInput): string {
  const digest = createHmac("sha256", secret)
    .update(`food-guest-identity:v1:${input.tenantId}:${input.tableSessionId}:${input.guestInstanceNonce}`)
    .digest("hex");
  return `food-guest-${digest.slice(0, 32)}`;
}
