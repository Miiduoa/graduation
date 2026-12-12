import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { MerchantMenuService } from "../service";
import { registerMerchantMenuRoutes } from "../routes";
import { FoodMerchantWorkspaceService } from "./fixtures/food-merchant-workspace-service";
import { parseMerchantMenu, parseMerchantMenuReceipt } from "../../../../packages/shared/src/nuniMerchantMenu";

const tenantId = "campus-demo";
const locationId = "food-location-main";
const menuId = "food-menu-main-v1";
const itemId = "food-item-chicken";
const actor = { platformAccountId: "pa_11111111-1111-4111-8111-111111111111", credentialId: "pac_test", expiresAt: Date.now() + 3600_000 };
const fields = { name: "雞肉飯", description: "每日製作", priceMinor: 85, allergens: ["黃豆"], available: true, remainingStock: 7 };
let pg: PGlite;
let service: MerchantMenuService;
let workspace: FoodMerchantWorkspaceService;
let db: any;
let failOn: string | null = null;
const statements: string[] = [];
const query = (executor: any) => async (sql: string, values: unknown[] = []) => {
  statements.push(sql);
  if (failOn && sql.includes(failOn)) throw new Error("injected persistence failure");
  return executor.query(sql, values);
};
const createInput = (changes = {}) => ({ ...fields, idempotencyKey: randomUUID(), expectedMenuVersionId: menuId, ...changes });
const updateInput = (revision: string, changes = {}) => ({ ...fields, idempotencyKey: randomUUID(), expectedRevision: revision, ...changes });
const errorCode = (code: string) => (error: any) => error.code === code;
const row = async (sql: string, values: unknown[] = []) => (await pg.query<any>(sql, values)).rows[0];
const current = async () => (await service.get(actor, tenantId, locationId)).items.find((item) => item.id === itemId)!;
const counts = async () => row(`SELECT
  (SELECT count(*)::int FROM food_menu_items) AS items,
  (SELECT count(*)::int FROM food_stock_items) AS stocks,
  (SELECT count(*)::int FROM food_inventory_ledger) AS ledger,
  (SELECT count(*)::int FROM audit_events) AS audit,
  (SELECT count(*)::int FROM idempotency_records) AS keys`);

