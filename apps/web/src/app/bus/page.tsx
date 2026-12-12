import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { BusContext } from './BusContext';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';

export const dynamic = 'force-dynamic';

function OfficialTransitNotice() {
  return (
    <aside className="card" data-transit-mode="static-catalog" aria-labelledby="transit-availability-title">
      <h2 id="transit-availability-title">即時到站尚未開放</h2>
      <EntryGroup label="官方公車查詢">
        <EntryRow name="臺中市官方公車查詢" href="https://citybus.taichung.gov.tw/" external />
        <EntryRow name="其他縣市與公路客運查詢" href="https://www.taiwanbus.tw/" external />
      </EntryGroup>
    </aside>
  );
}

export default function BusPage() {
  const unavailable = process.env.TDX_CLIENT_ID === undefined && process.env.TDX_CLIENT_SECRET === undefined;
  const notice = unavailable ? <OfficialTransitNotice /> : undefined;
  return (
    <div data-campus-bus-shell="true" data-campus-bus-spec="v1">
      <Suspense fallback={<SiteShell title="公車">{notice}<p role="status">讀取校園交通資料…</p></SiteShell>}>
        <BusContext availabilityNotice={notice} />
      </Suspense>
    </div>
  );
}
