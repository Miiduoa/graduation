import type { ComponentProps } from 'react';

// Next routing is the only substituted product import. Navigation still uses
// an actual browser URL; the account form's location.replace is never mocked.
export default function Link(props: ComponentProps<'a'>) {
  return <a {...props} />;
}
