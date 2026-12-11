import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newToken, tokenHash } from '../src/access.js';
import { createApi } from '../src/api.js';
import { demoId, seedDemo } from '../src/demo.js';
import { openStore } from '../src/store.js';
import { openPostgresStore } from '../src/postgres-store.js';

async function setup(t, path = ':memory:') {
  const store = process.env.TEST_DATABASE_URL
    ? await openPostgresStore(process.env.TEST_DATABASE_URL)
    : openStore(path);
  await seedDemo(store);
  let time = 1_800_000_000_000;
  const actorSpecs = {
    author: { roles: ['author', 'reviewer'], subjects: ['physics', 'mathematics'] },
    other: { roles: ['author'], subjects: ['physics'] },
    physics: { roles: ['reviewer'], subjects: ['physics'] },
    mathematics: { roles: ['reviewer'], subjects: ['mathematics'] },
    publisher: { roles: ['publisher'], subjects: [] }
  };
  const tokens = {};
  const staff = new Map();
  for (const [id, attributes] of Object.entries(actorSpecs)) {
    const token = newToken();
    tokens[id] = token;
    staff.set(tokenHash(token), { id, ...attributes });
  }
  const server = createApi({ store, staff, clock: () => time });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await store.close();
  }
  t.after(close);

  const origin = `http://127.0.0.1:${server.address().port}`;
  async function api(method, route, { token, body, status = 200 } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${origin}/api${route}`, { method, headers, body: JSON.stringify(body) });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(result)}`);
    return result;
  }
  const start = (body = {}) => api('POST', `/papers/${demoId}/attempts`, { body, status: 201 });
  return { api, start, tokens, close, origin, setTime: (value) => { time = value; } };
}

test('guest access, hidden keys, concurrent response writes, clear and final score', async (t) => {
  const { api, start } = await setup(t);
  const catalogue = await api('GET', '/papers');
  const demo = catalogue.find((paper) => paper.id === demoId);
  assert.equal(demo.questionCount, 3);
  assert.equal(demo.questions, undefined);
  const attempt = await start();
  assert.ok(attempt.questions.every((question) => !('correctAnswer' in question) && !('solution' in question)));
  const route = `/attempts/${attempt.id}`;
  const token = attempt.accessToken;
  await api('GET', route, { token: newToken(), status: 404 });
  await api('GET', route, { status: 401 });

  await Promise.all([
    api('PUT', `${route}/responses/resistors`, { token, body: { answer: '+3', flagged: true } }),
    api('PUT', `${route}/responses/carbon`, { token, body: { answer: 'A', flagged: false } })
  ]);
  await api('PUT', `${route}/responses/roots`, { token, body: { answer: '-4', flagged: false } });
  await api('PUT', `${route}/responses/roots`, { token, body: { answer: '-4.3', flagged: false }, status: 400 });
  const saved = await api('PUT', `${route}/responses/roots`, { token, body: { answer: null, flagged: true } });
  assert.equal(saved.responses.resistors.answer, 3);
  assert.equal(saved.responses.carbon.answer, 'A');
  assert.equal(saved.responses.roots.answer, null);

  const [submitted, retry] = await Promise.all([
    api('PUT', `${route}/submission`, { token }),
    api('PUT', `${route}/submission`, { token })
  ]);
  const { result } = submitted;
  assert.deepEqual(submitted, retry);
  assert.equal(result.score, 3);
  assert.equal(result.maxScore, 12);
  assert.equal(result.accuracy, 0.5);
  assert.deepEqual(result.questions.map((question) => question.outcome), ['correct', 'wrong', 'unanswered']);
  assert.ok(result.questions.every((question) => typeof question.solution === 'string'));
  assert.equal(result.bySubject.physics.score, 4);
  await api('PUT', `${route}/responses/resistors`, { token, body: { answer: null, flagged: false }, status: 409 });
});

