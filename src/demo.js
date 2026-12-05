import { readPaper, readQuestion } from './domain.js';

export const demoId = 'demo-practice';

export function seedDemo(store) {
  return store.transaction(async (tx) => {
    if (await tx.paper(demoId)) return;
    const paper = readPaper({
      title: 'Three-question practice demo', kind: 'diagnostic', examYear: 2027, durationSeconds: 600
    }, demoId, 'demo-system', Date.now());
    const originals = [
      {
        id: 'resistors', subject: 'physics', chapter: 'Current Electricity', type: 'numeric',
        prompt: 'Two 6-ohm resistors are connected in parallel. Give the equivalent resistance in ohms.',
        correctAnswer: 3, solution: 'The reciprocal is 1/6 + 1/6 = 1/3 per ohm. The equivalent resistance is 3 ohms.'
      },
      {
        id: 'carbon', subject: 'chemistry', chapter: 'Some Basic Concepts of Chemistry', type: 'mcq',
        prompt: 'What amount of carbon dioxide is present in 22 g of CO2? Use a molar mass of 44 g/mol.',
        options: [String.raw`\frac{1}{4}\,\mathrm{mol}`, String.raw`\frac{1}{2}\,\mathrm{mol}`, String.raw`1\,\mathrm{mol}`, String.raw`2\,\mathrm{mol}`], correctAnswer: 'B',
        solution: 'Amount in moles = mass / molar mass = 22 / 44 = 0.50 mol.'
      },
      {
        id: 'roots', subject: 'mathematics', chapter: 'Quadratic Equations', type: 'numeric',
        prompt: 'Find the sum of the roots of $x^2 + 4x + 3 = 0$.', correctAnswer: -4,
        solution: 'For ax^2 + bx + c, the sum of the roots is -b/a. Here it equals -4.'
      }
    ];
    paper.questions = originals.map(({ id, ...question }) => readQuestion({
      ...question, source: 'Original starter fixture'
    }, id, paper.ownerId));
    paper.status = 'published';
    paper.publishedAt = Date.now();
    await tx.insertPaper(paper);
  });
}
