export async function consumeApiRateLimit(db: D1Database, scope: string, limit: number) {
  const now = Date.now();
  const bucket = new Date(now).toISOString().slice(0, 16);
  const expiresAt = now + 2 * 60 * 1000;
  await db
    .prepare(
      `INSERT INTO rate_limits (scope, bucket, count, expires_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(scope, bucket) DO UPDATE SET count = count + 1`,
    )
    .bind(scope, bucket, expiresAt)
    .run();
  const row = await db.prepare('SELECT count FROM rate_limits WHERE scope = ? AND bucket = ?').bind(scope, bucket).first<{ count: number }>();
  return (row?.count ?? limit + 1) <= limit;
}
