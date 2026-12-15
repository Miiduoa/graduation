/**
 * 已下架畫面的公開路徑改寫：舊 campus:// 連結落到現行畫面，而不是 silent 失敗。
 *
 * - ar-nav/:destinationId → 校園地圖 MapV2，並帶上目的地
 * - campus-game → 今天
 * - campus-garden / companion / constellation → 成就（最接近的仍存在畫面）
 */

function splitPathAndQuery(path: string): { prefix: string; rest: string; query: string } {
  const prefix = path.startsWith('/') ? '/' : '';
  const withoutPrefix = prefix ? path.slice(1) : path;
  const hash = withoutPrefix.indexOf('#');
  const noHash = hash < 0 ? withoutPrefix : withoutPrefix.slice(0, hash);
  const queryAt = noHash.indexOf('?');
  if (queryAt < 0) return { prefix, rest: noHash, query: '' };
  return { prefix, rest: noHash.slice(0, queryAt), query: noHash.slice(queryAt + 1) };
}

function withQuery(prefix: string, dest: string, query: string): string {
  return query ? `${prefix}${dest}?${query}` : `${prefix}${dest}`;
}

function appendQuery(base: string, extra: string): string {
  if (!extra) return base;
  return base.includes('?') ? `${base}&${extra}` : `${base}?${extra}`;
}

/** 舊 AR 導航路徑改走 MapV2，目的地以 focusPoiId / toPoiId 傳入。 */
export function rewriteDeprecatedCampusPath(path: string): string {
  const { prefix, rest, query } = splitPathAndQuery(path);

  const arNav = /^ar-nav\/([^/]+)$/.exec(rest);
  if (arNav) {
    const destinationId = arNav[1];
    const mapped = `${prefix}map?focusPoiId=${encodeURIComponent(destinationId)}&toPoiId=${encodeURIComponent(destinationId)}`;
    return appendQuery(mapped, query);
  }

  if (rest === 'map/accessibility') {
    const search = new URLSearchParams(query);
    const destination = search.get('destination') ?? search.get('q') ?? '';
    search.delete('destination');
    search.delete('q');
    const leftover = search.toString();
    if (destination) {
      return withQuery(prefix, `accessible-route/${encodeURIComponent(destination)}`, leftover);
    }
    return withQuery(prefix, 'accessible-route', leftover);
  }

  if (rest === 'home/campus-game') {
    return withQuery(prefix, 'home', query);
  }

  if (
    rest === 'campus-garden' ||
    rest === 'companion' ||
    rest === 'companion-collection' ||
    rest === 'constellation'
  ) {
    return withQuery(prefix, 'achievements', query);
  }

  return path;
}
