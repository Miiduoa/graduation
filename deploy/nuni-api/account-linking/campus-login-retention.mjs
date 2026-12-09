// Keep cancellation receipts beyond the longest delivered session lifetime.
// This deletes only temporary transactions; normal account/session cleanup stays authoritative.
export const CAMPUS_LOGIN_RETENTION_BATCH = 100;
export const CAMPUS_LOGIN_RECOVERY_SECONDS = 24 * 60 * 60;

export async function purgeCampusLoginTransactions(db, { limit = CAMPUS_LOGIN_RETENTION_BATCH } = {}) {
  if (typeof db?.transaction !== "function" || !Number.isInteger(limit) || limit < 1 || limit > 500)
    throw new Error("Campus login retention dependencies invalid");
  return db.transaction(async tx => {
    // Bound table/DDL contention as well as the work performed per invocation.
    await tx.query("SET LOCAL lock_timeout = '1s'");
    await tx.query("SET LOCAL statement_timeout = '5s'");
    const deleted = await tx.query(`/* campus:retention */
      WITH expired AS (
        SELECT receipt.token_sha256 FROM platform_campus_login_transactions AS receipt
        WHERE expires_at <= statement_timestamp() - interval '24 hours'
          AND (consumed_at IS NULL OR consumed_at <= statement_timestamp() - interval '24 hours')
          AND (delivered_at IS NULL OR delivered_at <= statement_timestamp() - interval '24 hours')
          AND NOT EXISTS (
            SELECT 1 FROM platform_account_sessions AS session
            WHERE session.token_sha256=receipt.created_session_sha256 AND session.expires_at>statement_timestamp()
          )
        ORDER BY expires_at, receipt.token_sha256 LIMIT $1 FOR UPDATE OF receipt SKIP LOCKED
      )
      DELETE FROM platform_campus_login_transactions AS receipt
      USING expired WHERE receipt.token_sha256=expired.token_sha256 RETURNING 1`, [limit]);
    // Include locked rows in backlog detection. A busy receipt must not make a
    // cleanup sweep look complete while another process is still using it.
    const remaining = await tx.query(`/* campus:retention-backlog */ SELECT EXISTS (
      SELECT 1 FROM platform_campus_login_transactions AS receipt
      WHERE expires_at <= statement_timestamp() - interval '24 hours'
        AND (consumed_at IS NULL OR consumed_at <= statement_timestamp() - interval '24 hours')
        AND (delivered_at IS NULL OR delivered_at <= statement_timestamp() - interval '24 hours')
        AND NOT EXISTS (
          SELECT 1 FROM platform_account_sessions AS session
          WHERE session.token_sha256=receipt.created_session_sha256 AND session.expires_at>statement_timestamp()
        )
    ) AS has_more`);
    if (!Array.isArray(deleted.rows) || deleted.rows.length > limit ||
        remaining.rows?.length !== 1 || typeof remaining.rows[0].has_more !== "boolean")
      throw new Error("Campus login retention result invalid");
    return { deleted: deleted.rows.length, hasMore: remaining.rows[0].has_more };
  });
}
