---
title: "The Wrong Email Passed Your Signup Test"
subtitle: "A green end-to-end test can still read a stale message, follow the wrong link, or skip the actual user outcome. Here is how to make the evidence hold up in CI."
tags: testing, playwright, qa, softwareengineering
published: false
---

> **Disclosure:** I build InboxRhino, a test inbox API. The failure modes and test design in this article apply to any mailbox you can read from CI.

Imagine two signup tests sharing `qa@example.com`.

Test A submits the form. Its email takes 40 seconds to arrive, so the test times out. Test B starts, submits the form, and waits for a subject containing “Verify your email.” A's delayed message arrives first. B reads it, finds a link, and reports green.

The assertion was true: **an email arrived**. The conclusion was false: **B's signup worked**.

This is an unusually easy mistake to make because email crosses several boundaries: the browser, your app, a queue, a sending provider, the receiving server, and the browser again. Each boundary can succeed or fail independently. A useful end-to-end test has to connect the evidence across them.

## Start with a claim you can actually prove

“The email test passed” is too vague. For a signup flow, I want the test to prove this sequence:

1. This test created a new address and submitted it to the app.
2. A message for that address arrived after the submission, from the expected sender, with the expected purpose.
3. The message contained a verification link for our application.
4. Opening that link changed this user's account to the expected state.

Those are four different assertions. Checking only the second one tests delivery, not signup.

Here is the compact version of the test shape. `createInbox`, `waitForMessage`, and `deleteInbox` stand for whichever test mailbox API you use:

```ts
test('verifies a new account', async ({ page }) => {
  const inbox = await createInbox(); // a new address for this test run

  try {
    await page.goto('/signup');
    await page.getByLabel('Email').fill(inbox.address);
    const submittedAt = new Date().toISOString();
    await page.getByRole('button', { name: 'Create account' }).click();

    const message = await waitForMessage(inbox.id, {
      receivedAfter: submittedAt,
      sender: 'accounts@example.com',
      subject: 'Verify your email',
      timeoutSeconds: 120,
    });

    expect(message.to).toContain(inbox.address);
    const verificationUrl = extractVerificationUrl(message.html);
    expect(new URL(verificationUrl).hostname).toBe('staging.example.com');

    await page.goto(verificationUrl);
    await expect(page.getByTestId('verified-email')).toHaveText(inbox.address);
  } finally {
    await deleteInbox(inbox.id);
  }
});
```

This is a pattern, not a drop-in test: the mailbox functions, selectors, and account assertion depend on your app. Capture the timestamp immediately before the action that triggers mail if you use a timestamp filter. If your app can enqueue the message before the button click resolves, a timestamp taken afterward could exclude the correct email.

## Give each test its own recipient

A unique inbox is the simplest correlation ID for an email test. It separates parallel workers, retries, and previous runs without requiring a special header in production mail. If a fresh inbox is unavailable, generate a unique address per test and ensure your receiving system keeps those addresses separate.

Subject and sender filters help, but neither identifies the signup that caused the message. Two runs of the same feature will usually have the same subject and sender. A `receivedAfter` filter prevents old stored mail from matching; it cannot prevent a delayed message from an earlier action arriving after the cutoff. The recipient is what closes that gap.

The same rule applies to test data in your app. If the address already belongs to an account, the test might exercise “resend verification” or “email already registered” instead of signup. Make account creation and cleanup part of the test design.

## Treat the message as evidence, not the finish line

Once the message arrives, avoid the tempting shortcut of asserting only that its HTML contains `href=`. Marketing links, tracking links, and footer links also have `href=`. Extract the link tied to the verification action, resolve HTML entities if needed, and assert its hostname before navigating. Then assert the application state that the link is meant to change.

For an OTP, the final assertion should be the result of submitting the code, not merely finding six digits in the email. For a password reset, sign in with the new password and verify the old one no longer works if that is part of your product's contract.

You can make the test's claim explicit:

| Observation | What it proves | What it does not prove |
| --- | --- | --- |
| App shows “Check your email” | The UI accepted the action | A message was sent or delivered |
| Matching email arrived | Delivery to the test address worked | The link or code works |
| Link opens a success page | The browser reached a success view | The intended account state persisted |
| Fresh session sees the verified account | The end-to-end outcome persisted | Every related email was sent exactly once |

That last distinction matters. A successful wait for one message says nothing about duplicates. If “send exactly once” is a requirement, test it separately over a defined observation window and be clear about the limit: no finite wait can prove that a duplicate will never arrive.

## Make a failure useful to the next person

When this test fails in CI, the useful question is *where did the chain break?* Preserve a short diagnostic record: the test run ID, recipient address, submission time, mailbox request ID, message ID if one arrived, sender, subject, and the final page URL. Keep tokens, full message bodies, and API keys out of routine logs.

That record distinguishes “the app never queued it” from “the provider accepted it but delivery was late” and “the message arrived but the link failed.” A plain 120-second timeout cannot do that by itself. If your sending provider exposes a message ID, log it alongside the test run ID so developers and testers can trace the same transaction from opposite ends.

The design is simple: give each run its own recipient, verify the message belongs to that run, and finish at the user outcome. Then a green test means more than “some email with the right subject showed up.”

If you want a real receiving address in Playwright or CI, the [InboxRhino Playwright guide](https://inboxrhino.in/docs/playwright) shows one implementation of the inbox lifecycle. The correlation and assertion rules above are the part to carry into any tool.
