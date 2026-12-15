'use client';

import { useEffect, useRef, useState } from 'react';
import { AuthProvider, useAuth } from '../auth-provider';

function ConnectFlow({ handle }: { handle: string }) {
  const { firebaseUser, getIdToken, loading } = useAuth();
  const sent = useRef(false);
  const [message, setMessage] = useState('Checking your InboxRhino sign-in…');
  const [failed, setFailed] = useState(false);
  const mcpOrigin = process.env.NEXT_PUBLIC_INBOXRHINO_MCP_URL ?? 'https://mcp.inboxrhino.in';
  const invalidHandle = !/^[A-Za-z0-9_-]{32,160}$/.test(handle);

  useEffect(() => {
    if (invalidHandle || loading || !firebaseUser || sent.current) return;
    sent.current = true;
    void (async () => {
      try {
        const idToken = await getIdToken(true);
        const response = await fetch(`${mcpOrigin}/firebase/continue`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ handle, id_token: idToken }),
        });
        const result = await response.json() as { consent_url?: string; error?: string };
        if (!response.ok || !result.consent_url) {
          const messageByCode: Record<string, string> = {
            account_not_provisioned: 'Finish setting up your InboxRhino account in the console, then reconnect.',
            email_not_verified: 'Verify your InboxRhino email address, then reconnect.',
            authorization_flow_expired: 'This connection request expired. Restart it from your MCP client.',
            invalid_firebase_session: 'Your sign-in expired. Sign in again and restart the connection.',
          };
          throw new Error(messageByCode[result.error ?? ''] ?? 'InboxRhino could not authorize this connection. Please retry.');
        }
        setMessage('Opening the permission review…');
        window.location.assign(result.consent_url);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'InboxRhino could not authorize this connection. Please retry.');
        setFailed(true);
      }
    })();
  }, [firebaseUser, getIdToken, handle, invalidHandle, loading, mcpOrigin]);

  if (invalidHandle) return <><p role="alert">This connection link is invalid or expired. Restart the connection from your MCP client.</p><a style={buttonStyle} href="/console">Open InboxRhino console</a></>;

  if (!loading && !firebaseUser) {
    const next = `/mcp-connect?handle=${encodeURIComponent(handle)}`;
    return <><p>Sign in with the InboxRhino account you want to connect.</p><a style={buttonStyle} href={`/login?next=${encodeURIComponent(next)}`}>Sign in to InboxRhino</a></>;
  }

  return <>
    <p role={failed ? 'alert' : 'status'}>{message}</p>
    {failed ? <a style={buttonStyle} href="/console">Open InboxRhino console</a> : null}
  </>;
}

const buttonStyle = { display: 'inline-block', padding: '10px 16px', borderRadius: 8, background: '#0f3d3e', color: 'white', fontWeight: 700, textDecoration: 'none' } as const;

export function McpConnectClient({ handle }: { handle: string }) {
  return <AuthProvider><main style={{ maxWidth: 560, margin: '12vh auto', padding: '24px', fontFamily: 'system-ui', color: '#1c1917' }}>
    <h1>Connect InboxRhino</h1>
    <ConnectFlow handle={handle} />
    <p style={{ marginTop: 32, fontSize: 13, color: '#57534e' }}>Your Firebase sign-in token is sent directly to InboxRhino over HTTPS and is never placed in the URL.</p>
  </main></AuthProvider>;
}
