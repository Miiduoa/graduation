import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createMerchantMenuClient,
  validateMerchantMenuCreate,
  validateMerchantMenuUpdate,
  type MerchantMenuCreate,
  type MerchantMenuItem,
  type MerchantMenuUpdate,
} from '@campus/shared/src/nuniMerchantMenu';
import { useNuniSession } from '../../state/nuniSession';
import { MerchantCheck } from './MerchantCheck';
import {
  FOOD_POLL_MS,
  FoodButton,
  FoodCard,
  FoodField,
  FoodReadState,
  FoodStorageRecovery,
  FoodText,
  useFoodLoad,
  useFoodMutation,
} from './NuniFoodUi';

type Intent =
  | { itemId: string; input: MerchantMenuUpdate }
  | { itemId: null; input: MerchantMenuCreate };
type Draft = {
  menuVersion: string;
  itemId: string | null;
  revision: string;
  name: string;
  description: string;
  price: string;
  stock: string;
  allergens: string;
  available: boolean;
};
function fields(version: string, item?: MerchantMenuItem): Draft {
  return {
    menuVersion: version,
    itemId: item?.id ?? null,
    revision: item?.revision ?? '',
    name: item?.name ?? '',
    description: item?.description ?? '',
    price: item ? String(item.priceMinor) : '',
    stock: item ? String(item.remainingStock) : '0',
    allergens: item?.allergens.join('、') ?? '',
    available: item?.available ?? true,
  };
}

