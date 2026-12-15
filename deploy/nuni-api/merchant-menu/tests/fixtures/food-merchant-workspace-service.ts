import { randomUUID } from "node:crypto";
import {
  foodMerchantSourceLine,
  humanizeFoodMerchantMode,
  resolveFoodMerchantMode,
} from "@campus/contracts";
import type { PlatformActor } from "../accounts/platform-account-service";
import type { AuthActor } from "../auth";
import type { CampusDatabase, SqlExecutor } from "../database";
import { DomainError } from "../domain-error";

/**
 * 「現在可以營運」和「曾經啟用過」是兩件事。`readiness.activated_at` 是一筆
 * 不會回頭的紀錄：場域管理者把門市停權之後它還留著。只看它（加上店家是啟用中）
 * 等於讓被停權的門市繼續在店家專用路徑上收單、處理訂單。
 *
 * 現在式看的是門市自己的狀態，而且兩個欄位要互相說得通：
 * - 營業中＝`open` 且對外公開；
 * - 暫停接單＝`closed` 且不對外公開——暫停接單的店家仍然要能把已接的單做完，
 *   也要能自己按回恢復接單，所以這仍算營運中；
 * - 停權（`suspended`）擋下；狀態和公開與否自相矛盾的門市也擋下，
 *   因為那代表有流程只改了一半，這時候讓誰繼續處理訂單都是猜的。
 *
 * 這個述詞由 `requireOperationalLocation` 和 `FoodService` 的店家專用守門共用同一份，
 * 兩邊必然一致；別把它抄成兩份字串，那正是這個漏洞會回來的方式。
 * 使用它的查詢必須把三張表分別命名為 readiness、location、merchant。
 */
export const operationalMerchantLocationPredicate = `readiness.activated_at IS NOT NULL
            AND merchant.status='active'
            AND (
              (location.status='open' AND location.public_access=true)
              OR (location.status='closed' AND location.public_access=false)
            )`;

export type MerchantPaymentMode = "counter-only" | "online-and-counter";
export type MerchantPaymentCapabilityState = "not-requested" | "pending" | "active" | "restricted";

export interface MerchantWorkspaceSettingsInput {
  serviceModes: Array<"pickup" | "dine-in" | "delivery">;
  paymentMode: MerchantPaymentMode;
  termsVersion: string;
  expectedVersion: number;
}

export interface MerchantInitialMenuInput {
  items: Array<{
    name: string;
    description: string;
    priceMinor: number;
    initialStock: number;
    allergens: string[];
  }>;
}

interface WorkspaceRow {
  tenant_id: string;
  tenant_name: string;
  application_id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_status: string;
  location_id: string;
  location_name: string;
  location_status: string;
  public_access: boolean;
  campus_id: string | null;
  campus_name: string;
  service_modes: string[];
  payment_mode: MerchantPaymentMode;
  payment_capability_state: MerchantPaymentCapabilityState;
  manager_confirmed_at: string | Date | null;
  terms_version: string | null;
  activated_at: string | Date | null;
  readiness_version: number;
  published_menu_items: number;
  merchant_mode: string | null;
  source_label: string;
  source_updated_at: string | Date | null;
}

export class FoodMerchantWorkspaceService {
  private readonly onlinePaymentAvailable: boolean;

  constructor(
    private readonly db: CampusDatabase,
    options: { onlinePaymentAvailable?: boolean } = {},
  ) {
    this.onlinePaymentAvailable = options.onlinePaymentAvailable === true;
  }

  async listOwn(actor: PlatformActor) {
    await this.requirePlatformAccount(this.db, actor.platformAccountId);
    const rows = await this.db.query<WorkspaceRow>(`${workspaceSelect()}
      WHERE application.platform_account_id=$1 AND application.state='approved'
      ORDER BY application.decided_at DESC, application.id DESC`, [actor.platformAccountId]);
    return rows.rows.map((row) => workspaceProjection(row, this.onlinePaymentAvailable));
  }

  async getOwn(actor: PlatformActor, tenantId: string, locationId: string) {
    await this.resolveMerchantActor(this.db, actor, tenantId, locationId, false);
    const row = await this.getWorkspaceRow(this.db, actor.platformAccountId, tenantId, locationId, false);
    if (!row) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到這個店家工作區。", 404);
    return workspaceProjection(row, this.onlinePaymentAvailable);
  }

