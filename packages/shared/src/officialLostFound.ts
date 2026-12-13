import { getPublicSchoolInfo, getSafePublicSchoolWebsiteUrl } from './publicSchoolInfo';
import { resolveSchoolLostFoundSource } from './schoolPublicServices';

export type OfficialLostFoundEntry = {
  title: string;
  actionLabel: string;
  url: string;
  /** list／info 來自學校的失物招領頁；website 是還沒查到專頁的學校官網。 */
  kind: 'list' | 'info' | 'website';
};

/**
 * 失物招領頁不需登入就顯示的校方入口。有查核過的專頁就連專頁，否則連學校官網，
 * 讓不是該校的人也有地方找。
 */
export function resolveOfficialLostFoundEntry(
  schoolId: string | null | undefined,
): OfficialLostFoundEntry | null {
  const source = resolveSchoolLostFoundSource(schoolId);
  if (source) {
    return {
      title: `${source.schoolName}${source.office}失物招領`,
      actionLabel: source.kind === 'list' ? '查看拾獲物品' : '查看認領方式',
      url: source.url,
      kind: source.kind,
    };
  }
  const record = getPublicSchoolInfo(schoolId);
  const url = getSafePublicSchoolWebsiteUrl(record?.websiteUrl);
  if (!record || !url) return null;
  return {
    title: `${record.name}失物招領`,
    actionLabel: `前往${record.name}官網`,
    url,
    kind: 'website',
  };
}
