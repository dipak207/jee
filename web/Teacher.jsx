import { useEffect, useRef, useState } from 'react';
import { request, subjectLabels } from './client.js';
import { combineAnswerEntries, draftRows, findQuestionRegions, normalizedAnswer, parseAnswerRows } from './pdf-layout.js';
import { analysisImage, makeCropRenderer, openPdf, pagePreview, readLayouts } from './pdf-files.js';

import { detectedSubjectOrder, mergeKeyAnalysis, mergePaperAnalysis } from './import-review.js';

const subjectOrder = ['physics', 'chemistry', 'mathematics'];
const orders = subjectOrder.flatMap((first) => subjectOrder
  .filter((second) => second !== first)
  .map((second) => [first, second, subjectOrder.find((third) => third !== first && third !== second)]));

function RegionEditor({ pdf, layouts, current, onRegion }) {
  const [page, setPage] = useState(current.regions[0]?.page ?? 0);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [box, setBox] = useState(null);
  const [append, setAppend] = useState(false);
  const start = useRef(null);

  useEffect(() => {
    let active = true;
    setPreview('');
    setError('');
    pagePreview(pdf, page).then((url) => { if (active) setPreview(url); })
      .catch(() => { if (active) setError('This page could not be rendered.'); });
    return () => { active = false; };
  }, [pdf, page]);

  function position(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (value) => Math.max(0, Math.min(1, value));
    return {
      x: clamp((event.clientX - rect.left) / rect.width),
      y: clamp((event.clientY - rect.top) / rect.height)
    };
  }

  function draw(event) {
    const end = position(event);
    return {
      x: Math.min(start.current.x, end.x), y: Math.min(start.current.y, end.y),
      width: Math.abs(end.x - start.current.x), height: Math.abs(end.y - start.current.y)
    };
  }

  return <div className="region-controls">
    <p>Drag around the whole question, including its diagram and answer choices.</p>
    <div className="teacher-inline">
      <label>PDF page <select value={page} onChange={(event) => {
        setBox(null);
        setPage(Number(event.target.value));
      }}>
        {layouts.map((_, index) => <option key={index} value={index}>Page {index + 1}</option>)}
      </select></label>
      <label className="time-option">
        <input type="checkbox" checked={append} onChange={(event) => setAppend(event.target.checked)} />
        Append a continuation
      </label>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {!preview && !error && <p role="status">Rendering page…</p>}
    {preview && <div className="region-page"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        start.current = position(event);
        setBox(null);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => { if (start.current) setBox(draw(event)); }}
      onPointerCancel={() => { start.current = null; setBox(null); }}
      onPointerUp={(event) => {
        if (!start.current) return;
        const rect = draw(event);
        start.current = null;
        if (rect.width < .025 || rect.height < .012) {
          setBox(null);
          return;
        }
        const dimensions = layouts[page];
        setBox(rect);
        onRegion({
          page, x: rect.x * dimensions.width, y: rect.y * dimensions.height,
          width: rect.width * dimensions.width, height: rect.height * dimensions.height
        }, append);
      }}>
      <img src={preview} alt={`Question paper page ${page + 1}`} draggable={false} />
      {box && <span className="crop-box" style={{
        left: `${box.x * 100}%`, top: `${box.y * 100}%`,
        width: `${box.width * 100}%`, height: `${box.height * 100}%`
      }} />}
    </div>}
  </div>;
}

