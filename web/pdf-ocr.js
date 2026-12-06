import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishData from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import { readKeyGrids } from './key-grid.js';

export async function createScanReader() {
  const langPath = new URL('.', new URL(englishData, window.location.href)).href;
  let timer;
  let rejectStartup;
  const failed = new Promise((_, reject) => {
    rejectStartup = reject;
    timer = setTimeout(() => reject(new Error('OCR startup timed out.')), 20_000);
  });
  const loading = createWorker('eng', OEM.LSTM_ONLY, {
    workerPath, corePath, langPath, cacheMethod: 'none', workerBlobURL: false,
    errorHandler: () => rejectStartup(new Error('Could not initialize English OCR.'))
  });
  let worker;
  try {
    worker = await Promise.race([loading, failed]);
  } catch (error) {
    void loading.then((instance) => instance.terminate()).catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }

  async function recognize(canvas, mode = 'page') {
    const segmentation = { page: PSM.AUTO, grid: PSM.SINGLE_BLOCK, cell: PSM.SINGLE_WORD, line: PSM.SINGLE_LINE };
    await worker.setParameters({
      tessedit_pageseg_mode: segmentation[mode],
      tessedit_char_whitelist: mode === 'page' ? '' : '0123456789ABCD+- '
    });
    const result = await worker.recognize(canvas, {}, { tsv: true, text: false });
    return result.data.tsv.split('\n').slice(1).flatMap((row) => {
      const fields = row.split('\t');
      if (fields[0] !== '5' || !fields[11]?.trim() || Number(fields[10]) < (mode === 'page' ? 30 : mode === 'grid' ? 28 : 14)) return [];
      const [x, y, width, height] = fields.slice(6, 10).map(Number);
      return [{ text: fields[11].trim(), x, y, width, height, line: fields.slice(1, 5).join('-') }];
    });
  }

  return {
    async spans(canvas, scale) {
      const lines = new Map();
      for (const word of await recognize(canvas)) {
        const { x, y, width, height, text, line } = word;
        const span = { text, top: y / scale, x: x / scale, right: (x + width) / scale, baseline: (y + height) / scale };
        if (!lines.has(line)) lines.set(line, []);
        lines.get(line).push(span);
      }
      return [...lines.values()].flatMap((line) => {
        const baseline = Math.max(...line.map((word) => word.baseline));
        return line.map((word) => ({ ...word, baseline }));
      });
    },
    keyGrids: (canvas) => readKeyGrids(canvas, recognize),
    close: () => worker.terminate()
  };
}
