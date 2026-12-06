// Detect long grid rules on the OCR copy of a page. The published PDF crops are independent.
function groups(values, gap) {
  const result = [];
  for (const value of values) {
    if (value - (result.at(-1)?.at(-1) ?? -Infinity) > gap) result.push([]);
    result.at(-1).push(value);
  }
  return result;
}

function between(start, end) {
  return Array.from({ length: Math.max(0, end - start) }, (_, offset) => start + offset);
}

const middle = (values) => Math.round((values[0] + values.at(-1)) / 2);

export function keyGrids({ data, width, height }) {
  const ink = new Uint8Array(width * height);
  const ruledRows = [];
  const rowInk = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const i = pixel * 4;
      ink[pixel] = Math.max(data[i], data[i + 1], data[i + 2]) < 165;
      count += ink[pixel];
    }
    rowInk[y] = count;
    if (count > width * .23) ruledRows.push(y);
  }

  const rules = groups(ruledRows, Math.max(2, height * .002)).map(middle);
  const tables = groups(rules, Math.max(20, height * .064)).filter((ys) => ys.length >= 3 && ys.length <= 40);
  return tables.flatMap((rules) => {
    const gaps = rules.slice(1).map((y, i) => y - rules[i]).sort((a, b) => a - b);
    const typical = gaps[Math.floor(gaps.length / 2)];
    const ys = [];
    for (const y of rules) {
      const last = ys.at(-1);
      if (last !== undefined && y - last < typical * .45) {
        if (rowInk[y] > rowInk[last]) ys[ys.length - 1] = y;
      } else ys.push(y);
    }
    if (ys.length < 3) return [];

    const xPositions = between(0, width);
    const radius = Math.max(2, Math.round(width * .002));
    const tableColumns = xPositions.filter((x) => {
      const votes = ys.filter((y) => between(Math.max(0, y - radius), Math.min(height, y + radius + 1))
        .some((row) => ink[row * width + x])).length;
      return votes >= ys.length * .65;
    });
    const span = groups(tableColumns, width * .027).sort((a, b) => b.length - a.length)[0];
    if (!span || span.at(-1) - span[0] < width * .2) return [];

    const samples = ys.slice(1).flatMap((end, i) => {
      const start = ys[i];
      return [.12, .20, .80, .88].map((fraction) => Math.round(start + (end - start) * fraction));
    });
    const columns = between(Math.max(0, span[0] - radius), Math.min(width, span.at(-1) + radius + 1))
      .filter((x) => {
        const votes = samples.filter((y) => between(Math.max(0, x - radius), Math.min(width, x + radius + 1))
          .some((col) => ink[y * width + col])).length;
        return votes >= samples.length * .73;
      });
    const xs = groups(columns, Math.max(3, width * .005)).map(middle);
    // A key grid has alternating question and answer cells.
    if (xs.length < 3 || xs.length > 25 || xs.length % 2 !== 1 || (xs.length - 1) * (ys.length - 1) > 240) return [];
    if (xs.slice(1).some((x, i) => x - xs[i] < width * .018)
      || ys.slice(1).some((y, i) => y - ys[i] < height * .007)) return [];
    return [{ xs, ys }];
  });
}

const cellWidth = 180;
const cellHeight = 91;

function blankCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

function gridCanvas(source, { xs, ys }) {
  const columns = xs.length - 1;
  const rows = ys.length - 1;
  const { canvas, context } = blankCanvas(cellWidth * columns, cellHeight * rows);
  const margin = Math.max(3, Math.round(source.width * .0055));
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = xs[column] + margin;
      const y = ys[row] + margin;
      const width = xs[column + 1] - margin - x;
      const height = ys[row + 1] - margin - y;
      if (width < 5 || height < 5) continue;
      const scale = Math.min((cellWidth - 32) / width, (cellHeight - 24) / height, 1.4);
      context.drawImage(source, x, y, width, height,
        column * cellWidth + (cellWidth - width * scale) / 2,
        row * cellHeight + (cellHeight - height * scale) / 2, width * scale, height * scale);
    }
  }
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const color = Math.max(pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]);
    const gray = color >= 153 ? 255 : Math.round(color * .73);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

export function readGridPairs(cells) {
  const valid = cells.filter(({ number }) => /^\d{1,2}$/.test(number) && +number >= 1 && +number <= 75);
  const offsets = new Map();
  for (const { number, index } of valid) {
    const offset = +number - index;
    if (offset >= 1 && offset + cells.length - 1 <= 75) offsets.set(offset, (offsets.get(offset) ?? 0) + 1);
  }
  const [best] = [...offsets].sort((a, b) => b[1] - a[1]);
  // Infer an unreadable label only when the other cells establish a consecutive table.
  const start = best?.[1] >= Math.max(4, Math.ceil(cells.length * .85)) ? best[0] : null;
  const observedNumbers = new Set(valid.map(({ number }) => +number));
  if (!start && (valid.length < Math.max(2, cells.length * .6) || observedNumbers.size !== valid.length)) return [];
  return cells.flatMap(({ index, number, answer }) => {
    const question = start !== null ? start + index : /^\d{1,2}$/.test(number) ? +number : 0;
    if (question < 1 || question > 75 || !/^(?:[A-D]|[+-]?\d{1,16})$/.test(answer)) return [];
    return [[question, answer]];
  });
}

export async function readKeyGrids(source, recognize) {
  const context = source.getContext('2d');
  const grids = keyGrids(context.getImageData(0, 0, source.width, source.height));
  const answers = [];
  for (const grid of grids) {
    const image = gridCanvas(source, grid);
    const cols = grid.xs.length - 1;
    const rows = grid.ys.length - 1;
    const text = Array.from({ length: cols * rows }, () => []);
    for (const word of await recognize(image, 'grid')) {
      const col = Math.floor((word.x + word.width / 2) / cellWidth);
      const row = Math.floor((word.y + word.height / 2) / cellHeight);
      if (col < cols && row < rows) text[row * cols + col].push(word);
    }
    const cells = text.map((words) => words.sort((a, b) => a.x - b.x)
      .map((word) => word.text).join('').toUpperCase());
    const pairs = Array.from({ length: cells.length / 2 }, (_, index) => ({
      index, number: cells[index * 2], answer: cells[index * 2 + 1]
    }));
    const initial = readGridPairs(pairs);
    if (initial.length >= Math.max(2, pairs.length * .55)) {
      const missing = pairs.filter((pair) => !/^(?:[A-D]|[+-]?\d{1,16})$/.test(pair.answer));
      for (const pair of missing.slice(0, 8)) {
        const i = pair.index * 2 + 1;
        const { canvas, context: crop } = blankCanvas(cellWidth, cellHeight);
        crop.drawImage(image, (i % cols) * cellWidth, Math.floor(i / cols) * cellHeight,
          cellWidth, cellHeight, 0, 0, cellWidth, cellHeight);
        pair.answer = (await recognize(canvas, 'cell')).map((word) => word.text).join('').toUpperCase();
        if (!pair.answer) pair.answer = (await recognize(canvas, 'line')).map((word) => word.text).join('').toUpperCase();

      }
      answers.push(...readGridPairs(pairs));
    }
  }
  return answers;
}
