const subjectNames = { physics: 'physics', chemistry: 'chemistry', mathematics: 'mathematics', maths: 'mathematics' };
const questionNumber = /^(?:(?:question|ques|q)\s*[.:-]?\s*(\d{1,3})\b\s*[.):\]-]?|(\d{1,3})\s*[.):\]-])/i;
const subjectHeading = /^(?:(?:part|section)\s+\w+\s*[:-]?\s*)?(physics|chemistry|mathematics|maths)(?:\s*[-–:]\s*(?:part|section).*)?$/i;
const pair = /\s*[,;|]?\s*(?:q(?:uestion)?\s*[.:-]?\s*)?(\d{1,3})(?:\s*[.):=|,]\s*|\s+|[-–]\s*)(?:\(([A-D]|[+−-]?\d+)\)|([A-D]|[+−-]?\d+))(?=$|[\s,;|])/iy;
const letters = ['A', 'B', 'C', 'D'];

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

function panelsFor(page, layout) {
  const anchors = page.lines.map(getAnchor).filter(Boolean);
  const left = anchors.filter((anchor) => anchor.x < page.width * .3);
  const right = anchors.filter((anchor) => anchor.x >= page.width * .44 && anchor.x < page.width * .72);
  const twoColumns = layout === 'two' ||
    (layout === 'auto' && left.length >= 2 && right.length >= 2
      && new Set(right.map((anchor) => anchor.number)).size >= 2);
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
  for (const [index, page] of pages.entries()) {
    const footer = page.lines.find((line) => line.top > page.height * .92
      && /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+)$/i.test(line.text));
    const bottom = footer?.top ?? page.height;
    for (const panel of panelsFor(page, layout)) {
      const anchors = panel.anchors.sort((a, b) => a.top - b.top);
      let top = 0;
      for (const anchor of anchors) {
        if (active && anchor.number <= active.number) continue;
        const heading = panel.lines.filter((line) => line.top >= top && line.top < anchor.top
          && subjectHeading.test(line.text)).at(-1);
        const boundary = Math.max(top, (heading?.top ?? anchor.top) - 3);
        addRegion(active, index, panel, top, boundary);
        if (heading) subject = subjectNames[subjectHeading.exec(heading.text)[1].toLowerCase()];
        active = { number: anchor.number, regions: [], subject, transcript: '' };
        questions.set(anchor.number, active);
        top = Math.max(0, anchor.top - 3);
      }
      addRegion(active, index, panel, top, bottom);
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

export function parseAnswerRows(rows) {
  const answers = new Map();
  const conflicts = new Set();
  for (const input of rows) {
    const row = input.trim().replace(/\u00a0/g, ' ');
    const entries = [];
    pair.lastIndex = 0;
    for (let cursor = 0; cursor < row.length;) {
      const match = pair.exec(row);
      if (!match) {
        entries.length = 0;
        break;
      }
      const number = Number(match[1]);
      if (number < 1 || number > 75) {
        entries.length = 0;
        break;
      }
      entries.push([number, (match[2] ?? match[3]).toUpperCase().replace('−', '-')]);
      cursor = pair.lastIndex;
    }
    for (const [number, answer] of entries) {
      if (answers.has(number) && answers.get(number) !== answer) conflicts.add(number);
      answers.set(number, answer);
    }
  }
  for (const number of conflicts) answers.delete(number);
  return { answers, conflicts };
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
      : /^[A-D]$/.test(key) || choices.size >= 3 ? 'mcq' : 'numeric';
    return {
      number, type, subject, key, transcript,
      regions: question?.regions ?? [],
      needsTypeCheck: lastQuestion !== 75 && /^[1-4]$/.test(key) && choices.size < 3
    };
  });
}
