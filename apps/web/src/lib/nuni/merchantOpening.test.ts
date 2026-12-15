// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getMerchantOpeningPlan } from '@campus/shared/src/merchantOpening';
import {
  NUNI_MERCHANT_TERMS_VERSION,
  type NuniMerchantWorkspaceDetail,
} from '@campus/shared/src/nuniMerchantOperations';

const ready: NuniMerchantWorkspaceDetail = {
  tenantId: 'school-one',
  tenantName: '測試學校',
  applicationId: 'fma-test',
  merchantId: 'merchant-test',
  merchantName: '校園餐坊',
  merchantStatus: 'suspended',
  locationId: 'food-location-test',
  locationName: '第一門市',
  locationStatus: 'suspended',
  publicAccess: false,
  campusId: 'main',
  campusName: '主校區',
  serviceModes: ['pickup'],
  paymentMode: 'counter-only',
  onlinePaymentAvailable: false,
  paymentCapabilityState: 'not-requested',
  managerConfirmed: true,
  termsVersion: NUNI_MERCHANT_TERMS_VERSION,
  activated: false,
  readinessVersion: 2,
  publishedMenuItems: 2,
  merchantMode: 'info_only',
  merchantModeLabel: '僅資訊',
  sourceLabel: '',
  sourceUpdatedAt: null,
  sourceLine: null,
  missingRequirements: [],
};

