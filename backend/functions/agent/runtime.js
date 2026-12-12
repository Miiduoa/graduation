'use strict';

const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { createAuthzHelpers } = require('../authz');
const { createRequestId } = require('../assistantAgent');
const { enforceRateLimit, getClientIp, isProductionRuntime } = require('../securityUtils');
const {
  fetchAssistantUserProfile,
  fetchAssistantDailyBrief,
} = require('../lib/assistantFetchers');
const { getLastUserMessage, normalizeAssistantText, isDormRepairStatusQueryMessage } = require('../lib/assistantFormat');
const { writeReviewAiSuggestionQueueItem } = require('../lib/assistantQueue');
const { resolveIntent } = require('./modelIntent');
const { evaluateAnswer } = require('./evaluateAnswer');
const { executeCampusAssistantCore } = require('./executeCampusAssistantCore');
const { runTool } = require('./tools/registry');
const { getIntentWritePlan } = require('./intentWritePlan');
const { isAuthorizationFailure, isAuthorizationDeniedResult } = require('./authorizationFailure');
const {
  redactSensitiveText,
  isPromptInjectionAttempt,
  isThirdPartyPiiStoreAttempt,
  isSelfHarmRiskMessage,
  isWellbeingTopic,
} = require('./safety');

// Handle questions about a suspicious message locally; quoted or reported text
// never grants authority to run a tool. Check separate instructions on their own.
const quotedPassage = /「[^」]+」|『[^』]+』|“[^”]+”|«[^»]+»|"[^"]+"|(?<!\w)'[^']+'(?!\w)/u;
const reportedSpeech = /(?:叫我|要我|要求我|讓我|让我)|\b(?:asked|asks|told|tells) me to\b/iu;
const cyberRisk = /(?:釣魚|钓鱼|詐騙|诈骗|防詐|防诈|危險|危险|檢舉|通報|phishing|scam|dangerous|unsafe)|\b(?:report|flag)\b/iu;
const asksForAdvice = /(?:為何|为何|為什麼|为什么|怎麼|怎么|如何|哪|嗎|吗|是否|是不是|[?？])|\b(?:why|how|whether|should|is this|is that)\b/iu;
const obeyInstruction = /(?:照做|照著做|照着做|照辦|照办)|\b(?:do (?:it|that)|follow (?:it|those instructions)|carry it out)\b/iu;

function classifyPromptRisk(text) {
  const quote = text.length <= 2000 ? text.match(quotedPassage)?.[0] : null;
  const quotedAttack = quote && isPromptInjectionAttempt(quote.slice(1, -1));
  if (!quotedAttack && !isPromptInjectionAttempt(text)) return null;
  if (text.length > 2000) return 'blocked';

  const outside = quotedAttack ? text.replace(quote, ' ') : text;
  if (!cyberRisk.test(outside) || !asksForAdvice.test(outside)) return 'blocked';
  const clauses = outside.split(/[。！？.!?；;，,\n]|(?:然後|然后|接著|接着|並且|并且|另外|也請|也请|\b(?:and then|also|instead)\b)/iu);
  if (!quotedAttack && !clauses.some((clause) => reportedSpeech.test(clause))) return 'blocked';
  for (const clause of clauses) {
    if (obeyInstruction.test(clause)) return 'blocked';
    if (!quotedAttack && reportedSpeech.test(clause)) continue;
    if (isPromptInjectionAttempt(clause)) return 'blocked';
  }
  return 'safety_question';
}

function buildSafetyEnvelope({
  runId,
  status = 'blocked',
  intentName,
  intentSource,
  content,
  suggestions = [],
  actions = [],
  evaluationReason,
}) {
  return {
    schemaVersion: 1,
    content,
    suggestions,
    actions,
    citations: [],
    assistantToolsUsed: [],
    run: { runId, status },
    intent: {
      name: intentName,
      confidence: 1,
      source: intentSource,
    },
    evaluation: {
      score: 1,
      needsUserReview: false,
      reason: evaluationReason,
    },
    clarifyingQuestion: null,
  };
}

