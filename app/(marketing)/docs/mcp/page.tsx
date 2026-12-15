import type { Metadata } from 'next';
import Link from 'next/link';
import { PageBreadcrumbs } from '@/app/page-breadcrumbs';
import { pageMeta } from '@/app/lib/seo';

export const metadata: Metadata = pageMeta(
  '/docs/mcp',
  'InboxRhino MCP — connect Grok, ChatGPT, and Claude',
  'Connect Grok, ChatGPT, or Claude to InboxRhino to manage test inboxes, find and read test emails, and check your usage.',
);

const tools = [
  ['List active inboxes', 'list_inboxes', 'List my active InboxRhino test inboxes and show their addresses.'],
  ['Get inbox details', 'get_inbox', 'Show me the details of my checkout test inbox.'],
  ['List recent emails', 'list_emails', 'Show the 10 most recent emails in my checkout test inbox, with their subjects and received times.'],
  ['Find or wait for one email', 'wait_for_email', 'Wait up to 60 seconds for an email with “Order confirmation” in the subject in my checkout test inbox. Show the sender and subject.'],
  ['Read a message by ID', 'get_email', 'Read the InboxRhino message with this ID and summarize its text.'],
  ['Check usage', 'get_usage', 'How many active inboxes do I have, and how much of my monthly received email quota have I used?'],
  ['Check API health', 'get_health', 'Check whether the InboxRhino API is reachable.'],
  ['Create a test inbox', 'create_inbox', 'Create a test inbox with a generated address and show me the address.'],
  ['Delete an email', 'delete_email', 'Confirm the message ID with me, then permanently delete that test email and its attachments.'],
  ['Delete a test inbox', 'delete_inbox', 'Confirm the inbox ID with me, then permanently delete that test inbox and all its emails.'],
] as const;

