import { validateMath } from '../shared/math.js';

export const subjects = ['physics', 'chemistry', 'mathematics'];
export const violationLimit = 10;
export const roles = ['author', 'reviewer', 'publisher'];
const options = ['A', 'B', 'C', 'D'];

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function demand(condition, status, message) {
  if (!condition) throw new ApiError(status, message);
}

export function validSlug(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
}

export function requireSubject(value) {
  demand(subjects.includes(value), 400, 'Choose physics, chemistry, or mathematics.');
  return value;
}

function checkMath(value, label, status = 400) {
  try {
    validateMath(value);
  } catch {
    throw new ApiError(status, `${label} has invalid or unsupported math. Use \\( ... \\) for inline formulas.`);
  }
}

function mathText(value, label, maxLength) {
  const result = requiredText(value, label, maxLength);
  checkMath(result, label);
  return result;
}

function requiredText(value, label, maxLength) {
  demand(typeof value === 'string' && value.trim().length > 0
    && value.length <= maxLength, 400, `${label} must be text up to ${maxLength} characters.`);
  return value.trim();
}

export function readPaper(body, id, ownerId, createdAt) {
  const { kind, examYear } = body;
  demand(['full', 'diagnostic'].includes(kind), 400, 'Choose a full or diagnostic paper.');
  demand(examYear === 2026 || examYear === 2027, 400, 'Choose a 2026 or 2027 Paper 1 exam year.');
  const durationSeconds = kind === 'full' ? 10_800 : body.durationSeconds;
  demand(Number.isSafeInteger(durationSeconds) && durationSeconds >= 60
    && durationSeconds <= 10_800, 400, 'Duration must be a whole number of seconds from 60 to 10800.');
  return {
    id,
    title: requiredText(body.title, 'Title', 150),
    kind, examYear, durationSeconds, ownerId, createdAt,
    status: 'draft', questions: [], approvals: {}
  };
}

export function readAnswer(question, value) {
  if (value === null) return null;
  if (question.type === 'mcq') {
    demand(options.includes(value), 400, 'An MCQ answer must be A, B, C, D, or null.');
    return value;
  }

  const answer = typeof value === 'string' && /^[+-]?\d{1,16}$/.test(value) ? Number(value) : value;
  demand(Number.isSafeInteger(answer), 400, 'A numerical answer must be a signed integer or null.');
  return answer === 0 ? 0 : answer;
}

export function readQuestion(body, id, authorId) {
  const subject = requireSubject(body.subject);
  demand(['mcq', 'numeric'].includes(body.type), 400, 'Choose mcq or numeric.');
  const entry = {
    id, authorId, subject, type: body.type,
    chapter: requiredText(body.chapter, 'Chapter', 100),
    prompt: mathText(body.prompt, 'Prompt', 5000),
    solution: mathText(body.solution, 'Solution', 10_000),
    source: requiredText(body.source, 'Source', 500)
  };
  if (entry.type === 'mcq') {
    demand(Array.isArray(body.options) && body.options.length === 4, 400, 'Provide four options in A–D order.');
    entry.options = body.options.map((label, i) => ({
      id: options[i], text: mathText(label, `Option ${options[i]}`, 1000)
    }));
    const distinct = new Set(entry.options.map((option) => option.text));
    demand(distinct.size === 4, 400, 'MCQ options must be distinct.');
  }
  entry.correctAnswer = readAnswer(entry, body.correctAnswer);
  demand(entry.correctAnswer !== null, 400, 'Provide a correct answer.');
  return entry;
}

export function paperSubjects(paper) {
  return subjects.filter((subject) => paper.questions.some((question) => question.subject === subject));
}

export function validatePaper(paper) {
  demand(paper.questions.length > 0, 400, 'Add at least one question.');
  if (paper.kind === 'full') {
    for (const subject of subjects) {
      const questions = paper.questions.filter((question) => question.subject === subject);
      demand(questions.filter((question) => question.type === 'mcq').length === 20
        && questions.filter((question) => question.type === 'numeric').length === 5,
        400, `A full paper needs 20 MCQs and five numerical questions for ${subject}.`);
    }
  }
}

export function validatePublishedMath(paper) {
  demand(paper.questions.length > 0, 422, 'This paper has no available questions.');
  for (const question of paper.questions) {
    if (question.figures?.length || question.blocks?.length) continue;
    for (const text of [question.prompt, question.solution, ...(question.options ?? []).map((option) => option.text)]) {
      checkMath(text, 'This paper', 422);
    }
  }
}

export function publicQuestion({ id, subject, chapter, type, prompt, options, figures, transcript, blocks }) {
  return { id, subject, chapter, type, prompt, options, figures, transcript, blocks };
}

export function publicPaper({ id, title, kind, examYear, durationSeconds, questions, uploadedPdf, hasSolutions }) {
  return { id, title, kind, examYear, durationSeconds, questionCount: questions.length, uploadedPdf, ...(hasSolutions ? { hasSolutions: true } : {}) };
}

export function grade(paper, responses) {
  const overall = { score: 0, maxScore: 0, correct: 0, wrong: 0, unanswered: 0 };
  const bySubject = Object.fromEntries(paperSubjects(paper).map((subject) => [subject, { ...overall }]));
  const questions = paper.questions.map((question) => {
    const response = Object.hasOwn(responses, question.id) ? responses[question.id] : {};
    const answer = response.answer ?? null;
    const outcome = answer === null ? 'unanswered' : answer === question.correctAnswer ? 'correct' : 'wrong';
    const marks = { correct: 4, wrong: -1, unanswered: 0 }[outcome];
    for (const summary of [overall, bySubject[question.subject]]) {
      summary.score += marks;
      summary.maxScore += 4;
      summary[outcome]++;
    }
    return {
      ...publicQuestion(question),
      answer, flagged: response.flagged ?? false, outcome, marks,
      correctAnswer: question.correctAnswer, solution: question.solution, source: question.source
    };
  });
  const attempted = overall.correct + overall.wrong;
  return {
    ...overall,
    accuracy: attempted ? overall.correct / attempted : null,
    negativeMarks: overall.wrong,
    bySubject, questions
  };
}
