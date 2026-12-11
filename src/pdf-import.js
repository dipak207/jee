import { randomUUID } from 'node:crypto';
import { validateMath } from '../shared/math.js';
import {
  demand, publicPaper, readAnswer, readPaper, requireSubject, validatePaper
} from './domain.js';

export const pdfImportBodyLimit = 64 * 1024 * 1024;
export const pdfSolutionsId = 'worked-solutions';
const maxImageBytes = 1_500_000;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const optionIds = ['A', 'B', 'C', 'D'];

function pngImage(encoded, number) {
  const invalid = `Question ${number} has an invalid or oversized crop. Re-select its region and try again.`;
  demand(typeof encoded === 'string' && encoded.length <= Math.ceil(maxImageBytes / 3) * 4
    && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded), 400, invalid);
  const image = Buffer.from(encoded, 'base64');
  demand(image.length > 45 && image.length <= maxImageBytes && image.subarray(0, 8).equals(pngSignature)
    && image.readUInt32BE(8) === 13 && image.toString('ascii', 12, 16) === 'IHDR'
    && image.subarray(-12).equals(pngEnd), 400, invalid);
  const width = image.readUInt32BE(16);
  const height = image.readUInt32BE(20);
  demand(width >= 10 && height >= 10 && width <= 3600 && height <= 3600, 400, invalid);
  return { bytes: image, width, height };
}

export function publishPdfPaper(store, body, actor, now) {
  const { importId, questions } = body;
  demand(typeof importId === 'string'
    && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(importId), 400, 'Invalid import ID.');
  demand(body.confirmed === true, 400, 'Confirm the preview before publishing.');
  demand(Array.isArray(questions) && questions.length > 0 && questions.length <= 75, 400,
    'A paper must have between 1 and 75 questions.');
  const paper = readPaper({
    title: body.title,
    kind: questions.length === 75 ? 'full' : 'diagnostic',
    examYear: body.examYear ?? 2027,
    durationSeconds: body.durationSeconds
  }, importId, actor.id, now);
  const media = [];
  function saveImage(encoded, number) {
    const { bytes, width, height } = pngImage(encoded, number);
    const id = randomUUID();
    media.push({ id, bytes });
    return { url: `/api/papers/${paper.id}/media/${id}`, width, height };
  }
  function readBlocks(blocks, number) {
    demand(Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 24,
      400, `Question ${number} must have between 1 and 24 content blocks.`);
    return blocks.map((block) => {
      demand(block && typeof block === 'object' && (Object.hasOwn(block, 'text') !== Object.hasOwn(block, 'image')),
        400, `Question ${number} has an invalid content block.`);
      if (Object.hasOwn(block, 'text')) {
        demand(typeof block.text === 'string' && block.text.trim().length > 0 && block.text.length <= 3500,
          400, `Question ${number} has an invalid text block.`);
        const text = block.text.trim();
        try {
          validateMath(text);
        } catch {
          demand(false, 400, `Question ${number} has invalid math in a content block.`);
        }
        return { text };
      }
      return { figure: saveImage(block.image, number) };
    });
  }
  if (body.solutionsPdf !== undefined) {
    const encoded = body.solutionsPdf;
    demand(typeof encoded === 'string' && encoded.length <= 8_000_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded),
      400, 'Provide a worked-solutions PDF of up to 6 MB.');
    const bytes = Buffer.from(encoded, 'base64');
    demand(bytes.subarray(0, 5).toString('ascii') === '%PDF-'
      && bytes.subarray(-1024).toString('ascii').trimEnd().endsWith('%%EOF'), 400, 'The worked-solutions PDF is invalid.');
    paper.hasSolutions = true;
    media.push({ id: pdfSolutionsId, bytes });
  }
  paper.questions = questions.map((entry, index) => {
    const number = index + 1;
    demand(entry && typeof entry === 'object' && entry.number === number, 400,
      `Number the questions consecutively from 1. Check question ${number}.`);
    demand(entry.type === 'mcq' || entry.type === 'numeric', 400, `Select a type for question ${number}.`);
    if (entry.blocks === undefined) {
      demand(Array.isArray(entry.images) && entry.images.length > 0 && entry.images.length <= 4, 400,
        `Select at least one image region for question ${number}, up to four.`);
    }
    const subject = requireSubject(entry.subject);
    const correctAnswer = readAnswer(entry, entry.answer);
    demand(correctAnswer !== null, 400, `Add a correct answer for question ${number}.`);
    const question = {
      id: `q-${number}`, subject, type: entry.type, chapter: 'Uploaded paper',
      prompt: `Question ${number} from the uploaded paper`, correctAnswer,
      source: 'Teacher-uploaded question paper and answer key'
    };
    if (entry.blocks === undefined) question.figures = entry.images.map((encoded) => saveImage(encoded, number));
    else question.blocks = readBlocks(entry.blocks, number);
    if (typeof entry.transcript === 'string') question.transcript = entry.transcript.trim().slice(0, 650);
    if (entry.type === 'mcq') {
      if (entry.choices !== undefined) {
        demand(Array.isArray(entry.choices) && entry.choices.length === 4, 400,
          `Question ${number} needs 4 choice regions.`);
      }
      question.options = optionIds.map((id, i) => ({
        id, text: `Option ${body.numberedChoices === true ? i + 1 : id}`,
        ...(entry.choices ? { blocks: readBlocks(entry.choices[i], number) } : {})
      }));
    }
    return question;
  });
  validatePaper(paper);
  paper.status = 'published';
  paper.publishedAt = now;
  paper.publisherId = actor.id;
  paper.uploadedPdf = true;
  paper.unlisted = true;

  return store.transaction(async (tx) => {
    if (!await tx.insertPaper(paper)) {
      const existing = await tx.paper(importId);
      demand(existing.uploadedPdf && existing.ownerId === actor.id, 409, 'This paper ID is already in use.');
      return [200, { paper: publicPaper(existing), path: `/test/${existing.id}` }];
    }
    for (const item of media) await tx.insertMedia(paper.id, item.id, item.bytes);
    return [201, { paper: publicPaper(paper), path: `/test/${paper.id}` }];
  });
}
