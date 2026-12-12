/** Runs inside ClassWorkspaceService's existing assignment FOR UPDATE transaction.
 * The conflict branch never updates a prior body or a submitted file index.
 */
export interface FirstSubmissionSql {
  query<Row = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}
export const FIRST_ASSIGNMENT_SUBMISSION_SQL = `INSERT INTO class_workspace_assignment_submissions
  (assignment_id, platform_account_id, body)
  SELECT $1, $2, $3
  WHERE NOT EXISTS (SELECT 1 FROM class_assignment_submission_files
    WHERE assignment_id = $1 AND platform_account_id = $2 AND submitted_at IS NOT NULL)
  ON CONFLICT (assignment_id, platform_account_id) DO NOTHING
  RETURNING assignment_id`;

export async function insertFirstAssignmentSubmission(
  tx: FirstSubmissionSql, accountId: string, assignmentId: string, body: string,
): Promise<boolean> {
  const result = await tx.query(FIRST_ASSIGNMENT_SUBMISSION_SQL, [assignmentId, accountId, body]);
  return result.rows.length === 1;
}
