/** Structural compatibility with the pinned nuni-api NotificationDeliveryProvider.
 * Host composition must bind the real store and a fresh authorized source reader.
 * This module performs no provider setup and does not enable any channel.
 */
export type AwarenessDeliveryMessage = {
  tenantId: string; notificationId: string; recipientPersonId: string;
  channel: 'push' | 'email' | 'sms'; title: string; body: string; topic: string;
  templateKey: string; templateVersion: number;
};
export type AwarenessDeliveryReceipt = { providerReference: string; confirmation?: 'none' | 'awaiting-receipt' };
export type AwarenessDeliveryProvider = {
  send(message: AwarenessDeliveryMessage, signal?: AbortSignal): Promise<AwarenessDeliveryReceipt>;
};
export type AwarenessDeliveryDecision = {
  action: 'deliver' | 'defer' | 'expire' | 'revoke'; deliverAt?: string; reason: string;
};
export type AwarenessDeliveryGuard = {
  withNotificationDeliveryGuard<T>(tenantId: string, notificationId: string,
    send: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal):
    Promise<{ decision: AwarenessDeliveryDecision; result?: T }>;
};

export class AgentAwarenessDeliveryDeferred extends Error {
  readonly code = 'AGENT_AWARENESS_DEFERRED';
  constructor(readonly resumeAt: string) { super('Agent source must be checked again before delivery'); }
}
export class AgentAwarenessDeliverySuppressed extends Error {
  readonly code = 'AGENT_AWARENESS_SUPPRESSED';
  readonly deliverableToRecipient = false;
  constructor() { super('Agent reminder is no longer eligible'); }
}

/** Only our own class can request deferral; arbitrary provider errors cannot forge it. */
export function agentAwarenessDeferredUntil(error: unknown, now = Date.now()): string | null {
  if (!(error instanceof AgentAwarenessDeliveryDeferred)) return null;
  const at = Date.parse(error.resumeAt);
  return Number.isFinite(at) && at > now && at <= now + 3 * 86400_000 ? new Date(at).toISOString() : null;
}

export function withAgentAwarenessDeliveryGuard(
  provider: AwarenessDeliveryProvider,
  guard: AwarenessDeliveryGuard,
): AwarenessDeliveryProvider {
  return {
    async send(message, signal) {
      signal?.throwIfAborted();
      if (message.templateKey !== 'platform-agent-awareness-v1') return provider.send(message, signal);
      if (message.templateVersion !== 1) throw new AgentAwarenessDeliverySuppressed();
      const result = await guard.withNotificationDeliveryGuard(message.tenantId, message.notificationId,
        async guardedSignal => {
          const combined = signal ? AbortSignal.any([signal, guardedSignal]) : guardedSignal;
          combined.throwIfAborted();
          return provider.send(message, combined);
        }, signal);
      if (result.decision.action === 'defer' && result.decision.deliverAt)
        throw new AgentAwarenessDeliveryDeferred(result.decision.deliverAt);
      if (result.decision.action !== 'deliver' || !result.result) throw new AgentAwarenessDeliverySuppressed();
      return result.result;
    },
  };
}