before(async () => {
  pg = new PGlite();
  await pg.waitReady;
  db = {
    kind: "embedded", query: query(pg), exec: (sql: string) => pg.exec(sql),
    transaction: (work: any) => pg.transaction((tx) => work({ query: query(tx), exec: (sql: string) => tx.exec(sql) })),
  };
  // Run the real pinned approved-manager resolver. Only display projection
  // helpers (which the resolver never calls) are replaced by throwing stubs.
  workspace = new FoodMerchantWorkspaceService(db, { onlinePaymentAvailable: false });
  service = new MerchantMenuService(db, workspace);
});
after(async () => { await pg?.close(); });
beforeEach(async () => {
  failOn = null; statements.length = 0;
  await pg.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await pg.exec(await readFile(new URL("./fixtures/schema.sql", import.meta.url), "utf8"));
  await pg.exec(`
    INSERT INTO tenants(id,display_name,state,directory_source) VALUES ('campus-demo','測試學校','open','manual');
    INSERT INTO people(tenant_id,id,student_number,display_name,program,curriculum_version,study_year,campus,credential_status)
      VALUES ('campus-demo','manager','manager','店家管理者','external','external',1,'main','active');
    INSERT INTO platform_accounts(id,display_name) VALUES ('${actor.platformAccountId}','店家');
    INSERT INTO platform_tenant_personas(platform_account_id,tenant_id,person_id)
      VALUES ('${actor.platformAccountId}','campus-demo','manager');
    INSERT INTO food_merchants(tenant_id,id,name,status) VALUES ('campus-demo','merchant','商家','active');
    INSERT INTO food_locations(tenant_id,id,merchant_id,campus,name,status,public_access)
      VALUES ('campus-demo','food-location-main','merchant','main','門市','open',true);
    INSERT INTO food_staff_assignments(tenant_id,staff_id,location_id,role)
      VALUES ('campus-demo','manager','food-location-main','manager');
    INSERT INTO food_merchant_applications(
      tenant_id,id,platform_account_id,idempotency_key,business_kind,legal_name,brand_name,
      contact_name,contact_email,contact_phone,location_name,operating_address,campus_label,
      service_modes,state,merchant_id,location_id)
      VALUES ('campus-demo','application','${actor.platformAccountId}','application-key-1','campus-stall','商家','商家',
      '管理者','merchant@example.test','00000000','門市','測試路 1 號','main',ARRAY['pickup'],'approved','merchant','food-location-main');
    INSERT INTO food_merchant_location_readiness(
      tenant_id,location_id,application_id,service_modes,manager_confirmed_at,terms_version,activated_at)
      VALUES ('campus-demo','food-location-main','application',ARRAY['pickup'],now(),'merchant-terms-v1',now());
    INSERT INTO food_menu_versions(tenant_id,id,location_id,version,state,published_at)
      VALUES ('campus-demo','food-menu-main-v1','food-location-main',1,'published',now());
    INSERT INTO food_stock_items(tenant_id,id,location_id,sku,name,on_hand,reserved,version)
      VALUES ('campus-demo','stock-chicken','food-location-main','CHICKEN','雞肉飯',10,3,1);
    INSERT INTO food_menu_items(tenant_id,id,menu_version_id,stock_item_id,name,description,price_minor,currency,allergens)
      VALUES ('campus-demo','food-item-chicken','food-menu-main-v1','stock-chicken','雞肉飯','每日製作',85,'TWD',ARRAY['黃豆']);
  `);
});

test("reads the real seeded non-UUID ID, whole TWD price and meal stock; consumer parser accepts it", async () => {
  const result = await service.get(actor, tenantId, locationId);
  assert.deepEqual(parseMerchantMenu(result, { tenantId, locationId }), result);
  assert.equal(result.menuVersionId, menuId);
  assert.equal(result.items[0].priceMinor, 85);
  assert.equal(result.items[0].remainingStock, 7);
  assert.equal(result.items[0].reservedStock, 3);
  assert.match(result.items[0].revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
});

test("create writes distinct item/stock IDs, full receipt, one audit/ledger and exact idempotent replay", async () => {
  const input = createInput({ remainingStock: 0, available: false, allergens: [] });
  const receipt = await service.create(actor, tenantId, locationId, input);
  assert.match(receipt.item.id, /^food-item_[a-f0-9-]{36}$/);
  assert.equal(receipt.item.reservedStock, 0);
  assert.deepEqual(parseMerchantMenuReceipt(receipt, { tenantId, locationId }, input), receipt);
  assert.deepEqual(await service.create(actor, tenantId, locationId, input), receipt);
  assert.deepEqual(await counts(), { items: 2, stocks: 2, ledger: 1, audit: 1, keys: 1 });
  await assert.rejects(service.create(actor, tenantId, locationId, { ...input, priceMinor: 100 }), errorCode("IDEMPOTENCY_CONFLICT"));
  const second = await service.create(actor, tenantId, locationId, createInput());
  assert.notEqual(receipt.item.id, second.item.id);
});

test("update retains all reserved units, increments stock revision and saves every editable field", async () => {
  const initial = await current();
  const input = updateInput(initial.revision, { name: "雞腿飯", description: "新配方", priceMinor: 99, allergens: ["蛋", "芝麻"], remainingStock: 0, available: false });
  const receipt = await service.update(actor, tenantId, locationId, itemId, input);
  assert.deepEqual(parseMerchantMenuReceipt(receipt, { tenantId, locationId }, input, itemId), receipt);
  const stock = await row("SELECT on_hand,reserved,version FROM food_stock_items WHERE id='stock-chicken'");
  assert.deepEqual(stock, { on_hand: 3, reserved: 3, version: 2 });
  assert.notEqual(receipt.item.revision, initial.revision);
  assert.deepEqual(await row("SELECT on_hand_delta,reserved_delta,kind FROM food_inventory_ledger"), { on_hand_delta: -7, reserved_delta: 0, kind: "adjust" });
  assert.deepEqual(await service.update(actor, tenantId, locationId, itemId, input), receipt);
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 1, audit: 1, keys: 1 });
});

