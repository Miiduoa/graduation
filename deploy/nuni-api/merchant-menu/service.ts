import { randomUUID } from "node:crypto";
import type { PlatformActor } from "../accounts/platform-account-service";
import type { AuthActor } from "../auth";
import type { CampusDatabase, SqlExecutor } from "../database";
import { DomainError } from "../domain-error";
import { FoodMerchantWorkspaceService, operationalMerchantLocationPredicate } from "../food/food-merchant-workspace-service";
import { foodRequestHash } from "../food/food-utils";
import {
  createSchema, updateSchema, scopeSchema, itemScopeSchema, parseInput,
  type MerchantMenu, type MerchantMenuFields, type MerchantMenuItem, type MerchantMenuReceipt,
} from "./contracts";

const MAX_ITEMS = 500;
const PG_INTEGER_MAX = 2_147_483_647;
type ItemRow = {
  tenant_id: string; id: string; menu_version_id: string; stock_item_id: string;
  name: string; description: string; price_minor: number; currency: string;
  allergens: string[]; available: boolean; sort_order: number;
  location_id: string; on_hand: number; reserved: number; stock_version: number;
};
const ITEM_COLUMNS = `item.tenant_id,item.id,item.menu_version_id,item.stock_item_id,
  item.name,item.description,item.price_minor,item.currency,item.allergens,item.available,item.sort_order,
  stock.location_id,stock.on_hand,stock.reserved,stock.version AS stock_version`;

function projection(row: ItemRow): MerchantMenuItem {
  const remainingStock = row.on_hand - row.reserved;
  // The write contract must also be able to represent what the read returns.
  // Refuse incompatible historical rows; never cap stock or silently drop items.
  const parsed = createSchema.safeParse({
    name: row.name, description: row.description, priceMinor: row.price_minor,
    allergens: row.allergens, available: row.available, remainingStock,
    idempotencyKey: "00000000-0000-0000-0000-000000000000", expectedMenuVersionId: row.menu_version_id,
  });
  if (!parsed.success || row.currency !== "TWD" || !Number.isInteger(row.reserved)
      || row.reserved < 0 || !Number.isInteger(row.stock_version) || row.stock_version < 1
      || row.on_hand > PG_INTEGER_MAX || row.reserved > row.on_hand
      || !itemScopeSchema.safeParse({ tenantId: row.tenant_id, locationId: row.location_id, itemId: row.id }).success) {
    throw new DomainError("FOOD_MERCHANT_MENU_DATA_INVALID", "菜單資料超出目前可編輯範圍，請聯絡場域管理者", 409);
  }
  return {
    id: row.id, name: row.name, description: row.description, priceMinor: row.price_minor,
    allergens: row.allergens, available: row.available, remainingStock,
    reservedStock: row.reserved,
    // Including reservation amounts AND stock version catches reserve/release
    // cycles even if the current quantities return to their previous values.
    revision: foodRequestHash({ contract: "merchant-menu-v1", ...row }),
  };
}

export class MerchantMenuService {
  constructor(
    private readonly db: CampusDatabase,
    private readonly workspaces: Pick<FoodMerchantWorkspaceService, "resolveMerchantActor">,
  ) {}

