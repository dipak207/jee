const subjectNames = { physics: 'physics', chemistry: 'chemistry', mathematics: 'mathematics', maths: 'mathematics' };
const questionNumber = /^(?:(?:question|ques|q)\s*[.:-]?\s*(?:no\.?\s*)?(\d{1,3})\b\s*[.):\]-]?|\[?(\d{1,3})\s*[.):\]-])/i;
const subjectHeading = /^(?:(?:part|section)\s+\w+\s*[-–:.]?\s*)?(physics|chemistry|mathematics|maths)(?:\s*[-–:]?\s*(?:part|section)\b.*)?\s*:?$/i;
const pair = /\s*[,;|]?\s*(?:(?:q(?:uestion)?|ques)\s*[.:-]?\s*(?:no\.?\s*)?)?[[(]?(\d{1,3})(?:\s*[.):=|,\]]\s*|\s+|[-–]\s*)(?:(?:answer|ans|option)\s*[.:=]?\s*)?(?:\(([A-D]|[+-]?\d{1,16})\)|\[([A-D]|[+-]?\d{1,16})\]|([A-D]|[+-]?\d{1,16}))(?=$|[\s,;|])/iy;
const letters = ['A', 'B', 'C', 'D'];
const typeHeading = /^(?:section\s+[ab]\s*[-:.()]\s*)?(?:(numerical(?: value)?|integer)(?: (?:type|answer|based))?|(multiple choice|single (?:correct|choice)))\s*(?:questions?)?\s*:?$/i;

function joinSpans(entries) {
  return entries.map((entry) => entry.text).join(' ').trim().replace(/\s+/g, ' ');
}

export function layoutPage(width, height, spans) {
  const rows = [];
  for (const item of [...spans].sort((a, b) => a.baseline - b.baseline)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.baseline - item.baseline) <= 3) row.spans.push(item);
    else rows.push({ baseline: item.baseline, spans: [item] });
  }

  const lines = [];
  for (const row of rows) {
    row.spans.sort((a, b) => a.x - b.x);
    let band = [];
    for (const item of row.spans) {
      const preceding = band.at(-1);
      if (preceding && item.x - preceding.right > 28) {
        lines.push(makeLine(band));
        band = [];
      }
      band.push(item);
    }
    if (band.length) lines.push(makeLine(band));
  }

  return { width, height, lines, rows: rows.map((row) => joinSpans(row.spans)).filter(Boolean) };
}

function makeLine(items) {
  return { text: joinSpans(items), x: items[0].x, top: Math.min(...items.map((item) => item.top)) };
}

function getAnchor(line) {
  const result = questionNumber.exec(line.text);
  if (!result) return null;
  const number = Number(result[1] ?? result[2]);
  return number >= 1 && number <= 75 ? { ...line, number, explicit: Boolean(result[1]) } : null;
}

function bestAlignedAnchors(anchors) {
  if (!anchors.length) return [];
  const center = anchors.map((anchor) => {
    const near = anchors.filter((candidate) => Math.abs(candidate.x - anchor.x) <= 10);
    return { x: anchor.x, count: new Set(near.map((candidate) => candidate.number)).size };
  }).sort((a, b) => b.count - a.count || a.x - b.x)[0].x;
  return anchors.filter((anchor) => anchor.explicit || Math.abs(anchor.x - center) <= 10);
}

function pageAnchors(lines) {
  const anchors = lines.map(getAnchor).filter(Boolean);
  if (anchors.length) return anchors;
  const numbers = lines.flatMap((line) => {
    const match = /^(\d{1,2})\s+\p{L}/u.exec(line.text);
    return match && +match[1] >= 1 && +match[1] <= 75
      ? [{ ...line, number: +match[1], explicit: false }] : [];
  });
  return numbers.filter((line) => numbers.some((other) =>
    Math.abs(other.x - line.x) <= 8 && Math.abs(other.number - line.number) === 1
    && Math.sign(other.number - line.number) === Math.sign(other.top - line.top)));
}

function panelsFor(page, layout) {
  const anchors = pageAnchors(page.lines);
  const left = anchors.filter((anchor) => anchor.x < page.width * .3);
  const right = anchors.filter((anchor) => anchor.x >= page.width * .44 && anchor.x < page.width * .72);
  const repeatedColumns = left.length >= 2 && new Set(right.map((anchor) => anchor.number)).size >= 2;
  const shortColumns = left.length === 1 && right.length === 1
    && right[0].number === left[0].number + 1
    && Math.abs(right[0].top - left[0].top) <= page.height * .14;
  const twoColumns = layout === 'two' || (layout === 'auto' && (repeatedColumns || shortColumns));
  if (!twoColumns) return [{ left: 0, right: page.width, anchors: bestAlignedAnchors(anchors), lines: page.lines }];

  const boundary = right.length ? Math.min(...right.map((anchor) => anchor.x)) - 9 : page.width / 2;
  return [
    { left: 0, right: boundary, anchors: bestAlignedAnchors(left), lines: page.lines.filter((line) => line.x < boundary) },
    { left: boundary, right: page.width, anchors: bestAlignedAnchors(right), lines: page.lines.filter((line) => line.x >= boundary) }
  ];
}