  async updateSettings(
    actor: PlatformActor,
    tenantId: string,
    locationId: string,
    input: MerchantWorkspaceSettingsInput,
  ) {
    return this.db.transaction(async (tx) => {
      await this.resolveMerchantActor(tx, actor, tenantId, locationId, true);
      const current = await this.getWorkspaceRow(tx, actor.platformAccountId, tenantId, locationId, true);
      if (!current) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到這個店家工作區。", 404);
      if (current.readiness_version !== input.expectedVersion) {
        throw new DomainError("FOOD_MERCHANT_WORKSPACE_CHANGED", "店家設定已更新，請重新載入後再試。", 409);
      }
      if (current.activated_at) {
        const canDowngradeLegacyPayment = !this.onlinePaymentAvailable
          && current.payment_mode === "online-and-counter"
          && input.paymentMode === "counter-only"
          && sameStringSet(current.service_modes, input.serviceModes)
          && current.terms_version === input.termsVersion;
        if (!canDowngradeLegacyPayment) {
          throw new DomainError("FOOD_MERCHANT_ALREADY_ACTIVE", "店家已啟用；營運中的其他設定請由店家後台調整。", 409);
        }
        await tx.query(
          `UPDATE food_merchant_location_readiness
              SET payment_mode='counter-only',version=version+1,updated_at=now()
            WHERE tenant_id=$1 AND location_id=$2 AND version=$3`,
          [tenantId, locationId, input.expectedVersion],
        );
        return workspaceProjection((await this.getWorkspaceRow(
          tx, actor.platformAccountId, tenantId, locationId, false,
        ))!, this.onlinePaymentAvailable);
      }
      if (input.paymentMode === "online-and-counter" && !this.onlinePaymentAvailable) {
        throw new DomainError(
          "FOOD_MERCHANT_ONLINE_PAYMENT_UNAVAILABLE",
          "目前只開放現場櫃檯付款，請改選櫃檯付款後再儲存。",
          422,
        );
      }
      await tx.query(
        `UPDATE food_merchant_location_readiness
            SET service_modes=$3,payment_mode=$4,manager_confirmed_at=now(),terms_version=$5,
                version=version+1,updated_at=now()
          WHERE tenant_id=$1 AND location_id=$2`,
        [tenantId, locationId, input.serviceModes, input.paymentMode, input.termsVersion],
      );
      return workspaceProjection((await this.getWorkspaceRow(
        tx, actor.platformAccountId, tenantId, locationId, false,
      ))!, this.onlinePaymentAvailable);
    });
  }

  async createInitialMenu(
    actor: PlatformActor,
    tenantId: string,
    locationId: string,
    input: MerchantInitialMenuInput,
  ) {
    return this.db.transaction(async (tx) => {
      await this.resolveMerchantActor(tx, actor, tenantId, locationId, true);
      const current = await this.getWorkspaceRow(tx, actor.platformAccountId, tenantId, locationId, true);
      if (!current) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到這個店家工作區。", 404);
      if (current.activated_at) throw new DomainError("FOOD_MERCHANT_ALREADY_ACTIVE", "店家已啟用。", 409);
      const preparing =
        current.merchant_status === "suspended" &&
        current.location_status === "suspended" &&
        current.public_access === false;
      const settingsComplete =
        Boolean(current.manager_confirmed_at) &&
        current.terms_version === "merchant-terms-v1" &&
        Array.isArray(current.service_modes) &&
        current.service_modes.length > 0;
      if (!preparing || !settingsComplete) {
        throw new DomainError(
          "FOOD_MERCHANT_MENU_NOT_READY",
          "請先完成開店準備與營運設定。",
          422,
        );
      }
      const existing = await tx.query(
        `SELECT 1 FROM food_menu_versions WHERE tenant_id=$1 AND location_id=$2 LIMIT 1 FOR UPDATE`,
        [tenantId, locationId],
      );
      if (existing.rows[0]) {
        throw new DomainError("FOOD_MERCHANT_INITIAL_MENU_EXISTS", "初始菜單已建立，請勿重複送出。", 409);
      }

      const menuVersionId = `food-menu_${randomUUID()}`;
      await tx.query(
        `INSERT INTO food_menu_versions
           (tenant_id,id,location_id,version,state,published_at)
         VALUES ($1,$2,$3,1,'published',now())`,
        [tenantId, menuVersionId, locationId],
      );
      for (const [index, item] of input.items.entries()) {
        const stockItemId = `food-stock_${randomUUID()}`;
        await tx.query(
          `INSERT INTO food_stock_items
             (tenant_id,id,location_id,sku,name,on_hand,reserved)
           VALUES ($1,$2,$3,$4,$5,$6,0)`,
          [tenantId, stockItemId, locationId, `INITIAL-${String(index + 1).padStart(3, "0")}`, item.name, item.initialStock],
        );
        await tx.query(
          `INSERT INTO food_menu_items
             (tenant_id,id,menu_version_id,stock_item_id,name,description,price_minor,currency,allergens,available,sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,'TWD',$8,true,$9)`,
          [tenantId, `food-item_${randomUUID()}`, menuVersionId, stockItemId, item.name,
            item.description, item.priceMinor, item.allergens, index],
        );
      }
      return { menuVersionId, createdItems: input.items.length };
    });
  }

