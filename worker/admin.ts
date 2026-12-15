import { Hono, type Context } from 'hono';
import type { Env, Variables } from './types';
import { verifyFirebaseIdToken } from './firebase-auth';
import { currentPeriod, jsonError, organisationLimits, randomId } from './utils';
import { consumeRateLimit, currentRateLimitCount } from './rate-limit';

export const adminApp = new Hono<{ Bindings: Env; Variables: Variables }>();
const EVENT_RETENTION = 365 * 24 * 60 * 60 * 1000;
const AUDIT_RETENTION = EVENT_RETENTION;
const SESSION_TTL = 12 * 60 * 60 * 1000;
const encoder = new TextEncoder();
const reportDay = (timestamp: number) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp));

function base32(bytes: Uint8Array) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(value: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, buffer = 0;
  const bytes: number[] = [];
  for (const char of value.replace(/=+$/g, '').toUpperCase()) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error('invalid_base32');
    buffer = (buffer << 5) | digit; bits += 5;
    if (bits >= 8) { bytes.push((buffer >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(bytes);
}

async function totp(secret: string, timestamp = Date.now()) {
  const counter = Math.floor(timestamp / 30000);
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const key = await crypto.subtle.importKey('raw', decodeBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, message));
  const offset = signature[signature.length - 1]! & 15;
  const binary = ((signature[offset]! & 127) << 24) | (signature[offset + 1]! << 16) | (signature[offset + 2]! << 8) | signature[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, '0');
}

async function verifyTotp(secret: string, code: string) {
  if (!/^\d{6}$/.test(code)) return false;
  for (const skew of [-30000, 0, 30000]) if ((await totp(secret, Date.now() + skew)) === code) return true;
  return false;
}

async function sha(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function totpCipherKey(env: Env) {
  if (!env.ADMIN_TOTP_ENCRYPTION_KEY) throw new Error('admin_totp_encryption_key_missing');
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(env.ADMIN_TOTP_ENCRYPTION_KEY));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
}

async function encryptTotpSecret(env: Env, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await totpCipherKey(env),encoder.encode(secret)));
  const encode = (bytes:Uint8Array) => btoa(String.fromCharCode(...bytes));
  return `v1:${encode(iv)}:${encode(ciphertext)}`;
}

async function decryptTotpSecret(env: Env, stored: string) {
  const [version,ivText,cipherText] = stored.split(':');
  if(version!=='v1'||!ivText||!cipherText) throw new Error('invalid_encrypted_totp_secret');
  const decode=(value:string)=>Uint8Array.from(atob(value),(char)=>char.charCodeAt(0));
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(ivText)},await totpCipherKey(env),decode(cipherText));
  return new TextDecoder().decode(plaintext);
}

