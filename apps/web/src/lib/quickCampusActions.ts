import { suggestCampusDestinations, type CampusQuickDestination } from '@campus/shared/src/campusIntent';
import { assistantServiceHref, resolveAssistantServiceIntent, type AssistantServiceAudience, type AssistantServiceId } from '@campus/shared/src/assistantServices';
import { CAMPUS_SERVICES, campusLmsServicePath, type CampusLmsMode, type CampusService, presentCampusService, visibleCampusServices } from './campusServices';

type QuickCampusAction = Pick<CampusService, 'name' | 'text' | 'href' | 'access'> & {
  destination: string;
  serviceId?: AssistantServiceId;
  note?: string;
};

/** Keep legacy semantic destinations while choosing the actual signed-in inbox. */
export function campusInboxHref(href: string, audience: AssistantServiceAudience): string {
  return href === '/dms' || href === '/messages' ? `${href}?inbox=${audience}` : href;
}

export function resolveCampusActions(
  destinations: readonly CampusQuickDestination[],
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
  audience: AssistantServiceAudience = 'school',
): QuickCampusAction[] {
  const services = visibleCampusServices(lmsMode, tronClassConnectEnabled);
  const actions: QuickCampusAction[] = [];
  for (const destination of destinations) {
    // The legacy merchant suggestion opens the current public entry point.
    // Explicit operating-workspace requests keep their assistant service route.
    const directoryDestination = destination === '/merchant' ? '/merchant/start' : destination;
    const href = campusInboxHref(
      directoryDestination === '/grades' ? '/grades?tab=semester' : campusLmsServicePath(directoryDestination, lmsMode),
      audience,
    );
    const service = services.find((item) => item.href === href);
    if (service && !actions.some((action) => action.href === href)) {
      actions.push({ ...presentCampusService(service), destination });
    }
  }
  return actions;
}

/** Show shortcuts for known services only; no submission, payment or update is executed. */
export function getQuickCampusActions(
  input: string,
  lmsMode: CampusLmsMode = false,
  audience: AssistantServiceAudience = 'school',
  tronClassConnectEnabled = false,
): QuickCampusAction[] {
  // Keep named operations shortcuts on the authorized workspace while merchant
  // discovery stays public. Resolve aliases through the same strict navigator.
  const operationsRequest = input.normalize('NFKC').replace(/門市管理|商家後台/gu, '店家工作區');
  const bareOperationsRequest = /^(?:店家工作區|店家後台)[?!.。]*$/u.test(operationsRequest.trim());
  const intent = resolveAssistantServiceIntent(input) ?? resolveAssistantServiceIntent(
    bareOperationsRequest ? `打開${operationsRequest}` : operationsRequest,
  );
  if (intent?.kind === 'open') {
    const requested = assistantServiceHref(intent.service.id, undefined, audience);
    if (!requested) return [];
    const routed = campusLmsServicePath(requested, lmsMode);
    const href = campusInboxHref(routed, audience);
    const directoryService = visibleCampusServices(lmsMode, tronClassConnectEnabled).find(
      (item) => item.href === href,
    );
    if (
      !directoryService &&
      CAMPUS_SERVICES.some((item) => item.href === href || item.href === requested)
    )
      return [];
    // Generic orders keep an account requirement even when routed to the food workspace.
    const genericOrders = intent.service.id === 'orders';
    const access = genericOrders && href === '/orders' ? 'account' : directoryService?.access ?? 'account';
    return [{
      ...presentCampusService({
        name: genericOrders ? intent.service.label : directoryService?.name ?? intent.service.label,
        text: routed !== requested && directoryService ? directoryService.text : intent.service.summary,
        href,
        access,
        note: directoryService?.note,
      }),
      destination: href,
      serviceId: intent.service.id,
    }];
  }
  return resolveCampusActions(
    suggestCampusDestinations(input),
    lmsMode,
    tronClassConnectEnabled,
    audience,
  );
}

export const QUICK_CAMPUS_EXAMPLES = [
  '今天要上什麼課？',
  '我要交作業',
  '公車什麼時候來？',
  '圖書館怎麼走？',
] as const;
