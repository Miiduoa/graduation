import { useCallback, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import type { createNuniFoodClient } from '@campus/shared/src/nuniFood';
import { Button } from '@/components/ui/Button';
import { foodMoney, foodTime, useFoodRead } from '@/features/food/foodState';
import styles from './MerchantOrderDesk.module.css';

// The current merchant API can publish an initial menu only. Read the actual
// customer-facing catalog here without re-posting or simulating stock changes.
export function MerchantPublishedMenu({
  client,
  tenantId,
  locationId,
  campusId,
}: {
  client: ReturnType<typeof createNuniFoodClient>;
  tenantId: string;
  locationId: string;
  campusId: string | null;
}) {
  const load = useCallback(async () => {
    const menu = await client.getMenu(tenantId, locationId);
    if (
      (campusId !== null && menu.location.campusId !== campusId) ||
      !menu.location.allowedActions.includes('view-menu')
    )
      throw new NuniError(403, 'FORBIDDEN');
    return menu;
  }, [client, tenantId, locationId, campusId]);
  const { data, error, loading, reload } = useFoodRead(load);
  const [selected, setSelected] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  const items = data?.sections.flatMap((section) => section.items) ?? [];
  const item = items.find((row) => row.id === selected) ?? items[0];
  return (
    <div className={styles.review}>
      <div className={styles.line}>
        <h3>今日菜單</h3>
        <Button disabled={loading} onClick={() => void reload()}>
          更新菜單
        </Button>
      </div>
      {loading && <p role="status">正在讀取門市菜單…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <div className={styles.columns}>
          <div className={styles.detail}>
            {items.length ? (
              <table className={styles.transactions} aria-label="今日菜單">
                <thead>
                  <tr>
                    {['品項', '售價', '狀態', '操作'].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id} data-selected={item?.id === row.id || undefined}>
                      <th scope="row">{row.name}</th>
                      <td>{foodMoney(row.basePrice)}</td>
                      <td>
                        <span
                          className={styles.status}
                          data-attention={!row.available || undefined}
                        >
                          {row.available ? '供應中' : '暫停供應'}
                        </span>
                      </td>
                      <td>
                        <Button
                          variant="ghost"
                          aria-label={'查看 ' + row.name}
                          aria-pressed={item?.id === row.id}
                          onClick={() => {
                            setSelected(row.id);
                            title.current?.focus();
                          }}
                        >
                          查看
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>目前沒有上架品項</p>
            )}
            <h4>營業與取餐</h4>
            <p className={styles.line}>
              門市狀態
              <span>
                {{ open: '接單中', paused: '暫停接單', closed: '已打烊' }[data.location.state]}
              </span>
            </p>
            {data.location.earliestPickupAt && (
              <p className={styles.line}>
                最早取餐<span>{foodTime(data.location.earliestPickupAt)}</span>
              </p>
            )}
            {data.location.latestPickupAt && (
              <p className={styles.line}>
                最晚取餐<span>{foodTime(data.location.latestPickupAt)}</span>
              </p>
            )}
          </div>
          {item && (
            <section className={styles.detail} aria-label="品項明細">
              <h4 tabIndex={-1} ref={title}>
                {item.name}
              </h4>
              <p className={styles.line}>
                售價<span>{foodMoney(item.basePrice)}</span>
              </p>
              {item.description && <p>{item.description}</p>}
              {item.allergenTags.length > 0 && <p>過敏原　{item.allergenTags.join('、')}</p>}
              {item.optionGroups.map((group) => (
                <div key={group.id}>
                  <h5>{group.name}</h5>
                  {group.options.map((option) => (
                    <p className={styles.line} key={option.id}>
                      {option.name}
                      <span>
                        {!option.available
                          ? '暫停供應'
                          : option.priceDelta.amountMinor === 0
                            ? '不加價'
                            : '+' + foodMoney(option.priceDelta)}
                      </span>
                    </p>
                  ))}
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