test("reservation changes, reserve/release cycles and other item edits cause conflicts without writes", async () => {
  const initial = await current();
  await pg.exec("UPDATE food_stock_items SET reserved=4,version=version+1 WHERE id='stock-chicken'");
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision)), errorCode("FOOD_MERCHANT_MENU_CONFLICT"));
  await pg.exec("UPDATE food_stock_items SET reserved=3,version=version+1 WHERE id='stock-chicken'");
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision)), errorCode("FOOD_MERCHANT_MENU_CONFLICT"));
  const next = await current();
  await pg.exec("UPDATE food_menu_items SET price_minor=90 WHERE id='food-item-chicken'");
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(next.revision)), errorCode("FOOD_MERCHANT_MENU_CONFLICT"));
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
});

test("same stale revision used by two edits lets only the first persist", async () => {
  const initial = await current();
  const first = await service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision, { name: "甲" }));
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision, { name: "乙" })), errorCode("FOOD_MERCHANT_MENU_CONFLICT"));
  assert.equal((await current()).name, first.item.name);
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 1, audit: 1, keys: 1 });
});

test("new published menu rejects stale create and old item update; successful replay keeps its original receipt", async () => {
  const input = createInput();
  const receipt = await service.create(actor, tenantId, locationId, input);
  const initial = await current();
  await pg.exec(`UPDATE food_menu_versions SET state='retired';
    INSERT INTO food_menu_versions(tenant_id,id,location_id,version,state,published_at)
      VALUES ('campus-demo','food-menu-v2','food-location-main',2,'published',now());`);
  await assert.rejects(service.create(actor, tenantId, locationId, createInput()), errorCode("FOOD_MERCHANT_MENU_CONFLICT"));
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision)), errorCode("FOOD_MENU_ITEM_NOT_FOUND"));
  assert.deepEqual(await service.create(actor, tenantId, locationId, input), receipt);
});

test("real owner resolver rejects unrelated account, tenant, location and kitchen-only assignment", async () => {
  await assert.rejects(service.get({ ...actor, platformAccountId: "pa_22222222-2222-4222-8222-222222222222" }, tenantId, locationId), errorCode("PLATFORM_ACCOUNT_NOT_FOUND"));
  await assert.rejects(service.get(actor, "other-campus", locationId), errorCode("FOOD_MERCHANT_WORKSPACE_NOT_FOUND"));
  await assert.rejects(service.get(actor, tenantId, "other-location"), errorCode("FOOD_MERCHANT_WORKSPACE_NOT_FOUND"));
  await pg.exec("UPDATE food_staff_assignments SET role='kitchen'");
  await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_MERCHANT_WORKSPACE_NOT_FOUND"));
});

test("suspended/expired/revoked merchant authorization is rechecked before replay", async () => {
  const input = createInput();
  await service.create(actor, tenantId, locationId, input);
  const mutations = [
    ["UPDATE platform_accounts SET state='suspended'", "UPDATE platform_accounts SET state='active'", "PLATFORM_ACCOUNT_NOT_FOUND"],
    ["UPDATE people SET credential_status='suspended'", "UPDATE people SET credential_status='active'", "FOOD_MERCHANT_WORKSPACE_NOT_FOUND"],
    ["UPDATE food_staff_assignments SET valid_until=now()-interval '1 minute'", "UPDATE food_staff_assignments SET valid_until=NULL", "FOOD_MERCHANT_WORKSPACE_NOT_FOUND"],
    ["UPDATE food_merchant_applications SET state='rejected',merchant_id=NULL,location_id=NULL", "UPDATE food_merchant_applications SET state='approved',merchant_id='merchant',location_id='food-location-main'", "FOOD_MERCHANT_WORKSPACE_NOT_FOUND"],
  ];
  for (const [revoke, restore, code] of mutations) {
    await pg.exec(revoke);
    await assert.rejects(service.create(actor, tenantId, locationId, input), errorCode(code));
    await pg.exec(restore);
  }
  assert.deepEqual(await counts(), { items: 2, stocks: 2, ledger: 1, audit: 1, keys: 1 });
});