function Preview({ pdf, regions }) {
  const [images, setImages] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setImages(null);
    setError(false);
    const render = makeCropRenderer(pdf, 1.65, 1550);
    render(regions).then((result) => { if (active) setImages(result); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [pdf, regions]);
  if (error) return <p className="error">This crop could not be rendered.</p>;
  if (!images) return <p role="status">Rendering preview…</p>;
  if (!images.length) return <p>No question image yet. Select a region below.</p>;
  return <div className="teacher-crops">{images.map((image, i) =>
    <img src={image} key={i} alt={`Question preview, part ${i + 1}`} />)}</div>;
}

function needsReview(question) {
  return question.needsTypeCheck || !question.regions.length || question.regions.length > 4
    || normalizedAnswer(question.key, question.type) === null;
}

export default function Teacher() {
  const [paperFile, setPaperFile] = useState(null);
  const [keyFile, setKeyFile] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [layout, setLayout] = useState('auto');
  const [scanNotice, setScanNotice] = useState('');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [useAi, setUseAi] = useState(false);
  const [bulkKeys, setBulkKeys] = useState('');
  const [layouts, setLayouts] = useState([]);
  const [order, setOrder] = useState(subjectOrder);
  const [parsed, setParsed] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [questionCount, setQuestionCount] = useState(1);
  const [selected, setSelected] = useState(1);
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState(180);
  const [token, setToken] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [importId, setImportId] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const current = questions[selected - 1];
  const unresolved = questions.filter(needsReview);
  const linkBox = useRef(null);

  useEffect(() => {
    let active = true;
    request('/pdf-capabilities').then(({ ai }) => {
      if (active) setAiAvailable(ai);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (pdf) void pdf.loadingTask.destroy().catch(() => {});
  }, [pdf]);

  async function analyze(event) {
    event.preventDefault();
    setBusy('Opening PDFs…');
    setError('');
    setLink('');
    let paper;
    let key;
    let scanner;
    let scanFailed = false;
    let usedScan = false;
    const scanPage = async (render, kind) => {
      if (scanFailed && !scanner) return { spans: [], gridPairs: [] };
      try {
        usedScan = true;
        scanner ??= await (await import('./pdf-ocr.js')).createScanReader();
        const { canvas, scale } = await render();
        const spans = await scanner.spans(canvas, scale);
        const gridPairs = kind === 'key' ? await scanner.keyGrids(canvas) : [];
        return { spans, gridPairs };
      } catch {
        scanFailed = true;
        return { spans: [], gridPairs: [] };
      }
    };
    let aiNotice = '';
    let aiBudget = 25;
    async function assist(doc, kind) {
      if (!useAi || !aiAvailable || (aiBudget === 0 && aiNotice)) return [];
      const results = [];
      for (let page = 0; page < doc.numPages; page++) {
        if (aiBudget-- <= 0) {
          aiNotice ||= 'AI assistance reached the page limit for this import. Review the local results.';
          break;
        }
        setBusy(`Checking ${kind === 'key' ? 'answer key' : 'question paper'} page ${page + 1} of ${doc.numPages} with AI…`);
        try {
          const image = await analysisImage(doc, page);
          const { items } = await request('/staff/pdf-analysis', {
            method: 'POST', token: token.trim(), body: { kind, image }
          });
          results.push({ page, items });
        } catch (failure) {
          aiNotice = failure.message || 'AI assistance could not read a page. Review the local results.';
          if (failure.status !== 422 && failure.status !== 400) { aiBudget = 0; break; }
        }
      }
      return results;
    }
    try {
      paper = await openPdf(paperFile, 60);
      const pages = await readLayouts(paper, (page, total, scan) =>
        setBusy(`${scan ? 'Recognizing scanned' : 'Reading'} question paper page ${page} of ${total}…`), scanPage);
      key = await openPdf(keyFile, 30);
      const keyPages = await readLayouts(key, (page, total, scan) =>
        setBusy(`${scan ? 'Recognizing scanned' : 'Reading'} answer key page ${page} of ${total}…`), scanPage, 'key');
      const text = parseAnswerRows(keyPages.flatMap((page) => page.gridPairs?.length
        ? page.rows.filter((row) => /^(physics|chemistry|mathematics|maths)\s*:?$/i.test(row)) : page.rows));
      const grid = keyPages.flatMap((page) => page.gridPairs ?? []);
      const answers = combineAnswerEntries([...text.answers, ...grid]);
      for (const number of text.conflicts) {
        answers.conflicts.add(number);
        answers.answers.delete(number);
      }
      const assistedKey = await assist(key, 'key');
      const assistedPaper = await assist(paper, 'paper');
      const detected = mergePaperAnalysis(findQuestionRegions(pages, layout), assistedPaper, pages);
      const checked = mergeKeyAnalysis(answers, assistedKey, detected, text.questionIds);
      const autoOrder = detectedSubjectOrder(detected, text.subjectOrder ?? order);
      const rows = draftRows(detected, checked, autoOrder);
      setOrder(autoOrder);
      const notices = [];
      if (scanFailed) notices.push('Some scanned pages could not be read automatically.');
      if (usedScan) notices.push(`English OCR was used for scanned pages.${grid.length ? ' Table OCR read the answer cells.' : ''}`);
      if (assistedKey.length || assistedPaper.length) notices.push('AI suggestions were checked against local recognition. Review the images and keys before publishing.');
      if (aiNotice) notices.push(aiNotice);
      setScanNotice(notices.join(' '));
      setLayouts(pages);
      setParsed(checked);
      setQuestions(rows.length ? rows : draftRows(new Map(), { answers: new Map([[1, '']]), conflicts: [] }, order));
      setSelected(1);
      setQuestionCount(Math.max(1, rows.length));
      setTitle(paperFile.name.replace(/\.pdf$/i, '').slice(0, 150));
      setDuration(rows.length === 75 ? 180 : Math.max(10, Math.round(rows.length * 2.4)));
      setImportId(crypto.randomUUID());
      setConfirmed(false);
      setPdf(paper);
    } catch (failure) {
      if (paper) void paper.loadingTask.destroy().catch(() => {});
      setError(failure.message || 'Could not read these PDFs. Check that both files open normally.');
    } finally {
      if (key) void key.loadingTask.destroy().catch(() => {});
      if (scanner) void scanner.close().catch(() => {});
      setBusy('');
    }
  }

  function resetPreview() {
    setPdf(null);
    setQuestions([]);
    setBulkKeys('');
    setConfirmed(false);
    setError('');
  }

  function update(index, patch) {
    setConfirmed(false);
    setQuestions((rows) => rows.map((question, i) => i === index ? { ...question, ...patch } : question));
    if (Object.hasOwn(patch, 'key') && parsed.conflicts.has(index + 1)) {
      const conflicts = new Set(parsed.conflicts);
      conflicts.delete(index + 1);
      setParsed({ ...parsed, conflicts });
    }
  }

  function applyLayout(value) {
    setLayout(value);
    if (!pdf) return;
    const replacements = findQuestionRegions(layouts, value);
    setQuestions((rows) => rows.map((row) => ({
      ...row,
      regions: replacements.get(row.number)?.regions ?? row.regions,
      transcript: replacements.get(row.number)?.transcript ?? row.transcript
    })));
    setConfirmed(false);
  }

  function resizeQuestions(value) {
    const size = Number(value);
    if (!Number.isInteger(size) || size < 1 || size > 75) {
      setQuestionCount(questions.length);
      return;
    }
    setQuestionCount(size);
    if (size === questions.length) return;
    const rows = Array.from({ length: size }, (_, index) => questions[index] ?? {
      number: index + 1, type: size === 75 && index % 25 >= 20 ? 'numeric' : 'mcq',
      subject: order[Math.floor(index / 25)], key: '', transcript: '', regions: []
    });
    setQuestions(rows);
    setSelected(Math.min(selected, size));
    setConfirmed(false);
  }

  function applyPastedKeys() {
    const pasted = parseAnswerRows(bulkKeys.split('\n'));
    if (!pasted.answers.size || pasted.conflicts.size) {
      setError('Paste numbered answers such as 1. B or 2. -14. Resolve duplicates with different keys.');
      return;
    }
    const saved = new Map(parsed.answers);
    const conflicts = new Set(parsed.conflicts);
    setQuestions((rows) => rows.map((row) => {
      const answer = pasted.answers.get(row.number);
      if (answer === undefined) return row;
      return { ...row, key: answer };
    }));
    for (const [number, answer] of pasted.answers) {
      if (number > questions.length) continue;
      saved.set(number, answer);
      conflicts.delete(number);
    }
    setParsed({ answers: saved, conflicts });
    setError('');
    setConfirmed(false);
  }

  async function publish(event) {
    event.preventDefault();
    setError('');
    if (!confirmed || unresolved.length) return;
    setBusy('Preparing question images…');
    try {
      const crop = makeCropRenderer(pdf);
      const entries = [];
      let imageLength = 0;
      for (const question of questions) {
        setBusy(`Preparing question ${question.number} of ${questions.length}…`);
        const images = (await crop(question.regions)).map((url) => url.split(',', 2)[1]);
        if (!images.length) throw new Error(`Question ${question.number} is blank. Adjust its region in the preview.`);
        for (const image of images) {
          if (image.length > 2_000_000) {
            throw new Error(`Question ${question.number} is too large. Crop it more closely or split it into two regions.`);
          }
          imageLength += image.length;
        }
        if (imageLength > 62 * 1024 * 1024) throw new Error('The question images exceed the upload limit. Use a smaller source PDF or narrower regions.');
        entries.push({
          number: question.number, subject: question.subject, type: question.type,
          answer: normalizedAnswer(question.key, question.type), transcript: question.transcript, images
        });
      }
      setBusy('Publishing your student link…');
      const result = await request('/staff/pdf-imports', {
        method: 'POST', token: token.trim(),
        body: { importId, confirmed, title, durationSeconds: Math.round(Number(duration) * 60), questions: entries }
      });
      setLink(new URL(result.path, window.location.origin).href);
      setCopied(false);
    } catch (failure) {
      setError(failure.message || 'Could not publish the paper. Try again.');
    } finally {
      setBusy('');
    }
  }

  return <>
    <header className="site-header">
      <a href="/" className="brand"><span className="brand-icon" aria-hidden="true">J</span>JEE Main Mock Tests</a>
    </header>
    <main className="page teacher">
      <section className="intro">
        <p className="eyebrow">Teacher workspace</p>
        <h1>Make a test from PDFs</h1>
        <p>Upload the paper and answer key. Students will see the figures, equations and choices as printed.</p>
      </section>

      {link ? <section className="teacher-card">
        <h2>Student link is ready</h2>
        <p>Anyone with this link can start the test. The paper stays out of the public catalogue.</p>
        <div className="teacher-inline link-actions">
          <input ref={linkBox} aria-label="Student link" value={link} readOnly onFocus={(event) => event.target.select()} />
          <button type="button" className="button primary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              linkBox.current?.focus();
              linkBox.current?.select();
            }
          }}>{copied ? 'Copied' : 'Copy link'}</button>
          <a className="button secondary" href={link} target="_blank" rel="noreferrer">Open as student</a>
        </div>
        <button type="button" className="button secondary" onClick={() => {
          resetPreview();
          setLink('');
          setPaperFile(null);
          setKeyFile(null);
        }}>Create another test</button>
      </section> : <>
        <form className="teacher-card file-form" onSubmit={analyze}>
          <label>Question paper PDF<input type="file" accept="application/pdf,.pdf" required
            disabled={Boolean(busy)} onChange={(event) => { resetPreview(); setPaperFile(event.target.files[0]); }} /></label>
          <label>Answer key PDF<input type="file" accept="application/pdf,.pdf" required
            disabled={Boolean(busy)} onChange={(event) => { resetPreview(); setKeyFile(event.target.files[0]); }} /></label>
          <button className="button primary" type="submit" disabled={Boolean(busy)}>Prepare test</button>
          {aiAvailable && <div className="teacher-ai">
            <label className="time-option">
              <input type="checkbox" checked={useAi} disabled={Boolean(busy)}
                onChange={(event) => setUseAi(event.target.checked)} /> Use Gemini to assist detection
            </label>
            {useAi && <>
              <p>Gemini receives rendered pages of both PDFs. Google may use free-tier requests to improve its products.</p>
              <label>Publisher token for AI<input type="password" autoComplete="off" required
                value={token} disabled={Boolean(busy)} onChange={(event) => setToken(event.target.value)} /></label>
            </>}
          </div>}
        </form>
        {busy && <p className="teacher-status" role="status">{busy}</p>}
        {error && <p className="teacher-status error" role="alert">{error}</p>}
        {current && <form onSubmit={publish} className="teacher-review">
          <section className="teacher-card">
            <div className="teacher-heading">
              <h2>Check the extracted paper</h2>
              <span>{questions.length} questions · {questions.filter((question) => question.key).length} keys filled · {unresolved.length} need attention</span>
            </div>
            {scanNotice && <p className="teacher-status">{scanNotice}</p>}
            {!parsed.answers.size && <p className="error">
              The answer key did not contain recognizable numbered answers. Enter the keys below.
            </p>}
            {parsed.conflicts.size > 0 && <p className="error">
              Conflicting keys for question {Array.from(parsed.conflicts).sort((a, b) => a - b).join(', ')}.
            </p>}
            <fieldset disabled={Boolean(busy)}>
              <details className="crop-details">
                <summary>Paste numbered answers</summary>
                <label>Answers to apply<textarea rows={4} value={bulkKeys} placeholder={'1. B\n2. -14'}
                  onChange={(event) => setBulkKeys(event.target.value)} /></label>
                <button type="button" className="button secondary" onClick={applyPastedKeys}>Apply pasted answers</button>
              </details>
              <div className="teacher-meta">
                <label>Test title<input required maxLength={150} value={title}
                  onChange={(event) => setTitle(event.target.value)} /></label>
                <label>Question count<input type="number" min="1" max="75" value={questionCount}
                  onChange={(event) => setQuestionCount(event.target.value)}
                  onBlur={(event) => resizeQuestions(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }} /></label>
                <label>Duration in minutes<input type="number" min="1" max="180" required
                  value={questions.length === 75 ? 180 : duration} disabled={questions.length === 75}
                  onChange={(event) => setDuration(event.target.value)} /></label>
                <label>Paper columns<select value={layout} onChange={(event) => applyLayout(event.target.value)}>
                  <option value="auto">Auto detect</option><option value="single">One column</option>
                  <option value="two">Two columns</option>
                </select></label>
                {questions.length === 75 && <label>Subject block order<select value={order.join(',')} onChange={(event) => {
                  const next = event.target.value.split(',');
                  setOrder(next);
                  setConfirmed(false);
                  setQuestions((rows) => rows.map((row, index) => ({ ...row, subject: next[Math.floor(index / 25)] })));
                }}>
                  {orders.map((entry) => <option key={entry.join(',')} value={entry.join(',')}>
                    {entry.map((subject) => subjectLabels[subject]).join(' → ')}
                  </option>)}
                </select></label>}
              </div>
              <nav aria-label="Questions to review" className="teacher-question-list">
                {questions.map((question) => <button type="button" key={question.number}
                  aria-label={`Review question ${question.number}${needsReview(question) ? ', needs attention' : ''}`}
                  className={needsReview(question) ? 'status-review' : 'status-pending'}
                  aria-current={selected === question.number || undefined}
                  onClick={() => setSelected(question.number)}>{question.number}</button>)}
              </nav>
              <div className="teacher-heading"><h3>Question {current.number}</h3>
                <span>{current.regions.length} image regions</span></div>
              <div className="teacher-meta">
                <label>Subject<select value={current.subject} onChange={(event) =>
                  update(selected - 1, { subject: event.target.value })}>
                  {Object.entries(subjectLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select></label>
                <label>Answer type<select value={current.type} onChange={(event) =>
                  update(selected - 1, { type: event.target.value, needsTypeCheck: false })}>
                  <option value="mcq">Single choice</option><option value="numeric">Numerical</option>
                </select></label>
                <label>Answer key<input value={current.key} maxLength={16} placeholder={current.type === 'mcq' ? 'A–D or 1–4' : 'Whole number'}
                  onChange={(event) => update(selected - 1, { key: event.target.value })} /></label>
              </div>
              {current.needsTypeCheck && <p className="teacher-inline">
                Check whether this numbered answer is a choice or numerical value.
                <button type="button" className="button secondary" onClick={() =>
                  update(selected - 1, { needsTypeCheck: false })}>Confirm type</button>
              </p>}
              <Preview pdf={pdf} regions={current.regions} />
              <details key={current.number} className="crop-details">
                <summary>Adjust question region</summary>
                <RegionEditor pdf={pdf} layouts={layouts} current={current} onRegion={(region, append) =>
                  update(selected - 1, { regions: append ? [...current.regions, region] : [region] })} />
              </details>
            </fieldset>
          </section>
          <section className="teacher-card publish-form">
            <h2>Publish student link</h2>
            <label>Publisher token<input type="password" autoComplete="off" required value={token} disabled={Boolean(busy)}
              onChange={(event) => setToken(event.target.value)} /></label>
            <label className="time-option">
              <input type="checkbox" required checked={confirmed} disabled={Boolean(busy)}
                onChange={(event) => setConfirmed(event.target.checked)} /> I checked the question images and answer key.
            </label>
            <button type="submit" className="button primary" disabled={Boolean(busy) || unresolved.length > 0 || !confirmed}>
              Create student link
            </button>
          </section>
        </form>}
      </>}
    </main>
  </>;
}
