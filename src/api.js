import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { analyzePdfPage, pdfAiBodyLimit } from './pdf-ai.js';
import { pdfImportBodyLimit, pdfSolutionsId, publishPdfPaper } from './pdf-import.js';
import { serveStatic } from './static.js';
import { authorize, authorizeAttempt, newToken, staffActor, staffPaperView, tokenHash } from './access.js';
import {
  ApiError, demand, grade, paperSubjects, publicPaper, publicQuestion, readAnswer,
  readPaper, readQuestion, requireSubject, validatePaper, validatePublishedMath, validSlug, violationLimit
} from './domain.js';

const maxBodyBytes = 256 * 1024;

function readBody(request, limit = maxBodyBytes) {
  demand(request.headers['content-type']?.split(';')[0].trim() === 'application/json',
    415, 'Send a JSON request body.');
  return new Promise((resolve, reject) => {
    const data = [];
    let bytes = 0;
    request.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > limit) {
        reject(new ApiError(413, 'Request body is too large.'));
        data.length = 0;
        return;
      }
      data.push(chunk);
    });
    request.on('error', reject);
    request.on('end', () => {
      if (bytes > limit) return;
      try {
        const body = JSON.parse(Buffer.concat(data).toString('utf8'));
        demand(body && typeof body === 'object' && !Array.isArray(body), 400, 'Provide a JSON object.');
        resolve(body);
      } catch {
        reject(new ApiError(400, 'Provide a valid JSON object.'));
      }
    });
  });
}

function send(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(body));
}

async function requirePaper(store, id, lock = false) {
  const paper = await store.paper(id, lock);
  demand(paper, 404, 'Paper not found.');
  return paper;
}

function attemptView(attempt, paper, now) {
  const current = {
    id: attempt.id, paper: publicPaper(paper), startedAt: attempt.started_at,
    deadlineAt: attempt.deadline_at, serverNow: now, submittedAt: attempt.submitted_at,
    responses: JSON.parse(attempt.responses),
    revision: attempt.revision,
    violationCount: JSON.parse(attempt.violation_ids).length,
    violationLimit,
    completionReason: attempt.completion_reason
  };
  if (attempt.submitted_at === null) {
    return { ...current, status: 'in_progress', questions: paper.questions.map(publicQuestion) };
  }
  return { ...current, status: 'submitted', result: JSON.parse(attempt.result) };
}

async function finalize(store, attempt, paper, submittedAt, reason) {
  await store.finish(attempt.id, submittedAt, grade(paper, JSON.parse(attempt.responses)), reason);
  return store.attempt(attempt.id);
}

function updateAttempt({ store, request, id, action, questionId, incidentId, body, clock }) {
  return store.transaction(async (tx) => {
    let attempt = await tx.attempt(id, true);
    authorizeAttempt(request, attempt);
    const paper = await requirePaper(tx, attempt.paper_id);
    const now = clock();

    if (attempt.submitted_at === null && now >= attempt.deadline_at) {
      attempt = await finalize(tx, attempt, paper, attempt.deadline_at, 'time_limit');
    }
    if (action === 'answer') {
      if (attempt.submitted_at !== null) {
        return [409, { error: 'The attempt is closed.', attempt: attemptView(attempt, paper, now) }];
      }
      const question = paper.questions.find((entry) => entry.id === questionId);
      demand(question, 404, 'Question not found in this paper.');
      demand(typeof body.flagged === 'boolean', 400, 'Provide a boolean flagged value.');
      const responses = JSON.parse(attempt.responses);
      responses[questionId] = { answer: readAnswer(question, body.answer), flagged: body.flagged };
      await tx.save(attempt.id, responses);
      return [200, attemptView(await tx.attempt(attempt.id), paper, now)];
    }
    if (action === 'submit' && attempt.submitted_at === null) {
      attempt = await finalize(tx, attempt, paper, now, 'manual');
    }
    if (action === 'violation' && attempt.submitted_at === null) {
      const violationIds = JSON.parse(attempt.violation_ids);
      if (!violationIds.includes(incidentId)) {
        violationIds.push(incidentId);
        await tx.recordViolations(attempt.id, violationIds);
        attempt = violationIds.length >= violationLimit
          ? await finalize(tx, attempt, paper, now, 'fullscreen_limit')
          : await tx.attempt(id);
      }
    }
    return [200, attemptView(attempt, paper, now)];
  });
}

