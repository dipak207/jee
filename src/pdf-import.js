import { randomUUID } from 'node:crypto';
import {
  demand, publicPaper, readAnswer, readPaper, requireSubject, validatePaper
} from './domain.js';

export const pdfImportBodyLimit = 64 * 1024 * 1024;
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
    examYear: 2027,
    durationSeconds: body.durationSeconds
  }, importId, actor.id, now);
  const media = [];
  paper.questions = questions.map((entry, index) => {
    const number = index + 1;
    demand(entry && typeof entry === 'object' && entry.number === number, 400,
      `Number the questions consecutively from 1. Check question ${number}.`);
    demand(entry.type === 'mcq' || entry.type === 'numeric', 400, `Select a type for question ${number}.`);
    demand(Array.isArray(entry.images) && entry.images.length > 0 && entry.images.length <= 4, 400,
      `Select at least one image region for question ${number}, up to four.`);
    const subject = requireSubject(entry.subject);
    const correctAnswer = readAnswer(entry, entry.answer);
    demand(correctAnswer !== null, 400, `Add a correct answer for question ${number}.`);
    const figures = entry.images.map((encoded) => {
      const { bytes, width, height } = pngImage(encoded, number);
      const id = randomUUID();
      media.push({ id, bytes });
      return { url: `/api/papers/${paper.id}/media/${id}`, width, height };
    });
    const question = {
      id: `q-${number}`, subject, type: entry.type, chapter: 'Uploaded paper',
      prompt: `Question ${number} from the uploaded paper`, correctAnswer,
      source: 'Teacher-uploaded question paper and answer key', figures
    };
    if (typeof entry.transcript === 'string') question.transcript = entry.transcript.trim().slice(0, 650);
    if (entry.type === 'mcq') {
      question.options = optionIds.map((id) => ({ id, text: `Option ${id}` }));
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
