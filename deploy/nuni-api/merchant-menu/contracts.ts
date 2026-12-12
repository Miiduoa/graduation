import { z } from "zod";
import { DomainError } from "../domain-error";

// Seeded menu IDs predate UUID-based initial-menu creation. Keep them as safe
// bounded path segments; an idempotency key is always a bare UUID.
export const resourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/);
const fields = {
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000),
  priceMinor: z.number().int().min(1).max(10_000_000),
  allergens: z.array(z.string().trim().min(1).max(80)).max(30)
    .refine((values) => new Set(values).size === values.length, "過敏原不可重複"),
  available: z.boolean(),
  remainingStock: z.number().int().min(0).max(100_000),
};
const idempotencyKey = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
export const scopeSchema = z.object({
  tenantId: z.string().max(200).regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/),
  locationId: z.string().min(1).max(120).regex(/^[A-Za-z0-9_-]+$/),
}).strict();
export const itemScopeSchema = scopeSchema.extend({ itemId: resourceId }).strict();
export const createSchema = z.object({ ...fields, idempotencyKey, expectedMenuVersionId: resourceId }).strict();
export const updateSchema = z.object({
  ...fields, idempotencyKey, expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type MerchantMenuCreate = z.infer<typeof createSchema>;
export type MerchantMenuUpdate = z.infer<typeof updateSchema>;
export type MerchantMenuFields = Pick<MerchantMenuCreate,
  "name" | "description" | "priceMinor" | "allergens" | "available" | "remainingStock">;
export type MerchantMenuItem = MerchantMenuFields & { id: string; reservedStock: number; revision: string };
export type MerchantMenu = { tenantId: string; locationId: string; menuVersionId: string; currency: "TWD"; items: MerchantMenuItem[] };
export type MerchantMenuReceipt = { tenantId: string; locationId: string; menuVersionId: string; idempotencyKey: string; item: MerchantMenuItem };

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new DomainError("INVALID_INPUT", "請檢查菜單欄位後再送出", 422);
  return parsed.data;
}
