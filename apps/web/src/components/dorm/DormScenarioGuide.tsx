import { DORM_SCENARIOS } from '@/lib/dormScenario';
import styles from './DormScenarioGuide.module.css';
export function DormScenarioGuide() {
 return (
  <section aria-label="宿舍情境指南" className={styles.guide}>
   <h3>宿舍情境指南</h3>
   <p>依角色關係整理常見情境；本機備忘不等同向校方送出申請，正式申請請走宿舍工作流程。</p>
   <ul className={styles.list}>
    {DORM_SCENARIOS.map((s) => (
     <li key={s.id} className={styles.card}>
      <strong>{s.title}</strong>
      <ol>{s.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <small>{s.privacy}</small>
     </li>
    ))}
   </ul>
  </section>
 );
}