  private async authorize(tx: SqlExecutor, platformActor: PlatformActor, tenantId: string, locationId: string): Promise<AuthActor> {
    // resolveMerchantActor is the existing approved-owner + live manager gate.
    // The account/share lock closes the transaction race with account suspension.
    const active = await tx.query(
      "SELECT id FROM platform_accounts WHERE id=$1 AND state='active' FOR SHARE",
      [platformActor.platformAccountId],
    );
    if (!active.rows[0]) throw new DomainError("PLATFORM_ACCOUNT_NOT_FOUND", "目前無法使用這個帳號", 403);
    const actor = await this.workspaces.resolveMerchantActor(tx, platformActor, tenantId, locationId, true);
    const persona = await tx.query(
      `SELECT person_id FROM platform_tenant_personas
       WHERE platform_account_id=$1 AND tenant_id=$2 AND person_id=$3 FOR SHARE`,
      [platformActor.platformAccountId, tenantId, actor.personId],
    );
    if (!persona.rows[0]) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到可管理的店家", 404);
    const operational = await tx.query<{ currency: string }>(
      `SELECT location.currency FROM food_merchant_location_readiness readiness
       JOIN food_locations location ON location.tenant_id=readiness.tenant_id AND location.id=readiness.location_id
       JOIN food_merchants merchant ON merchant.tenant_id=location.tenant_id AND merchant.id=location.merchant_id
       WHERE readiness.tenant_id=$1 AND readiness.location_id=$2 AND ${operationalMerchantLocationPredicate}
       FOR SHARE OF readiness,location,merchant`,
      [tenantId, locationId],
    );
    if (!operational.rows[0]) throw new DomainError("FOOD_MERCHANT_LOCATION_NOT_OPERATIONAL", "店家目前無法管理營運菜單", 409);
    if (operational.rows[0].currency !== "TWD") throw new DomainError("FOOD_CURRENCY_UNSUPPORTED", "目前只支援新台幣菜單", 422);
    return actor;
  }

  private async latestMenu(tx: SqlExecutor, tenantId: string, locationId: string, write: boolean): Promise<string> {
    const menu = await tx.query<{ id: string }>(
      `SELECT id FROM food_menu_versions WHERE tenant_id=$1 AND location_id=$2 AND state='published'
       ORDER BY version DESC,published_at DESC,id LIMIT 1 ${write ? "FOR UPDATE" : "FOR SHARE"}`,
      [tenantId, locationId],
    );
    if (!menu.rows[0]) throw new DomainError("FOOD_MERCHANT_MENU_NOT_FOUND", "目前沒有已上架菜單", 404);
    return menu.rows[0].id;
  }

  async get(platformActor: PlatformActor, tenantId: string, locationId: string): Promise<MerchantMenu> {
    parseInput(scopeSchema, { tenantId, locationId });
    return this.db.transaction(async (tx) => {
      await this.authorize(tx, platformActor, tenantId, locationId);
      const menuVersionId = await this.latestMenu(tx, tenantId, locationId, false);
      const items = await tx.query<ItemRow>(
        `SELECT ${ITEM_COLUMNS} FROM food_menu_items item
         JOIN food_stock_items stock ON stock.tenant_id=item.tenant_id AND stock.id=item.stock_item_id
         WHERE item.tenant_id=$1 AND item.menu_version_id=$2
         ORDER BY item.sort_order,item.id LIMIT 501`,
        [tenantId, menuVersionId],
      );
      if (items.rows.length > MAX_ITEMS) throw new DomainError("FOOD_MERCHANT_MENU_TOO_LARGE", "菜單超過 500 項，請聯絡場域管理者", 409);
      if (items.rows.some((item) => item.location_id !== locationId)) {
        throw new DomainError("FOOD_MERCHANT_MENU_DATA_INVALID", "菜單與庫存據點不一致", 409);
      }
      return { tenantId, locationId, menuVersionId, currency: "TWD", items: items.rows.map(projection) };
    });
  }

