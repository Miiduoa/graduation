'use client';
import { QrCameraScanner } from '@/components/QrCameraScanner';
export function ClubScanner({ onCode }: { onCode: (code: string) => void }) {
  return <QrCameraScanner mode="club" onCode={onCode} />;
}
