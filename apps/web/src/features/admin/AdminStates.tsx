import { Skeleton, SkeletonText } from '@/components/ui/Skeleton';
import styles from './Admin.module.css';

/**
 * Placeholder shaped like the admin gate and login cards while the session is checked.
 * The label is the only thing announced; the blocks are decorative.
 *
 * Kept local rather than `PageSkeleton shape="panel"`: it copies the admin
 * card's own box (26px padding, xs radius, filled surface, 28px title), so the
 * real card replaces it without shifting. PageSkeleton's panel is the service
 * card shape (20px padding, regular radius).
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