  async activate(actor: PlatformActor, tenantId: string, locationId: string) {
    return this.db.transaction(async (tx) => {
      await this.resolveMerchantActor(tx, actor, tenantId, locationId, true);
      const current = await this.getWorkspaceRow(tx, actor.platformAccountId, tenantId, locationId, true);
      if (!current) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到這個店家工作區。", 404);
      if (current.activated_at) return workspaceProjection(current, this.onlinePaymentAvailable);

      const missing: string[] = [];
      if (!current.manager_confirmed_at || !current.terms_version) missing.push("營運設定與條款確認");
      if (current.published_menu_items < 1) missing.push("至少一項有庫存的上架品項");
      if (current.payment_mode === "online-and-counter") {
        if (!this.onlinePaymentAvailable) missing.push("改用現場櫃檯付款");
        else if (current.payment_capability_state !== "active") missing.push("線上收款能力審核");
      }
      if (current.location_status !== "suspended" || current.merchant_status !== "suspended") {
        throw new DomainError(
          "FOOD_MERCHANT_ACTIVATION_STATE_INVALID",
          "門市營運狀態已由其他流程變更，請由場域管理者確認後再啟用。",
          409,
        );
      }
      if (missing.length > 0) {
        throw new DomainError(
          "FOOD_MERCHANT_NOT_READY",
          `尚未完成：${missing.join("、")}。`,
          422,
        );
      }
      await tx.query(
        `UPDATE food_merchant_location_readiness
            SET activated_at=now(),version=version+1,updated_at=now()
          WHERE tenant_id=$1 AND location_id=$2 AND activated_at IS NULL`,
        [tenantId, locationId],
      );
      const location = await tx.query<{ id: string }>(
        `UPDATE food_locations SET status='open',public_access=true,merchant_mode='full'
          WHERE tenant_id=$1 AND id=$2 AND status='suspended' AND public_access=false
          RETURNING id`,
        [tenantId, locationId],
      );
      if (!location.rows[0]) {
        throw new DomainError("FOOD_MERCHANT_ACTIVATION_CHANGED", "門市狀態已更新，請重新載入後再試。", 409);
      }
      await tx.query(
        `UPDATE food_merchants merchant SET status='active'
          FROM food_locations location
         WHERE location.tenant_id=$1 AND location.id=$2
           AND merchant.tenant_id=location.tenant_id AND merchant.id=location.merchant_id`,
        [tenantId, locationId],
      );
      return workspaceProjection((await this.getWorkspaceRow(
        tx, actor.platformAccountId, tenantId, locationId, false,
      ))!, this.onlinePaymentAvailable);
    });
  }

  async setAvailability(
    actor: PlatformActor,
    tenantId: string,
    locationId: string,
    acceptingOrders: boolean,
  ) {
    return this.db.transaction(async (tx) => {
      await this.resolveMerchantActor(tx, actor, tenantId, locationId, true);
      const current = await this.getWorkspaceRow(tx, actor.platformAccountId, tenantId, locationId, true);
      /**
       * 「調整接單狀態」和「處理訂單」讀起來是兩件事，但擋住它們的前提是同一個
       * （營運啟用還沒完成），要做的下一步也是同一個（把營運檢查做完、按下啟用）。
       * 所以它們共用一個碼，而且三處的文案**逐位元組相同**——寫成兩句不同的話，
       * 這個沒有映射的碼就會在文案閘裡變成一對多，而店家其實只需要知道那一件事。
       */
      if (!current?.activated_at) {
        throw new DomainError(
          "FOOD_MERCHANT_OPERATIONS_NOT_ACTIVE",
          "請先完成營運檢查並啟用營運，才能調整接單狀態或處理訂單。",
          409,
        );
      }
      if (!["open", "closed"].includes(current.location_status)) {
        throw new DomainError(
          "FOOD_MERCHANT_AVAILABILITY_MANAGED",
          "門市目前由場域管理者停權，店家不能自行恢復。",
          409,
        );
      }
      if (acceptingOrders) {
        if (!current.manager_confirmed_at || current.published_menu_items < 1
          || (current.payment_mode === "online-and-counter" && this.onlinePaymentAvailable
            && current.payment_capability_state !== "active")) {
          throw new DomainError("FOOD_MERCHANT_NOT_READY", "營運條件已變更，請完成檢查後再恢復接單。", 422);
        }
      }
      await tx.query(
        `UPDATE food_locations SET status=$3,public_access=$4
          WHERE tenant_id=$1 AND id=$2 AND status IN ('open','closed')`,
        [tenantId, locationId, acceptingOrders ? "open" : "closed", acceptingOrders],
      );
      return workspaceProjection((await this.getWorkspaceRow(
        tx, actor.platformAccountId, tenantId, locationId, false,
      ))!, this.onlinePaymentAvailable);
    });
  }