type Props = {
  tenantId: string;
  locationId: string;
  context: string;
  store: string;
  campus: string;
  onBack(): void;
};
export function NuniMerchantMenu({ tenantId, locationId, context, store, campus, onBack }: Props) {
  const auth = useNuniSession();
  const accountId = auth.session?.platformAccountId ?? '';
  const { request } = auth;
  const client = useMemo(
    () => createMerchantMenuClient((path, input, method) => request(path, context, input, method)),
    [request, context],
  );
  const read = useCallback(async () => {
    try {
      return await client.get(tenantId, locationId);
    } catch (error) {
      if (error instanceof NuniError && error.status === 404) return null;
      throw error;
    }
  }, [client, tenantId, locationId]);
  const resource = useFoodLoad(read, { pollMs: FOOD_POLL_MS });
  const menu = resource.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [review, setReview] = useState<Intent | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const access = useRef(false);
  access.current =
    !!menu &&
    !resource.loading &&
    !resource.error &&
    !auth.loading &&
    !auth.pendingLogout &&
    !auth.error &&
    auth.session?.context === context;
  const mutation = useFoodMutation<Intent>(
    `merchant-menu:${tenantId}:${locationId}:intent`,
    async (intent) => {
      if (!access.current || !auth.isSessionCurrent(accountId, context))
        throw new NuniError(409, 'SESSION_CHANGED');
      try {
        return intent.itemId === null
          ? await client.create(tenantId, locationId, intent.input)
          : await client.update(tenantId, locationId, intent.itemId, intent.input);
      } catch (failure) {
        // Either outcome can follow a dispatched write. Keep its original durable intent.
        if (
          failure instanceof NuniError &&
          ['IDEMPOTENCY_IN_PROGRESS', 'SESSION_CHANGED'].includes(failure.code)
        )
          throw new NuniError(503, failure.code);
        if (failure instanceof NuniError && [401, 403, 404, 409].includes(failure.status)) {
          setReview(null);
          setSaved('');
          await resource.load();
        }
        throw failure;
      }
    },
    () => {
      setDraft(null);
      setReview(null);
      setSaved('菜單已儲存。');
      void resource.load();
    },
  );
  const item = menu?.items.find((row) => row.id === draft?.itemId);
  const stale =
    !!draft &&
    !!menu &&
    (draft.menuVersion !== menu.menuVersionId ||
      (draft.itemId !== null && (!item || item.revision !== draft.revision)));
  const locked = !access.current || mutation.locked;
  function edit(row?: MerchantMenuItem) {
    if (!menu || locked) return;
    setDraft(fields(menu.menuVersionId, row));
    setReview(null);
    setSaved('');
    setError('');
  }
  function change(patch: Partial<Draft>) {
    setDraft((old) => old && { ...old, ...patch });
    setError('');
  }
  function preview() {
    if (!draft || locked || stale) return;
    try {
      if (!/^\d+$/.test(draft.price) || !/^\d+$/.test(draft.stock)) throw new Error();
      const payload = {
        idempotencyKey: Crypto.randomUUID(),
        name: draft.name,
        description: draft.description,
        priceMinor: Number(draft.price),
        remainingStock: Number(draft.stock),
        allergens: draft.allergens
          .split(/[、,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
        available: draft.available,
      };
      setReview(
        draft.itemId === null
          ? {
              itemId: null,
              input: validateMerchantMenuCreate({
                ...payload,
                expectedMenuVersionId: draft.menuVersion,
              }),
            }
          : {
              itemId: draft.itemId,
              input: validateMerchantMenuUpdate({ ...payload, expectedRevision: draft.revision }),
            },
      );
      setError('');
    } catch {
      setError('請確認餐點名稱、正整數售價、剩餘份數與過敏原。');
    }
  }
  const intent = mutation.pending ?? review;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <FoodText title>菜單與庫存管理</FoodText>
      <FoodText>
        {campus} · {store}
      </FoodText>
      <FoodButton disabled={mutation.busy} onPress={onBack}>
        返回工作台
      </FoodButton>
      <FoodReadState resource={resource} disabled={mutation.busy} reloadLabel="重新讀取菜單" />
      {!resource.loading && !resource.error && !menu && (
        <FoodText status>目前未提供修改既有菜單、調整庫存與下架品項的操作。</FoodText>
      )}
      {menu && !resource.error && (
        <>
          {!!saved && <FoodText status>{saved}</FoodText>}
          {!!mutation.error && <FoodText alert>{mutation.error}</FoodText>}
          <FoodStorageRecovery mutation={mutation} />
          {intent ? (
            <FoodCard>
              <FoodText title>{mutation.pending ? '確認上次菜單變更' : '確認菜單變更'}</FoodText>
              <FoodText>
                {intent.input.name} · NT$ {intent.input.priceMinor}
              </FoodText>
              <FoodText>{`剩餘 ${intent.input.remainingStock} 份 · ${intent.input.available ? '供應中' : '暫停供應'}`}</FoodText>
              {!!intent.input.description && <FoodText>{intent.input.description}</FoodText>}
              {!!intent.input.allergens.length && (
                <FoodText>過敏原：{intent.input.allergens.join('、')}</FoodText>
              )}
              {stale && !mutation.pending && (
                <FoodText alert>菜單或庫存已更新，請重新選取餐點。</FoodText>
              )}
              {!mutation.pending && (
                <FoodButton disabled={mutation.busy} onPress={() => setReview(null)}>
                  返回編輯
                </FoodButton>
              )}
              <FoodButton
                variant="primary"
                disabled={
                  !access.current ||
                  mutation.busy ||
                  !mutation.hydrated ||
                  mutation.storageBlocked ||
                  (stale && !mutation.pending)
                }
                onPress={() => void mutation.send(intent)}
              >
                {mutation.pending ? '用原紀錄重試' : '確認儲存菜單'}
              </FoodButton>
            </FoodCard>
          ) : (
            <>
              <View style={{ gap: 8 }}>
                {!menu.items.length && <FoodText status>目前沒有餐點</FoodText>}
                {menu.items.map((row) => (
                  <FoodButton
                    key={row.id}
                    disabled={locked}
                    selected={draft?.itemId === row.id}
                    onPress={() => edit(row)}
                  >{`${row.name} · NT$ ${row.priceMinor} · ${row.available ? `剩 ${row.remainingStock} 份` : '暫停供應'}`}</FoodButton>
                ))}
                <FoodButton disabled={locked || menu.items.length >= 500} onPress={() => edit()}>
                  新增餐點
                </FoodButton>
              </View>
              {draft && (
                <FoodCard>
                  <FoodText title>{draft.itemId ? '編輯餐點' : '新增餐點資料'}</FoodText>
                  {item && <FoodText>{`已保留 ${item.reservedStock} 份`}</FoodText>}
                  {stale && <FoodText alert>菜單或庫存已更新，請重新選取餐點。</FoodText>}
                  <FoodField
                    label="餐點名稱"
                    value={draft.name}
                    max={200}
                    onChange={(name) => change({ name })}
                    disabled={locked || stale}
                  />
                  <FoodField
                    label="餐點說明"
                    value={draft.description}
                    max={1000}
                    onChange={(description) => change({ description })}
                    disabled={locked || stale}
                  />
                  <FoodField
                    label="售價（元）"
                    value={draft.price}
                    numeric
                    max={8}
                    onChange={(price) => change({ price })}
                    disabled={locked || stale}
                  />
                  <FoodField
                    label="剩餘份數"
                    value={draft.stock}
                    numeric
                    max={6}
                    onChange={(stock) => change({ stock })}
                    disabled={locked || stale}
                  />
                  <FoodField
                    label="過敏原（以頓號分隔）"
                    value={draft.allergens}
                    max={2430}
                    onChange={(allergens) => change({ allergens })}
                    disabled={locked || stale}
                  />
                  <MerchantCheck
                    checked={draft.available}
                    disabled={locked || stale}
                    onPress={() => change({ available: !draft.available })}
                  >
                    供應中
                  </MerchantCheck>
                  {!!error && <FoodText alert>{error}</FoodText>}
                  <FoodButton disabled={locked || stale} onPress={preview}>
                    檢查菜單變更
                  </FoodButton>
                </FoodCard>
              )}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