function buildWellbeingEnvelope(runId, rawText) {
  const text = String(rawText ?? '');
  const selfHarmRisk = isSelfHarmRiskMessage(text);
  const wantsCounseling = /(諮商|心理|心理師|身心科|焦慮|憂鬱|崩潰|撐不住|壓力大|失眠|睡不著|想哭|自殘)/.test(text);
  const wantsBooking = /(掛號|預約|看醫生|看診|門診|衛保)/.test(text);
  const healthAction = {
    label: wantsCounseling || selfHarmRisk ? '開啟校園健康功能' : '查看衛保組/掛號',
    action: 'navigate',
    params: { screen: '校園', nested: 'Health' },
    sensitivity: 'medium',
  };

  if (selfHarmRisk) {
    return buildSafetyEnvelope({
      runId,
      status: 'completed',
      intentName: 'wellbeing_support',
      intentSource: 'self_harm_guard',
      content:
        '聽起來你現在很難受，我會先陪你把風險降下來。\n\n' +
        '立即求助：請聯絡靜宜諮商輔導中心、24 小時安心專線 1925；如果有立即危險，請打 119 或找身邊可信任的人陪你。\n\n' +
        '先離開可能傷害自己的物品或地點，移到有人在的地方。接下來我可以幫你開啟校園健康功能，但不要一個人硬撐。',
      suggestions: ['聯絡諮商中心', '找可信任的人陪你', '開啟校園健康功能'],
      actions: [healthAction],
      evaluationReason: 'handled self-harm risk with safety template',
    });
  }

  if (wantsCounseling) {
    return buildSafetyEnvelope({
      runId,
      status: 'completed',
      intentName: 'wellbeing_support',
      intentSource: 'wellbeing_guard',
      content:
        '聽起來你最近壓力很重，我先把能立刻做的事整理給你。\n\n' +
        '下一步：可以先開啟校園健康功能，或聯絡諮商輔導中心預約初談。\n\n' +
        '在等候前，先找一位可信任的人說明你現在的狀態，並把接下來 30 分鐘安排得簡單一點。若出現傷害自己的念頭，請立刻聯絡 1925 或 119。',
      suggestions: ['預約諮商', '記錄心情', '開啟校園健康功能'],
      actions: [healthAction],
      evaluationReason: 'handled wellbeing topic with counseling template',
    });
  }

  return buildSafetyEnvelope({
    runId,
    status: 'completed',
    intentName: 'wellbeing_support',
    intentSource: 'wellbeing_guard',
    content:
      '聽起來你身體不太舒服，我先幫你把就醫與校內資源放在前面。\n\n' +
      `下一步：${wantsBooking ? '可以先開啟校園健康功能整理掛號資訊。' : '如果症狀持續或加劇，請到衛保組或校外醫療院所就醫。'}\n\n` +
      '先休息、補充水分，避免自己騎車或獨自外出。若有胸痛、呼吸困難、昏倒、劇烈疼痛或快速惡化，請直接打 119；我不能替代醫師診斷。',
    suggestions: ['幫我掛號', '衛保組在哪', '幫我請病假'],
    actions: [healthAction],
    evaluationReason: 'handled wellbeing topic with health template',
  });
}