test("operational predicate allows paused orders, blocks suspension, inconsistent flags and unactivated locations", async () => {
  await pg.exec("UPDATE food_locations SET status='closed',public_access=false");
  await service.get(actor, tenantId, locationId);
  await service.create(actor, tenantId, locationId, createInput());
  for (const sql of [
    "UPDATE food_locations SET status='suspended',public_access=false",
    "UPDATE food_locations SET status='open',public_access=false",
    "UPDATE food_locations SET status='closed',public_access=true",
    "UPDATE food_locations SET status='open',public_access=true; UPDATE food_merchants SET status='suspended'",
    "UPDATE food_merchants SET status='active'; UPDATE food_merchant_location_readiness SET activated_at=NULL",
  ]) {
    await pg.exec(sql);
    await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_MERCHANT_LOCATION_NOT_OPERATIONAL"));
    await assert.rejects(service.create(actor, tenantId, locationId, createInput()), errorCode("FOOD_MERCHANT_LOCATION_NOT_OPERATIONAL"));
  }
});

test("strict contract rejects invalid fields, duplicate allergens, path injection and prefixed idempotency keys", async () => {
  for (const change of [
    { name: " " }, { description: "x".repeat(1001) }, { priceMinor: 0 }, { priceMinor: 1.2 }, { priceMinor: 10_000_001 },
    { remainingStock: -1 }, { remainingStock: 1.5 }, { remainingStock: 100_001 },
    { allergens: ["蛋", " 蛋 "] }, { allergens: [""] }, { available: "true" },
    { idempotencyKey: `food-${randomUUID()}` }, { expectedMenuVersionId: "../menu" }, { unknown: true },
  ]) await assert.rejects(service.create(actor, tenantId, locationId, createInput(change)), errorCode("INVALID_INPUT"));
  for (const badId of ["../food-item-chicken", "food/item", "%2fitem", "x?next=y", "x#fragment"]) {
    await assert.rejects(service.update(actor, tenantId, locationId, badId, updateInput("a".repeat(64))), errorCode("INVALID_INPUT"));
  }
  await assert.rejects(service.get(actor, tenantId, "../location"), errorCode("INVALID_INPUT"));
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
});

test("500-item limit is explicit on both read and create, with no truncation or partial new stock", async () => {
  await pg.exec(`INSERT INTO food_menu_items(tenant_id,id,menu_version_id,stock_item_id,name,price_minor,currency)
    SELECT 'campus-demo','extra-'||n,'food-menu-main-v1','stock-chicken','品項'||n,85,'TWD' FROM generate_series(1,499) n;`);
  assert.equal((await service.get(actor, tenantId, locationId)).items.length, 500);
  await assert.rejects(service.create(actor, tenantId, locationId, createInput()), errorCode("FOOD_MERCHANT_MENU_TOO_LARGE"));
  assert.deepEqual(await counts(), { items: 500, stocks: 1, ledger: 0, audit: 0, keys: 0 });
  await pg.exec(`INSERT INTO food_menu_items(tenant_id,id,menu_version_id,stock_item_id,name,price_minor,currency)
    VALUES('campus-demo','extra-500','food-menu-main-v1','stock-chicken','超額',85,'TWD')`);
  await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_MERCHANT_MENU_TOO_LARGE"));
});

