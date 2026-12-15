import type { Metadata } from 'next';
import Link from 'next/link';
import { PageBreadcrumbs } from '@/app/page-breadcrumbs';
import { pageMeta } from '@/app/lib/seo';

export const metadata: Metadata = pageMeta(
  '/docs/mcp',
  'InboxRhino MCP — connect Grok and other MCP clients',
  'Connect InboxRhino to a remote MCP client to list test inboxes, find and read test emails, and check your usage.',
);

const tools = [
  ['List active inboxes', 'list_inboxes', 'List my active InboxRhino test inboxes and show their addresses.'],
  ['Get inbox details', 'get_inbox', 'Show me the details of my checkout test inbox.'],
  ['List recent emails', 'list_emails', 'Show the 10 most recent emails in my checkout test inbox, with their subjects and received times.'],
  ['Find or wait for one email', 'wait_for_email', 'Wait up to 60 seconds for an email with “Order confirmation” in the subject in my checkout test inbox. Show the sender and subject.'],
  ['Read a message by ID', 'get_email', 'Read the InboxRhino message with this ID and summarize its text.'],
  ['Check usage', 'get_usage', 'How many active inboxes do I have, and how much of my monthly received email quota have I used?'],
] as const;

export default function McpDocsPage() {
  return (
    <article className="space-y-8 pb-16">
      <PageBreadcrumbs items={[{ name: 'Documentation', path: '/docs' }, { name: 'MCP guide', path: '/docs/mcp' }]} />
      <header>
        <h1 className="text-3xl font-bold tracking-[-0.03em]">Connect InboxRhino with MCP</h1>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          Use Grok or another client that supports remote MCP over Streamable HTTP with OAuth to inspect your InboxRhino test inboxes from a chat.
        </p>
      </header>

      <section aria-labelledby="connect">
        <h2 id="connect" className="text-xl font-bold">Connect in Grok</h2>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6 text-stone-700">
          <li>In Grok, open <strong>Settings → Connect Apps → Custom</strong>, then choose <strong>Add a custom connector</strong>.</li>
          <li>
            Enter <strong>InboxRhino MCP</strong> as the name and paste this server URL. Leave <strong>Headers</strong> empty and select <strong>Add MCP</strong>.
            <pre className="mt-2 overflow-x-auto rounded-lg border border-stone-200 bg-white p-3"><code>https://mcp.inboxrhino.in/mcp</code></pre>
          </li>
          <li>In the popup, sign in to InboxRhino with a verified email address if prompted. Review the account and the <code>inbox:read</code> permission, then select <strong>Allow access</strong>.</li>
          <li>Choose <strong>Continue to grok.com</strong> to finish. Check that InboxRhino shows as <strong>Connected</strong>, then ask Grok to list your active InboxRhino inboxes.</li>
        </ol>
        <p className="mt-4 text-sm leading-6 text-stone-600">
          In another compatible client, add the same URL as a remote MCP server and complete its browser sign-in flow. No InboxRhino API key is required. If the authorization request expires, start a fresh connection from your MCP client.
        </p>
      </section>

      <section aria-labelledby="try-it">
        <h2 id="try-it" className="text-xl font-bold">Try it with a test email</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-stone-700">
          <li>Ask your client to list your active InboxRhino inboxes. Pick an existing test address, or create one in the InboxRhino console.</li>
          <li>From your email app, send that address a message with a unique subject such as “MCP connection check 123”.</li>
          <li>Ask your client to wait up to 60 seconds for that subject in the selected inbox. If the message has already arrived, ask for the 10 most recent emails and look for the subject.</li>
        </ol>
      </section>

      <section aria-labelledby="tools">
        <h2 id="tools" className="text-xl font-bold">What you can ask</h2>
        <dl className="mt-3 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
          {tools.map(([label, tool, prompt]) => (
            <div key={tool} className="p-4 text-sm leading-6">
              <dt className="font-bold">{label} <code className="font-normal text-stone-600">({tool})</code></dt>
              <dd className="text-stone-700">“{prompt}”</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm leading-6 text-stone-600">
          For a specific inbox, give its address or ID. The email search returns one matching message. Ask it to check immediately or wait up to 180 seconds, with optional filters for subject, sender address, sender domain, or when the message was received.
        </p>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          The connector has read access to your signed-in organisation. Use the{' '}
          <Link href="/docs/api" className="font-bold text-[#0F3D3E] underline">API reference</Link>{' '}
          for creating or deleting inboxes, or downloading attachments.
        </p>
      </section>
    </article>
  );
}
