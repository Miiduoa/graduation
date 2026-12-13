import Link from 'next/link';
import { resolveOfficialCourseQueryLink } from '@campus/shared/src/courseCatalogCapability';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { campusServiceHref } from '@/lib/campusNavigation';
import { getSchoolLearningEntry } from '@campus/shared/src/schoolLearningPlatforms';
import styles from './academic.module.css';
import { ExternalMark } from '@/components/ExternalMark';

export function SchoolLearningLinks({ schoolId, schoolName, courseSearch, integrated = false }: {
  schoolId: string;
  schoolName: string;
  courseSearch?: string;
  integrated?: boolean;
}) {
  const entry = getSchoolLearningEntry(schoolId, schoolName);
  const workspaceAvailable = integrated && schoolId === 'pu';
  const catalog = entry && courseSearch !== undefined ? resolveOfficialCourseQueryLink(schoolId) : null;
  return (
    <section className={styles.status}>
      <h2>{schoolName}的學習平臺</h2>
      {workspaceAvailable ? (
        <p>連接靜宜帳號後，即可在 nuni 查看課程、作業、公告與教材。</p>
      ) : entry?.kind === 'platform' ? (
        <p>{entry.links.length > 1 ? '請選擇授課老師使用的平臺，登入後查看作業、公告與教材。' : '前往校方平臺，登入後查看作業、公告與教材。'}</p>
      ) : entry?.kind === 'website' ? (
        <p>可從學校官網查找數位學習平臺或學生專區。</p>
      ) : (
        <p>目前尚無可核對的校方入口，請依授課老師提供的網址進入課堂。</p>
      )}
      {(entry || courseSearch !== undefined) && (
        <div className={styles.actions}>
          {workspaceAvailable ? <Link className="btn primary" href={tronClassWorkspaceHref()}>開啟我的玩課雲課程</Link> : entry?.links.map(({ label, url }) => (
            <a key={url} className="btn" href={url} target="_blank" rel="noopener noreferrer">{label}<ExternalMark /></a>
          ))}
          {catalog && <a className="btn" href={catalog.url} target="_blank" rel="noopener noreferrer">{catalog.label}<ExternalMark /></a>}
          {courseSearch !== undefined && (
            <Link className="btn" href={campusServiceHref('/import?kind=timetable', courseSearch)}>匯入我的課表</Link>
          )}
        </div>
      )}
    </section>
  );
}

/** The integrated and legacy school-login sessions are independent. Never
 * suggest that a legacy read failure invalidates an existing nuni binding. */
export function TronClassWorkspaceEntry() {
  return (
    <section className={styles.status} aria-label="nuni 玩課雲工作區">
      <h2>在 nuni 查看玩課雲</h2>
      <p>已經在 nuni 連接過 TronClass 帳號？直接開啟工作區，系統會先確認現有連接，不必先重新綁定。</p>
      <div className={styles.actions}>
        <Link className="btn primary" href="/tronclass">開啟 TronClass 工作區</Link>
      </div>
      <p className={styles.note}>下方是獨立的校方唯讀入口。它的登入或讀取失敗，不代表 nuni 工作區的連接已失效。</p>
    </section>
  );
}
