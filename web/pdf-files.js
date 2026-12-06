import { AnnotationMode, GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { layoutPage, parseAnswerRows } from './pdf-layout.js';

GlobalWorkerOptions.workerSrc = workerUrl;
const maxPdf = 30 * 1024 * 1024;

export async function openPdf(file, maxPages) {
  if (!file || !/\.pdf$/i.test(file.name) || file.size > maxPdf) {
    throw new Error('Select a PDF file of up to 30 MB.');
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const task = getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) throw new Error(`This PDF exceeds the limit of ${maxPages} pages.`);
    return pdf;
  } catch (error) {
    await task.destroy();
    if (error.name === 'PasswordException') throw new Error('Remove the PDF password and upload it again.');
    throw error;
  }
}

export async function readLayouts(pdf, progress, scanPage, kind = 'paper') {
  const layouts = [];
  for (let index = 0; index < pdf.numPages; index++) {
    const page = await pdf.getPage(index + 1);
    const view = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    let spans = items.filter((item) => item.str?.trim()).map((item) => {
      const [x, baseline] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
      const height = item.height || Math.hypot(item.transform[2], item.transform[3]) || 10;
      return { x, baseline, right: x + item.width, top: Math.max(0, baseline - height), text: item.str };
    });
    let layout = layoutPage(view.width, view.height, spans);
    const needsScan = kind === 'key'
      ? !layout.rows.some((row) => /\bquestion\s+id\b/i.test(row) && /\banswer\b|\boption\b/i.test(row))
        && parseAnswerRows(layout.rows).answers.size === 0
      : spans.reduce((count, span) => count + span.text.trim().length, 0) < 12;
    if (scanPage && needsScan) {
      progress(index + 1, pdf.numPages, true);
      const scanned = await scanPage(() => renderPage(pdf, index, 3, 2600), kind);
      if (scanned.spans.length > spans.length) layout = layoutPage(view.width, view.height, scanned.spans);
      layout.gridPairs = scanned.gridPairs;
    }
    layouts.push(layout);
    progress(index + 1, pdf.numPages);
  }
  return layouts;
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function renderPage(pdf, number, scale, maxSide) {
  const page = await pdf.getPage(number + 1);
  const natural = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(scale, maxSide / Math.max(natural.width, natural.height)) });
  const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const canvasContext = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  await page.render({ canvas, canvasContext, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
  return { canvas, natural, scale: viewport.scale };
}

export async function analysisImage(pdf, pageIndex) {
  return (await renderPage(pdf, pageIndex, 2.8, 2200)).canvas.toDataURL('image/jpeg', .84).split(',')[1];
}

export async function pagePreview(pdf, pageIndex) {
  return (await renderPage(pdf, pageIndex, 1.3, 1200)).canvas.toDataURL('image/png');
}

function inkBounds(canvas, width, height) {
  const data = canvas.getContext('2d', { alpha: false, willReadFrequently: true }).getImageData(0, 0, width, height).data;
  let x1 = width, y1 = height, x2 = -1, y2 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (data[offset] > 243 && data[offset + 1] > 243 && data[offset + 2] > 243) continue;
      x1 = Math.min(x, x1);
      y1 = Math.min(y, y1);
      x2 = Math.max(x, x2);
      y2 = Math.max(y, y2);
    }
  }
  if (x2 < x1 || y2 < y1) return null;
  const x = Math.max(0, x1 - 14);
  const y = Math.max(0, y1 - 14);
  return { x, y, w: Math.min(width, x2 + 15) - x, h: Math.min(height, y2 + 15) - y };
}

function drawCrop(rendered, region) {
  const { canvas, scale } = rendered;
  const x = Math.round(region.x * scale);
  const y = Math.round(region.y * scale);
  const w = Math.min(canvas.width - x, Math.round(region.width * scale));
  const h = Math.min(canvas.height - y, Math.round(region.height * scale));
  if (w < 10 || h < 10) return null;
  const crop = canvasOf(w, h);
  crop.getContext('2d', { alpha: false, willReadFrequently: true }).drawImage(canvas, x, y, w, h, 0, 0, w, h);
  const ink = inkBounds(crop, w, h);
  if (!ink || ink.w < 10 || ink.h < 10) return null;
  const trimmed = canvasOf(ink.w, ink.h);
  trimmed.getContext('2d', { alpha: false }).drawImage(crop, ink.x, ink.y, ink.w, ink.h, 0, 0, ink.w, ink.h);
  let png = trimmed.toDataURL('image/png');
  while (png.length > 2_000_000 && Math.min(trimmed.width, trimmed.height) >= 160) {
    // Keep a lossless PNG while reducing the pixel dimensions for the upload limit.
    const reduced = canvasOf(Math.floor(trimmed.width * .82), Math.floor(trimmed.height * .82));
    reduced.getContext('2d').drawImage(trimmed, 0, 0, reduced.width, reduced.height);
    trimmed.width = reduced.width;
    trimmed.height = reduced.height;
    trimmed.getContext('2d').drawImage(reduced, 0, 0);
    png = trimmed.toDataURL('image/png');
  }
  return png;
}

export function makeCropRenderer(pdf, scale = 3, maxSide = 3200) {
  let cachedPage = -1;
  let pending;
  return async (regions) => {
    const images = [];
    for (const region of regions) {
      if (cachedPage !== region.page) {
        cachedPage = region.page;
        pending = renderPage(pdf, region.page, scale, maxSide);
      }
      const image = drawCrop(await pending, region);
      if (image) images.push(image);
    }
    return images;
  };
}
