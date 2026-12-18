---
title: "Cypress Email Testing: Verify Signup, OTP and Reset Flows"
description: "A practical Cypress email testing guide: create a unique inbox, wait for real mail without fixed sleeps, verify OTPs and links, and clean up reliably in CI."
date: 2026-12-15
slug: cypress-email-testing
---

![Illustration of a Cypress test sending a signup email into an inbox and verifying its OTP and link](/blog/cypress-email-testing.jpg)

Email is often the last step in a browser test that still depends on a person. Cypress can submit a signup form and assert the success screen, but that does not prove the verification email arrived, contains the right code, or leads back to the application. A reliable email test exercises that whole path: trigger the message, wait for the matching message, inspect it, follow its link or submit its code, and assert the resulting application state.

This guide shows the pattern for Cypress with a real, API-readable test inbox. The examples use InboxRhino's REST API, but the testing principles apply to any inbox provider with unique addresses and a message retrieval API. For a smaller reference implementation, see the [Cypress email testing docs](/docs/cypress); for the broader agent-testing approach, see [agentic testing of email flows](/blog/agentic-testing-email-flows).

## Why fixed sleeps make email tests flaky

A test that clicks Sign up and then waits five seconds assumes the email always arrives within five seconds. If delivery takes six seconds, the test fails even though the application works. If delivery takes one second, the test wastes four seconds. Increasing the sleep only makes the suite slower and leaves the timing assumption in place.

Instead, ask the inbox API to wait for a message that matches your test. Give the request a deadline longer than the provider's maximum wait, and handle both outcomes: a matching message and a timeout. This turns “wait and hope” into a bounded assertion.

## Configure a test inbox API key

Create an InboxRhino API key in the console and store it as a local environment variable or CI secret named `INBOXRHINO_API_KEY`. Keep it out of source control. The examples below create a new inbox for each test run, so parallel Cypress workers do not compete for the same address or read each other's mail.

The application under test must be able to send mail to the generated address. Use a staging or test environment with real outbound delivery; a mocked “email sent” response cannot verify the actual email path.

## Test signup verification end to end

This example creates an inbox, submits its address to the signup form, waits for a fresh verification email, follows the verification link, and checks the signed-in state. Replace the URL, selectors, expected sender and final assertion with your application's values.

```js
const API = 'https://api.inboxrhino.in';

let inboxId;

describe('signup email verification', () => {
  beforeEach(function () {
    if (!Cypress.env('INBOXRHINO_API_KEY')) this.skip();
  });

  afterEach(() => {
    if (!inboxId) return;

    const id = inboxId;
    inboxId = undefined;
    return cy.request({
      method: 'DELETE',
      url: `${API}/v1/inboxes/${id}`,
      headers: { Authorization: `Bearer ${Cypress.env('INBOXRHINO_API_KEY')}` },
      failOnStatusCode: false,
    }).its('status').should('eq', 204);
  });

  it('verifies a newly registered account from its email', () => {
    const key = Cypress.env('INBOXRHINO_API_KEY');
    const receivedAfter = new Date().toISOString();
    const prefix = `signup-${Date.now().toString(36)}`;

    cy.request({
      method: 'POST',
      url: `${API}/v1/inboxes`,
      headers: { Authorization: `Bearer ${key}` },
      body: { prefix },
    }).then((created) => {
      expect(created.status).to.eq(201);
      inboxId = created.body.data.id;
      const address = created.body.data.address;

      cy.visit(Cypress.env('SIGNUP_URL') || 'http://localhost:3000/signup');
      cy.get('[data-cy=email]').type(address);
      cy.get('[data-cy=signup-submit]').click();

      return cy.request({
        method: 'GET',
        url: `${API}/v1/inboxes/${inboxId}/messages`,
        qs: {
          wait_seconds: 180,
          limit: 1,
          include: 'content',
          subject: 'Verify',
          sender: 'noreply@example.com',
          received_after: receivedAfter,
        },
        headers: { Authorization: `Bearer ${key}` },
        timeout: 190_000,
        failOnStatusCode: false,
      });
    }).then((mail) => {
      if (mail.status === 204) {
        throw new Error('Verification email did not arrive within 180 seconds');
      }

      expect(mail.status).to.eq(200);
      expect(mail.body.data).to.have.length(1);
      const message = mail.body.data[0];
      const content = `${message.text ?? ''}\n${message.html ?? ''}`;
      const links = content.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
      const verificationUrl = links.find((url) => url.includes('staging.example.com/verify'));
      expect(verificationUrl, 'application verification link missing').to.exist;

      cy.visit(verificationUrl);
      cy.contains(/verified|account is ready/i).should('be.visible');
    });
  });
});
```

`received_after` excludes old messages if the inbox is reused or a previous run left mail behind. A unique inbox is still useful isolation: it makes failures easier to inspect and avoids hidden coupling between tests. The subject and sender filters narrow the long-poll to the email this flow expects.

The wait endpoint returns **200** with matching messages or **204** when the wait expires. A 204 response has no JSON body, so check the status before reading `mail.body`. The request timeout is 190 seconds to allow the API's 180-second wait to finish cleanly.

## Make link and OTP assertions specific

Do not blindly open the first URL found in an email. Messages may include unsubscribe, support, or tracking links. Filter for your application's host and verification path, as in the example, or parse the expected link from a known HTML element. Then assert the destination state, not merely that navigation happened.

For an OTP flow, extract the code according to the format your product sends, type it into the form, and assert successful verification. For example, if the email contains a six-digit code, a pattern such as `/\b(\d{6})\b/` can locate it. Keep the assertion tied to the actual message content, and fail with a clear message when no code is present. The inbox API returns parsed text and HTML; OTP extraction remains application-specific.

Password-reset tests use the same lifecycle: create an inbox, request a reset, wait for a fresh message filtered by subject or sender, select the reset link, set a new password, then sign in with it. Test the expired-link and unknown-account cases separately so the email test does not become a bundle of unrelated assertions. For a complete reset example, see [how to test password reset emails with Playwright](/blog/playwright-password-reset-email-testing).

## Keep cleanup and CI predictable

Cypress runs `afterEach` even when an assertion fails, making it a good place to delete the inbox and release its active-inbox slot. Keep the ID as soon as inbox creation succeeds so cleanup can still run if a later step breaks. Deleting an inbox releases active capacity; it does not restore monthly message quota.

In CI, pass the API key as a protected secret and point `SIGNUP_URL` at a staging deployment that can send mail. Avoid printing message bodies or secrets in logs. If your provider reports a timeout, surface it as a test failure with the flow name and wait window; do not silently retry with a longer fixed sleep.

InboxRhino is a receive-only inbox API, and its free plan currently allows 11 active inboxes and 33 received messages per UTC month. The Cypress suite should delete each inbox and keep its test volume within the account's quota. See the [API quickstart](/docs/quickstart) and [API reference](/docs/api) for setup and endpoint details.

## A reliable email test proves the whole path

A green signup test should mean more than “the submit button worked.” By reading the email your application actually sent, then using its OTP or verification link, Cypress can prove the handoff between the browser and the mail system. Unique inboxes, filtered long-polling, explicit timeout handling and cleanup keep that proof repeatable locally and in CI.
