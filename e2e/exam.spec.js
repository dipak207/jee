import { test, expect } from '@playwright/test';

async function startDemo(page) {
  await page.goto('/');
  const demo = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Three-question practice demo', exact: true })
  });
  await demo.getByRole('button', { name: 'Start exam', exact: true }).click();
}

async function start(page) {
  await startDemo(page);
  await expect(page.getByRole('heading', { name: 'Question 1', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
}

async function leave(page) {
  await page.evaluate(() => document.exitFullscreen());
}

async function returnToExam(page) {
  await page.getByRole('button', { name: 'Return to fullscreen', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
}

test('renders bare math in choices and review, then recovers the deadline and saved answer after reload', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Chemistry', exact: true }).click();
  await expect(page.locator('.option .katex-html .mfrac')).toHaveCount(2);
  await expect(page.locator('.math-error')).toHaveCount(0);
  await page.locator('.option').nth(1).click();
  await page.getByRole('button', { name: 'Mark for review & next' }).click();
  await expect(page.getByRole('heading', { name: 'Question 3', exact: true })).toBeVisible();
  await expect.poll(async () => page.locator('.time').getAttribute('aria-label')).not.toBe('600 seconds remaining');

  const sync = page.waitForResponse((response) => response.url().includes('/violations/') && response.ok());
  await page.reload();
  const state = await (await sync).json();
  const { deadlineAt, id: attemptId } = state;
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page.getByText('1 of 10 violations recorded')).toBeVisible();
  await expect(page.locator('.exam-surface')).toHaveAttribute('inert', '');
  await expect(page.locator('.exam-surface')).toHaveCSS('filter', 'blur(8px)');
  await returnToExam(page);
  await expect(page.getByRole('heading', { name: 'Question 3', exact: true })).toBeVisible();
  await expect(page.locator('.time')).not.toHaveAttribute('aria-label', '600 seconds remaining');

  await page.getByRole('button', { name: 'Submit test', exact: true }).click();
  const submitted = page.waitForResponse((response) => response.url().endsWith('/submission') && response.ok());
  await page.getByRole('alertdialog').getByRole('button', { name: 'Submit test', exact: true }).click();
  const result = await (await submitted).json();
  expect(result.id).toBe(attemptId);
  expect(result.deadlineAt).toBe(deadlineAt);
  expect(result.result.score).toBe(4);
  await expect(page.getByRole('heading', { name: 'Test results' })).toBeVisible();
  await expect(page.locator('.review-options .katex-html .mfrac')).toHaveCount(2);
});

test('blocks every fullscreen exit and submits exactly on the tenth', async ({ page }) => {
  await start(page);
  await page.getByRole('textbox', { name: 'Your answer' }).fill('3');
  await page.getByRole('button', { name: 'Save & next', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Question 2', exact: true })).toBeVisible();

  for (let i = 1; i <= 10; i++) {
    await leave(page);
    if (i === 10) break;
    const warning = page.getByRole('alertdialog', { name: 'Return to fullscreen' });
    await expect(warning.getByText(`${i} of 10 violations recorded`)).toBeVisible();
    if (i === 1) {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(warning.getByText('1 of 10 violations recorded')).toBeVisible();
    }
    await returnToExam(page);
  }
  await expect(page.getByRole('heading', { name: 'Test results' })).toBeVisible();
  await expect(page.getByText('The exam ended after the 10th fullscreen or focus violation.')).toBeVisible();
  await expect(page.locator('.scores').getByText('4 / 12')).toBeVisible();
  await page.reload();
  await expect(page.getByText('The exam ended after the 10th fullscreen or focus violation.')).toBeVisible();
});

test('a browser denying fullscreen cannot start the attempt', async ({ page }) => {
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Fullscreen rejected'));
  });
  let attempts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/attempts')) attempts++;
  });
  await startDemo(page);
  await expect(page.getByRole('alert')).toContainText('Fullscreen is required.');
  expect(attempts).toBe(0);
});

test('loss of focus locks the test even when the document stays fullscreen', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page.getByText('1 of 10 violations recorded')).toBeVisible();
  expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);

  await page.evaluate(() => {
    delete document.hasFocus;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await returnToExam(page);
});
