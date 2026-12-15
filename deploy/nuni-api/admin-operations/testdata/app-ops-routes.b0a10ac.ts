
  const opsTenantId = z.string().regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/u);
  const opsReasonBody = z.object({
    reason: z.string().trim().min(5).max(1000),
    idempotencyKey: z.string().trim().min(8).max(100),
  });

  app.get("/v1/auth/platform/ops/schools", async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const query = z.object({
      q: z.string().trim().max(80).optional().default(""),
    }).parse(request.query);
    return schoolOnboarding.listOpsSchools(actor, query.q);
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/open", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return schoolOnboarding.openTenant(actor, params.tenantId, opsReasonBody.parse(request.body));
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/suspend", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return schoolOnboarding.suspendTenant(actor, params.tenantId, opsReasonBody.parse(request.body));
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/profile", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    const body = z.object({
      displayName: z.string().trim().min(1).max(100),
      description: z.string().trim().max(400).default(""),
      idempotencyKey: z.string().trim().min(8).max(100),
    }).parse(request.body);
    return schoolOnboarding.updateSchoolProfile(actor, params.tenantId, body);
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/modules", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    const body = z.object({
      leave: z.boolean(),
      identity: z.boolean(),
      food: z.boolean(),
      idempotencyKey: z.string().trim().min(8).max(100),
    }).parse(request.body);
    return schoolOnboarding.updateSchoolModules(actor, params.tenantId, body);
  });

  app.get("/v1/auth/platform/ops/schools/:tenantId/proxy", async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return platformOps.getProxySession(actor, params.tenantId);
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/proxy/start", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return platformOps.startProxySession(actor, params.tenantId);
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/proxy/extend", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return platformOps.extendProxySession(actor, params.tenantId);
  });

  app.post("/v1/auth/platform/ops/schools/:tenantId/proxy/end", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId }).parse(request.params);
    return platformOps.endProxySession(actor, params.tenantId);
  });

  app.get("/v1/auth/platform/ops/people", async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const query = z.object({ tenantId: opsTenantId }).parse(request.query);
    return platformOps.getSchoolAdmin(actor, query.tenantId);
  });

  const opsPersonId = z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/u);
  const opsPersonTarget = {
    email: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().trim().email().max(200).optional(),
    ),
    personId: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      opsPersonId.optional(),
    ),
    idempotencyKey: z.string().trim().min(8).max(100),
  };

  app.post("/v1/auth/platform/ops/people/bind-first-teacher", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const body = z.object({
      tenantId: opsTenantId,
      role: z.enum(["school_admin", "school_staff"]).optional(),
      ...opsPersonTarget,
    }).refine((value) => Boolean(value.email || value.personId), {
      message: "請填寫對方的 Google 登入信箱，或校內人員代號。",
    }).parse(request.body);
    return platformOps.bindFirstTeacher(actor, body);
  });

  app.post("/v1/auth/platform/ops/people/bind", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const body = z.object({
      tenantId: opsTenantId,
      role: z.enum(["school_admin", "school_staff"]).optional(),
      ...opsPersonTarget,
    }).refine((value) => Boolean(value.email || value.personId), {
      message: "請填寫對方的 Google 登入信箱，或校內人員代號。",
    }).parse(request.body);
    return platformOps.bindSchoolPerson(actor, body);
  });

  app.post("/v1/auth/platform/ops/people/:tenantId/:personId/role", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId, personId: opsPersonId }).parse(request.params);
    const body = z.object({
      role: z.enum(["school_admin", "school_staff"]),
      idempotencyKey: z.string().trim().min(8).max(100),
    }).parse(request.body);
    return platformOps.changeSchoolPersonRole(actor, { ...params, ...body });
  });

  app.post("/v1/auth/platform/ops/people/:tenantId/:personId/suspend", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId, personId: opsPersonId }).parse(request.params);
    const body = z.object({ idempotencyKey: z.string().trim().min(8).max(100) }).parse(request.body);
    return platformOps.suspendSchoolPerson(actor, { ...params, ...body });
  });

  app.post("/v1/auth/platform/ops/people/:tenantId/:personId/revoke", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId, personId: opsPersonId }).parse(request.params);
    const body = z.object({ idempotencyKey: z.string().trim().min(8).max(100) }).parse(request.body);
    return platformOps.revokeSchoolPerson(actor, { ...params, ...body });
  });

  app.post("/v1/auth/platform/ops/people/:tenantId/:personId/restore", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({ tenantId: opsTenantId, personId: opsPersonId }).parse(request.params);
    const body = z.object({ idempotencyKey: z.string().trim().min(8).max(100) }).parse(request.body);
    return platformOps.restoreSchoolPerson(actor, { ...params, ...body });
  });

  app.get("/v1/auth/platform/ops/merchants", async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    return platformOps.listMerchants(actor);
  });

  app.post("/v1/auth/platform/ops/merchants/interest/:interestId/decision", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({
      interestId: z.string().regex(/^mpi_[0-9a-f-]{36}$/u),
    }).parse(request.params);
    const body = z.object({
      decision: z.enum(["approve", "reject"]),
      reason: z.string().trim().min(5).max(1000),
      idempotencyKey: z.string().trim().min(8).max(100),
    }).parse(request.body);
    return platformOps.decideMerchantInterest(actor, params.interestId, body);
  });

  app.post("/v1/auth/platform/ops/merchants/applications/:tenantId/:applicationId/decision", publicAuthRateLimit, async (request) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({
      tenantId: opsTenantId,
      applicationId: z.string().min(1).max(120),
    }).parse(request.params);
    const body = z.object({
      decision: z.enum(["approve", "reject"]),
      reason: z.string().trim().min(5).max(1000),
      expectedVersion: z.number().int().positive(),
    }).parse(request.body);
    return platformOps.decideMerchantApplication(actor, params.tenantId, params.applicationId, body);
  });
