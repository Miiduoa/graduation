import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { PageSkeleton } from '@/components/ui/PageSkeleton';
import { BusContext } from './BusContext';
import { ExternalMark } from '@/components/ExternalMark';

export const dynamic = 'force-dynamic';

function OfficialTransitNotice() {
  return (
    <aside className="card" data-transit-mode="static-catalog" aria-labelledby="transit-availability-title">
      <h2 id="transit-availability-title">臺中站牌可查詢，班次時間請至官方網站確認</h2>
      <p>臺中提供官方靜態站牌資料，可搜尋站名、查看行經路線與步行導航。班次時間請至官方網站確認；其他縣市目前也請使用官方查詢。</p>
      <p><a href="https://citybus.taichung.gov.tw/" target="_blank" rel="noopener noreferrer">臺中市官方公車查詢<ExternalMark /></a></p>
      <p><a href="https://www.taiwanbus.tw/" target="_blank" rel="noopener noreferrer">其他縣市與公路客運查詢<ExternalMark /></a></p>
    </aside>
  );
}

export default function BusPage() {
  const unavailable = process.env.TDX_CLIENT_ID === undefined && process.env.TDX_CLIENT_SECRET === undefined;
  const notice = unavailable ? <OfficialTransitNotice /> : undefined;
  return (
    <div data-campus-bus-shell="true" data-campus-bus-spec="v1">
      <Suspense fallback={<SiteShell>{notice}<PageSkeleton label="讀取校園交通資料…" /></SiteShell>}>
        <BusContext availabilityNotice={notice} />
      </Suspense>
    </div>
  );
}