test('server deadline survives restart and finalizes the stored responses before rejecting a late save', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'jee-mock-test-'));
  try {
    const path = join(folder, 'test.sqlite');
    const first = await setup(t, path);
    const attempt = await first.start({ timing: 'extended' });
    assert.equal(attempt.deadlineAt - attempt.startedAt, 800_000);
    const route = `/attempts/${attempt.id}`;
    const token = attempt.accessToken;
    await first.api('PUT', `${route}/responses/roots`, { token, body: { answer: -4, flagged: false } });
    await first.close();

    const second = await setup(t, path);
    second.setTime(attempt.deadlineAt);
    const late = await second.api('PUT', `${route}/responses/carbon`, {
      token, body: { answer: 'B', flagged: false }, status: 409
    });
    assert.equal(late.attempt.submittedAt, attempt.deadlineAt);
    assert.equal(late.attempt.result.score, 4);
    assert.deepEqual(await second.api('GET', route, { token }), late.attempt);
    await second.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('staff ABAC enforces ownership, subjects, independent approvals and publication', async (t) => {
  const { api, tokens } = await setup(t);
  const body = { title: 'Pilot diagnostic', kind: 'diagnostic', examYear: 2027, durationSeconds: 600 };
  const paper = await api('POST', '/staff/papers', { token: tokens.author, body, status: 201 });
  const route = `/staff/papers/${paper.id}`;
  const question = {
    subject: 'physics', chapter: 'Units', type: 'numeric', prompt: 'How many grams are in 1 kg?',
    correctAnswer: 1000, solution: '1 kg equals 1000 g.', source: 'Original test fixture'
  };
  const edit = (actor, item, value, status = 200) => api('PUT', `${route}/questions/${item}`, {
    token: tokens[actor], body: value, status
  });
  const lifecycle = (action, actor, status = 200) => api('POST', `${route}/${action}`, { token: tokens[actor], status });
  const review = (actor, subject, status = 200) => api('PUT', `${route}/reviews/${subject}`, { token: tokens[actor], status });
  await api('GET', route, { status: 401 });
  await api('GET', route, { token: tokens.physics, status: 403 });
  await api('POST', `/papers/${paper.id}/attempts`, { body: {}, status: 404 });
  await lifecycle('submit', 'author', 400);
  await edit('other', 'units', question, 403);
  await edit('author', 'chem', { ...question, subject: 'chemistry' }, 403);
  await edit('author', 'units', question);
  await edit('author', 'algebra', { ...question, subject: 'mathematics' });
  await lifecycle('submit', 'author');
  await edit('author', 'units', question, 403);
  await review('author', 'physics', 403);
  await review('mathematics', 'physics', 403);
  const reviewerView = await api('GET', route, { token: tokens.physics });
  assert.deepEqual(reviewerView.questions.map((entry) => entry.id), ['units']);
  await review('physics', 'physics');
  await lifecycle('publish', 'publisher', 409);
  await lifecycle('reopen', 'author');
  await lifecycle('submit', 'author');
  await review('mathematics', 'mathematics');
  await lifecycle('publish', 'publisher', 409);
  await review('physics', 'physics');
  await lifecycle('publish', 'author', 403);
  const published = await lifecycle('publish', 'publisher');
  assert.equal(published.status, 'published');
  assert.equal(published.approvals.physics.reviewerId, 'physics');
  await edit('author', 'units', question, 403);
  const catalogue = await api('GET', '/papers');
  assert.ok(catalogue.some((entry) => entry.id === paper.id));
});

test('full paper review requires the complete Paper 1 question distribution', async (t) => {
  const { api, tokens } = await setup(t);
  const { id, durationSeconds } = await api('POST', '/staff/papers', {
    token: tokens.author, body: { title: 'Full mock', kind: 'full', examYear: 2027 }, status: 201
  });
  assert.equal(durationSeconds, 10_800);
  const question = {
    subject: 'physics', chapter: 'Units', type: 'numeric', prompt: 'How many grams are in 1 kg?',
    correctAnswer: 1000, solution: '1 kg equals 1000 g.', source: 'Original test fixture'
  };
  await api('PUT', `/staff/papers/${id}/questions/units`, { token: tokens.author, body: question });
  const error = await api('POST', `/staff/papers/${id}/submit`, { token: tokens.author, status: 400 });
  assert.match(error.error, /20 MCQs and five numerical questions/);
});

test('fullscreen violations are deduplicated and the tenth finalizes saved answers', async (t) => {
  const { api, start } = await setup(t);
  const attempt = await start();
  const token = attempt.accessToken;
  const route = `/attempts/${attempt.id}`;
  const violation = (id) => api('PUT', `${route}/violations/exit-${id}`, { token });

  await api('PUT', `${route}/responses/resistors`, { token, body: { answer: 3, flagged: false } });
  await api('PUT', `${route}/violations/guest-denied`, { token: newToken(), status: 404 });
  const overlapping = await Promise.all([violation(1), violation(1), violation(1)]);
  assert.ok(overlapping.every((state) => state.violationCount === 1));

  for (let i = 2; i < 10; i++) {
    const state = await violation(i);
    assert.equal(state.violationCount, i);
    assert.equal(state.status, 'in_progress');
  }
  const result = await violation(10);
  assert.equal(result.violationCount, 10);
  assert.equal(result.status, 'submitted');
  assert.equal(result.completionReason, 'fullscreen_limit');
  assert.equal(result.result.score, 4);
  assert.deepEqual(await violation(11), result);
  assert.deepEqual(await api('GET', route, { token }), result);
  await api('PUT', `${route}/responses/carbon`, { token, body: { answer: 'B', flagged: false }, status: 409 });
});

test('structured 2026 paper shows numbered choices and releases the solutions PDF after submission', async (t) => {
  const { api, origin, tokens } = await setup(t);
  const importId = randomUUID();
  const solutionsPdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAF0lEQVR4nGP8//8/AyHARFDFqKIBUAQAP6kDFQZDzEYAAAAASUVORK5CYII=';
  const { paper } = await api('POST', '/staff/pdf-imports', {
    token: tokens.publisher, status: 201,
    body: {
      importId, confirmed: true, title: 'Sample numbered paper', examYear: 2026,
      durationSeconds: 600, numberedChoices: true, solutionsPdf: solutionsPdf.toString('base64'),
      questions: [{
        number: 1, subject: 'mathematics', type: 'mcq', answer: 'B',
        blocks: [{ text: 'Choose the answer.' }, { image }],
        choices: ['a', 'b', 'c', 'd'].map((text) => [{ text }])
      }]
    }
  });
  assert.equal(paper.examYear, 2026);
  assert.equal(paper.hasSolutions, true);
  assert.equal((await fetch(`${origin}/api/papers/${importId}/media/worked-solutions`)).status, 404);
  const started = await api('POST', `/papers/${importId}/attempts`, { body: {}, status: 201 });
  const [question] = started.questions;
  assert.equal(question.blocks[0].text, 'Choose the answer.');
  assert.equal(question.options[1].text, 'Option 2');
  assert.equal(question.correctAnswer, undefined);
  const url = `${origin}/api/attempts/${started.id}/solutions`;
  const headers = { Authorization: `Bearer ${started.accessToken}` };
  assert.equal((await fetch(url, { headers })).status, 403);
  await api('PUT', `/attempts/${started.id}/responses/q-1`, {
    token: started.accessToken, body: { answer: 'B', flagged: false }
  });
  const submitted = await api('PUT', `/attempts/${started.id}/submission`, { token: started.accessToken });
  assert.equal(submitted.result.score, 4);
  assert.equal(submitted.result.questions[0].correctAnswer, 'B');
  const downloaded = await fetch(url, { headers });
  assert.equal(downloaded.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), solutionsPdf);
});