  async create(platformActor: PlatformActor, tenantId: string, locationId: string, raw: unknown): Promise<MerchantMenuReceipt> {
    parseInput(scopeSchema, { tenantId, locationId });
    const input = parseInput(createSchema, raw);
    return this.db.transaction(async (tx) => {
      const actor = await this.authorize(tx, platformActor, tenantId, locationId);
      const menuVersionId = await this.latestMenu(tx, tenantId, locationId, true);
      const operation = "food.merchant-menu.create";
      const replay = await this.claim(tx, actor, operation, input.idempotencyKey, foodRequestHash({ tenantId, locationId, input }));
      if (replay) return replay;
      if (menuVersionId !== input.expectedMenuVersionId) throw new DomainError("FOOD_MERCHANT_MENU_CONFLICT", "菜單已換版，請重新載入後再新增", 409);
      const counts = await tx.query<{ count: number; max_sort: number }>(
        `SELECT count(*)::int AS count,COALESCE(max(sort_order),-1)::int AS max_sort
         FROM food_menu_items WHERE tenant_id=$1 AND menu_version_id=$2`,
        [tenantId, menuVersionId],
      );
      const count = counts.rows[0];
      if (!count || count.count >= MAX_ITEMS) throw new DomainError("FOOD_MERCHANT_MENU_TOO_LARGE", "菜單最多可編輯 500 項", 409);
      if (count.max_sort >= PG_INTEGER_MAX) throw new DomainError("FOOD_MERCHANT_MENU_DATA_INVALID", "菜單排序已超出範圍", 409);
      const itemId = `food-item_${randomUUID()}`;
      const stockId = `food-stock_${randomUUID()}`;
      await tx.query(
        `INSERT INTO food_stock_items (tenant_id,id,location_id,sku,name,on_hand,reserved,version)
         VALUES ($1,$2,$3,$4,$5,$6,0,1)`,
        [tenantId, stockId, locationId, `MENU-${randomUUID()}`, input.name, input.remainingStock],
      );
      await tx.query(
        `INSERT INTO food_menu_items
         (tenant_id,id,menu_version_id,stock_item_id,name,description,price_minor,currency,allergens,available,sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'TWD',$8,$9,$10)`,
        [tenantId, itemId, menuVersionId, stockId, input.name, input.description, input.priceMinor, input.allergens, input.available, count.max_sort + 1],
      );
      const item = projection(await this.lockItem(tx, tenantId, locationId, menuVersionId, itemId));
      const receipt = { tenantId, locationId, menuVersionId, idempotencyKey: input.idempotencyKey, item };
      await this.record(tx, actor, operation, input.idempotencyKey, receipt, stockId, input.remainingStock, null);
      return receipt;
    });
  }

  async update(platformActor: PlatformActor, tenantId: string, locationId: string, itemId: string, raw: unknown): Promise<MerchantMenuReceipt> {
    parseInput(itemScopeSchema, { tenantId, locationId, itemId });
    const input = parseInput(updateSchema, raw);
    return this.db.transaction(async (tx) => {
      const actor = await this.authorize(tx, platformActor, tenantId, locationId);
      const menuVersionId = await this.latestMenu(tx, tenantId, locationId, true);
      const operation = "food.merchant-menu.update";
      const replay = await this.claim(tx, actor, operation, input.idempotencyKey, foodRequestHash({ tenantId, locationId, itemId, input }));
      if (replay) return replay;
      const before = await this.lockItem(tx, tenantId, locationId, menuVersionId, itemId);
      const previous = projection(before);
      if (previous.revision !== input.expectedRevision) throw new DomainError("FOOD_MERCHANT_MENU_CONFLICT", "品項或預留庫存已變更，請重新載入後再儲存", 409);
      const onHand = before.reserved + input.remainingStock;
      if (onHand > PG_INTEGER_MAX || before.stock_version >= PG_INTEGER_MAX) {
        throw new DomainError("FOOD_MERCHANT_MENU_DATA_INVALID", "庫存數值已超出範圍", 409);
      }
      await tx.query(
        `UPDATE food_menu_items SET name=$4,description=$5,price_minor=$6,allergens=$7,available=$8
         WHERE tenant_id=$1 AND id=$2 AND menu_version_id=$3`,
        [tenantId, itemId, menuVersionId, input.name, input.description, input.priceMinor, input.allergens, input.available],
      );
      // Never assign reserved from client input, and never set on_hand to the
      // editable remaining number. Existing quotes/orders retain their units.
      await tx.query(
        `UPDATE food_stock_items SET name=$4,on_hand=reserved+$5,version=version+1,updated_at=now()
         WHERE tenant_id=$1 AND id=$2 AND location_id=$3`,
        [tenantId, before.stock_item_id, locationId, input.name, input.remainingStock],
      );
      const item = projection(await this.lockItem(tx, tenantId, locationId, menuVersionId, itemId));
      const receipt = { tenantId, locationId, menuVersionId, idempotencyKey: input.idempotencyKey, item };
      await this.record(tx, actor, operation, input.idempotencyKey, receipt, before.stock_item_id, onHand - before.on_hand, previous);
      return receipt;
    });
  }