function randomToken(size = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function configuredAdmins(env: Env) {
  return new Set((env.ADMIN_EMAILS ?? '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
}

async function identity(c: Context<{ Bindings: Env; Variables: Variables }>) {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw new Error('authentication_required');
  const claims = await verifyFirebaseIdToken(token, c.env.FIREBASE_PROJECT_ID);
  if (!claims.email_verified) throw new Error('admin_email_unverified');
  return { email: claims.email.toLowerCase(), uid: claims.sub, name: claims.name ?? null, token };
}

adminApp.use('*', async (c, next) => { c.header('Cache-Control', 'private, no-store'); await next(); });

adminApp.post('/auth/bootstrap', async (c) => {
  let id;
  try { id = await identity(c); } catch { return jsonError(c, 401, 'authentication_required', 'Sign in with an authorized admin account.'); }
  const existing = await c.env.DB.prepare('SELECT active,totp_secret FROM admin_users WHERE email=?').bind(id.email).first<{ active:number; totp_secret:string|null }>();
  if (existing ? !existing.active : !configuredAdmins(c.env).has(id.email)) return jsonError(c, 403, 'not_admin', 'This account is not on the admin allowlist.');
  const now = Date.now();
  await c.env.DB.prepare('INSERT OR IGNORE INTO admin_users (email, firebase_uid, display_name, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
    .bind(id.email, id.uid, id.name, now, now).run();
  await c.env.DB.prepare('UPDATE admin_users SET firebase_uid = ?, display_name = ?, updated_at = ? WHERE email = ? AND active = 1')
    .bind(id.uid, id.name, now, id.email).run();
  const admin = await c.env.DB.prepare('SELECT totp_secret, active FROM admin_users WHERE email = ?').bind(id.email).first<{ totp_secret: string | null; active: number }>();
  if (!admin?.active) return jsonError(c, 403, 'admin_disabled', 'Admin access is disabled.');
  if (admin.totp_secret && !admin.totp_secret.startsWith('pending:')) return c.json({ enrolled: true });
  if (admin.totp_secret?.startsWith('pending:')) {
    const secret = await decryptTotpSecret(c.env,admin.totp_secret.slice('pending:'.length));
    return c.json({ enrolled: false, secret, otpauth_uri: `otpauth://totp/InboxRhino:${encodeURIComponent(id.email)}?secret=${secret}&issuer=InboxRhino&algorithm=SHA1&digits=6&period=30` });
  }
  const secret = base32(crypto.getRandomValues(new Uint8Array(20)));
  await c.env.DB.prepare('UPDATE admin_users SET totp_secret = ?, updated_at = ? WHERE email = ?').bind(`pending:${await encryptTotpSecret(c.env,secret)}`, now, id.email).run();
  return c.json({ enrolled: false, secret, otpauth_uri: `otpauth://totp/InboxRhino:${encodeURIComponent(id.email)}?secret=${secret}&issuer=InboxRhino&algorithm=SHA1&digits=6&period=30` });
});

adminApp.post('/auth/verify', async (c) => {
  let id; let body: { code?: string };
  try { id = await identity(c); body = await c.req.json(); } catch { return jsonError(c, 401, 'authentication_required', 'Sign in and enter your authenticator code.'); }
  const admin = await c.env.DB.prepare('SELECT totp_secret, recovery_codes_json, active FROM admin_users WHERE email = ? AND firebase_uid = ?').bind(id.email, id.uid).first<{ totp_secret: string | null; recovery_codes_json: string | null; active: number }>();
  if (!admin?.active || !admin.totp_secret || admin.totp_secret.startsWith('pending:')) return jsonError(c, 403, 'totp_setup_required', 'Set up TOTP before opening the admin console.');
  if (await currentRateLimitCount(c.env.DB, `admin-mfa:${id.email}`, 15 * 60 * 1000) >= 5) return jsonError(c, 429, 'mfa_rate_limited', 'Too many verification attempts. Try again later.');
  let valid = await verifyTotp(await decryptTotpSecret(c.env,admin.totp_secret), body.code ?? '');
  if (!valid && body.code && admin.recovery_codes_json) {
    const hashes = JSON.parse(admin.recovery_codes_json) as string[];
    const codeHash = await sha(body.code.trim().toUpperCase());
    if (hashes.includes(codeHash)) {
      valid = true;
      await c.env.DB.prepare('UPDATE admin_users SET recovery_codes_json = ?, updated_at = ? WHERE email = ?').bind(JSON.stringify(hashes.filter((hash) => hash !== codeHash)), Date.now(), id.email).run();
    }
  }
  if (!valid) { const attempt=await consumeRateLimit(c.env.DB,`admin-mfa:${id.email}`,5,15*60*1000); if(!attempt.allowed)c.header('Retry-After',String(attempt.retryAfterSeconds)); return jsonError(c, attempt.allowed?401:429, attempt.allowed?'invalid_totp':'mfa_rate_limited', attempt.allowed?'The authenticator or recovery code is invalid.':'Too many verification attempts. Try again later.'); }
  const token = randomToken(); const now = Date.now();
  await c.env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(now).run();
  await c.env.DB.prepare('INSERT INTO admin_sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha(token), id.email, now, now + SESSION_TTL).run();
  return c.json({ session_token: token, expires_at: now + SESSION_TTL });
});

adminApp.post('/auth/confirm-totp', async (c) => {
  let id; let body: { code?: string };
  try { id = await identity(c); body = await c.req.json(); } catch { return jsonError(c, 401, 'authentication_required', 'Sign in with an authorized admin account.'); }
  const row = await c.env.DB.prepare('SELECT totp_secret, active FROM admin_users WHERE email = ? AND firebase_uid = ?').bind(id.email, id.uid).first<{ totp_secret: string | null; active: number }>();
  if (!row?.active || !row.totp_secret?.startsWith('pending:')) return jsonError(c, 409, 'totp_enrollment_not_pending', 'TOTP enrollment is not pending.');
  if(await currentRateLimitCount(c.env.DB,`admin-enroll:${id.email}`,15*60*1000)>=5)return jsonError(c,429,'mfa_rate_limited','Too many verification attempts. Try again later.');
  const secret = await decryptTotpSecret(c.env,row.totp_secret.slice('pending:'.length));
  if (!(await verifyTotp(secret, body.code ?? ''))) {const attempt=await consumeRateLimit(c.env.DB,`admin-enroll:${id.email}`,5,15*60*1000); if(!attempt.allowed)c.header('Retry-After',String(attempt.retryAfterSeconds));return jsonError(c,attempt.allowed?422:429,attempt.allowed?'invalid_totp':'mfa_rate_limited',attempt.allowed?'Enter the current six-digit code from your authenticator.':'Too many verification attempts. Try again later.');}
  const recovery = Array.from({ length: 8 }, () => randomToken(5).toUpperCase());
  const hashes = await Promise.all(recovery.map(sha));
  await c.env.DB.prepare('UPDATE admin_users SET totp_secret = ?, recovery_codes_json = ?, updated_at = ? WHERE email = ?')
    .bind(await encryptTotpSecret(c.env,secret), JSON.stringify(hashes), Date.now(), id.email).run();
  const sessionToken = randomToken(); const now = Date.now();
  await c.env.DB.prepare('INSERT INTO admin_sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha(sessionToken), id.email, now, now + SESSION_TTL).run();
  return c.json({ recovery_codes: recovery, session_token: sessionToken, expires_at: now + SESSION_TTL });
});

adminApp.use('/*', async (c, next) => {
  // When mounted at /admin, Hono may expose the full path here. Keep the
  // bootstrap and TOTP enrollment endpoints reachable before an admin session
  // exists, regardless of whether the mount prefix is present.
  if (c.req.path.startsWith('/auth/') || c.req.path.startsWith('/admin/auth/')) return next();
  let id;
  try { id = await identity(c); } catch { return jsonError(c, 401, 'authentication_required', 'Sign in again to access admin tools.'); }
  const sessionToken = c.req.header('X-Admin-Session') ?? '';
  if (!sessionToken) return jsonError(c, 401, 'admin_mfa_required', 'Complete TOTP verification to continue.');
  const row = await c.env.DB.prepare('SELECT s.email, s.expires_at, a.active FROM admin_sessions s JOIN admin_users a ON a.email = s.email WHERE s.token_hash = ? AND s.email = ?')
    .bind(await sha(sessionToken), id.email).first<{ email: string; expires_at: number; active: number }>();
  if (!row || !row.active || row.expires_at <= Date.now()) return jsonError(c, 401, 'admin_session_expired', 'Complete TOTP verification to continue.');
  c.set('adminEmail', row.email);
  await next();
});

async function audit(c: Context<{ Bindings: Env; Variables: Variables }>, action: string, targetId: string | null = null, details?: unknown) {
  const now = Date.now();
  await c.env.DB.prepare('INSERT INTO admin_audit (id, actor_email, action, target_id, request_id, created_at, expires_at, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(randomId('audit'), c.get('adminEmail'), action, targetId, c.get('requestId'), now, now + AUDIT_RETENTION, details === undefined ? null : JSON.stringify(details)).run();
}

adminApp.get('/overview', async (c) => {
  const from = Number(c.req.query('from') ?? Date.now() - 7 * 86400000);
  const to = Number(c.req.query('to') ?? Date.now());
  if (!Number.isFinite(from) || !Number.isFinite(to) || from > to || to - from > 366 * 86400000) return jsonError(c, 422, 'invalid_range', 'Choose a valid date range up to one year.');
  const dayFrom = reportDay(from);
  const dayTo = reportDay(to);
  const [users, orgs, events, daily, endpoint, inboxes, activeAccounts] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) total, SUM(CASE WHEN created_at BETWEEN ? AND ? THEN 1 ELSE 0 END) signups FROM users').bind(from, to).first(),
    c.env.DB.prepare('SELECT COUNT(*) total FROM organisations').first(),
    c.env.DB.prepare("SELECT 'console' category,event_name,route,SUM(event_count) count FROM daily_console_counts WHERE day BETWEEN ? AND ? GROUP BY event_name,route").bind(dayFrom,dayTo).all(),
    c.env.DB.prepare('SELECT day, SUM(message_count) count FROM daily_message_counts WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day').bind(dayFrom, dayTo).all(),
    c.env.DB.prepare('SELECT route,status_code/100 status_class,SUM(request_count) count FROM daily_api_counts WHERE day BETWEEN ? AND ? GROUP BY route,status_class ORDER BY count DESC LIMIT 100').bind(dayFrom, dayTo).all(),
    c.env.DB.prepare("SELECT COUNT(*) active FROM inboxes WHERE status = 'active'").first(),
    c.env.DB.prepare(`SELECT COUNT(DISTINCT account_id) active FROM admin_events WHERE account_id IS NOT NULL AND created_at BETWEEN ? AND ? AND ((category='api' AND status_code>=200 AND status_code<400) OR (category='console' AND event_name<>'page_view'))`).bind(from,to).first(),
  ]);
  await audit(c, 'overview.read');
  return c.json({ from, to, users, organisations: orgs, active_accounts: activeAccounts, active_inboxes: inboxes, events: events.results, daily_messages: daily.results, endpoints: endpoint.results, timezone: 'Asia/Kolkata' });
});

adminApp.get('/accounts', async (c) => {
  const search = (c.req.query('q') ?? '').trim().slice(0, 100);
  const plan = c.req.query('plan'); const country = c.req.query('country');
  const rows = await c.env.DB.prepare(`SELECT o.id, o.name organisation, o.plan, o.signup_country, o.created_at,
    GROUP_CONCAT(COALESCE(u.admin_email_override,u.email), ', ') emails, GROUP_CONCAT(COALESCE(u.admin_display_name_override,u.display_name,''), ', ') display_names, GROUP_CONCAT(COALESCE(u.admin_email_verified_override,u.email_verified), ', ') verified_states,
    MAX(u.last_login_at) last_login_at, COUNT(DISTINCT CASE WHEN i.status='active' THEN i.id END) active_inboxes,
    COALESCE(MAX(uc.received_count), 0) emails_received,
    MAX(COALESCE((SELECT MAX(day) FROM daily_api_counts WHERE account_id=o.id),''),COALESCE((SELECT MAX(day) FROM daily_console_counts WHERE account_id=o.id),'')) last_activity
    FROM organisations o LEFT JOIN organisation_members m ON m.organisation_id=o.id LEFT JOIN users u ON u.id=m.user_id
    LEFT JOIN inboxes i ON i.organisation_id=o.id LEFT JOIN usage_counters uc ON uc.organisation_id=o.id AND uc.period_start=?
    WHERE (?='' OR o.name LIKE '%'||?||'%' OR COALESCE(u.admin_email_override,u.email) LIKE '%'||?||'%') AND (? IS NULL OR o.plan=?) AND (? IS NULL OR o.signup_country=?)
    GROUP BY o.id ORDER BY o.created_at DESC LIMIT 500`)
    .bind(currentPeriod().key, search, search, search, plan ?? null, plan ?? null, country ?? null, country ?? null).all();
  await audit(c, 'accounts.list.read');
  const data=await Promise.all(rows.results.map(async(row)=>({...row,limits:await organisationLimits(c.env.DB,String(row.id))})));
  return c.json({ data });
});

adminApp.get('/accounts/:id', async (c) => {
  const id = c.req.param('id');
  const to=Number(c.req.query('to')??Date.now()); const from=Number(c.req.query('from')??to-7*86400000);
  if(!Number.isFinite(from)||!Number.isFinite(to)||from>to||to-from>366*86400000)return jsonError(c,422,'invalid_range','Choose a valid date range up to one year.');
  const fromDay=reportDay(from); const toDay=reportDay(to);
  const account = await c.env.DB.prepare(`SELECT o.id, o.name organisation, o.plan, o.signup_country, o.created_at,
    GROUP_CONCAT(DISTINCT COALESCE(u.admin_email_override,u.email)) emails, GROUP_CONCAT(DISTINCT COALESCE(u.admin_display_name_override,u.display_name,'')) display_names, GROUP_CONCAT(DISTINCT COALESCE(u.admin_email_verified_override,u.email_verified)) verified_states,
    MAX(u.last_login_at) last_login_at, (SELECT COUNT(*) FROM inboxes WHERE organisation_id=o.id AND status='active') active_inboxes,
    (SELECT COALESCE(received_count,0) FROM usage_counters WHERE organisation_id=o.id AND period_start=?) emails_received,
    MAX(COALESCE((SELECT MAX(day) FROM daily_api_counts WHERE account_id=o.id),''),COALESCE((SELECT MAX(day) FROM daily_console_counts WHERE account_id=o.id),'')) last_activity
    FROM organisations o LEFT JOIN organisation_members m ON m.organisation_id=o.id LEFT JOIN users u ON u.id=m.user_id WHERE o.id=? GROUP BY o.id`).bind(currentPeriod().key,id).first();
  if (!account) return jsonError(c, 404, 'account_not_found', 'Account not found.');
  const [keys, counts, activity, apiSummary, consoleSummary, override] = await Promise.all([
    c.env.DB.prepare('SELECT id,name,prefix,created_at,last_used_at,revoked_at FROM api_keys WHERE organisation_id=? ORDER BY created_at DESC').bind(id).all(),
    c.env.DB.prepare('SELECT day,message_count,most_recent_received_at FROM daily_message_counts WHERE organisation_id=? AND day BETWEEN ? AND ? ORDER BY day DESC').bind(id,fromDay,toDay).all(),
    c.env.DB.prepare('SELECT category,event_name,route,method,status_code,duration_ms,created_at FROM admin_events WHERE account_id=? AND expires_at>? AND created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 500').bind(id, Date.now(),from,to).all(),
    c.env.DB.prepare('SELECT route,method,api_key_id,SUM(request_count) request_count,SUM(CASE WHEN status_code>=400 THEN request_count ELSE 0 END) errors,CAST(SUM(total_duration_ms)*1.0/SUM(request_count) AS INTEGER) average_latency_ms FROM daily_api_counts WHERE account_id=? AND day BETWEEN ? AND ? GROUP BY route,method,api_key_id ORDER BY request_count DESC LIMIT 100').bind(id,fromDay,toDay).all(),
    c.env.DB.prepare('SELECT day,route,event_name,event_count FROM daily_console_counts WHERE account_id=? AND day BETWEEN ? AND ? ORDER BY day DESC').bind(id,fromDay,toDay).all(),
    c.env.DB.prepare('SELECT plan,inbox_limit,email_limit,quota_expires_at,plan_effective_at,disabled FROM account_overrides WHERE organisation_id=?').bind(id).first(),
  ]);
  await audit(c, 'account.detail.read', id);
  return c.json({ account, limits:await organisationLimits(c.env.DB,id), from,to,api_keys: keys.results, daily_messages: counts.results, activity: activity.results, api_summary:apiSummary.results, console_summary:consoleSummary.results, override });
});

adminApp.get('/admins', async (c) => {
  const rows = await c.env.DB.prepare('SELECT email,display_name,active,created_at,updated_at,CASE WHEN totp_secret IS NULL OR totp_secret LIKE \'pending:%\' THEN 0 ELSE 1 END totp_enabled FROM admin_users ORDER BY email').all();
  await audit(c, 'admins.list.read');
  return c.json({ data: rows.results, bootstrap_emails: [...configuredAdmins(c.env)] });
});

adminApp.get('/audit', async (c) => {
  const limit=Math.min(200,Math.max(1,Number(c.req.query('limit')??100)));
  const rows=await c.env.DB.prepare('SELECT actor_email,action,target_id,request_id,created_at,details_json FROM admin_audit WHERE expires_at>? ORDER BY created_at DESC LIMIT ?').bind(Date.now(),limit).all();
  await audit(c,'audit.list.read');
  return c.json({data:rows.results});
});

adminApp.post('/admins', async (c) => {
  const body = await c.req.json<{ email?: string; reason?:string }>();
  const email = body.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonError(c, 422, 'invalid_email', 'Enter a valid admin email address.');
  if(!body.reason?.trim()) return jsonError(c,422,'reason_required','Provide a reason for adding an admin.');
  const now = Date.now();
  await c.env.DB.prepare(`INSERT INTO admin_users (email, active, created_at, updated_at) VALUES (?, 1, ?, ?)
    ON CONFLICT(email) DO UPDATE SET active=1,totp_secret=CASE WHEN admin_users.active=0 THEN NULL ELSE admin_users.totp_secret END,recovery_codes_json=CASE WHEN admin_users.active=0 THEN NULL ELSE admin_users.recovery_codes_json END,updated_at=excluded.updated_at`).bind(email, now, now).run();
  await audit(c, 'admin.add', email,{before:null,after:{email,active:true},reason:body.reason.trim()});
  return c.json({ ok: true });
});

adminApp.delete('/admins/:email', async (c) => {
  const email = decodeURIComponent(c.req.param('email')).toLowerCase();
  const body: {reason?:string}=await c.req.json<{reason?:string}>().catch(()=>({reason:undefined}));
  if (email === c.get('adminEmail')) return jsonError(c, 409, 'cannot_remove_self', 'You cannot remove your own admin access.');
  if(!body.reason?.trim()) return jsonError(c,422,'reason_required','Provide a reason for removing an admin.');
  const before=await c.env.DB.prepare('SELECT email,active FROM admin_users WHERE email=?').bind(email).first();
  await c.env.DB.prepare('UPDATE admin_users SET active=0, updated_at=? WHERE email=?').bind(Date.now(), email).run();
  await c.env.DB.prepare('DELETE FROM admin_sessions WHERE email=?').bind(email).run();
  await audit(c, 'admin.remove', email,{before,after:{email,active:false},reason:body.reason.trim()});
  return c.json({ ok: true });
});

adminApp.post('/admins/:email/reset-totp', async (c) => {
  const email=decodeURIComponent(c.req.param('email')).toLowerCase();
  const body=await c.req.json<{identity_verified?:boolean;reason?:string}>();
  if(!body.identity_verified||!body.reason?.trim()) return jsonError(c,422,'identity_verification_required','Verify the admin’s identity and provide a reason before resetting TOTP.');
  const result=await c.env.DB.prepare('UPDATE admin_users SET totp_secret=NULL,recovery_codes_json=NULL,updated_at=? WHERE email=? AND active=1').bind(Date.now(),email).run();
  if((result.meta.changes??0)===0) return jsonError(c,404,'admin_not_found','Active admin was not found.');
  await c.env.DB.prepare('DELETE FROM admin_sessions WHERE email=?').bind(email).run();
  await audit(c,'admin.totp.reset',email,{reason:body.reason.trim(),identity_verified:true});
  return c.json({ok:true});
});

adminApp.post('/accounts/:id/controls', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ plan?: string | null; inbox_limit?: number | null; email_limit?: number | null; quota_expires_at?: number | null; plan_effective_at?: number | null; disabled?: boolean; reason?: string; action?: string }>();
  if (!body.reason?.trim() || body.reason.length > 500) return jsonError(c, 422, 'reason_required', 'Provide a reason of 500 characters or fewer.');
  const allowedPlans = new Set(['free', 'starter']);
  if (body.plan && !allowedPlans.has(body.plan)) return jsonError(c, 422, 'invalid_plan', 'Plan must be free or starter.');
  for (const limit of [body.inbox_limit, body.email_limit]) if (limit != null && (!Number.isSafeInteger(limit) || limit < 0 || limit > 10_000_000)) return jsonError(c, 422, 'invalid_limit', 'Quota limits must be whole numbers from 0 to 10,000,000.');
  const account = await c.env.DB.prepare('SELECT id FROM organisations WHERE id=?').bind(id).first();
  if (!account) return jsonError(c, 404, 'account_not_found', 'Account not found.');
  const before = await c.env.DB.prepare('SELECT plan,inbox_limit,email_limit,quota_expires_at,plan_effective_at,disabled FROM account_overrides WHERE organisation_id=?').bind(id).first();
  const now = Date.now();
  await c.env.DB.prepare(`INSERT INTO account_overrides (organisation_id,plan,inbox_limit,email_limit,quota_expires_at,plan_effective_at,disabled,updated_at,updated_by)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(organisation_id) DO UPDATE SET plan=excluded.plan,inbox_limit=excluded.inbox_limit,email_limit=excluded.email_limit,quota_expires_at=excluded.quota_expires_at,plan_effective_at=excluded.plan_effective_at,disabled=excluded.disabled,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .bind(id, body.plan ?? null, body.inbox_limit ?? null, body.email_limit ?? null, body.quota_expires_at ?? null, body.plan_effective_at ?? null, body.disabled ? 1 : 0, now, c.get('adminEmail')).run();
  const after = { plan: body.plan ?? null, inbox_limit: body.inbox_limit ?? null, email_limit: body.email_limit ?? null, quota_expires_at: body.quota_expires_at ?? null, plan_effective_at: body.plan_effective_at ?? null, disabled: Boolean(body.disabled) };
  await audit(c, `account.control.${body.action ?? 'update'}`, id, { before, after, reason: body.reason.trim() });
  return c.json({ ok: true, before, after });
});

adminApp.post('/accounts/:id/identity', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ email?: string; display_name?: string; email_verified?: boolean; organisation_name?: string; reason?: string }>();
  if (!body.reason?.trim()) return jsonError(c, 422, 'reason_required', 'Provide a reason for the identity correction.');
  const user = await c.env.DB.prepare('SELECT u.id,COALESCE(u.admin_email_override,u.email) email,COALESCE(u.admin_display_name_override,u.display_name) display_name,COALESCE(u.admin_email_verified_override,u.email_verified) email_verified FROM users u JOIN organisation_members m ON m.user_id=u.id WHERE m.organisation_id=? LIMIT 1').bind(id).first<{id:string;email:string;display_name:string|null;email_verified:number}>();
  if (!user) return jsonError(c, 404, 'account_not_found', 'Account or user was not found.');
  if (body.email !== undefined && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email.trim())) return jsonError(c,422,'invalid_email','Enter a valid email address.');
  const before = user;
  if (body.email !== undefined) await c.env.DB.prepare('UPDATE users SET admin_email_override=? WHERE id=?').bind(body.email.trim().toLowerCase(), user.id).run();
  if (body.email_verified !== undefined) await c.env.DB.prepare('UPDATE users SET admin_email_verified_override=? WHERE id=?').bind(body.email_verified ? 1 : 0, user.id).run();
  if (body.display_name !== undefined) await c.env.DB.prepare('UPDATE users SET admin_display_name_override=? WHERE id=?').bind(body.display_name.trim().slice(0,120) || null, user.id).run();
  if (body.organisation_name !== undefined) await c.env.DB.prepare('UPDATE organisations SET name=? WHERE id=?').bind(body.organisation_name.trim().slice(0,120),id).run();
  const after = await c.env.DB.prepare('SELECT u.id,COALESCE(u.admin_email_override,u.email) email,COALESCE(u.admin_display_name_override,u.display_name) display_name,COALESCE(u.admin_email_verified_override,u.email_verified) email_verified FROM users u WHERE u.id=?').bind(user.id).first();
  await audit(c,'account.identity.correct',id,{before,after,organisation_name:body.organisation_name,reason:body.reason.trim()});
  return c.json({ok:true,after});
});

adminApp.get('/export.csv', async (c) => {
  const detail = c.req.query('detail') === 'daily';
  const plan = c.req.query('plan') || null; const country = c.req.query('country') || null;
  const from = c.req.query('from') ? Number(c.req.query('from')) : Date.now()-7*86400000;
  const to = c.req.query('to') ? Number(c.req.query('to')) : Date.now();
  if (!Number.isFinite(from)||!Number.isFinite(to)||from>to) return jsonError(c,422,'invalid_range','Choose a valid date range.');
  const dayFrom = reportDay(from); const dayTo = reportDay(to);
  let rows: {results:Record<string,unknown>[]} ;
  let keys: string[];
  if(detail){
    const [messages,api,consoleEvents]=await Promise.all([
      c.env.DB.prepare(`SELECT o.id organisation_id,o.name,o.plan,d.day,'emails' metric,NULL route,NULL method,d.message_count count,d.most_recent_received_at,NULL status_code,NULL api_key_id FROM organisations o LEFT JOIN daily_message_counts d ON d.organisation_id=o.id AND d.day BETWEEN ? AND ? WHERE (? IS NULL OR o.plan=?) AND (? IS NULL OR o.signup_country=?) ORDER BY o.created_at DESC,d.day`).bind(dayFrom,dayTo,plan,plan,country,country).all<Record<string,unknown>>(),
      c.env.DB.prepare(`SELECT o.id organisation_id,o.name,o.plan,a.day,'api' metric,a.route,a.method,a.request_count count,NULL most_recent_received_at,a.status_code,a.api_key_id FROM organisations o JOIN daily_api_counts a ON a.account_id=o.id AND a.day BETWEEN ? AND ? WHERE (? IS NULL OR o.plan=?) AND (? IS NULL OR o.signup_country=?) ORDER BY o.created_at DESC,a.day`).bind(dayFrom,dayTo,plan,plan,country,country).all<Record<string,unknown>>(),
      c.env.DB.prepare(`SELECT o.id organisation_id,o.name,o.plan,d.day,'console' metric,d.route,NULL method,d.event_count count,NULL most_recent_received_at,NULL status_code,NULL api_key_id,d.event_name FROM organisations o JOIN daily_console_counts d ON d.account_id=o.id AND d.day BETWEEN ? AND ? WHERE (? IS NULL OR o.plan=?) AND (? IS NULL OR o.signup_country=?) ORDER BY o.created_at DESC,d.day`).bind(dayFrom,dayTo,plan,plan,country,country).all<Record<string,unknown>>()
    ]);
    rows={results:[...messages.results,...api.results,...consoleEvents.results]};
    keys=['organisation_id','name','plan','day','metric','route','method','count','most_recent_received_at','status_code','api_key_id','event_name'];
  }else{
    rows=await c.env.DB.prepare(`SELECT o.id organisation_id,o.name,o.plan,o.signup_country,o.created_at,(SELECT COUNT(*) FROM inboxes i WHERE i.organisation_id=o.id AND i.status='active') active_inboxes,(SELECT COALESCE(SUM(d.message_count),0) FROM daily_message_counts d WHERE d.organisation_id=o.id AND d.day BETWEEN ? AND ?) emails_received,(SELECT COALESCE(SUM(a.request_count),0) FROM daily_api_counts a WHERE a.account_id=o.id AND a.day BETWEEN ? AND ?) api_requests,(SELECT COALESCE(SUM(d.event_count),0) FROM daily_console_counts d WHERE d.account_id=o.id AND d.day BETWEEN ? AND ? AND d.event_name='page_view') page_views,(SELECT COALESCE(SUM(d.event_count),0) FROM daily_console_counts d WHERE d.account_id=o.id AND d.day BETWEEN ? AND ? AND d.event_name<>'page_view') key_actions FROM organisations o WHERE (? IS NULL OR o.plan=?) AND (? IS NULL OR o.signup_country=?) ORDER BY o.created_at DESC`).bind(dayFrom,dayTo,dayFrom,dayTo,dayFrom,dayTo,dayFrom,dayTo,plan,plan,country,country).all<Record<string,unknown>>();
    keys=Object.keys(rows.results[0] ?? { organisation_id: '', name: '', plan: '' });
  }
  const cell = (value: unknown) => { let string = value == null ? '' : String(value); if (/^[=+@\-]/.test(string)) string = `'${string}`; return `"${string.replaceAll('"','""')}"`; };
  const csv = [keys.map(cell).join(','), ...rows.results.map((row) => keys.map((key) => cell(row[key])).join(','))].join('\r\n');
  await audit(c, `export.${detail ? 'daily' : 'summary'}`);
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="inboxrhino-admin-${detail ? 'daily' : 'summary'}.csv"` } });
});

