'use client';

import { use, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { loadStorefront, saveShopStorefront } from '@/lib/storefront';
import { storefrontUrlIssue } from '@campus/shared/src/merchantMode';
import social from '@/features/social/Social.module.css';
import { Button, buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';

export default function ShopStorefrontEditPage(props: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ schoolId?: string; school?: string }>;
}) {
  const { id } = use(props.params);
  const search = props.searchParams ? use(props.searchParams) : undefined;
  const context = useBrowsingSchoolPageContext(search);
  if (!context.ready) return <SiteShell title="門市外部連結"><SchoolScopePlaceholder /></SiteShell>;
  return <StorefrontEditor key={JSON.stringify([context.schoolId, id])} id={id} schoolId={context.schoolId} schoolName={context.schoolName} />;
}

type Draft = {
  websiteUrl: string;
  orderingUrl: string;
  openingHours: string;
  location: string;
  intro: string;
  merchantMode: 'showcase_link' | 'info_only';
};

function sameStorefront(a: Draft, b: Draft): boolean {
  return (
    a.websiteUrl.trim() === b.websiteUrl.trim() &&
    a.orderingUrl.trim() === b.orderingUrl.trim() &&
    a.openingHours.trim() === b.openingHours.trim() &&
    a.location.trim() === b.location.trim() &&
    a.intro.trim() === b.intro.trim() &&
    a.merchantMode === b.merchantMode
  );
}

/**
 * 門市外部連結 (Figma R177–R179): edit → saving → server receipt, or write-failed with the
 * draft kept and a way to re-read the stored record. Nothing is shown as saved before the
 * server answers.
 */
