import { expect, test } from '@playwright/test';

// The API is replaced by an in-memory stand-in, so this runs without a server or database.
test('shares an encrypted document, opens it from the link, and deletes it', async ({ page, context }) => {
  const stored = new Map<string, string>();
  const requests: string[] = [];
  await context.route('**/api/share**', async (route) => {
    const request = route.request();
    requests.push(`${request.url()} ${request.postData() ?? ''}`);
    if (request.method() === 'POST') {
      stored.set('share123', (request.postDataJSON() as { ciphertext: string }).ciphertext);
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
      await route.fulfill({ status: 201, json: { id: 'share123', deleteToken: 'token', expiresAt } });
    } else if (request.method() === 'DELETE') {
      stored.clear();
      await route.fulfill({ status: 204 });
    } else {
      const content = stored.get('share123');
      await route.fulfill(
        content ? { json: { content, encrypted: true } } : { status: 404, json: { error: 'Share expired' } }
      );
    }
  });

  await page.goto('/');
  await page.locator('.cm-content').fill('{"zebra":"top-secret","apple":1}');
  await expect(page.locator('#status-nodes')).toHaveText('Nodes: 1');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('button', { name: 'Create link' }).click();

  const linkBox = page.getByRole('textbox', { name: 'Share link' });
  await expect(linkBox).toBeVisible();
  const link = await linkBox.inputValue();
  const key = new URL(link).hash.replace('#key=', '');
  expect(key).toHaveLength(43);

  const recipient = await context.newPage();
  await recipient.goto(link);
  await expect(recipient.locator('.cm-content')).toContainText('top-secret');

  // Neither the document nor the key may ever leave the browser.
  expect(requests.length).toBeGreaterThanOrEqual(2);
  for (const request of requests) {
    expect(request).not.toContain('top-secret');
    expect(request).not.toContain(key);
  }

  await page.getByRole('button', { name: 'Delete share share123' }).click();
  await expect(page.locator('#share-status')).toContainText('Deleted share share123');
  await recipient.reload();
  await expect(recipient.locator('#status-error')).toHaveText('Share expired');
});

test('can keep the document in the link without contacting the server', async ({ page }) => {
  let apiCalls = 0;
  await page.route('**/api/**', (route) => {
    apiCalls++;
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByText('Keep it in the link').click();
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByRole('textbox', { name: 'Share link' })).toHaveValue(/#data=/);
  expect(apiCalls).toBe(0);
});