async function staffRoute({ request, parts, store, staff, clock }) {
  const actor = staffActor(request, staff);
  const [collection, id, action, item] = parts;
  const { method } = request;
  if (collection === 'pdf-analysis' && parts.length === 1 && method === 'POST') {
    demand(actor.roles.includes('publisher'), 403, 'A publisher token is required for AI-assisted import.');
    const body = await readBody(request, pdfAiBodyLimit);
    return [200, await analyzePdfPage(body)];
  }
  if (collection === 'pdf-imports' && parts.length === 1 && method === 'POST') {
    demand(actor.roles.includes('publisher'), 403, 'A publisher token is required to share a PDF test.');
    return publishPdfPaper(store, await readBody(request, pdfImportBodyLimit), actor, clock());
  }
  demand(collection === 'papers' && parts.length <= 4, 404, 'Route not found.');

  if (!id && method === 'GET') {
    const papers = (await store.papers()).map((paper) => staffPaperView(actor, paper)).filter(Boolean);
    return [200, papers.map((paper) => ({
      ...publicPaper(paper), status: paper.status, ownerId: paper.ownerId, approvals: paper.approvals
    }))];
  }
  if (!id && method === 'POST') {
    const body = await readBody(request);
    const paper = readPaper(body, randomUUID(), actor.id, clock());
    authorize(actor, 'create', paper);
    await store.insertPaper(paper);
    return [201, paper];
  }
  demand(id && validSlug(id), 404, 'Paper not found.');
  if (!action && method === 'GET') {
    const paper = staffPaperView(actor, await requirePaper(store, id));
    demand(paper, 403, 'This paper is outside your assigned access.');
    return [200, paper];
  }

  if (action === 'questions' && validSlug(item) && ['PUT', 'DELETE'].includes(method)) {
    const question = method === 'PUT' ? readQuestion(await readBody(request), item, actor.id) : null;
    return store.transaction(async (tx) => {
      const paper = await requirePaper(tx, id, true);
      const index = paper.questions.findIndex((entry) => entry.id === item);
      const existing = paper.questions[index];
      if (existing) authorize(actor, 'editQuestion', paper, existing.subject);
      if (question) {
        authorize(actor, 'editQuestion', paper, question.subject);
        if (existing) paper.questions[index] = question;
        else {
          demand(paper.questions.length < 75, 409, 'A paper can contain up to 75 questions.');
          paper.questions.push(question);
        }
      } else {
        demand(existing, 404, 'Question not found.');
        paper.questions.splice(index, 1);
      }
      await tx.updatePaper(paper);
      return [200, question ?? { deleted: item }];
    });
  }

  const subjectApproval = method === 'PUT' && action === 'reviews' && item;
  const lifecycleAction = method === 'POST' && !item && ['submit', 'reopen', 'publish'].includes(action);
  demand(subjectApproval || lifecycleAction, 404, 'Route not found.');
  return store.transaction(async (tx) => {
    const paper = await requirePaper(tx, id, true);
    if (subjectApproval) {
      const subject = requireSubject(item);
      authorize(actor, 'approve', paper, subject);
      paper.approvals[subject] ??= { reviewerId: actor.id, approvedAt: clock() };
    } else {
      authorize(actor, action, paper);
      if (action === 'submit') {
        validatePaper(paper);
        paper.status = 'in_review';
      }
      if (action === 'reopen') {
        paper.status = 'draft';
        paper.approvals = {};
      }
      if (action === 'publish') {
        demand(paperSubjects(paper).every((subject) => paper.approvals[subject]),
          409, 'Each subject needs an independent approval before publication.');
        paper.status = 'published';
        paper.publisherId = actor.id;
        paper.publishedAt = clock();
      }
    }
    await tx.updatePaper(paper);
    return [200, staffPaperView(actor, paper)];
  });
}

