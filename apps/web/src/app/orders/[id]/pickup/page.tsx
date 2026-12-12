import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import { FoodPickupTicket } from '@/features/food/FoodPickupTicket';

function queryId(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : '';
}

/** M33 取餐憑證: /orders/{orderId}/pickup?tenant={tenantId}. */
export default async function OrderPickupPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const orderId = queryId(id);
  const tenantId = queryId(Array.isArray(query.tenant) ? query.tenant[0] : query.tenant);
  return (
    <SiteShell title="取餐憑證" compactHeading>
      {orderId && tenantId ? (
        <FoodPickupTicket tenantId={tenantId} orderId={orderId} />
      ) : (
        <StatusView
          kind="empty"
          title="找不到指定訂單"
          action={{ label: '查看我的訂單', href: '/orders' }}
        />
      )}
    </SiteShell>
  );
}
