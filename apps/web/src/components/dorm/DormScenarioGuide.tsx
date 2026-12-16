import { DORM_SCENARIOS } from '@/lib/dormScenario';
export function DormScenarioGuide() {
 return (
  <section aria-label="宿舍情境指南">
   <h3>宿舍情境指南</h3>
   <p>依角色關係整理常見情境；本機備忘不等同向校方送出申請，正式申請請走宿舍工作流程。</p>
   <ul>
    {DORM_SCENARIOS.map((s) => (
     <li key={s.id}>
      <strong>{s.title}</strong>
      <ol>{s.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <small>{s.privacy}</small>
     </li>
    ))}
   </ul>
  </section>
 );
}