test("incompatible historical data is reported explicitly; raw stock is never capped", async () => {
  await pg.exec("UPDATE food_stock_items SET on_hand=100004");
  await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_MERCHANT_MENU_DATA_INVALID"));
  await pg.exec("UPDATE food_stock_items SET on_hand=10; UPDATE food_menu_items SET currency='USD'");
  await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_MERCHANT_MENU_DATA_INVALID"));
  await pg.exec("UPDATE food_menu_items SET currency='TWD'; UPDATE food_locations SET currency='USD'");
  await assert.rejects(service.get(actor, tenantId, locationId), errorCode("FOOD_CURRENCY_UNSUPPORTED"));
});

test("audit failure rolls item, stock, ledger and key back; same key can then be retried", async () => {
  const initial = await current();
  const input = updateInput(initial.revision, { name: "未完成", remainingStock: 22 });
  failOn = "INSERT INTO audit_events";
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, input), /injected persistence failure/);
  failOn = null;
  assert.deepEqual(await current(), initial);
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
  const receipt = await service.update(actor, tenantId, locationId, itemId, input);
  assert.equal(receipt.item.remainingStock, 22);
});

test("create rollback and idempotency completion failure leave no orphan stock or changed item", async () => {
  failOn = "INSERT INTO audit_events";
  await assert.rejects(service.create(actor, tenantId, locationId, createInput()), /injected persistence failure/);
  failOn = null;
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
  const initial = await current();
  failOn = "UPDATE idempotency_records SET state='completed'";
  await assert.rejects(service.update(actor, tenantId, locationId, itemId, updateInput(initial.revision)), /injected persistence failure/);
  failOn = null;
  assert.deepEqual(await current(), initial);
  assert.deepEqual(await counts(), { items: 1, stocks: 1, ledger: 0, audit: 0, keys: 0 });
});

test("ledger uses upstream append-only trigger", async () => {
  await service.create(actor, tenantId, locationId, createInput());
  await assert.rejects(pg.exec("DELETE FROM food_inventory_ledger"), /append-only/);
});

test("route adapter authenticates, scopes all methods, preserves write rate limits and private cache headers", async () => {
  const registered: any[] = [];
  const app: any = Object.fromEntries(["get", "post", "put"].map((method) => [method, (path: string, ...args: any[]) => registered.push({ method, path, options: args.length === 2 ? args[0] : undefined, handle: args.at(-1) })]));
  const rate = { config: { rateLimit: { max: 20 } } };
  const sessions: unknown[] = [];
  const accounts: any = { resolveSession: async (authorization: unknown) => { sessions.push(authorization); if (authorization !== "Bearer session") throw new Error("session required"); return actor; } };
  registerMerchantMenuRoutes(app, db, accounts, workspace, rate);
  assert.deepEqual(registered.map(({ method }) => method), ["get", "post", "put"]);
  for (const route of registered.slice(1)) assert.equal(route.options, rate);
  const reply: any = { code: 200, headers: {}, header(key: string, value: string) { this.headers[key] = value; return this; }, status(code: number) { this.code = code; return this; }, send(value: unknown) { return value; } };
  const params = { tenantId, locationId };
  await assert.rejects(registered[0].handle({ headers: {}, params }, reply), /session required/);
  const read = await registered[0].handle({ headers: { authorization: "Bearer session" }, params }, reply);
  assert.equal(read.items[0].id, itemId);
  const input = createInput();
  const receipt = await registered[1].handle({ headers: { authorization: "Bearer session" }, params, body: input }, reply);
  assert.equal(reply.code, 201);
  assert.equal(reply.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(parseMerchantMenuReceipt(receipt, params, input), receipt);
  const changed = updateInput(receipt.item.revision, { name: "修改品項" });
  const updated = await registered[2].handle({ headers: { authorization: "Bearer session" }, params: { ...params, itemId: receipt.item.id }, body: changed }, reply);
  assert.equal(updated.item.name, "修改品項");
  assert.equal(sessions.length, 4);
});
