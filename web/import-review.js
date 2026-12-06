import { combineAnswerEntries, normalizedAnswer } from './pdf-layout.js';

const subjects = ['physics', 'chemistry', 'mathematics'];
const optionLabels = ['A', 'B', 'C', 'D'];

function questionType(questions, number) {
  return questions.get(number)?.type || (questions.size === 75 ? ((number - 1) % 25 < 20 ? 'mcq' : 'numeric') : '');
}

export function mergePaperAnalysis(local, assisted, layouts) {
  const questions = new Map(local);
  let previous = null;
  let previousPage = null;
  const duplicates = new Set();
  for (const { page, items } of assisted) {
    for (const item of items) {
      const [top, left, bottom, right] = item.box;
      const { width, height } = layouts[page];
      const region = { page,
        x: Math.max(0, left / 1000 * width - 3), y: Math.max(0, top / 1000 * height - 3),
        width: Math.min(1, (right + 4) / 1000) * width - Math.max(0, left / 1000 * width - 3),
        height: Math.min(1, (bottom + 4) / 1000) * height - Math.max(0, top / 1000 * height - 3)
      };
      if (item.number === 0) {
        const last = questions.get(previous);
        if (last && previousPage === page - 1 && !last.regions.some((part) => part.page === page)) {
          questions.set(previous, { ...last, regions: [...last.regions, region] });
          previousPage = page;
        }
        continue;
      }
      const current = questions.get(item.number);
      if (current?.regions?.[0]?.page !== undefined && current.regions[0].page !== page) continue;
      if (duplicates.has(item.number)) continue;
      duplicates.add(item.number);
      const metadata = {
        type: item.type || current?.type, subject: current?.subject || item.subject || null,
        questionId: current?.questionId || item.questionId,
        optionIds: current?.optionIds ?? item.optionIds
      };
      questions.set(item.number, current
        ? { ...current, ...metadata }
        : { number: item.number, regions: [region], transcript: '', ...metadata });
      previous = item.number;
      previousPage = page;
    }
  }
  return questions;
}

export function mergeKeyAnalysis(local, assisted, questions, questionIds = []) {
  const occurrences = [...questions].filter(([, value]) => value.questionId);
  const numberById = new Map();
  for (const [number, question] of occurrences) {
    numberById.set(question.questionId, numberById.has(question.questionId) ? null : number);
  }
  const hints = [];
  for (const item of assisted.flatMap(({ items }) => items).concat(questionIds)) {
    const fromId = item.questionId ? numberById.get(item.questionId) : undefined;
    if (item.questionId && (!fromId || (item.number && item.number !== fromId))) continue;
    const number = fromId || item.number;
    const question = questions.get(number);
    const options = question?.optionIds ?? [];
    const choice = options.indexOf(item.answer);
    const type = questionType(questions, number);
    // An ID-length value for an MCQ requires an exact option-ID match.
    if (item.questionId && type !== 'numeric' && /^\d{5,}$/.test(item.answer)
      && (choice < 0 || options.lastIndexOf(item.answer) !== choice)) continue;
    hints.push([number, choice >= 0 && type !== 'numeric' ? optionLabels[choice] : item.answer]);
  }
  const ai = combineAnswerEntries(hints);
  const entries = [...local.answers];
  for (const [number, answer] of ai.answers) {
    const type = questionType(questions, number);
    const first = local.answers.get(number);
    if (first && type === 'mcq' && normalizedAnswer(first, type) === normalizedAnswer(answer, type)
      && normalizedAnswer(answer, type) !== null) continue;
    entries.push([number, answer]);
  }
  const result = combineAnswerEntries(entries);
  for (const n of [...local.conflicts, ...ai.conflicts]) {
    result.answers.delete(n);
    result.conflicts.add(n);
  }
  return result;
}

export function detectedSubjectOrder(questions, fallback) {
  const order = Array.from({ length: 3 }, (_, i) => {
    const counts = new Map();
    for (let number = i * 25 + 1; number <= (i + 1) * 25; number++) {
      const name = questions.get(number)?.subject;
      if (subjects.includes(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const [best, second] = [...counts].sort((a, b) => b[1] - a[1]);
    return best && best[1] >= 3 && best[1] > (second?.[1] ?? 0) * 2 ? best[0] : null;
  });
  return order.every(Boolean) && new Set(order).size === 3 ? order : fallback;
}
