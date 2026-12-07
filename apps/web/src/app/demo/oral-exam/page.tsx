import { Suspense } from 'react';
import { StatusView } from '@/components/ui/StatusView';
import { OralExamPlayground } from './OralExamPlayground';

export default function OralExamDemoPage() {
  return (
    <Suspense fallback={<StatusView kind="loading" title="正在載入口試示範工作區…" />}>
      <OralExamPlayground />
    </Suspense>
  );
}
