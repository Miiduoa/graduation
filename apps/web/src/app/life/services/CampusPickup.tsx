'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { describePickupNumber, latestOpenOrder } from '@campus/shared/src/ordering/pickupNumber';
import { parseOrderFocusId } from '@/app/orders/orderDeepLink';
import { useOptionalAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { watchMyOrders, watchMyOrder, type MyOrder } from '@/lib/myOrders';
import styles from './services.module.css';

const labels: Record<string, string> = {
  pending: '已送出，等待店家確認',
  confirmed: '店家已接單',
  preparing: '餐點準備中',
  ready: '餐點可取餐',
};

export function CampusPickup({ scope, detailId }: { scope: string; detailId?: string }) {
  const auth = useOptionalAuth();
  const school = useOptionalSelectedSchool();
  const session = useOptionalNuniSession();
  const uid = auth?.user?.uid;
  const schoolId = school?.selectedSchool?.id;
  const validId = detailId === undefined ? undefined : parseOrderFocusId(detailId);
  if (
    !uid ||
    auth?.user?.isAnonymous ||
    auth.loading ||
    auth.error ||
    !schoolId ||
    school?.loading ||
    school.catalogStatus !== 'ready' ||
    school.requestedUnavailable ||
    session?.loading ||
    session?.pendingLogout ||
    session?.error ||
    validId === null
  ) {
    return detailId === undefined ? null : <p role="status">目前無法確認這筆取餐資訊。</p>;
  }
  return (
    <ConfirmedPickup
      key={JSON.stringify([uid, schoolId, validId, session?.session?.platformAccountId])}
      uid={uid}
      schoolId={schoolId}
      scope={scope}
      detailId={validId}
    />
  );
}

function ConfirmedPickup({
  uid,
  schoolId,
  scope,
  detailId,
}: {
  uid: string;
  schoolId: string;
  scope: string;
  detailId?: string;
}) {
  const [order, setOrder] = useState<MyOrder | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    function receive(orders: MyOrder[], cached: boolean, pending?: boolean) {
      if (active)
        setOrder(
          cached || pending
            ? null
            : latestOpenOrder(orders.filter((item) => parseOrderFocusId(item.id) === item.id)),
        );
    }
    const failed = () => {
      if (active) setOrder(null);
    };
    const stop = detailId
      ? watchMyOrder(
          uid,
          schoolId,
          detailId,
          (row, cached, pending) => receive(row ? [row] : [], cached, pending),
          failed,
        )
      : watchMyOrders(uid, schoolId, receive, failed);
    return () => {
      active = false;
      stop();
    };
  }, [detailId, schoolId, uid]);
  if (!order)
    return detailId ? (
      <p role="status">
        {order === undefined ? '正在核對取餐資訊…' : '目前無法確認這筆取餐資訊。'}
      </p>
    ) : null;
  const pickup = describePickupNumber(order);
  const title =
    order.status === 'ready'
      ? '有一筆餐點等你領取'
      : pickup.state === 'pending'
        ? '訂單尚待店家給號'
        : '餐廳訂單進度';
  const id = encodeURIComponent(order.id);
  if (!detailId)
    return (
      <Link className={styles.row} href={campusServiceHref('/life/services?pickup=' + id, scope)}>
        {title}
        <span>{order.shop}</span>
      </Link>
    );
  return (
    <section className={styles.pickup} aria-label={title}>
      <h2>{title}</h2>
      <dl>
        <dt>餐廳</dt>
        <dd>{order.shop}</dd>
        <dt>訂單狀態</dt>
        <dd>{labels[order.status]}</dd>
        <dt>取餐號碼</dt>
        <dd>{pickup.state === 'assigned' ? pickup.number : '尚未編號'}</dd>
      </dl>
      <Link className={styles.row} href={campusServiceHref('/orders?orderId=' + id, scope)}>
        查看訂單
      </Link>
    </section>
  );
}
