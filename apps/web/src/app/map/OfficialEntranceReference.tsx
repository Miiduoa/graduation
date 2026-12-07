import { useId } from 'react';
import type { CampusMapPlaceLike } from '@campus/shared/src/providenceCampus';
import { providenceEntranceReference } from '@campus/shared/src/providenceEntranceReferences';
import { ExternalMark } from '@/components/ExternalMark';
import styles from './OfficialEntranceReference.module.css';

type Props = {
  schoolId: string;
  location: CampusMapPlaceLike;
  locations: readonly CampusMapPlaceLike[];
  headingLevel?: 3 | 4;
};

/** Published position descriptions supplement the building marker; they do not
 * create an entrance coordinate, an access guarantee or a navigable path. */
export default function OfficialEntranceReference({
  schoolId,
  location,
  locations,
  headingLevel = 3,
}: Props) {
  const statusId = useId();
  const reference = providenceEntranceReference(schoolId, location, locations);
  if (!reference) return null;
  const Heading = headingLevel === 4 ? 'h4' : 'h3';

  return (
    <section className={styles.reference} aria-label="校方出入口參考" aria-describedby={statusId}>
      <Heading className={styles.heading}>校方出入口參考</Heading>
      <p className={styles.label}>校方設施表的「避難層出入口」：</p>
      <ul className={styles.positions} aria-label="校方列出的出入口位置">
        {reference.positions.map((position) => <li key={position}>{position}</li>)}
      </ul>
      <p id={statusId} className={styles.status}>
        避難層出入口不代表日常或無障礙通行已確認。入口座標與當日開放狀態尚未核實，導航仍以目前的建築標記為目的地，請依現場標示確認。
      </p>
      <details key={`${schoolId}:${location.id}`} className={styles.details}>
        <summary className={styles.summary}>來源與說明</summary>
        <p className={styles.building}>{reference.sourceBuildingName}</p>
        {/* The span keeps the label and mark in one inline run; the link is a flex box. */}
        <a className={styles.source} href={reference.sourceUrl} target="_blank" rel="noopener noreferrer">
          <span>查看校方原表（PDF 第 {reference.page} 頁）<ExternalMark /></span>
        </a>
        <p className={styles.metadata}>
          查閱日期：<time dateTime={reference.retrievedAt}>{reference.retrievedAt}</time>；原表未註明更新日期。
        </p>
      </details>
    </section>
  );
}
