/* eslint-disable @typescript-eslint/no-explicit-any -- Admin endpoints return multiple intentionally dynamic report shapes. */
'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth-provider';
import { apiBase } from '../lib/console-api';

type AdminSession = { token: string; expires: number } | null;
type Account = { id: string; organisation: string; emails: string; display_names: string; plan: string; signup_country: string | null; created_at: number; last_login_at: number | null; last_activity: number | null; active_inboxes: number; emails_received: number; limits?: {inboxes:number;emails:number} };
type Payload = { data?: any[]; account?: any; daily_messages?: any[]; activity?: any[]; api_keys?: any[]; override?: any; recovery_codes?: string[]; session_token?: string; expires_at?: number; enrolled?: boolean; secret?: string; otpauth_uri?: string; error?: { message?: string } };

async function request<T extends Payload>(path: string, firebaseToken: string, session: AdminSession, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${firebaseToken}`);
  if (session) headers.set('X-Admin-Session', session.token);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBase}/admin${path}`, { ...init, headers, cache: 'no-store' });
  if (!response.ok) {
    let message = 'The request could not be completed.';
    try { message = (await response.json() as Payload).error?.message ?? message; } catch { /* response may be empty */ }
    throw new Error(message);
  }
  return response.status === 204 ? null as unknown as T : await response.json() as T;
}

function currentTimeMs() { return Date.now(); }

function dateLabel(value?: number | string | null) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value));
}

