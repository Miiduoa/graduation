import { suggestCampusDestinations, type CampusQuickDestination } from '@campus/shared/src/campusIntent';
import { assistantServiceHref, resolveAssistantServiceIntent, type AssistantServiceAudience, type AssistantServiceId } from '@campus/shared/src/assistantServices';
import { CAMPUS_SERVICES, type CampusService, presentCampusService, visibleCampusServices } from './campusServices';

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
  schoolLmsEnabled = false,
  tronClassConnectEnabled = false,
  audience: AssistantServiceAudience = 'school',
): QuickCampusAction[] {
  const services = visibleCampusServices(schoolLmsEnabled, tronClassConnectEnabled);
  return destinations.flatMap((destination) => {
    const href = campusInboxHref(
      destination === '/grades' ? '/grades?tab=semester' : destination,
      audience,
    );
    const service = services.find((item) => item.href === href);
    return service ? [{ ...presentCampusService(service), destination }] : [];
  });
}

/** Show shortcuts for known services only; no submission, payment or update is executed. */
export function getQuickCampusActions(
  input: string,
  schoolLmsEnabled = false,
  audience: AssistantServiceAudience = 'school',
  tronClassConnectEnabled = false,
): QuickCampusAction[] {
  const intent = resolveAssistantServiceIntent(input);
  if (intent?.kind === 'open') {
    const destination = assistantServiceHref(intent.service.id, undefined, audience);
    if (!destination) return [];
    const href = campusInboxHref(destination, audience);
    const directoryService = CAMPUS_SERVICES.find((item) => item.href === href);
    if (
      directoryService &&
      !visibleCampusServices(schoolLmsEnabled, tronClassConnectEnabled).some(
        (item) => item.href === href,
      )
    )
      return [];
    // Generic orders keep an account requirement even when routed to the food workspace.
    const genericOrders = intent.service.id === 'orders';
    const existing = genericOrders ? undefined : directoryService;
    return [{
      ...presentCampusService({
        name: genericOrders ? intent.service.label : existing?.name ?? intent.service.label,
        text: intent.service.summary,
        href,
        access: existing?.access ?? 'account',
        note: existing?.note,
      }),
      destination: href,
      serviceId: intent.service.id,
    }];
  }
  return resolveCampusActions(
    suggestCampusDestinations(input),
    schoolLmsEnabled,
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
