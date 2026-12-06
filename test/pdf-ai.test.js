import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzePdfPage } from '../src/pdf-ai.js';
import { keyGrids, readGridPairs } from '../web/key-grid.js';
import { mergePaperAnalysis, mergeKeyAnalysis } from '../web/import-review.js';
import { combineAnswerEntries } from '../web/pdf-layout.js';

test('scan locates a ruled key even with an unrelated page border and a short spurious row', () => {
  const width = 600;
  const height = 600;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const black = (x, y) => data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  for (const y of [100, 128, 156, 178, 184]) {
    const right = y === 178 ? 400 : 520;
    for (let x = 60; x <= right; x++) black(x, y);
  }
  for (const x of [60, 160, 280, 400, 520]) {
    for (let y = 100; y <= 184; y++) black(x, y);
  }
  for (let y = 10; y <= 580; y++) black(590, y);
  assert.deepEqual(keyGrids({ data, width, height }), [{ xs: [60, 160, 280, 400, 520], ys: [100, 128, 156, 184] }]);
});

test('sequential grid repairs one label while leaving a blank answer for review', () => {
  const cells = Array.from({ length: 12 }, (_, index) => ({
    index, number: index === 3 ? '' : String(index + 26), answer: index === 9 ? '' : '2'
  }));
  const result = new Map(readGridPairs(cells));
  assert.equal(result.get(29), '2');
  assert.equal(result.has(35), false);
});

test('AI response validates bounding boxes and sends only the requested image', async () => {
  const image = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(100), Buffer.from([255, 217])]).toString('base64');
  const result = await analyzePdfPage({ kind: 'paper', image }, {
    apiKey: 'test-key',
    fetchPage: async (url, options) => {
      assert.match(url, /gemini-3\.1-flash-lite:generateContent$/);
      assert.equal(options.headers['x-goog-api-key'], 'test-key');
      assert.deepEqual(JSON.parse(options.body).contents[0].parts, [{ inlineData: { mimeType: 'image/jpeg', data: image } }]);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: [
        { number: 1, box: [100, 50, 310, 970], subject: 'Maths', type: 'mcq' },
        { number: 2, box: [0, -2, 20, 1001] }
      ] }) }] } }] });
    }
  });
  assert.deepEqual(result.items.map(({ number, subject }) => [number, subject]), [[1, 'mathematics']]);
});

test('suggestions fill missing regions, map matching option IDs and flag conflicting answers', () => {
  const local = new Map([[1, {
    number: 1, type: 'mcq', questionId: '111110001', optionIds: ['123451', '123452', '123453', '123454'],
    regions: [{ page: 0, x: 0, y: 120, width: 500, height: 270 }]
  }]]);
  const suggested = mergePaperAnalysis(local, [{ page: 0, items: [
    { number: 1, box: [120, 5, 300, 750], subject: 'physics' },
    { number: 2, box: [500, 20, 810, 975], type: 'numeric' }
  ] }], [{ width: 600, height: 800 }]);
  assert.deepEqual(suggested.get(1).regions, local.get(1).regions);
  assert.equal(suggested.get(2).regions[0].page, 0);
  const result = mergeKeyAnalysis(combineAnswerEntries([[2, '6']]), [{ page: 0, items: [
    { number: 0, questionId: '111110001', answer: '123452' },
    { number: 2, answer: '7' }
  ] }], suggested);
  assert.equal(result.answers.get(1), 'B');
  assert.equal(result.answers.has(2), false);
  assert.deepEqual([...result.conflicts], [2]);
});
