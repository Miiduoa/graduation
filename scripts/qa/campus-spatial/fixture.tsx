import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import CampusSpatialExplorer from '../../../apps/web/src/app/map/CampusSpatialExplorer';
import {
  PROVIDENCE_BUS_STOPS,
  withProvidenceCampusPlaces,
} from '../../../packages/shared/src/providenceCampusMap';
import type { MapLocation } from '../../../apps/web/src/app/map/mapService';
import '../../../apps/web/src/app/globals.css';

const catalog = withProvidenceCampusPlaces('pu', []);
const stop = PROVIDENCE_BUS_STOPS.find((place) => place.id === 'pu-bus-zhugu')!;
const sameNameNonStop: MapLocation = {
  id: 'fixture-zhugu-landmark',
  name: stop.name,
  category: '教學',
  description: '合成同名非站牌，確認站牌仍顯示',
  lat: stop.lat,
  lng: stop.lng,
};
const places = withProvidenceCampusPlaces('pu', [...catalog, sameNameNonStop]);
// Keep the QA oracle tied to fixture input IDs, independently of the
// disambiguated marker/chooser labels rendered by the production component.
Object.defineProperty(window, '__campusSpatialFixturePlaceNames', {
  value: Object.freeze(Object.fromEntries(places.map(({ id, name }) => [id, name]))),
});
function Fixture() {
  const [selected, setSelected] = useState<MapLocation | null>(null);
  const [locations, setLocations] = useState(places);
  useEffect(() => {
    // Test only the asynchronous catalogue boundary. Focus, native modal,
    // selection validation and rendering remain production component behavior.
    const refresh = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      if (event.detail === 'all') setLocations(places);
      if (event.detail === 'library-only') setLocations(places.filter((place) => place.id === 'pu-library'));
      if (event.detail === 'invalid-coordinates') setLocations([
        { ...places[0], id: 'fixture-invalid-coordinate', name: '測試資料：無效座標', lat: Number.NaN },
      ]);
    };
    window.addEventListener('campus-spatial-fixture-catalogue', refresh);
    return () => window.removeEventListener('campus-spatial-fixture-catalogue', refresh);
  }, []);
  return (
    <main style={{ padding: 24 }}>
      <p style={{ color: 'var(--muted)', fontSize: 13 }}>元件驗證 · 使用專案公開地點快照，未連線學校帳號</p>
      <h1>校園地圖</h1>
      <p>開啟導覽，選擇地點，或用鍵盤操作導覽進度。</p>
      <CampusSpatialExplorer school="pu" locations={locations} selected={selected} onSelect={setSelected} />
      <p role="status">{selected ? `已選取：${selected.name}` : '尚未選取地點'}</p>
      <button className="btn" type="button">背景操作測試</button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