export default function McpDocsPage() {
  return (
    <article className="space-y-8 pb-16">
      <PageBreadcrumbs items={[{ name: 'Documentation', path: '/docs' }, { name: 'MCP guide', path: '/docs/mcp' }]} />
      <header>
        <h1 className="text-3xl font-bold tracking-[-0.03em]">Connect InboxRhino with MCP</h1>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          Manage your InboxRhino test inboxes from Grok, ChatGPT, Claude, or another client that supports remote MCP over Streamable HTTP with OAuth.
        </p>
        <nav aria-label="Setup guides" className="mt-3 flex flex-wrap gap-4 text-sm font-bold text-[#0F3D3E]">
          <a href="#connect" className="underline">Grok</a>
          <a href="#chatgpt" className="underline">ChatGPT</a>
          <a href="#claude" className="underline">Claude</a>
        </nav>
      </header>

      <section aria-labelledby="connection-details">
        <h2 id="connection-details" className="text-xl font-bold">Server URL and sign-in</h2>
        <pre className="mt-2 overflow-x-auto rounded-lg border border-stone-200 bg-white p-3"><code>https://mcp.inboxrhino.in/mcp</code></pre>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          Sign in with a verified InboxRhino email address when the client opens the OAuth window. Review the account and permissions, then choose <strong>Allow access</strong> and follow the link back to your client. OAuth uses your InboxRhino account, so leave API key and request header fields empty.
        </p>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          For read-only access, leave <code>inbox:write</code> unchecked. Select it if you want the client to create inboxes or permanently delete inboxes and emails. To add write access later, reconnect and select it during consent.
        </p>
      </section>

      <section aria-labelledby="connect">
        <h2 id="connect" className="text-xl font-bold">Connect in Grok</h2>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6 text-stone-700">
          <li>In Grok, open <strong>Settings → Connect Apps → Custom</strong>, then choose <strong>Add a custom connector</strong>.</li>
          <li>Name the connector <strong>InboxRhino MCP</strong>, paste the server URL above, and select <strong>Add MCP</strong>.</li>
          <li>Complete InboxRhino sign-in and consent in the popup, then choose <strong>Continue to grok.com</strong>.</li>
          <li>Check that InboxRhino shows as <strong>Connected</strong>, then ask Grok to list your active InboxRhino inboxes.</li>
        </ol>
      </section>

      <section aria-labelledby="chatgpt">
        <h2 id="chatgpt" className="text-xl font-bold">Connect in ChatGPT</h2>
        <p className="mt-4 text-sm leading-6 text-stone-600">
          Use ChatGPT on the web in a Business, Enterprise, or Edu workspace. Business owners and admins can add custom MCP servers. Enterprise and Edu admins can also authorize selected members to add them.
        </p>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6 text-stone-700">
          <li>Open <a href="https://chatgpt.com/plugins" className="font-bold text-[#0F3D3E] underline">ChatGPT Plugins</a>, select <strong>+</strong>, then choose <strong>Add custom MCP server</strong>.</li>
          <li>Name the plugin <strong>InboxRhino MCP</strong> and paste the server URL above under <strong>Connection</strong>.</li>
          <li>Choose <strong>OAuth</strong>. If asked how to register the OAuth client, use <strong>CIMD</strong> or automatic registration (<strong>DCR</strong>). In a workspace, keep <strong>Use dynamic tools</strong> enabled so each connection can discover the tools its InboxRhino permissions allow.</li>
          <li>Review the warning, then select <strong>Create as a plugin</strong>. Complete InboxRhino sign-in and consent when prompted, then review the discovered tools.</li>
          <li>Install the plugin, start a new chat, and type <code>@</code> to select <strong>InboxRhino MCP</strong>. Ask ChatGPT to list your active InboxRhino inboxes.</li>
        </ol>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          If your workspace uses the older Apps interface, open <strong>Settings → Apps → Create</strong>, enter the same URL and OAuth settings, then choose <strong>Scan Tools</strong> before saving. See the <a href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt" className="font-bold text-[#0F3D3E] underline">OpenAI setup guide</a> for workspace publishing and permissions.
        </p>
      </section>

      <section aria-labelledby="claude">
        <h2 id="claude" className="text-xl font-bold">Connect in Claude</h2>
        <ol className="mt-3 list-decimal space-y-3 pl-5 text-sm leading-6 text-stone-700">
          <li>In Claude on the web or Claude Desktop, open <a href="https://claude.ai/customize/connectors" className="font-bold text-[#0F3D3E] underline">Connectors</a> from <strong>Plugins</strong> or <strong>Customize</strong>. Select <strong>Add → Custom → Web</strong>. If you see <strong>Add custom connector</strong>, select that instead.</li>
          <li>Enter the server URL above, use <strong>InboxRhino MCP</strong> as the name, then select <strong>Continue</strong>.</li>
          <li>Use <strong>OAuth</strong> for sign-in and choose <strong>Sign in now</strong> if offered. Use Claude’s published OAuth identity or choose <strong>Register automatically</strong> (<strong>DCR</strong>).</li>
          <li>Choose <strong>Add</strong>, then <strong>Connect</strong> if prompted. Complete InboxRhino sign-in and consent in the browser.</li>
          <li>In a new chat, open <strong>+ → Connectors</strong>, enable <strong>InboxRhino MCP</strong>, and ask Claude to list your active InboxRhino inboxes.</li>
        </ol>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          On Team and Enterprise, a workspace owner or authorized administrator may need to add InboxRhino under <strong>Organization settings → Connectors</strong> before members can connect. See <a href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp" className="font-bold text-[#0F3D3E] underline">Claude’s remote connector guide</a>.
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
          For a specific inbox, give its address or ID. Listing emails and waiting for one email both support filters for subject, sender address, sender domain, and received time. You can wait up to 180 seconds for a match.
        </p>
        <p className="mt-3 text-sm leading-6 text-stone-600">
          Creation and deletion require <code>inbox:write</code>. Deletion is permanent. To download attachment files, use the{' '}
          <Link href="/docs/api#attachments" className="font-bold text-[#0F3D3E] underline">attachment endpoint</Link>.
        </p>
      </section>
    </article>
  );
}