export function AdminConsole() {
  const auth = useAuth();
  const [session, setSession] = useState<AdminSession>(null);
  const [enrollment, setEnrollment] = useState<{ secret: string; uri: string } | null>(null);
  const [recovery, setRecovery] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState('');
  const [countryFilter, setCountryFilter] = useState('');
  const [tab, setTab] = useState<'overview' | 'accounts' | 'admins'>('overview');
  const [overview, setOverview] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [admins, setAdmins] = useState<any[]>([]);
  const [auditRows, setAuditRows] = useState<any[]>([]);
  const [adminEmail, setAdminEmail] = useState('');
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState('');
  const [inboxLimit, setInboxLimit] = useState('');
  const [emailLimit, setEmailLimit] = useState('');
  const [disableAccount, setDisableAccount] = useState(false);
  const [quotaExpiry, setQuotaExpiry] = useState('');
  const [planTiming, setPlanTiming] = useState<'immediate'|'next_cycle'>('immediate');
  const [correctEmail, setCorrectEmail] = useState('');
  const [correctName, setCorrectName] = useState('');
  const [correctOrg, setCorrectOrg] = useState('');
  const [correctVerified, setCorrectVerified] = useState(false);
  const [identityReason, setIdentityReason] = useState('');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [exportDetail, setExportDetail] = useState<'summary'|'daily'>('daily');

  const getToken = auth.getIdToken;
  const firebaseUser = auth.firebaseUser;
  const loadAccounts = useCallback(async (s = session) => {
    if (!s || !firebaseUser) return;
    const token = await getToken();
    const params = new URLSearchParams({ q: query });
    if (planFilter) params.set('plan', planFilter);
    if (countryFilter) params.set('country', countryFilter);
    setAccounts((await request<{ data: Account[] }>('/accounts?' + params.toString(), token, s)).data ?? []);
  }, [countryFilter, firebaseUser, getToken, planFilter, query, session]);

  const loadOverview = useCallback(async (s = session) => {
    if (!s || !firebaseUser) return;
    const token = await getToken();
    const to = customTo ? new Date(`${customTo}T23:59:59+05:30`).getTime() : Date.now();
    const from = customFrom ? new Date(`${customFrom}T00:00:00+05:30`).getTime() : to - 7 * 86400000;
    setOverview(await request(`/overview?from=${from}&to=${to}`, token, s));
    setAlerts((await request('/alerts', token, s)).data ?? []);
  }, [customFrom, customTo, firebaseUser, getToken, session]);

  const bootstrap = useCallback(async () => {
    if (!firebaseUser) return;
    setBusy(true); setError('');
    try {
      const result = await request('/auth/bootstrap', await getToken(true), null, { method: 'POST' });
      if (!result.enrolled && result.secret && result.otpauth_uri) setEnrollment({ secret: result.secret, uri: result.otpauth_uri });
      else setEnrollment(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Admin verification failed.'); }
    finally { setBusy(false); }
  }, [firebaseUser, getToken]);

  useEffect(() => { if (!auth.session || session) return; const timer=window.setTimeout(()=>{void bootstrap();},0); return ()=>window.clearTimeout(timer); }, [auth.session, bootstrap, session]);
  useEffect(() => { if (!session) return; const timer=window.setTimeout(()=>{void loadOverview(); void loadAccounts();},0); return ()=>window.clearTimeout(timer); }, [session, loadOverview, loadAccounts]);
  useEffect(() => {
    if (!session || !firebaseUser) return;
    void getToken().then((token) => request('/events', token, session, { method: 'POST', body: JSON.stringify({ event: 'page_view', route: `/admin/${tab}` }) }));
  }, [firebaseUser, getToken, session, tab]);

  const verifyCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!firebaseUser) return;
    setBusy(true); setError('');
    try {
      const token = await getToken(true);
      if (enrollment) {
        const result = await request('/auth/confirm-totp', token, null, { method: 'POST', body: JSON.stringify({ code }) });
        setRecovery(result.recovery_codes ?? []);
        if (result.session_token) setSession({ token: result.session_token, expires: result.expires_at ?? 0 });
      } else {
        const result = await request('/auth/verify', token, null, { method: 'POST', body: JSON.stringify({ code }) });
        if (result.session_token) setSession({ token: result.session_token, expires: result.expires_at ?? 0 });
      }
      setCode('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The authenticator code was rejected.'); }
    finally { setBusy(false); }
  };

  const openAccount = async (id: string) => {
    if (!session) return;
    try { const end=customTo?new Date(`${customTo}T23:59:59+05:30`).getTime():currentTimeMs(); const start=customFrom?new Date(`${customFrom}T00:00:00+05:30`).getTime():end-7*86400000; const data = await request(`/accounts/${encodeURIComponent(id)}?from=${start}&to=${end}`, await getToken(), session); setSelected(data); setPlan(data.override?.plan ?? data.account?.plan ?? ''); setInboxLimit(data.override?.inbox_limit?.toString() ?? ''); setEmailLimit(data.override?.email_limit?.toString() ?? ''); setDisableAccount(Boolean(data.override?.disabled)); setQuotaExpiry(data.override?.quota_expires_at ? new Date(data.override.quota_expires_at).toISOString().slice(0, 10) : ''); setCorrectEmail(data.account?.emails?.split(',')[0] ?? ''); setCorrectName(data.account?.display_names?.split(',')[0] ?? ''); setCorrectOrg(data.account?.organisation ?? ''); setCorrectVerified(data.account?.verified_states?.split(',')[0]==='1'); setTab('accounts'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Account details could not be loaded.'); }
  };

  const applyControls = async (event: FormEvent) => {
    event.preventDefault(); if (!session || !selected) return;
    if (!window.confirm('Apply this account change? The change will be recorded in the admin audit log.')) return;
    setBusy(true); setError('');
    try {
      const nowKolkata=new Date(currentTimeMs()+330*60*1000); const nextCycle=Date.UTC(nowKolkata.getUTCFullYear(),nowKolkata.getUTCMonth()+1,1)-330*60*1000;
      await request(`/accounts/${encodeURIComponent(selected.account.id)}/controls`, await getToken(), session, { method: 'POST', body: JSON.stringify({ plan: plan || null, inbox_limit: inboxLimit ? Number(inboxLimit) : null, email_limit: emailLimit ? Number(emailLimit) : null, quota_expires_at: quotaExpiry ? new Date(`${quotaExpiry}T23:59:59+05:30`).getTime() : null, plan_effective_at: planTiming==='next_cycle'?nextCycle:null, disabled: disableAccount, reason }) });
      setReason(''); await openAccount(selected.account.id); await loadAccounts();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The account change failed.'); }
    finally { setBusy(false); }
  };

  const correctIdentity = async (event: FormEvent) => {
    event.preventDefault(); if (!session || !selected) return;
    if (!window.confirm('Save these identity corrections? The change will be recorded in the admin audit log.')) return;
    try {
      await request(`/accounts/${encodeURIComponent(selected.account.id)}/identity`, await getToken(), session, { method:'POST', body:JSON.stringify({ email:correctEmail, display_name:correctName, organisation_name:correctOrg, email_verified:correctVerified, reason:identityReason }) });
      setIdentityReason(''); await openAccount(selected.account.id); await loadAccounts();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Identity correction failed.'); }
  };

  const refreshAdmins = async () => { if (!session) return; const token=await getToken(); const [adminPayload,auditPayload]=await Promise.all([request('/admins',token,session),request('/audit',token,session)]); setAdmins(adminPayload.data ?? []); setAuditRows(auditPayload.data ?? []); };
  const exportCsv = async () => {
    if (!session || !firebaseUser) return;
    const token = await getToken();
    const params = new URLSearchParams({ detail:exportDetail });
    if (planFilter) params.set('plan',planFilter); if(countryFilter) params.set('country',countryFilter);
    const to=customTo?new Date(`${customTo}T23:59:59+05:30`).getTime():Date.now(); const from=customFrom?new Date(`${customFrom}T00:00:00+05:30`).getTime():to-7*86400000;
    params.set('from',String(from));params.set('to',String(to));
    const response = await fetch(`${apiBase}/admin/export.csv?${params}`, { headers: { Authorization: `Bearer ${token}`, 'X-Admin-Session': session.token } });
    if (!response.ok) { setError('CSV export failed.'); return; }
    const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `inboxrhino-admin-${exportDetail}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const addAdmin = async (event: FormEvent) => { event.preventDefault(); if (!session) return; const reason=window.prompt('Reason for adding this admin'); if(!reason?.trim()) return; await request('/admins', await getToken(), session, { method: 'POST', body: JSON.stringify({ email: adminEmail,reason }) }); setAdminEmail(''); await refreshAdmins(); };
  const removeAdmin = async (email: string) => { if (!session || !window.confirm(`Remove admin access for ${email}?`)) return; const reason=window.prompt('Reason for removing this admin'); if(!reason?.trim()) return; await request(`/admins/${encodeURIComponent(email)}`, await getToken(), session, { method: 'DELETE',body:JSON.stringify({reason}) }); await refreshAdmins(); };
  const resetTotp = async (email:string) => { if(!session||!window.confirm(`Confirm you verified ${email}'s identity and reset their authenticator?`)) return; const reason=window.prompt('Reason for TOTP reset'); if(!reason?.trim()) return; await request(`/admins/${encodeURIComponent(email)}/reset-totp`,await getToken(),session,{method:'POST',body:JSON.stringify({identity_verified:true,reason})}); await refreshAdmins(); };

  const pageClass = 'min-h-screen bg-[#f7f4ef] px-4 py-8 text-stone-900 sm:px-8';
  if (!auth.session) return <main className={pageClass}><h1 className="text-2xl font-bold">InboxRhino admin</h1><p className="mt-3">Sign in with your admin account first.</p><a className="mt-4 inline-block underline" href="/login">Open sign in</a>{error && <p role="alert" className="mt-4 text-red-700">{error}</p>}</main>;
  if (recovery.length) return <main className={pageClass}><section className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow"><h1 className="text-2xl font-bold">Save your recovery codes</h1><p className="mt-2">Each code works once. Store these somewhere safe; they are shown only now.</p><pre className="my-5 grid grid-cols-2 gap-2 rounded bg-stone-100 p-4 text-sm">{recovery.join('\n')}</pre><button className="rounded bg-teal-900 px-4 py-2 text-white" onClick={() => setRecovery([])}>I saved the codes</button></section></main>;
  if (!session) return <main className={pageClass}><section className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow"><h1 className="text-2xl font-bold">Admin verification</h1>{enrollment ? <><p className="mt-3">Add this account to an authenticator app using the setup key below.</p><p className="mt-4 text-sm">Setup key</p><code className="block break-all rounded bg-stone-100 p-3">{enrollment.secret}</code><details className="mt-3"><summary>Authenticator setup URI</summary><code className="mt-2 block break-all text-xs">{enrollment.uri}</code></details></> : <p className="mt-3">Enter the six-digit code from your authenticator or a one-time recovery code.</p>}<form onSubmit={verifyCode} className="mt-5 flex gap-2"><input autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="min-w-0 flex-1 rounded border p-3" aria-label="Authenticator code" required /><button disabled={busy} className="rounded bg-teal-900 px-4 py-2 text-white">{busy ? 'Checking…' : enrollment ? 'Enable TOTP' : 'Verify'}</button></form>{error && <p role="alert" className="mt-3 text-red-700">{error}</p>}</section></main>;

  return <main className={pageClass}><div className="mx-auto max-w-7xl"><header className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm font-semibold uppercase tracking-widest text-teal-800">InboxRhino</p><h1 className="text-3xl font-bold">Admin console</h1></div><button onClick={() => { setSession(null); setSelected(null); }} className="rounded-lg border px-4 py-2">Lock console</button></header>
    <nav className="my-6 flex flex-wrap gap-2" aria-label="Admin sections">{(['overview','accounts','admins'] as const).map((item) => <button key={item} onClick={() => { setTab(item); if(item==='admins') void refreshAdmins(); }} className={`rounded-lg px-4 py-2 capitalize ${tab===item?'bg-teal-900 text-white':'bg-white'}`}>{item}</button>)}<select value={exportDetail} onChange={(e)=>setExportDetail(e.target.value as 'summary'|'daily')} aria-label="Export detail" className="ml-auto rounded-lg border bg-white px-3"><option value="summary">Summary export</option><option value="daily">Daily detail export</option></select><button onClick={() => void exportCsv()} className="rounded-lg border bg-white px-4 py-2">Export CSV</button></nav>
    {error && <p role="alert" className="mb-4 rounded bg-red-100 p-3 text-red-800">{error}</p>}
    {tab==='overview' && <><section className="mb-5 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4"><label className="text-sm">From<input type="date" value={customFrom} onChange={(e)=>setCustomFrom(e.target.value)} className="mt-1 block rounded border p-2" /></label><label className="text-sm">To<input type="date" value={customTo} onChange={(e)=>setCustomTo(e.target.value)} className="mt-1 block rounded border p-2" /></label><button onClick={()=>void loadOverview()} className="rounded bg-teal-900 px-4 py-2 text-white">Apply date range</button><span className="text-sm text-stone-500">Default: last 7 days · Asia/Kolkata</span></section><section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">{[['Users',overview?.users?.total],['New signups',overview?.users?.signups],['Organisations',overview?.organisations?.total],['Active accounts',overview?.active_accounts?.active],['Active inboxes',overview?.active_inboxes?.active]].map(([label,value])=><article key={String(label)} className="rounded-xl bg-white p-5 shadow-sm"><p className="text-sm text-stone-500">{label}</p><p className="mt-2 text-3xl font-bold">{value ?? '—'}</p></article>)}</section><section className="mt-5 grid gap-5 lg:grid-cols-2"><article className="rounded-xl bg-white p-5"><h2 className="text-lg font-bold">Recent email usage</h2><div className="mt-3 max-h-72 overflow-auto">{(overview?.daily_messages??[]).map((row:any)=><div key={row.day} className="flex justify-between border-b py-2"><span>{row.day}</span><strong>{row.count}</strong></div>)}</div></article><article className="rounded-xl bg-white p-5"><h2 className="text-lg font-bold">Console pages and actions</h2><div className="mt-3 max-h-72 overflow-auto">{(overview?.events??[]).filter((row:any)=>row.category==='console').map((row:any)=><div key={row.event_name+row.route} className="flex justify-between gap-3 border-b py-2"><code>{row.route} · {row.event_name}</code><strong>{row.count}</strong></div>)}</div></article><article className="rounded-xl bg-white p-5"><h2 className="text-lg font-bold">API endpoints</h2><div className="mt-3 max-h-72 overflow-auto">{(overview?.endpoints??[]).map((row:any,i:number)=><div key={i} className="flex justify-between gap-3 border-b py-2 text-sm"><code>{row.route}</code><span>{row.count} · {row.status_class}xx</span></div>)}</div></article></section><section className="mt-5 rounded-xl bg-white p-5"><h2 className="text-lg font-bold">Alerts</h2>{alerts.length?alerts.map((alert:any)=><p key={alert.id} className="mt-2 rounded bg-amber-50 p-3">{alert.type==='quota'?`${alert.name}: ${alert.used} of ${alert.limit} emails used (90%+)`:`${alert.name}: ${alert.last_24h} successful API requests in 24 hours; baseline ${alert.baseline_daily}/day`}</p>):<p className="mt-2 text-stone-500">No active alerts.</p>}</section></>}
    {tab==='accounts' && <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.9fr)]"><article className="rounded-xl bg-white p-5"><div className="flex flex-wrap gap-2"><input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search account or email" className="min-w-0 flex-1 rounded border p-2" /><select value={planFilter} onChange={(e)=>setPlanFilter(e.target.value)} className="rounded border p-2"><option value="">All plans</option><option value="free">Free</option><option value="starter">Starter</option></select><input value={countryFilter} onChange={(e)=>setCountryFilter(e.target.value)} placeholder="Country" className="w-28 rounded border p-2" /><button onClick={()=>void loadAccounts()} className="rounded bg-teal-900 px-3 text-white">Search</button></div><div className="mt-4 max-h-[70vh] overflow-auto">{accounts.map((account)=><button key={account.id} onClick={()=>void openAccount(account.id)} className="block w-full border-b p-3 text-left hover:bg-stone-50"><strong>{account.organisation}</strong><span className="block text-sm text-stone-600">{account.emails} · {account.plan} · {account.active_inboxes}/{account.limits?.inboxes??'—'} inboxes · {account.emails_received}/{account.limits?.emails??'—'} emails</span></button>)}</div></article>{selected&&<article className="rounded-xl bg-white p-5"><h2 className="text-xl font-bold">{selected.account.organisation}</h2><p className="mt-1 text-sm text-stone-600">{selected.account.emails} · {selected.account.signup_country??'Country unknown'}</p><dl className="mt-4 grid grid-cols-2 gap-2 text-sm"><dt>Plan</dt><dd>{selected.account.plan}</dd><dt>Created</dt><dd>{dateLabel(selected.account.created_at)}</dd><dt>Last login</dt><dd>{dateLabel(selected.account.last_login_at)}</dd><dt>Last activity</dt><dd>{dateLabel(selected.account.last_activity)}</dd><dt>Inbox count</dt><dd>{selected.account.active_inboxes}</dd><dt>Received this month</dt><dd>{selected.account.emails_received} / {selected.limits?.emails}</dd><dt>Inbox quota</dt><dd>{selected.account.active_inboxes} / {selected.limits?.inboxes}</dd></dl><h3 className="mt-5 font-bold">Account controls</h3><form onSubmit={applyControls} className="mt-2 space-y-2"><select value={plan} onChange={(e)=>setPlan(e.target.value)} className="w-full rounded border p-2"><option value="free">Free plan</option><option value="starter">Starter plan</option></select><label className="block text-sm">Plan takes effect<select value={planTiming} onChange={(e)=>setPlanTiming(e.target.value as 'immediate'|'next_cycle')} className="mt-1 block w-full rounded border p-2"><option value="immediate">Immediately</option><option value="next_cycle">Next billing cycle</option></select></label><div className="grid grid-cols-2 gap-2"><input type="number" min="0" value={inboxLimit} onChange={(e)=>setInboxLimit(e.target.value)} placeholder="Inbox quota override" className="rounded border p-2"/><input type="number" min="0" value={emailLimit} onChange={(e)=>setEmailLimit(e.target.value)} placeholder="Email quota override" className="rounded border p-2"/></div><label className="block text-sm">Override expires (blank means stays until changed)<input type="date" value={quotaExpiry} onChange={(e)=>setQuotaExpiry(e.target.value)} className="mt-1 block w-full rounded border p-2"/></label><label className="flex items-center gap-2"><input type="checkbox" checked={disableAccount} onChange={(e)=>setDisableAccount(e.target.checked)}/>Disable account (data retained)</label><textarea required value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="Reason for change" className="w-full rounded border p-2"/><button disabled={busy} className="rounded bg-teal-900 px-4 py-2 text-white">Apply changes</button></form><h3 className="mt-5 font-bold">API keys</h3><div className="mt-2 max-h-28 overflow-auto">{selected.api_keys.map((key:any)=><p key={key.id} className="border-b py-1 text-sm">{key.name} · {key.prefix} · last used {dateLabel(key.last_used_at)}</p>)}</div><h3 className="mt-5 font-bold">Identity corrections</h3><form onSubmit={correctIdentity} className="mt-2 space-y-2"><input type="email" value={correctEmail} onChange={(e)=>setCorrectEmail(e.target.value)} className="w-full rounded border p-2" aria-label="Correct email"/><input value={correctName} onChange={(e)=>setCorrectName(e.target.value)} className="w-full rounded border p-2" aria-label="Correct display name"/><input value={correctOrg} onChange={(e)=>setCorrectOrg(e.target.value)} className="w-full rounded border p-2" aria-label="Correct organisation name"/><textarea required value={identityReason} onChange={(e)=>setIdentityReason(e.target.value)} placeholder="Reason for identity correction" className="w-full rounded border p-2"/><label className="flex items-center gap-2"><input type="checkbox" checked={correctVerified} onChange={(e)=>setCorrectVerified(e.target.checked)}/>Email verified</label><button className="rounded border px-3 py-2">Save identity corrections</button></form><h3 className="mt-5 font-bold">Daily message counts</h3><p className="text-xs text-stone-500">Counts and most recent received timestamp only; no mailbox contents or message identifiers.</p><div className="mt-2 max-h-32 overflow-auto">{selected.daily_messages.map((row:any)=><p key={row.day} className="border-b py-1 text-sm">{row.day} · {row.message_count} · latest {dateLabel(row.most_recent_received_at)}</p>)}</div><h3 className="mt-4 font-bold">Daily page and action totals</h3><div className="max-h-32 overflow-auto">{(selected.console_summary??[]).map((row:any)=><p key={row.day+row.route+row.event_name} className="border-b py-1 text-sm">{row.day} · {row.route} · {row.event_name}: {row.event_count}</p>)}</div><h3 className="mt-4 font-bold">API endpoint usage</h3><div className="max-h-32 overflow-auto">{(selected.api_summary??[]).map((row:any)=><p key={row.route+row.method} className="border-b py-1 text-sm"><code>{row.method} {row.route}</code> · {row.request_count} requests · {row.errors} errors · key {row.api_key_id??'unknown'}</p>)}</div><h3 className="mt-4 font-bold">Activity and pages</h3><div className="max-h-40 overflow-auto">{selected.activity.map((row:any)=><p key={row.created_at+row.event_name} className="border-b py-1 text-sm">{dateLabel(row.created_at)} · {row.event_name} {row.route??''}</p>)}</div></article>}</section>}
    {tab==='admins'&&<section className="rounded-xl bg-white p-5"><h2 className="text-xl font-bold">Admin access</h2><form onSubmit={addAdmin} className="my-4 flex gap-2"><input type="email" required value={adminEmail} onChange={(e)=>setAdminEmail(e.target.value)} placeholder="admin@example.com" className="min-w-0 flex-1 rounded border p-2"/><button className="rounded bg-teal-900 px-4 text-white">Add admin</button></form><div>{admins.map((admin)=><div key={admin.email} className="flex flex-wrap items-center justify-between gap-3 border-b py-3"><div><strong>{admin.email}</strong><p className="text-sm text-stone-600">{admin.active?'Active':'Disabled'} · TOTP {admin.totp_enabled?'enabled':'setup required'}</p></div><div className="flex gap-2"><button onClick={()=>void resetTotp(admin.email)} className="rounded border px-3 py-1">Reset TOTP</button><button onClick={()=>void removeAdmin(admin.email)} className="rounded border px-3 py-1">Remove</button></div></div>)}</div><h3 className="mt-8 text-lg font-bold">Admin audit history</h3><div className="mt-2 max-h-96 overflow-auto">{auditRows.map((row:any)=><p key={row.request_id+row.created_at} className="border-b py-2 text-sm">{dateLabel(row.created_at)} · {row.actor_email} · {row.action} · {row.target_id??'—'}</p>)}</div></section>}
  </div></main>;
}
