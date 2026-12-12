import type { AnchorHTMLAttributes } from 'react';
// Next router boundary only; product links, labels and destinations stay intact.
export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} />;
}