describe('merchant opening plan', () => {
  it('starts with saved operating settings, then a stocked menu, then opening review', () => {
    const newStore = getMerchantOpeningPlan({
      ...ready,
      managerConfirmed: false,
      termsVersion: null,
      publishedMenuItems: 0,
      missingRequirements: ['settings', 'menu'],
    });
    expect(newStore).toMatchObject({ preparing: true, nextStage: 'settings', readyToActivate: false });
    expect(newStore.stages).toEqual([
      { id: 'settings', label: '營運設定', complete: false, blocked: false },
      { id: 'menu', label: '建立菜單', complete: false, blocked: true },
      { id: 'review', label: '確認開店', complete: false, blocked: true },
    ]);

    const configured = getMerchantOpeningPlan({
      ...ready,
      publishedMenuItems: 0,
      missingRequirements: ['menu'],
    });
    expect(configured).toMatchObject({ preparing: true, nextStage: 'menu', readyToActivate: false });
    expect(configured.stages[1]).toMatchObject({ complete: false, blocked: false });

    const prepared = getMerchantOpeningPlan(ready);
    expect(prepared).toMatchObject({ preparing: true, nextStage: 'review', readyToActivate: true });
    expect(prepared.stages[2]).toMatchObject({ complete: false, blocked: false });
  });

  it.each([
    { managerConfirmed: false },
    { termsVersion: null },
    { termsVersion: 'merchant-terms-old' },
    { serviceModes: [] },
    { serviceModes: ['pickup', 'pickup'] },
    { missingRequirements: ['settings'] },
  ] satisfies Partial<NuniMerchantWorkspaceDetail>[])(
    'keeps incomplete saved settings out of opening review (%j)',
    (change) => {
      const plan = getMerchantOpeningPlan({ ...ready, ...change });
      expect(plan.nextStage).toBe('settings');
      expect(plan.readyToActivate).toBe(false);
      expect(plan.stages[0].complete).toBe(false);
      expect(plan.stages[2].blocked).toBe(true);
    },
  );

  it.each(['not-requested', 'pending', 'restricted'] as const)(
    'does not treat online payment %s as ready',
    (paymentCapabilityState) => {
      const plan = getMerchantOpeningPlan({
        ...ready,
        paymentMode: 'online-and-counter',
        onlinePaymentAvailable: true,
        paymentCapabilityState,
      });
      expect(plan.nextStage).toBe('settings');
      expect(plan.readyToActivate).toBe(false);
    },
  );

  it('requires both the platform and the store to support online payment', () => {
    const online: NuniMerchantWorkspaceDetail = {
      ...ready,
      paymentMode: 'online-and-counter',
      onlinePaymentAvailable: true,
      paymentCapabilityState: 'active',
    };
    expect(getMerchantOpeningPlan(online).readyToActivate).toBe(true);
    expect(getMerchantOpeningPlan({ ...online, onlinePaymentAvailable: false }).readyToActivate).toBe(false);
    expect(getMerchantOpeningPlan({ ...online, missingRequirements: ['online-payment'] }).readyToActivate).toBe(false);
    expect(getMerchantOpeningPlan(ready).readyToActivate).toBe(true);
  });

  it('uses saved fields when a legacy response omits the requirement list', () => {
    const { missingRequirements: omitted, ...legacy } = ready;
    void omitted;
    expect(getMerchantOpeningPlan(legacy).readyToActivate).toBe(true);
    expect(getMerchantOpeningPlan({ ...legacy, managerConfirmed: false }).nextStage).toBe('settings');
    expect(getMerchantOpeningPlan({ ...legacy, publishedMenuItems: 0 }).nextStage).toBe('menu');
  });

  it('retains supplemental known blockers without mutating the verified detail', () => {
    const plan = getMerchantOpeningPlan(ready, { missingRequirements: ['menu'] });
    expect(plan.nextStage).toBe('menu');
    expect(plan.readyToActivate).toBe(false);
    expect(ready.missingRequirements).toEqual([]);
    expect(
      getMerchantOpeningPlan({ ...ready, missingRequirements: ['settings'] }, { missingRequirements: [] }).readyToActivate,
    ).toBe(false);
  });

  it.each(['detail', 'observation'] as const)('never ignores an unknown %s blocker', (source) => {
    const plan = getMerchantOpeningPlan(
      { ...ready, missingRequirements: source === 'detail' ? ['new-provider-requirement'] : [] },
      { missingRequirements: source === 'observation' ? ['new-provider-requirement'] : [] },
    );
    expect(plan).toMatchObject({ preparing: true, nextStage: 'review', readyToActivate: false });
    expect(plan.stages[2].blocked).toBe(true);
  });

  it('does not replace a zero saleable item count with a previously created menu', () => {
    const plan = getMerchantOpeningPlan({ ...ready, publishedMenuItems: 0 });
    expect(plan.nextStage).toBe('menu');
    expect(plan.stages[1].complete).toBe(false);
    expect(plan.readyToActivate).toBe(false);
    expect(getMerchantOpeningPlan({ ...ready, missingRequirements: ['menu'] }).readyToActivate).toBe(false);
  });

  it.each([
    { activated: true, merchantStatus: 'active', locationStatus: 'open', publicAccess: true },
    { activated: true, merchantStatus: 'active', locationStatus: 'closed', publicAccess: false },
    { activated: true, merchantStatus: 'suspended', locationStatus: 'suspended', publicAccess: false },
    { activated: true, merchantStatus: 'active', locationStatus: 'suspended', publicAccess: false },
  ])('does not offer first opening for an activated store (%j)', (state) => {
    const plan = getMerchantOpeningPlan({ ...ready, ...state });
    expect(plan).toMatchObject({ preparing: false, nextStage: null, readyToActivate: false });
    expect(plan.stages.every((stage) => stage.blocked)).toBe(true);
    expect(plan.stages[2].complete).toBe(true);
  });

  it.each([
    { merchantStatus: 'active' },
    { locationStatus: 'open' },
    { locationStatus: 'closed' },
    { publicAccess: true },
  ])('does not prepare a never-activated store with conflicting state (%j)', (state) => {
    const plan = getMerchantOpeningPlan({ ...ready, ...state });
    expect(plan).toMatchObject({ preparing: false, nextStage: null, readyToActivate: false });
    expect(plan.stages.every((stage) => stage.blocked)).toBe(true);
  });

  it('requires local setting changes to be saved before continuing', () => {
    const plan = getMerchantOpeningPlan(ready, { unsavedSettings: true });
    expect(plan.nextStage).toBe('settings');
    expect(plan.stages[0].complete).toBe(false);
    expect(plan.stages[1].blocked).toBe(true);
    expect(plan.readyToActivate).toBe(false);
    expect(getMerchantOpeningPlan(ready, { unsavedSettings: false }).readyToActivate).toBe(true);
  });
});
