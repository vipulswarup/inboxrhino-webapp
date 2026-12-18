---
title: "How to Test Password Reset Emails with Playwright"
description: "Use Playwright and a temporary test inbox to request a password reset, follow the email link, and confirm the new password works."
date: 2026-12-18
slug: playwright-password-reset-email-testing
---

![A password reset request sends an email to a test inbox, then opens a form to set a new password](/blog/playwright-password-reset-email-testing.jpg)

A “Check your inbox” screen tells you the app accepted a reset request. A complete password reset test also checks that the email arrives, the link opens the reset form, and the new password works in a fresh browser session.

You can cover the whole flow with one Playwright test and a temporary inbox. The inbox receives real mail and gives the test an API to read it. A bounded wait lets the test continue as soon as the matching email arrives.

## Set up a fresh account and inbox

Use a staging environment that sends real email. Create an InboxRhino API key and pass it as the `INBOXRHINO_API_KEY` environment variable. Set `APP_URL` to your staging origin, such as `https://staging.example.com`. The [InboxRhino quickstart](/docs/quickstart) covers API key setup.

Create a new inbox first, then seed an active account using the address returned by the inbox API. In the example, `seedActiveUser` and `deleteTestUser` are your project's staging fixtures. Use your normal fixture setup to make the account eligible for a password reset. Adapt the page paths, accessible labels, sender, and email subject to your app.

## Request the reset and sign in with the new password

This example expects the email to include an absolute reset URL in its plain-text part. It checks the URL's exact origin and path before opening it. For an HTML-only template, parse the expected button's `href` with an HTML parser and apply the same checks.

```ts
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { deleteTestUser, seedActiveUser } from './fixtures/users';

test('resets a password using the delivered email', async ({ page, browser, request }) => {
  test.setTimeout(240_000);

  const apiKey = process.env.INBOXRHINO_API_KEY;
  const appUrl = process.env.APP_URL;
  if (!apiKey || !appUrl) throw new Error('Set INBOXRHINO_API_KEY and APP_URL');

  const app = new URL(appUrl);
  const api = 'https://api.inboxrhino.in/v1';
  const headers = { Authorization: `Bearer ${apiKey}` };
  const created = await request.post(`${api}/inboxes`, {
    headers,
    data: { prefix: 'password-reset' },
  });
  expect(created.status()).toBe(201);
  const { data: inbox } = await created.json();

  let userId: string | undefined;
  try {
    const user = await seedActiveUser({
      email: inbox.address,
      password: `Old!-${randomUUID()}`,
    });
    userId = user.id;

    await page.goto(new URL('/forgot-password', app).href);
    await page.getByLabel('Email').fill(inbox.address);
    const receivedAfter = new Date().toISOString();
    await page.getByRole('button', { name: 'Send reset link' }).click();

    const mail = await request.get(`${api}/inboxes/${inbox.id}/messages`, {
      headers,
      params: {
        subject: 'Reset your password',
        sender: 'accounts@example.com',
        received_after: receivedAfter,
        wait_seconds: 180,
        limit: 1,
        include: 'content',
      },
      timeout: 190_000,
    });
    if (mail.status() === 204) {
      throw new Error('No matching password reset email arrived within 180 seconds');
    }
    expect(mail.status()).toBe(200);

    const { data: [message] } = await mail.json();
    const candidates = String(message?.text ?? '').match(/https?:\/\/[^\s<>"']+/g) ?? [];
    const resetUrl = candidates.map((value) => {
      try {
        return new URL(value);
      } catch {
        return undefined;
      }
    }).find((url) => url?.origin === app.origin && url.pathname === '/reset-password');
    if (!resetUrl) throw new Error('Expected application reset link is missing');

    const newPassword = `New!-${randomUUID()}`;
    await page.goto(resetUrl.href);
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm password').fill(newPassword);
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByText('Password updated', { exact: true })).toBeVisible();

    const session = await browser.newContext();
    try {
      const login = await session.newPage();
      await login.goto(new URL('/login', app).href);
      await login.getByLabel('Email').fill(inbox.address);
      await login.getByLabel('Password', { exact: true }).fill(newPassword);
      await login.getByRole('button', { name: 'Sign in' }).click();
      await expect(login.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    } finally {
      await session.close();
    }
  } finally {
    try {
      if (userId) await deleteTestUser(userId);
    } finally {
      const deleted = await request.delete(`${api}/inboxes/${inbox.id}`, { headers });
      expect(deleted.status()).toBe(204);
    }
  }
});
```

A fresh browser context makes the final sign-in meaningful even if the reset page automatically signs the user in. The app-specific dashboard assertion confirms that the new credentials granted access.

## Diagnose failures at the step that broke

- **No matching email arrived.** Check whether staging sent to the generated address, then confirm the sender and subject filters match the actual template. If a freshly created inbox gets a temporary SMTP rejection, check the sending provider's delivery retries. Extending the inbox wait alone cannot recover a send the provider already abandoned.
- **Email arrived without the expected link.** Check the template's configured public origin and route. Some mail providers wrap links for click tracking. Disable that for staging reset mail or use a deliberate parser for your provider's format.
- **Reset succeeded but sign-in failed.** Inspect the reset form response and the subsequent login separately. Avoid printing the raw reset URL or message body into CI output. Limit access to Playwright traces because they can contain token-bearing URLs.

If your app promises single-use links, add a separate case that completes a reset, reopens the same URL in a fresh context, and checks the app's documented expired or used-link behavior. Give that case its own account and inbox so it can run independently. For related examples, see the [Playwright email testing docs](/docs/playwright) and the [Cypress email testing guide](/blog/cypress-email-testing).
