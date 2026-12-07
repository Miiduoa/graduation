import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import SchoolCoursesPage from './SchoolCoursesClient';

// The integration flag is read per request, never inlined at build time.
export const dynamic = 'force-dynamic';

export default function Page() {
  return <SchoolCoursesPage integrationEnabled={isTronClassIntegrationEnabled()} />;
}
