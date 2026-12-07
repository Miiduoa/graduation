import { Skeleton, SkeletonText } from '@/components/ui/Skeleton';
import styles from './Admin.module.css';

/**
 * Placeholder shaped like the admin gate and login cards while the session is checked.
 * The label is the only thing announced; the blocks are decorative.
 */
export function AdminGateSkeleton({ label }: { label: string }) {
  return (
    <div className={styles.gateSkeleton} role="status">
      <span className={styles.srOnly}>{label}</span>
      <Skeleton width="46%" height="28px" />
      <SkeletonText lines={2} lastLineWidth="70%" />
      <div className={styles.gateSkeletonActions}>
        <Skeleton width="132px" height="44px" borderRadius="var(--radius-sm)" />
        <Skeleton width="96px" height="44px" borderRadius="var(--radius-sm)" />
      </div>
    </div>
  );
}
