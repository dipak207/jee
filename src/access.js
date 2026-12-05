import { createHash, randomBytes } from 'node:crypto';
import { demand } from './domain.js';

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken() {
  return randomBytes(32).toString('base64url');
}

function bearerHash(request) {
  const match = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(request.headers.authorization ?? '');
  demand(match, 401, 'An access token is required.');
  return tokenHash(match[1]);
}

export function staffActor(request, staff) {
  const actor = staff.get(bearerHash(request));
  demand(actor, 401, 'Invalid staff token.');
  return actor;
}

export function authorizeAttempt(request, attempt) {
  demand(attempt && bearerHash(request) === attempt.token_hash, 404, 'Attempt not found.');
}

export function authorize(actor, action, paper, subject) {
  const ownership = paper.ownerId === actor.id;
  const isAuthor = actor.roles.includes('author');
  const isReviewer = actor.roles.includes('reviewer');
  const isPublisher = actor.roles.includes('publisher');
  const inReview = paper.status === 'in_review';
  const canReviewSubject = isReviewer && actor.subjects.includes(subject)
    && paper.questions.some((question) => question.subject === subject)
    && !paper.questions.some((question) => question.subject === subject && question.authorId === actor.id);

  const allowed = {
    create: isAuthor,
    editQuestion: isAuthor && ownership && paper.status === 'draft' && actor.subjects.includes(subject),
    submit: isAuthor && ownership && paper.status === 'draft',
    reopen: isAuthor && ownership && inReview,
    approve: inReview && canReviewSubject,
    publish: isPublisher && inReview && !ownership
  }[action];
  demand(allowed, 403, 'This action is outside your assigned access.');
}

export function staffPaperView(actor, paper) {
  const isOwner = actor.roles.includes('author') && actor.id === paper.ownerId;
  const canPublish = actor.roles.includes('publisher') && paper.status !== 'draft';
  if (isOwner || canPublish) return paper;

  const allowed = actor.roles.includes('reviewer') && paper.status === 'in_review';
  const questions = paper.questions.filter((question) => actor.subjects.includes(question.subject));
  if (!allowed || questions.length === 0) return null;
  const approvals = Object.fromEntries(Object.entries(paper.approvals)
    .filter(([subject]) => actor.subjects.includes(subject)));
  return { ...paper, questions, approvals };
}