  async resolveMerchantActor(
    executor: SqlExecutor,
    actor: PlatformActor,
    tenantId: string,
    locationId: string,
    lock: boolean,
  ): Promise<AuthActor> {
    await this.requirePlatformAccount(executor, actor.platformAccountId);
    const result = await executor.query<{ person_id: string }>(
      `SELECT persona.person_id
         FROM food_merchant_applications application
         JOIN platform_tenant_personas persona
           ON persona.platform_account_id=application.platform_account_id
          AND persona.tenant_id=application.tenant_id
         JOIN people person
           ON person.tenant_id=persona.tenant_id AND person.id=persona.person_id
         JOIN food_staff_assignments assignment
           ON assignment.tenant_id=person.tenant_id AND assignment.staff_id=person.id
          AND assignment.location_id=application.location_id AND assignment.role='manager'
        WHERE application.platform_account_id=$1 AND application.tenant_id=$2
          AND application.location_id=$3 AND application.state='approved'
          AND person.credential_status='active'
          AND (assignment.valid_until IS NULL OR assignment.valid_until>now())
        LIMIT 1${lock ? " FOR UPDATE OF person,assignment,application" : ""}`,
      [actor.platformAccountId, tenantId, locationId],
    );
    const row = result.rows[0];
    if (!row) throw new DomainError("FOOD_MERCHANT_WORKSPACE_NOT_FOUND", "找不到這個店家工作區。", 404);
    return {
      tenantId,
      personId: row.person_id,
      // This actor is an internal projection for dedicated merchant routes;
      // it intentionally cannot pass the global /v1/staff/* food-staff gate.
      roles: ["food-merchant"],
      sessionKind: "platform-account",
      credentialId: actor.credentialId,
      tokenExpiresAt: Math.floor(actor.expiresAt / 1_000),
    };
  }

  async requireOrderInLocation(tenantId: string, locationId: string, orderId: string): Promise<void> {
    const found = await this.db.query(
      `SELECT 1 FROM food_orders WHERE tenant_id=$1 AND location_id=$2 AND id=$3`,
      [tenantId, locationId, orderId],
    );
    if (!found.rows[0]) throw new DomainError("FOOD_ORDER_NOT_FOUND", "找不到這張訂單。", 404);
  }

  async requireOperationalLocation(tenantId: string, locationId: string): Promise<void> {
    const found = await this.db.query(
      `SELECT 1
         FROM food_merchant_location_readiness readiness
         JOIN food_locations location
           ON location.tenant_id=readiness.tenant_id AND location.id=readiness.location_id
         JOIN food_merchants merchant
           ON merchant.tenant_id=location.tenant_id AND merchant.id=location.merchant_id
        WHERE readiness.tenant_id=$1 AND readiness.location_id=$2
          AND ${operationalMerchantLocationPredicate}`,
      [tenantId, locationId],
    );
    if (!found.rows[0]) {
      throw new DomainError(
        "FOOD_MERCHANT_OPERATIONS_NOT_ACTIVE",
        "請先完成營運檢查並啟用營運，才能調整接單狀態或處理訂單。",
        409,
      );
    }
  }

  async requireTicketInLocation(tenantId: string, locationId: string, ticketId: string): Promise<void> {
    const found = await this.db.query(
      `SELECT 1 FROM food_kitchen_tickets ticket
        JOIN food_orders orders ON orders.tenant_id=ticket.tenant_id AND orders.id=ticket.order_id
       WHERE ticket.tenant_id=$1 AND orders.location_id=$2 AND ticket.id=$3`,
      [tenantId, locationId, ticketId],
    );
    if (!found.rows[0]) throw new DomainError("FOOD_KITCHEN_TICKET_NOT_FOUND", "找不到這張廚房單。", 404);
  }

