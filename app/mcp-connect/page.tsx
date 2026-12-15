import type { Metadata } from 'next';
import { McpConnectClient } from './mcp-connect-client';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function McpConnectPage({ searchParams }: { searchParams: Promise<{ handle?: string }> }) {
  const { handle = '' } = await searchParams;
  return <McpConnectClient handle={handle} />;
}