  private async lockItem(tx: SqlExecutor, tenantId: string, locationId: string, menuVersionId: string, itemId: string): Promise<ItemRow> {
    const result = await tx.query<ItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM food_menu_items item
       JOIN food_stock_items stock ON stock.tenant_id=item.tenant_id AND stock.id=item.stock_item_id
       WHERE item.tenant_id=$1 AND item.menu_version_id=$2 AND item.id=$3 AND stock.location_id=$4
       FOR UPDATE OF item,stock`,
      [tenantId, menuVersionId, itemId, locationId],
    );
    if (!result.rows[0]) throw new DomainError("FOOD_MENU_ITEM_NOT_FOUND", "找不到目前菜單中的品項", 404);
    return result.rows[0];
  }

  private async claim(tx: SqlExecutor, actor: AuthActor, operation: string, key: string, requestHash: string): Promise<MerchantMenuReceipt | null> {
    const inserted = await tx.query<{ key: string }>(
      `INSERT INTO idempotency_records (tenant_id,actor_id,operation,key,request_hash,state)
       VALUES ($1,$2,$3,$4,$5,'started')
       ON CONFLICT (tenant_id,actor_id,operation,key) DO NOTHING RETURNING key`,
      [actor.tenantId, actor.personId, operation, key, requestHash],
    );
    if (inserted.rows[0]) return null;
    const existing = await tx.query<{ request_hash: string; state: string; response: MerchantMenuReceipt | null }>(
      `SELECT request_hash,state,response FROM idempotency_records
       WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 FOR UPDATE`,
      [actor.tenantId, actor.personId, operation, key],
    );
    const record = existing.rows[0];
    if (record && record.request_hash !== requestHash) throw new DomainError("IDEMPOTENCY_CONFLICT", "操作識別碼已用於不同請求", 409);
    if (!record || record.state !== "completed" || !record.response) throw new DomainError("IDEMPOTENCY_IN_PROGRESS", "相同操作正在處理中，請稍後重試", 409);
    return record.response;
  }

  private async record(
    tx: SqlExecutor, actor: AuthActor, operation: string, key: string,
    receipt: MerchantMenuReceipt, stockId: string, delta: number, previous: MerchantMenuItem | null,
  ): Promise<void> {
    await tx.query(
      `INSERT INTO food_inventory_ledger
       (tenant_id,id,stock_item_id,actor_id,kind,on_hand_delta,reserved_delta,reason)
       VALUES ($1,$2,$3,$4,'adjust',$5,0,$6)`,
      [actor.tenantId, randomUUID(), stockId, actor.personId, delta, operation],
    );
    const fields = (item: MerchantMenuItem | null): MerchantMenuFields | null => item && ({
      name: item.name, description: item.description, priceMinor: item.priceMinor,
      allergens: item.allergens, available: item.available, remainingStock: item.remainingStock,
    });
    await tx.query(
      `INSERT INTO audit_events
       (tenant_id,id,actor_id,action,aggregate_type,aggregate_id,outcome,trace_id,payload)
       VALUES ($1,$2,$3,$4,'food-menu-item',$5,'success',
       COALESCE(NULLIF(split_part(current_setting('campus.traceparent',true),'-',2),''),$6),$7)`,
      [actor.tenantId, randomUUID(), actor.personId, operation, receipt.item.id, randomUUID(), JSON.stringify({
        locationId: receipt.locationId, menuVersionId: receipt.menuVersionId, stockItemId: stockId,
        idempotencyKey: key, before: fields(previous), after: fields(receipt.item),
        reservedStock: receipt.item.reservedStock, previousRevision: previous?.revision ?? null, revision: receipt.item.revision,
      })],
    );
    const completed = await tx.query<{ key: string }>(
      `UPDATE idempotency_records SET state='completed',response=$5,completed_at=now()
       WHERE tenant_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 AND state='started' RETURNING key`,
      [actor.tenantId, actor.personId, operation, key, JSON.stringify(receipt)],
    );
    if (!completed.rows[0]) throw new DomainError("IDEMPOTENCY_COMPLETION_FAILED", "無法完成操作識別紀錄", 409);
  }
}