adminApp.post('/events', async (c) => {
  const body = await c.req.json<{ event?: string; route?: string; category?: string; account_id?: string }>();
  const allowed = new Set(['page_view','inbox.create','inbox.delete','message.delete','api_key.create','api_key.revoke','settings.update','support.view','account.view']);
  if (!body.event || !allowed.has(body.event)) return jsonError(c, 422, 'invalid_event', 'Unsupported admin activity event.');
  const now = Date.now();
  await c.env.DB.prepare('INSERT INTO admin_events (id,actor_email,account_id,category,event_name,route,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)')
    .bind(randomId('evt'), c.get('adminEmail'), body.account_id ?? null, body.category ?? 'console', body.event, (body.route ?? '').replace(/[^a-zA-Z0-9/_-]/g,'').slice(0,120), now, now + EVENT_RETENTION).run();
  await audit(c, `event.${body.event}`, body.account_id ?? null);
  return c.json({ ok: true }, 202);
});

adminApp.get('/alerts', async (c) => {
  const rows = await c.env.DB.prepare('SELECT alert_key,account_id,details_json,updated_at FROM admin_alert_state WHERE active=1 ORDER BY updated_at DESC').all<{alert_key:string;account_id:string|null;details_json:string|null;updated_at:number}>();
  await audit(c, 'alerts.read');
  return c.json({ data: rows.results.map((row)=>({ id:row.alert_key,...(row.details_json?JSON.parse(row.details_json):{}),updated_at:row.updated_at })) });
});

