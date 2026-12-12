import type { Metadata } from 'next';
import { WalletPage } from './WalletPage';

export const metadata: Metadata = {
  title: '校園錢包',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function Page() {
  return <WalletPage />;
}