  private async getWorkspaceRow(
    executor: SqlExecutor,
    platformAccountId: string,
    tenantId: string,
    locationId: string,
    lock: boolean,
  ): Promise<WorkspaceRow | undefined> {
    const result = await executor.query<WorkspaceRow>(`${workspaceSelect()}
      WHERE application.platform_account_id=$1 AND application.tenant_id=$2
        AND application.location_id=$3 AND application.state='approved'
      ${lock ? "FOR UPDATE OF readiness,location,merchant,application" : ""}`,
    [platformAccountId, tenantId, locationId]);
    return result.rows[0];
  }

  private async requirePlatformAccount(executor: SqlExecutor, platformAccountId: string) {
    const row = await executor.query(
      `SELECT 1 FROM platform_accounts WHERE id=$1 AND state='active'`,
      [platformAccountId],
    );
    if (!row.rows[0]) throw new DomainError("PLATFORM_SESSION_INVALID", "平台登入已失效，請重新登入。", 401);
  }
}

function workspaceSelect() {
  return `SELECT application.tenant_id,tenant.display_name AS tenant_name,
      application.id AS application_id,merchant.id AS merchant_id,merchant.name AS merchant_name,
      merchant.status AS merchant_status,location.id AS location_id,location.name AS location_name,
      location.status AS location_status,location.public_access,location.campus_id,
      location.campus AS campus_name,readiness.service_modes,readiness.payment_mode,
      readiness.payment_capability_state,readiness.manager_confirmed_at,readiness.terms_version,
      readiness.activated_at,readiness.version AS readiness_version,
      location.merchant_mode, location.source_label, location.source_updated_at::text AS source_updated_at,
      (SELECT count(*)::int
         FROM food_menu_versions menu
         JOIN food_menu_items item ON item.tenant_id=menu.tenant_id AND item.menu_version_id=menu.id
         JOIN food_stock_items stock ON stock.tenant_id=item.tenant_id AND stock.id=item.stock_item_id
        WHERE menu.tenant_id=application.tenant_id AND menu.location_id=application.location_id
          AND menu.state='published' AND item.available AND stock.on_hand>stock.reserved
      ) AS published_menu_items
    FROM food_merchant_applications application
    JOIN tenants tenant ON tenant.id=application.tenant_id
    JOIN food_locations location
      ON location.tenant_id=application.tenant_id AND location.id=application.location_id
    JOIN food_merchants merchant
      ON merchant.tenant_id=location.tenant_id AND merchant.id=location.merchant_id
    JOIN food_merchant_location_readiness readiness
      ON readiness.tenant_id=location.tenant_id AND readiness.location_id=location.id`;
}

function workspaceProjection(row: WorkspaceRow, onlinePaymentAvailable: boolean) {
  return {
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    applicationId: row.application_id,
    merchantId: row.merchant_id,
    merchantName: row.merchant_name,
    merchantStatus: row.merchant_status,
    locationId: row.location_id,
    locationName: row.location_name,
    locationStatus: row.location_status,
    publicAccess: row.public_access,
    campusId: row.campus_id,
    campusName: row.campus_name,
    serviceModes: row.service_modes,
    paymentMode: row.payment_mode,
    onlinePaymentAvailable,
    paymentCapabilityState: row.payment_capability_state,
    managerConfirmed: Boolean(row.manager_confirmed_at),
    termsVersion: row.terms_version,
    activated: Boolean(row.activated_at),
    readinessVersion: row.readiness_version,
    publishedMenuItems: row.published_menu_items,
    merchantMode: resolveFoodMerchantMode(row.merchant_mode),
    merchantModeLabel: humanizeFoodMerchantMode(resolveFoodMerchantMode(row.merchant_mode)),
    sourceLabel: row.source_label ?? "",
    sourceUpdatedAt: row.source_updated_at ? String(row.source_updated_at).slice(0, 10) : null,
    sourceLine: foodMerchantSourceLine({
      sourceLabel: row.source_label,
      sourceUpdatedAt: row.source_updated_at ? String(row.source_updated_at).slice(0, 10) : null,
    }),
    missingRequirements: [
      ...(!row.manager_confirmed_at ? ["settings"] : []),
      ...(row.published_menu_items < 1 ? ["menu"] : []),
      ...(!row.activated_at && row.payment_mode === "online-and-counter"
        && (!onlinePaymentAvailable || row.payment_capability_state !== "active") ? ["online-payment"] : []),
    ],
  };
}

function sameStringSet(left: string[], right: string[]): boolean {
  return left.length === right.length
    && left.every((value) => right.includes(value))
    && right.every((value) => left.includes(value));
}
