'use client';

import { LtiToolsWorkspace } from './LtiToolsWorkspace';

/** 外部教學工具（LTI 1.3）登記；權限由 lms-admin layout 的 RequireAdmin 把關。 */
export default function LtiToolsPage() {
  return <LtiToolsWorkspace />;
}
