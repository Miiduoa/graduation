import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import type { PlatformAccountService } from "../accounts/platform-account-service";
import type { CampusDatabase } from "../database";
import type { FoodMerchantWorkspaceService } from "../food/food-merchant-workspace-service";
import { parseInput, scopeSchema, itemScopeSchema } from "./contracts";
import { MerchantMenuService } from "./service";

export function registerMerchantMenuRoutes(
  app: FastifyInstance,
  db: CampusDatabase,
  platformAccounts: Pick<PlatformAccountService, "resolveSession">,
  foodMerchantWorkspace: FoodMerchantWorkspaceService,
  publicAuthRateLimit: RouteShorthandOptions,
): void {
  const menu = new MerchantMenuService(db, foodMerchantWorkspace);
  const base = "/v1/auth/platform/merchant-workspaces/:tenantId/:locationId/menu";
  app.get(base, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const { tenantId, locationId } = parseInput(scopeSchema, request.params);
    return menu.get(actor, tenantId, locationId);
  });
  app.post(`${base}/items`, publicAuthRateLimit, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const { tenantId, locationId } = parseInput(scopeSchema, request.params);
    return reply.status(201).send(await menu.create(actor, tenantId, locationId, request.body));
  });
  app.put(`${base}/items/:itemId`, publicAuthRateLimit, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const { tenantId, locationId, itemId } = parseInput(itemScopeSchema, request.params);
    return menu.update(actor, tenantId, locationId, itemId, request.body);
  });
}