async function route(request, store, staff, clock) {
  const url = new URL(request.url, 'http://localhost');
  const parts = url.pathname.split('/').slice(1);
  const [api, group, id, action, questionId] = parts;
  const { method } = request;
  demand(api === 'api', 404, 'Route not found.');

  if (group === 'staff') return staffRoute({ request, parts: parts.slice(2), store, staff, clock });
  if (group === 'pdf-capabilities' && parts.length === 2 && method === 'GET') {
    return [200, { ai: Boolean(process.env.GEMINI_API_KEY) }];
  }
  if (group === 'health' && parts.length === 2 && method === 'GET') return [200, { status: 'ok' }];

  if (group === 'papers') {
    if (method === 'GET' && parts.length === 2) return [200, (await store.published()).filter((paper) => !paper.unlisted).map(publicPaper)];
    if (method === 'GET' && parts.length === 3 && validSlug(id)) {
      const paper = await requirePaper(store, id);
      demand(paper.status === 'published', 404, 'Paper not found.');
      return [200, publicPaper(paper)];
    }
    if (method === 'POST' && parts.length === 4 && action === 'attempts' && validSlug(id)) {
      const { timing = 'standard' } = await readBody(request);
      demand(['standard', 'extended'].includes(timing), 400, 'Choose standard or extended timing.');
      const paper = await requirePaper(store, id);
      demand(paper.status === 'published', 404, 'Paper not found.');
      validatePublishedMath(paper);
      const startedAt = clock();
      const duration = timing === 'extended' ? Math.round(paper.durationSeconds * 4 / 3) : paper.durationSeconds;
      const attemptId = randomUUID();
      const accessToken = newToken();
      await store.insertAttempt(attemptId, paper.id, tokenHash(accessToken), startedAt, startedAt + duration * 1000);
      return [201, { ...attemptView(await store.attempt(attemptId), paper, startedAt), accessToken }];
    }
  }

  if (group === 'attempts' && validSlug(id)) {
    const args = { store, request, id, clock };
    if (method === 'GET' && parts.length === 3) return updateAttempt(args);
    if (method === 'PUT' && parts.length === 4 && action === 'submission') {
      return updateAttempt({ ...args, action: 'submit' });
    }
    if (method === 'PUT' && parts.length === 5 && action === 'violations' && validSlug(questionId)) {
      return updateAttempt({ ...args, action: 'violation', incidentId: questionId });
    }
    if (method === 'PUT' && parts.length === 5 && action === 'responses' && validSlug(questionId)) {
      const body = await readBody(request);
      return updateAttempt({ ...args, action: 'answer', questionId, body });
    }
  }
  throw new ApiError(404, 'Route not found.');
}

export function createApi({ store, staff = new Map(), clock = Date.now, staticDir }) {
  return createServer(async (request, response) => {
    try {
      if (serveStatic(request, response, staticDir)) return;
      const pathname = new URL(request.url, 'http://localhost').pathname;
      const solutions = /^\/api\/attempts\/([a-z0-9-]{1,64})\/solutions$/.exec(pathname);
      if (solutions && request.method === 'GET') {
        const attempt = await store.attempt(solutions[1]);
        authorizeAttempt(request, attempt);
        demand(attempt.submitted_at !== null, 403, 'Submit your attempt before opening worked solutions.');
        const bytes = await store.media(attempt.paper_id, pdfSolutionsId);
        demand(bytes, 404, 'Worked solutions are unavailable for this test.');
        response.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="worked-solutions.pdf"',
          'Content-Length': bytes.length,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        response.end(bytes);
        return;
      }
      const media = /^\/api\/papers\/([a-z0-9-]{1,64})\/media\/([a-z0-9-]{1,64})$/.exec(pathname);
      if (media && request.method === 'GET') {
        demand(media[2] !== pdfSolutionsId, 404, 'Question image not found.');
        const bytes = await store.media(media[1], media[2]);
        demand(bytes, 404, 'Question image not found.');
        response.writeHead(200, {
          'Content-Type': 'image/png', 'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff'
        });
        response.end(bytes);
        return;
      }
      const [status, body] = await route(request, store, staff, clock);
      send(response, status, body);
    } catch (error) {
      if (error instanceof ApiError) {
        send(response, error.status, { error: error.message });
      } else {
        console.error('Request failed:', error.name, error.code ?? '');
        send(response, 500, { error: 'The server could not complete the request.' });
      }
    }
  });
}