function StorefrontEditor({ id, schoolId, schoolName }: { id: string; schoolId: string; schoolName: string }) {
  const { user } = useAuth();
  const [shopName, setShopName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [orderingUrl, setOrderingUrl] = useState('');
  const [openingHours, setOpeningHours] = useState('');
  const [location, setLocation] = useState('');
  const [intro, setIntro] = useState('');
  const [merchantMode, setMerchantMode] = useState<'showcase_link' | 'info_only'>('info_only');
  const [phase, setPhase] = useState<'editing' | 'saving' | 'saved' | 'failed' | 'checking'>('editing');
  const [failure, setFailure] = useState('');
  const [error, setError] = useState('');
  const [websiteError, setWebsiteError] = useState('');
  const [orderingError, setOrderingError] = useState('');
  const [ready, setReady] = useState(false);
  const storefrontHref = `/cafeteria/${encodeURIComponent(id)}?schoolId=${encodeURIComponent(schoolId)}`;
  const draft: Draft = { websiteUrl, orderingUrl, openingHours, location, intro, merchantMode };

  useEffect(() => {
    void loadStorefront(schoolId, id).then(
      (shop) => {
        if (!shop) {
          setError('找不到這間店。');
          return;
        }
        setShopName(shop.name || '');
        setWebsiteUrl(shop.websiteUrl || '');
        setOrderingUrl(shop.orderingUrl || '');
        setOpeningHours(shop.openingHours || '');
        setLocation(shop.location || '');
        setIntro(shop.intro || '');
        setMerchantMode(shop.merchantMode === 'showcase_link' ? 'showcase_link' : 'info_only');
        setReady(true);
      },
      () => setError('暫時讀不到這間店。'),
    );
  }, [schoolId, id]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (phase === 'saving' || phase === 'checking') return;
    const websiteIssue = storefrontUrlIssue(websiteUrl);
    const orderingIssue = storefrontUrlIssue(orderingUrl);
    setWebsiteError(websiteIssue || '');
    setOrderingError(orderingIssue || '');
    if (websiteIssue || orderingIssue) return;
    if (!user) {
      setError('請先登入再儲存店面。');
      return;
    }
    setError('');
    setFailure('');
    setPhase('saving');
    void saveShopStorefront({ schoolId, cafeteriaId: id, ...draft }).then(
      () => {
        setWebsiteUrl((current) => current.trim());
        setOrderingUrl((current) => current.trim());
        setPhase('saved');
      },
      (reason) => {
        setFailure(reason instanceof Error && reason.message ? reason.message : '這次沒寫成。');
        setPhase('failed');
      },
    );
  }

  // Re-read the stored record after an unconfirmed write: only a match counts as saved.
  function checkCurrent() {
    setPhase('checking');
    void loadStorefront(schoolId, id).then(
      (shop) => {
        const stored: Draft = {
          websiteUrl: shop?.websiteUrl || '',
          orderingUrl: shop?.orderingUrl || '',
          openingHours: shop?.openingHours || '',
          location: shop?.location || '',
          intro: shop?.intro || '',
          merchantMode: shop?.merchantMode === 'showcase_link' ? 'showcase_link' : 'info_only',
        };
        if (shop && sameStorefront(stored, draft)) {
          setPhase('saved');
          return;
        }
        setFailure('目前紀錄尚未更新，已保留本次填寫內容。');
        setPhase('failed');
      },
      () => {
        setFailure('暫時讀不到目前紀錄，已保留本次填寫內容。');
        setPhase('failed');
      },
    );
  }

  const identity = [
    { label: '學校', value: schoolName },
    { label: '門市', value: shopName || '名稱待確認' },
  ];

  if (ready && phase === 'saved') {
    return (
      <SiteShell title="門市連結已儲存" schoolName={schoolName}>
        <div className={social.stack}>
          <SummaryCard
            items={[
              ...identity,
              { label: '官方網站', value: websiteUrl.trim() || '未填寫' },
              { label: '外連訂餐網址', value: orderingUrl.trim() || '未填寫' },
              { label: '處理狀態', value: <StatusPill status="done" label="門市連結已儲存" /> },
            ]}
          />
          <div className={social.actions}>
            <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href={storefrontHref}>
              返回店面
            </Link>
            <Button type="button" variant="default" size="action" onClick={() => setPhase('editing')}>
              繼續編輯
            </Button>
          </div>
        </div>
      </SiteShell>
    );
  }

  const busy = phase === 'saving' || phase === 'checking';
  return (
    <SiteShell title={phase === 'failed' ? '門市外部連結未完成' : '門市外部連結'} schoolName={schoolName}>
      {!ready && !error && <p role="status">正在讀取店面…</p>}
      {error && <p role="alert">{error}</p>}
      {ready && (
        <form className={social.stack} onSubmit={submit}>
          {phase === 'failed' ? (
            <SummaryCard
              title="處理狀態"
              titleAccessory={<StatusPill status="error" />}
              items={[{ label: '錯誤', value: failure, tone: 'danger' }]}
            >
              <div className={social.actions}>
                <Button type="button" variant="primary" size="action" onClick={checkCurrent}>
                  查詢目前狀態
                </Button>
                <Button type="button" variant="default" size="action" onClick={() => setPhase('editing')}>
                  返回修改
                </Button>
              </div>
            </SummaryCard>
          ) : null}
          <SummaryCard items={identity} />
          <section className={social.panel} aria-label="門市外部連結">
            <div className={social.form}>
              <div className={social.field} data-field="websiteUrl">
                <label htmlFor="storefront-website">店家網站</label>
                <input
                  id="storefront-website"
                  value={websiteUrl}
                  onChange={(event) => setWebsiteUrl(event.target.value)}
                  autoCapitalize="none"
                  inputMode="url"
                  disabled={busy}
                  aria-invalid={websiteError ? true : undefined}
                  aria-describedby={websiteError ? 'storefront-website-error' : undefined}
                />
                {websiteError ? (
                  <p id="storefront-website-error" className={social.fieldError} role="alert">
                    {websiteError}
                  </p>
                ) : null}
              </div>
              <div className={social.field} data-field="orderingUrl">
                <label htmlFor="storefront-ordering">外連訂餐網址</label>
                <input
                  id="storefront-ordering"
                  value={orderingUrl}
                  onChange={(event) => setOrderingUrl(event.target.value)}
                  autoCapitalize="none"
                  inputMode="url"
                  disabled={busy}
                  aria-invalid={orderingError ? true : undefined}
                  aria-describedby={orderingError ? 'storefront-ordering-error' : undefined}
                />
                {orderingError ? (
                  <p id="storefront-ordering-error" className={social.fieldError} role="alert">
                    {orderingError}
                  </p>
                ) : null}
              </div>
              <div className={social.field} data-field="openingHours">
                <label htmlFor="storefront-hours">營業時間</label>
                <input
                  id="storefront-hours"
                  value={openingHours}
                  disabled={busy}
                  onChange={(event) => setOpeningHours(event.target.value)}
                />
              </div>
              <div className={social.field} data-field="location">
                <label htmlFor="storefront-location">地點</label>
                <input
                  id="storefront-location"
                  value={location}
                  disabled={busy}
                  onChange={(event) => setLocation(event.target.value)}
                />
              </div>
              <div className={social.field} data-field="intro">
                <label htmlFor="storefront-intro">店面介紹</label>
                <textarea
                  id="storefront-intro"
                  value={intro}
                  disabled={busy}
                  onChange={(event) => setIntro(event.target.value)}
                  rows={3}
                />
              </div>
              <label>
                <input
                  type="checkbox"
                  role="switch"
                  checked={merchantMode === 'showcase_link'}
                  disabled={busy}
                  onChange={(event) =>
                    setMerchantMode(event.target.checked ? 'showcase_link' : 'info_only')
                  }
                />
                設為外連訂餐
              </label>
            </div>
            <div className={social.actions}>
              <Button type="submit" variant="primary" size="action" loading={phase === 'saving'} disabled={busy}>
                {phase === 'saving' ? '正在儲存…' : '儲存連結'}
              </Button>
              <Link className={buttonClassName({ variant: 'default', size: 'action' })} href={storefrontHref}>
                取消
              </Link>
            </div>
          </section>
        </form>
      )}
    </SiteShell>
  );
}