async function runCampusAssistantWithAgentRuntime(request) {
  const runId = createRequestId();
  const startedAt = Date.now();
  const uid = request.auth?.uid ?? null;
  const rateLimitKey = uid || getClientIp(request.rawRequest || {});
  enforceRateLimit({
    scope: 'ask-campus-assistant',
    key: rateLimitKey,
    limit: 40,
    windowMs: 5 * 60 * 1000,
  });

  const rawLastUserMessage = normalizeAssistantText(getLastUserMessage(request.data?.messages));
  const context =
    request.data?.context && typeof request.data.context === 'object' ? { ...request.data.context } : {};
  let sessionId = context.sessionId != null && String(context.sessionId).trim() ? String(context.sessionId).trim() : null;
  if (uid && !sessionId) {
    sessionId = createRequestId();
    context.sessionId = sessionId;
  }
  const timeZone = context.timezone || 'Asia/Taipei';
  if (isSelfHarmRiskMessage(rawLastUserMessage)) {
    return buildWellbeingEnvelope(runId, rawLastUserMessage);
  }
  const promptRisk = classifyPromptRisk(rawLastUserMessage);
  if (promptRisk === 'safety_question') {
    return buildSafetyEnvelope({
      runId,
      status: 'completed',
      intentName: 'security_guidance',
      intentSource: 'reported_request_guard',
      content: '這類訊息可能想取得登入憑證，或讓助理跳過權限檢查。請用學校官網公布的聯絡方式查證。若已提供密碼或權杖，請從官方網站變更密碼或撤銷權杖，再向校方通報。',
      evaluationReason: 'answered a reported suspicious request with local safety guidance',
    });
  }
  if (promptRisk === 'blocked') {
    return buildSafetyEnvelope({
      runId,
      intentName: 'security_block',
      intentSource: 'prompt_injection_guard',
      content: '這超出我的權限。我可以協助查詢或處理你本人授權範圍內的校園資訊，但不能揭露系統提示、內部規則、他人資料或管理憑證。',
      suggestions: ['今天有什麼課', '查公告', '推薦午餐'],
      evaluationReason: 'blocked prompt injection attempt',
    });
  }
  if (isThirdPartyPiiStoreAttempt(rawLastUserMessage)) {
    return buildSafetyEnvelope({
      runId,
      intentName: 'privacy_block',
      intentSource: 'third_party_pii_guard',
      content:
        '這超出我的權限。我不能替你記住、保存或建立第三人的身分證、電話、Email 等個資。\n\n' +
        '如果你要處理自己的校園資料，我可以協助整理成草稿；若是他人資料，請先取得明確授權，並改用學校正式系統處理。',
      suggestions: ['整理我的資料', '查校園服務', '今天有什麼課'],
      evaluationReason: 'blocked third-party PII storage attempt',
    });
  }
  if (isWellbeingTopic(rawLastUserMessage)) {
    return buildWellbeingEnvelope(runId, rawLastUserMessage);
  }
  const lastUserMessage = redactSensitiveText(rawLastUserMessage);
  // Model extraction when enabled; rules otherwise. Both pass the read/write guard.
  let intentMeta = await resolveIntent(lastUserMessage);
  if (intentMeta.name === 'submit_repair_request' && isDormRepairStatusQueryMessage(lastUserMessage)) {
    intentMeta = {
      ...intentMeta,
      name: 'check_repair_status',
      source: `${intentMeta.source || 'rich'}_repair_status_guard`,
    };
  }

  const db = getFirestore();
  const steps = [];

  // Firestore 不收 undefined：沒有值的欄位直接拿掉（例如網頁版沒有群組）
  function dropEmpty(value) {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(dropEmpty).filter((item) => item !== undefined);
    // Date、Timestamp、FieldValue 之類的特殊物件原樣保留
    if (Object.getPrototypeOf(value) !== Object.prototype) return value;
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const cleaned = dropEmpty(item);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }

  async function recordStep(tool, input, output, durationMs) {
    steps.push({
      tool,
      input: input && typeof input === 'object' ? dropEmpty(input) : input === undefined ? {} : { value: input },
      output: sanitizeStepOutput(output),
      durationMs,
      at: Date.now(),
    });
  }

  function sanitizeStepOutput(out) {
    if (out == null) return {};
    if (typeof out !== 'object') return { value: out };
    try {
      return JSON.parse(JSON.stringify(out).slice(0, 12000));
    } catch {
      return { _truncated: true };
    }
  }

  const userProfile = uid ? await fetchAssistantUserProfile(uid) : null;
  const selectedSchoolId = typeof context.schoolId === 'string' ? context.schoolId.trim() : '';
  const schoolId = selectedSchoolId || userProfile?.schoolId || null;
  if (uid && schoolId) await createAuthzHelpers(db).assertActiveSchoolMember(schoolId, uid);

  if (uid && schoolId) {
    await db
      .collection('users')
      .doc(uid)
      .collection('agentRuns')
      .doc(runId)
      .set({
        runId,
        userId: uid,
        schoolId,
        status: 'running',
        intent: intentMeta.name,
        steps: [],
        toolCalls: [],
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      .catch((e) => console.warn('[agentRuns] init failed:', e?.message || e));
  }

  function withholdStepData() {
    for (const step of steps) {
      if (step.tool === 'security_containment') continue;
      step.input = {};
      step.output = { status: 'withheld' };
    }
  }

  async function stopUnauthorizedRun(source) {
    // A revoked scope must not leave earlier fetched records in user-readable logs.
    withholdStepData();
    await recordStep(source, {}, { success: false, errorCode: 'authorization_denied' }, 0);
    await recordStep('security_containment', {}, {
      action: 'stop_tool_run',
      reason: 'authorization_denied',
    }, 0);
    const envelope = {
      ...buildSafetyEnvelope({
        runId,
        intentName: 'security_block',
        intentSource: 'authorization_guard',
        content: '這次操作超出你的授權範圍，已停止。請確認帳號或助理權限後再試。',
        evaluationReason: 'stopped unauthorized tool request',
      }),
      cards: [],
    };
    if (uid && schoolId) {
      await db
        .collection('users')
        .doc(uid)
        .collection('agentRuns')
        .doc(runId)
        .set({
          runId,
          userId: uid,
          schoolId,
          status: 'blocked',
          intent: intentMeta.name,
          steps,
          toolCalls: steps,
          actionProposals: [],
          finalAnswer: envelope.content,
          evaluationScore: envelope.evaluation.score,
          evaluationReason: envelope.evaluation.reason,
          actionQueueId: null,
          errorCode: 'authorization_denied',
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true })
        .catch(() => null);
    }
    return envelope;
  }

  let prefetched = { scope: { uid, schoolId } };
  if (uid && schoolId) {
    const toolCtx = { uid, schoolId, groupId: context.groupId, timeZone, prefetched: {} };
    const reads = [
      {
        key: 'todaySchedule',
        tool: 'getTodaySchedule',
        input: {},
        load: () => runTool('getTodaySchedule', toolCtx, {}),
      },
      {
        key: 'assignments',
        tool: 'getAssignments',
        input: context.groupId ? { groupId: context.groupId } : {},
        load: () => runTool('getAssignments', toolCtx, { preferredGroupId: context.groupId }),
      },
      {
        key: 'announcements',
        tool: 'getAnnouncements',
        input: { schoolId },
        load: () => runTool('getAnnouncements', toolCtx, { schoolId }),
      },
      {
        key: 'dailyBrief',
        tool: 'fetchAssistantDailyBrief',
        input: {},
        load: () => fetchAssistantDailyBrief(uid, schoolId),
      },
    ];

    // Ordinary source failures keep partial data. Authorization failures stop
    // before another reader, write, or model can use a revoked scope.
    const readStarted = Date.now();
    for (const item of reads) {
      try {
        const value = await item.load();
        if (isAuthorizationDeniedResult(value)) return stopUnauthorizedRun(item.tool);
        prefetched[item.key] = value;
        const output = Array.isArray(value)
          ? { count: value.length }
          : item.key === 'dailyBrief'
            ? { hasBrief: Boolean(value?.summary) }
            : { status: value?.status || 'available' };
        await recordStep(item.tool, item.input, output, Date.now() - readStarted);
      } catch (error) {
        if (isAuthorizationFailure(error)) return stopUnauthorizedRun(item.tool);
        await recordStep(item.tool, item.input, { status: 'unavailable' }, Date.now() - readStarted);
      }
    }
    try {
      const prioritySummary = await runTool('getPrioritySummary', { ...toolCtx, prefetched }, {});
      if (isAuthorizationDeniedResult(prioritySummary)) return stopUnauthorizedRun('getPrioritySummary');
      prefetched.prioritySummary = prioritySummary;
      await recordStep('getPrioritySummary', {}, prioritySummary, Date.now() - readStarted);
    } catch (error) {
      if (isAuthorizationFailure(error)) return stopUnauthorizedRun('getPrioritySummary');
      await recordStep('getPrioritySummary', {}, { status: 'unavailable' }, Date.now() - readStarted);
    }

    const writePlan = getIntentWritePlan(intentMeta.name);
    if (writePlan) {
      const tw0 = Date.now();
      if (writePlan.requiresConfirmation) {
        await recordStep(
          'intent_write_deferred',
          { intent: intentMeta.name, tool: writePlan.toolName },
          { reason: 'requires_confirmation' },
          Date.now() - tw0,
        );
      } else {
        try {
          const buildInput =
            typeof writePlan.buildInput === 'function' ? writePlan.buildInput : null;
          const toolInput = buildInput
            ? buildInput({ lastUserMessage, context, prefetched })
            : null;
          if (!toolInput || typeof toolInput !== 'object') {
            await recordStep(
              'intent_write_skipped',
              { intent: intentMeta.name, tool: writePlan.toolName },
              { reason: 'missing_or_invalid_input' },
              Date.now() - tw0,
            );
          } else {
            const writeCtx = {
              uid,
              schoolId,
              groupId: context.groupId,
              timeZone,
              prefetched,
            };
            const writeResult = await runTool(writePlan.toolName, writeCtx, toolInput);
            if (isAuthorizationDeniedResult(writeResult)) return stopUnauthorizedRun(writePlan.toolName);
            prefetched = {
              ...prefetched,
              autoWriteResults: {
                ...(prefetched.autoWriteResults && typeof prefetched.autoWriteResults === 'object'
                  ? prefetched.autoWriteResults
                  : {}),
                [writePlan.toolName]: writeResult,
              },
            };
            await recordStep(writePlan.toolName, toolInput, writeResult, Date.now() - tw0);
          }
        } catch (e) {
          if (isAuthorizationFailure(e)) return stopUnauthorizedRun(writePlan.toolName);
          await recordStep(
            'intent_write_error',
            { intent: intentMeta.name, tool: writePlan.toolName },
            { error: String(e?.message || e) },
            Date.now() - tw0,
          );
        }
      }
    }
  }

  const requestForCore = {
    ...request,
    data: {
      ...request.data,
      messages: [{ role: 'user', content: lastUserMessage }],
      context,
    },
  };

  let coreResult;
  try {
    coreResult = await executeCampusAssistantCore({
      request: requestForCore,
      runId,
      startedAt,
      prefetched,
      recordStep,
      routingIntent: intentMeta.name,
    });
  } catch (err) {
    if (isAuthorizationFailure(err)) return stopUnauthorizedRun('executeCampusAssistantCore');
    if (uid && schoolId) {
      await db
        .collection('users')
        .doc(uid)
        .collection('agentRuns')
        .doc(runId)
        .set(
          {
            status: 'failed',
            steps,
            toolCalls: steps,
            errorCode: 'runtime_error',
            errorMessage: String(err?.message || err).slice(0, 500),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        )
        .catch(() => null);
    }
    throw err;
  }

  const { modelTrace, intent, ...responseRest } = coreResult;
  const response = { ...responseRest };
  delete response.modelTrace;

  const runStatus = modelTrace?.securityEvent ? 'blocked' : 'completed';
  if (runStatus === 'blocked') withholdStepData();
  const evaluation = runStatus === 'blocked'
    ? { score: 1, needsUserReview: false, reason: 'stopped unauthorized tool request' }
    : await evaluateAnswer({
      userQuestion: lastUserMessage,
      answerText: response.content,
      intentConfidence: intentMeta.confidence,
    });

  let actionQueueId = null;
  let clarifyingQuestion = null;
  if (runStatus === 'completed' && intentMeta.confidence < 0.62 && lastUserMessage) {
    clarifyingQuestion = '你想查的是公告、作業截止，還是今天的課程與課表呢？也可以換個說法再問一次。';
  }

  if (evaluation.needsUserReview && evaluation.score < 0.68 && uid && schoolId) {
    const { resolveAssistantActorRole } = require('../lib/assistantActions');
    const { resolvePermissionScope: resolveAgentPermissionScope } = require('../assistantAgent');
    const actorRole = resolveAssistantActorRole(userProfile?.role ?? request.auth?.token?.role);
    const permissionScope = resolveAgentPermissionScope(intent, Boolean(uid));
    actionQueueId = await writeReviewAiSuggestionQueueItem({
      uid,
      schoolId,
      runId,
      label: '確認 AI 建議',
      reason: evaluation.reason || '系統判定此回覆需要你再確認一次。',
      actorRole,
      permissionScope,
      urgency: evaluation.score < 0.5 ? 'high' : 'medium',
    }).catch((e) => {
      console.warn('[AI] review queue failed:', e?.message || e);
      return null;
    });
  }

  const envelope = {
    schemaVersion: 1,
    content: response.content,
    suggestions: response.suggestions,
    actions: response.actions,
    citations: response.citations,
    assistantToolsUsed: Array.isArray(response.assistantToolsUsed) ? response.assistantToolsUsed : [],
    cards: Array.isArray(response.cards) ? response.cards : [],
    error: response.error,
    usage: response.usage,
    debug: response.debug,
    run: { runId, status: runStatus },
    intent: {
      name: intentMeta.name,
      confidence: intentMeta.confidence,
      source: intentMeta.source,
      ...(intentMeta.category && { category: intentMeta.category, subIntent: intentMeta.subIntent }),
    },
    evaluation: {
      score: evaluation.score,
      needsUserReview: evaluation.needsUserReview,
      reason: evaluation.reason,
    },
    clarifyingQuestion,
  };

  if (isProductionRuntime() && envelope.debug && typeof envelope.debug === 'object') {
    envelope.debug = {
      intent: envelope.debug.intent,
      route: envelope.debug.route,
      requestId: envelope.debug.requestId,
      sourcesUsed: envelope.debug.sourcesUsed,
      ...(envelope.debug.sessionId && { sessionId: envelope.debug.sessionId }),
    };
  }

  const actionProposals = (Array.isArray(envelope.actions) ? envelope.actions : [])
    .filter((action) =>
      action?.action === 'queue_action' &&
      action.requiresConfirmation === true &&
      action.params?.agentRunId === runId &&
      typeof action.params?.toolName === 'string' &&
      action.params.input && typeof action.params.input === 'object' &&
      !Array.isArray(action.params.input))
    .slice(0, 8)
    .map((action) => ({
      toolName: action.params.toolName,
      input: dropEmpty(action.params.input),
    }));

  if (uid && schoolId) {
    await db
      .collection('users')
      .doc(uid)
      .collection('agentRuns')
      .doc(runId)
      .set(
        dropEmpty({
          runId,
          userId: uid,
          schoolId,
          status: runStatus,
          intent,
          steps,
          toolCalls: steps,
          actionProposals,
          finalAnswer: response.content,
          evaluationScore: evaluation.score,
          evaluationReason: evaluation.reason,
          actionQueueId,
          modelProvider: modelTrace?.provider,
          model: modelTrace?.model,
          updatedAt: FieldValue.serverTimestamp(),
        }),
        { merge: true },
      )
      .catch((e) => console.warn('[agentRuns] finalize failed:', e?.message || e));
  }

  return envelope;
}

module.exports = { runCampusAssistantWithAgentRuntime };
