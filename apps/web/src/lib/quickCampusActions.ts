import { suggestCampusDestinations, type CampusQuickDestination } from '@campus/shared/src/campusIntent';
import { assistantServiceHref, resolveAssistantServiceIntent, type AssistantServiceAudience, type AssistantServiceId } from '@campus/shared/src/assistantServices';
import { CAMPUS_SERVICES, campusLmsServicePath, type CampusLmsMode, type CampusService, presentCampusService, visibleCampusServices } from './campusServices';

type QuickCampusAction = Pick<CampusService, 'name' | 'text' | 'href' | 'access'> & {
  destination: string;
  serviceId?: AssistantServiceId;
  note?: string;
};

export function resolveCampusActions(
  destinations: readonly CampusQuickDestination[],
  lmsMode: CampusLmsMode = false,
  tronClassConnectEnabled = false,
): QuickCampusAction[] {
  const services = visibleCampusServices(lmsMode, tronClassConnectEnabled);
  const actions: QuickCampusAction[] = [];
  for (const destination of destinations) {
    const href = destination === '/grades' ? '/grades?tab=semester' : campusLmsServicePath(destination, lmsMode);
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
  const intent = resolveAssistantServiceIntent(input);
  if (intent?.kind === 'open') {
    const requested = assistantServiceHref(intent.service.id, undefined, audience);
    if (!requested) return [];
    const href = campusLmsServicePath(requested, lmsMode);
    const directoryService = visibleCampusServices(lmsMode, tronClassConnectEnabled).find(
      (item) => item.href === href,
    );
    if (!directoryService && CAMPUS_SERVICES.some((item) => item.href === requested)) return [];
    // Generic orders keep an account requirement even when routed to the food workspace.
    const genericOrders = intent.service.id === 'orders';
    const access = genericOrders && href === '/orders' ? 'account' : directoryService?.access ?? 'account';
    return [{
      ...presentCampusService({
        name: genericOrders ? intent.service.label : directoryService?.name ?? intent.service.label,
        text: href !== requested && directoryService ? directoryService.text : intent.service.summary,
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
  );
}

export const QUICK_CAMPUS_EXAMPLES = [
  '今天要上什麼課？',
  '我要交作業',
  '公車什麼時候來？',
  '圖書館怎麼走？',
] as const;