export function findQuestionRegions(pages, layout = 'auto') {
  const questions = new Map();
  let active = null;
  let subject = null;
  let type = null;
  let offset = 0;
  for (const [index, page] of pages.entries()) {
    const footer = page.lines.find((line) => line.top > page.height * .92
      && /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+)$/i.test(line.text));
    const bottom = footer?.top ?? page.height;
    for (const panel of panelsFor(page, layout)) {
      const anchors = panel.anchors.sort((a, b) => a.top - b.top);
      let top = 0;
      for (const anchor of anchors) {
        const preceding = panel.lines.filter((line) => line.top >= top && line.top < anchor.top);
        const heading = preceding.findLast((line) => subjectHeading.test(line.text));
        const printedSubject = heading && subjectNames[subjectHeading.exec(heading.text)[1].toLowerCase()];
        if (active && printedSubject && active.subject && printedSubject !== active.subject && anchor.number === 1) {
          offset = active.number;
        }
        const number = offset + anchor.number;
        if (number > 75 || (active && number <= active.number)) continue;
        const explicitType = preceding.findLast((line) => typeHeading.test(line.text));
        const boundary = Math.max(top, Math.min(heading?.top ?? anchor.top, explicitType?.top ?? anchor.top) - 3);
        addRegion(active, index, panel, top, boundary);
        if (printedSubject && printedSubject !== subject) {
          subject = printedSubject;
          type = null;
        }
        if (explicitType) type = typeHeading.exec(explicitType.text)[1] ? 'numeric' : 'mcq';
        active = { number, regions: [], subject, transcript: '' };
        if (type) active.type = type;
        questions.set(number, active);
        top = Math.max(0, anchor.top - 3);
      }
      addRegion(active, index, panel, top, bottom);
    }
  }
  for (const question of questions.values()) {
    const id = /\bQuestion\s+ID\s*[:=]?\s*(\d{5,24})\b/i.exec(question.transcript);
    if (id) question.questionId = id[1];
    const options = [...question.transcript.matchAll(/\bOption\s*([1-4A-D])\s*ID\s*[:=]?\s*(\d{5,24})\b/gi)];
    if (options.length === 4) {
      const ids = [];
      for (const [, option, value] of options) {
        const idx = /^[1-4]$/.test(option) ? +option - 1 : letters.indexOf(option.toUpperCase());
        ids[idx] = value;
      }
      if (ids.length === 4 && ids.filter(Boolean).length === 4 && new Set(ids).size === 4) question.optionIds = ids;
    }
  }
  return questions;
}

function addRegion(question, page, panel, top, bottom) {
  if (!question || bottom - top < 12) return;
  const content = panel.lines.filter((line) => line.top >= top && line.top < bottom).map((line) => line.text);
  question.regions.push({ page, x: panel.left, y: top, width: panel.right - panel.left, height: bottom - top });
  question.transcript += `${content.join(' ')} `;
}

export function combineAnswerEntries(entries) {
  const answers = new Map();
  const conflicts = new Set();
  for (const [number, value] of entries) {
    const answer = value.trim().toUpperCase().replace(/−/g, '-').replace(/^\+(?=\d)/, '');
    if (!Number.isInteger(number) || number < 1 || number > 75
      || !/^(?:[A-D]|[+-]?\d{1,16})$/.test(answer)) continue;
    if (answers.has(number) && answers.get(number) !== answer) conflicts.add(number);
    answers.set(number, answer);
  }
  for (const number of conflicts) answers.delete(number);
  return { answers, conflicts };
}

function cleanKeyRow(input) {
  return input.normalize('NFKC').trim().replace(/[−–—]/g, '-').replace(/[│¦]/g, '|');
}

function parsePairs(row) {
  const entries = [];
  pair.lastIndex = 0;
  for (let cursor = 0; cursor < row.length;) {
    if (/^[\s,;|]*$/.test(row.slice(cursor))) break;
    const match = pair.exec(row);
    if (!match) return [];
    const number = Number(match[1]);
    if (number < 1 || number > 75) return [];
    entries.push([number, match[2] ?? match[3] ?? match[4]]);
    cursor = pair.lastIndex;
  }
  return entries;
}

