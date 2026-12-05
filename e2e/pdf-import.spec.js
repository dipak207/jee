import { test, expect } from '@playwright/test';

function pdf(stream) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  ];
  const parts = ['%PDF-1.4\n'];
  const offsets = [];
  let size = parts[0].length;
  for (const [index, object] of objects.entries()) {
    offsets.push(size);
    const entry = `${index + 1} 0 obj\n${object}\nendobj\n`;
    size += Buffer.byteLength(entry);
    parts.push(entry);
  }
  parts.push(`xref\n0 6\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`);
  parts.push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`);
  return Buffer.from(parts.join(''));
}

const textAt = (x, y, line) => `BT /F1 17 Tf ${x} ${y} Td (${line}) Tj ET\n`;
const paper = pdf([
  textAt(52, 716, '1. Which figure is shown?'),
  '1 0 0 rg 100 540 220 125 re f 0 0 0 rg\n',
  textAt(65, 502, '\\(A\\) Rectangle  \\(B\\) Circle  \\(C\\) Sphere  \\(D\\) Cone'),
  textAt(52, 441, '2. Enter the number of sides of a rectangle.')
].join(''));
const key = pdf(textAt(55, 728, 'Answer key') + textAt(55, 696, '1. A') + textAt(55, 668, '2. 4'));

function matchingRedPixels(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const graphics = canvas.getContext('2d');
  graphics.drawImage(image, 0, 0);
  const pixels = graphics.getImageData(0, 0, canvas.width, canvas.height).data;
  let red = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (pixels[offset] > 175 && pixels[offset + 1] < 75 && pixels[offset + 2] < 75) red++;
  }
  return red;
}

test('two PDFs create a working student link with the original diagram and correct grading', async ({ page, browser }) => {
  await page.goto('/teacher');
  await page.getByLabel('Question paper PDF').setInputFiles({ name: 'Geometry preview.pdf', mimeType: 'application/pdf', buffer: paper });
  await page.getByLabel('Answer key PDF').setInputFiles({ name: 'Answer key.pdf', mimeType: 'application/pdf', buffer: key });
  await page.getByRole('button', { name: 'Prepare test' }).click();
  await expect(page.getByRole('heading', { name: 'Check the extracted paper' })).toBeVisible();
  await expect(page.getByLabel('Answer key', { exact: true })).toHaveValue('A');
  await expect(page.getByRole('img', { name: 'Question preview, part 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create student link' })).toBeDisabled();

  await page.getByRole('button', { name: /Review question 2/ }).click();
  await expect(page.getByLabel('Answer key', { exact: true })).toHaveValue('4');
  await page.getByRole('button', { name: 'Confirm type' }).click();
  await page.getByLabel('Publisher token').fill('p'.repeat(43));
  await page.getByRole('checkbox', { name: 'I checked the question images and answer key.' }).check();
  await page.getByRole('button', { name: 'Create student link' }).click();
  await expect(page.getByRole('heading', { name: 'Student link is ready' })).toBeVisible();
  const shareUrl = await page.getByRole('textbox', { name: 'Student link' }).inputValue();
  expect(new URL(shareUrl).pathname).toMatch(/^\/test\/[a-f0-9-]{36}$/);
  const catalogue = await (await page.request.get('/api/papers')).json();
  expect(catalogue.some((item) => item.title === 'Geometry preview')).toBe(false);

  const context = await browser.newContext();
  try {
    const student = await context.newPage();
    await student.goto(shareUrl);
    await expect(student.getByRole('heading', { name: 'Geometry preview' })).toBeVisible();
    const starting = student.waitForResponse((response) => response.url().endsWith('/attempts') && response.ok());
    await student.getByRole('button', { name: 'Start exam' }).click();
    const attempt = await (await starting).json();
    expect(attempt.questions.every((question) => !Object.hasOwn(question, 'correctAnswer'))).toBe(true);
    const image = student.getByRole('region', { name: 'Printed question' }).getByRole('img');
    await expect(image).toBeVisible();
    expect(await image.evaluate(matchingRedPixels)).toBeGreaterThan(5000);
    await student.getByRole('button', { name: 'Enlarge image' }).click();
    await expect(student.getByRole('button', { name: 'Fit image' })).toBeVisible();
    await student.getByRole('radio', { name: 'Option A' }).check();
    await student.getByRole('button', { name: 'Save & next' }).click();
    await student.getByRole('textbox', { name: 'Your answer' }).fill('4');
    await student.getByRole('button', { name: 'Save response' }).click();
    await student.getByRole('button', { name: 'Submit test' }).click();
    await student.getByRole('alertdialog').getByRole('button', { name: 'Submit test' }).click();
    await expect(student.locator('.scores').getByText('8 / 8')).toBeVisible();
    await expect(student.getByRole('region', { name: 'Printed question' }).first().getByRole('img')).toBeVisible();
  } finally {
    await context.close();
  }
});

async function scannedPdf(page, lines, figure = false) {
  const encoded = await page.evaluate(({ lines, figure }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1224;
    canvas.height = 1584;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = '38px Arial';
    ctx.fillStyle = '#000';
    for (const [y, text] of lines) ctx.fillText(text, 98, y);
    if (figure) {
      ctx.strokeStyle = '#d02222';
      ctx.lineWidth = 10;
      ctx.strokeRect(130, 200, 330, 150);
    }
    return canvas.toDataURL('image/jpeg', .94).split(',')[1];
  }, { lines, figure });
  const jpg = Buffer.from(encoded, 'base64').toString('hex');
  return pdf(`q 612 0 0 792 0 0 cm\nBI /W 1224 /H 1584 /BPC 8 /CS /RGB /F [/AHx /DCT] ID\n${jpg}>\nEI\nQ\n`);
}

test('automatically reads English image-only question and key PDFs with bundled OCR', async ({ page }) => {
  await page.goto('/teacher');
  const paper = await scannedPdf(page, [[155, '1. Which figure is shown below?'],
    [410, '(A) Rectangle   (B) Circle   (C) Sphere   (D) Cone'],
    [535, '2. How many sides does a rectangle have?']], true);
  const key = await scannedPdf(page, [[135, 'Answer key'], [218, '1. A'], [300, '2. 4']]);
  await page.getByLabel('Question paper PDF').setInputFiles({
    name: 'Scanned mathematics.pdf', mimeType: 'application/pdf', buffer: paper
  });
  await page.getByLabel('Answer key PDF').setInputFiles({
    name: 'Scanned key.pdf', mimeType: 'application/pdf', buffer: key
  });
  await page.getByRole('button', { name: 'Prepare test' }).click();
  await expect(page.getByText('English OCR was used', { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel('Answer key', { exact: true })).toHaveValue('A');
  await expect(page.getByRole('img', { name: 'Question preview, part 1' })).toBeVisible();
  await page.getByRole('button', { name: /Review question 2/ }).click();
  await expect(page.getByLabel('Answer key', { exact: true })).toHaveValue('4');
  await expect(page.getByRole('img', { name: 'Question preview, part 1' })).toBeVisible();
});
