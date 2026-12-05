import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import englishData from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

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
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  } catch (error) {
    void loading.then((instance) => instance.terminate()).catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return {
    async spans(canvas, scale) {
      const result = await worker.recognize(canvas, {}, { tsv: true, text: false });
      const lines = new Map();
      for (const row of result.data.tsv.split('\n').slice(1)) {
        const fields = row.split('\t');
        if (fields[0] !== '5' || !fields[11]?.trim() || Number(fields[10]) < 30) continue;
        const lineId = fields.slice(1, 5).join('-');
        const [x, y, width, height] = fields.slice(6, 10).map((field) => Number(field) / scale);
        const word = { text: fields[11], top: y, x, right: x + width, baseline: y + height };
        if (!lines.has(lineId)) lines.set(lineId, []);
        lines.get(lineId).push(word);
      }
      return [...lines.values()].flatMap((line) => {
        const baseline = Math.max(...line.map((word) => word.baseline));
        return line.map((word) => ({ ...word, baseline }));
      });
    },
    close: () => worker.terminate()
  };
}
