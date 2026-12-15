'use client';

import { useId } from 'react';
import type { MerchantOpeningPlan, MerchantOpeningStageId } from '@campus/shared/src/merchantOpening';
import { Button } from '@/components/ui/Button';
import styles from './MerchantOpeningChecklist.module.css';

export function MerchantOpeningChecklist({
  plan,
  selected,
  disabled = false,
  onSelect,
}: {
  plan: MerchantOpeningPlan;
  selected: MerchantOpeningStageId;
  disabled?: boolean;
  onSelect: (stage: MerchantOpeningStageId) => void;
}) {
  const id = useId();
  const next = plan.stages.find((stage) => stage.id === plan.nextStage);
  return (
    <section className={styles.checklist} aria-labelledby={`${id}-title`}>
      <div className={styles.header}>
        <h3 id={`${id}-title`}>開店準備</h3>
        {next && selected !== next.id && (
          <Button type="button" disabled={disabled} onClick={() => onSelect(next.id)}>
            繼續{next.label}
          </Button>
        )}
      </div>
      <ol className={styles.steps} aria-label="開店步驟">
        {plan.stages.map((stage, index) => {
          const status = stage.complete ? '已完成' : stage.id === plan.nextStage ? '待完成' : '尚未完成';
          // Blocked stages can still be inspected. The workspace guards the write itself.
          return (
            <li key={stage.id} data-complete={stage.complete || undefined}>
              <Button
                type="button"
                className={styles.step}
                disabled={disabled}
                aria-label={`前往${stage.label}`}
                aria-current={selected === stage.id ? 'step' : undefined}
                aria-describedby={`${id}-${stage.id}-status`}
                onClick={() => onSelect(stage.id)}
              >
                <span className={styles.number} aria-hidden="true">{index + 1}</span>
                <span>{stage.label}</span>
                <span className={styles.state} id={`${id}-${stage.id}-status`}>{status}</span>
              </Button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
