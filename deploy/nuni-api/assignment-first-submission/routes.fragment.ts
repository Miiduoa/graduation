  app.get("/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first", publicAuthRateLimit, async (request, reply) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({
      workspaceId: z.string().regex(/^cw_[0-9a-f-]{36}$/u),
      assignmentId: z.string().regex(/^cwa_[0-9a-f-]{36}$/u),
    }).parse(request.params);
    if (Object.keys(request.query as object).length) throw new DomainError("INVALID_INPUT", "不接受查詢參數。", 422);
    const result = await classWorkspaces.listAssignments(actor, params.workspaceId);
    if (!result.assignments.some((item) => item.id === params.assignmentId))
      throw new DomainError("CLASS_WORKSPACE_ASSIGNMENT_NOT_FOUND", "找不到這份作業。", 404);
    return reply.header("Cache-Control", "no-store").send({ version: 1, atomicIfUnsubmitted: true, ...params });
  });

  app.post("/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first", publicAuthRateLimit, async (request, reply) => {
    const actor = await platformAccounts.resolveSession(request.headers.authorization);
    const params = z.object({
      workspaceId: z.string().regex(/^cw_[0-9a-f-]{36}$/u),
      assignmentId: z.string().regex(/^cwa_[0-9a-f-]{36}$/u),
    }).parse(request.params);
    if (Object.keys(request.query as object).length) throw new DomainError("INVALID_INPUT", "不接受查詢參數。", 422);
    const body = z.object({ body: z.string().trim().min(1).max(8000),
      idempotencyKey: z.string().trim().min(8).max(100) }).strict().parse(request.body);
    return reply.header("Cache-Control", "no-store").send(
      await classWorkspaces.submitAssignment(actor, params.workspaceId, params.assignmentId, body, true));
  });