async function setAlert(env: Env, key: string, accountId: string, details: Record<string, unknown> | null) {
  const now = Date.now();
  const current = await env.DB.prepare('SELECT active,last_notified_at FROM admin_alert_state WHERE alert_key=?').bind(key).first<{active:number;last_notified_at:number|null}>();
  if (!details) {
    await env.DB.prepare('UPDATE admin_alert_state SET active=0,updated_at=? WHERE alert_key=?').bind(now,key).run();
    return false;
  }
  await env.DB.prepare(`INSERT INTO admin_alert_state (alert_key,active,account_id,details_json,last_notified_at,updated_at) VALUES (?,1,?,?,?,?)
    ON CONFLICT(alert_key) DO UPDATE SET active=1,account_id=excluded.account_id,details_json=excluded.details_json,last_notified_at=CASE WHEN admin_alert_state.active=0 THEN NULL ELSE admin_alert_state.last_notified_at END,updated_at=excluded.updated_at`)
    .bind(key,accountId,JSON.stringify(details),null,now).run();
  return !current?.active || current.last_notified_at===null;
}

async function emailAdmins(env: Env, subject: string, text: string) {
  if (!env.RESEND_API_KEY || !env.ADMIN_ALERT_FROM) return false;
  const rows = await env.DB.prepare('SELECT email FROM admin_users WHERE active=1').all<{email:string}>();
  const recipients = [...new Set(rows.results.map((row)=>row.email))];
  if (!recipients.length) return false;
  const response=await fetch('https://api.resend.com/emails', { method:'POST', headers:{ Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json' }, body:JSON.stringify({ from:env.ADMIN_ALERT_FROM,to:recipients,subject,text }) });
  return response.ok;
}

export async function evaluateAdminAlerts(env: Env) {
  const period = currentPeriod();
  await env.DB.prepare("UPDATE admin_alert_state SET active=0,updated_at=? WHERE active=1 AND alert_key LIKE 'quota:%' AND alert_key NOT LIKE ?")
    .bind(Date.now(),`quota:%:${period.key}`).run();
  const organisations = await env.DB.prepare(`SELECT o.id,o.name,uc.received_count FROM organisations o LEFT JOIN usage_counters uc ON uc.organisation_id=o.id AND uc.period_start=?`).bind(period.key).all<{id:string;name:string;received_count:number|null}>();
  for (const org of organisations.results) {
    const limits = await organisationLimits(env.DB,org.id);
    const quotaKey = `quota:${org.id}:${period.key}`;
    const quotaDetails = (org.received_count ?? 0) >= limits.emails*.9 ? { type:'quota',account_id:org.id,name:org.name,used:org.received_count??0,limit:limits.emails } : null;
    if (await setAlert(env,quotaKey,org.id,quotaDetails) && quotaDetails && await emailAdmins(env,`InboxRhino quota warning: ${org.name}`,`${org.name} has used ${quotaDetails.used} of ${quotaDetails.limit} emails this month (90% or more).`)) await env.DB.prepare('UPDATE admin_alert_state SET last_notified_at=? WHERE alert_key=?').bind(Date.now(),quotaKey).run();
    const recent = await env.DB.prepare("SELECT COUNT(*) count FROM admin_events WHERE category='api' AND account_id=? AND status_code>=200 AND status_code<400 AND created_at>? ").bind(org.id,Date.now()-86400000).first<{count:number}>();
    const baseline = await env.DB.prepare("SELECT COUNT(*) count FROM admin_events WHERE category='api' AND account_id=? AND status_code>=200 AND status_code<400 AND created_at BETWEEN ? AND ?").bind(org.id,Date.now()-8*86400000,Date.now()-86400000).first<{count:number}>();
    const baselineDaily=(baseline?.count??0)/7; const unusual=(recent?.count??0)>=20&&(recent?.count??0)>Math.max(20,baselineDaily*2);
    const usageKey=`usage:${org.id}`; const details=unusual?{type:'unusual_usage',account_id:org.id,name:org.name,last_24h:recent?.count??0,baseline_daily:Number(baselineDaily.toFixed(1))}:null;
    if(await setAlert(env,usageKey,org.id,details)&&details&&await emailAdmins(env,`InboxRhino unusual usage: ${org.name}`,`${org.name} made ${details.last_24h} successful API requests in the last 24 hours, compared with a recent daily baseline of ${details.baseline_daily}.`)) await env.DB.prepare('UPDATE admin_alert_state SET last_notified_at=? WHERE alert_key=?').bind(Date.now(),usageKey).run();
  }
}

export async function recordApiActivity(env: Env, request: Request, status: number, duration: number, organisationId: string | null, route: string, apiKeyId: string | null) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const now = Date.now();
  const eventName = status >= 200 && status < 400 ? 'api.request' : status >= 400 && status < 500 ? 'api.client_error' : 'api.server_error';
  const safeRoute=route.slice(0,160); const account=organisationId??''; const key=apiKeyId??'';
  await env.DB.batch([
    env.DB.prepare('INSERT INTO admin_events (id,account_id,api_key_id,category,event_name,route,method,status_code,duration_ms,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(randomId('evt'), organisationId, apiKeyId, 'api', eventName, safeRoute, request.method, status, duration, now, now + EVENT_RETENTION),
    env.DB.prepare(`INSERT INTO daily_api_counts (account_id,day,route,method,api_key_id,status_code,request_count,total_duration_ms) VALUES (?,?,?,?,?,?,1,?)
      ON CONFLICT(account_id,day,route,method,api_key_id,status_code) DO UPDATE SET request_count=request_count+1,total_duration_ms=total_duration_ms+excluded.total_duration_ms`)
      .bind(account,day,safeRoute,request.method,key,status,duration),
  ]);
  if (status >= 200 && status < 400 && organisationId && route.toLowerCase().includes('message')) {
    await env.DB.prepare(`INSERT INTO daily_message_counts (organisation_id,day,message_count,most_recent_received_at) VALUES (?,?,0,?) ON CONFLICT(organisation_id,day) DO UPDATE SET most_recent_received_at=MAX(COALESCE(most_recent_received_at,0),excluded.most_recent_received_at)`).bind(organisationId, day, now).run();
  }
}