const numberRow = /^(?:questions?(?:\s+no(?:s|\.)?)?|q\.?\s*nos?\.?)\s*[:|.]?\s+/i;
const answerRow = /^(?:answers?|ans\.?|options?|correct\s+options?)\s*[:|.]?\s+/i;
const columns = /[\s,;|]+/;
const idHeader = /\bquestion\s+id\b.*\b(?:correct\s+(?:option\s+id|answer)|answer)\b/i;
const idPair = /^\s*[|]?\s*(\d{5,24})(?:\s*[:|,]\s*|\s+)([A-D]|[+-]?\d{1,24})\s*[|]?\s*$/i;

export function parseAnswerRows(rows) {
  const entries = [];
  let pendingNumbers = null;
  let block = { entries, subject: null };
  const sections = [];
  const questionIds = [];
  let idTable = false;
  for (const input of rows) {
    const row = cleanKeyRow(input);
    if (idHeader.test(row)) {
      idTable = true;
      continue;
    }
    const id = idTable && idPair.exec(row);
    if (id) {
      questionIds.push({ number: 0, questionId: id[1], answer: id[2] });
      continue;
    }
    const heading = subjectHeading.exec(row);
    if (heading) {
      const subject = subjectNames[heading[1].toLowerCase()];
      block = sections.find((entry) => entry.subject === subject) ?? { entries: [], subject };
      if (!sections.includes(block)) sections.push(block);
      pendingNumbers = null;
      continue;
    }
    if (numberRow.test(row)) {
      const numbers = row.replace(numberRow, '').split(columns).filter(Boolean);
      pendingNumbers = numbers.every((value) => /^\d{1,2}$/.test(value)) ? numbers.map(Number) : null;
      continue;
    }
    if (answerRow.test(row) && pendingNumbers) {
      const values = row.replace(answerRow, '').split(columns).filter(Boolean)
        .map((answer) => answer.replace(/^\(([A-D]|[+-]?\d+)\)$/i, '$1'));
      if (values.length === pendingNumbers.length) {
        block.entries.push(...pendingNumbers.map((number, i) => [number, values[i]]));
      }
      pendingNumbers = null;
      continue;
    }
    pendingNumbers = null;
    block.entries.push(...parsePairs(row));
  }

  // A full key can restart at 1 within each explicitly named subject.
  const complete = sections.length === 3 && new Set(sections.map(({ subject }) => subject)).size === 3
    && sections.every(({ entries: section }) => {
      const { answers } = combineAnswerEntries(section);
      return answers.size === 25 && answers.has(1) && answers.has(25)
        && [...answers.keys()].every((number) => number <= 25);
    });
  sections.forEach(({ entries: section }, index) =>
    entries.push(...section.map(([number, answer]) => [number + (complete ? index * 25 : 0), answer])));
  const result = combineAnswerEntries(entries);
  return { ...result, questionIds, subjectOrder: sections.length === 3
    && new Set(sections.map(({ subject }) => subject)).size === 3 ? sections.map(({ subject }) => subject) : null };
}

export function normalizedAnswer(input, type) {
  const value = (input ?? '').trim().toUpperCase().replace('−', '-');
  if (type === 'mcq') {
    if (letters.includes(value)) return value;
    return /^[1-4]$/.test(value) ? letters[Number(value) - 1] : null;
  }
  if (!/^[+-]?\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value))) return null;
  return Number(value);
}

export function draftRows(questions, parsed, order) {
  const lastQuestion = Math.max(0, ...questions.keys(), ...parsed.answers.keys(), ...parsed.conflicts);
  return Array.from({ length: lastQuestion }, (_, index) => {
    const number = index + 1;
    const question = questions.get(number);
    const key = parsed.answers.get(number) ?? '';
    const transcript = question?.transcript ?? '';
    const choices = new Set(Array.from(transcript.matchAll(/\(([A-D1-4])\)|\b([A-D])[.)]/gi),
      (match) => (match[1] ?? match[2]).toUpperCase()));
    const subject = question?.subject ?? order[Math.floor(index / 25)] ?? order[0];
    const type = lastQuestion === 75 ? (index % 25 < 20 ? 'mcq' : 'numeric')
      : question?.type ?? (/^[A-D]$/.test(key) || choices.size >= 3 ? 'mcq' : 'numeric');
    return {
      number, type, subject, key, transcript,
      regions: question?.regions ?? [],
      needsTypeCheck: lastQuestion !== 75 && !question?.type && /^[1-4]$/.test(key) && choices.size < 3
    };
  });
}
