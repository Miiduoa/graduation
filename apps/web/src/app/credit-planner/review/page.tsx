'use client';

import { AcademicPage } from '@/components/academic/AcademicPage';
import { CreditTranscriptReview } from '@/components/academic/CreditTranscriptReview';

export default function CreditTranscriptReviewPage() {
  return <AcademicPage kind="grades" title="學分採計核對" closedAlternative="尚未取得成績">
    {(snapshot) => <CreditTranscriptReview snapshot={snapshot} />}
  </AcademicPage>;
}
