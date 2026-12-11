import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { enterFullscreen, readSession, request, subjectLabels, writeSession } from './client.js';
import { QuestionImages } from './QuestionImages.jsx';
import { PrintedContent } from './PrintedContent.jsx';
import { Exam } from './Exam.jsx';
import { MathText } from './MathText.jsx';
import 'katex/dist/katex.min.css';
import './styles.css';
import './pdf.css';

const Teacher = lazy(() => import('./Teacher.jsx'));

function Brand({ children }) {
  return <header className="site-header">
    <div className="brand"><span className="brand-icon" aria-hidden="true">J</span>JEE Main Mock Tests</div>
    {children}
  </header>;
}

function Catalogue({ papers, error, loading, onStart, starting, shared }) {
  const [extended, setExtended] = useState(false);
  return <>
    <Brand>{!shared && <a href="/teacher" className="button secondary">Upload PDFs</a>}</Brand>
    <main className="page">
      <section className="intro">
        <p className="eyebrow">B.E. / B.Tech · Paper 1</p>
        <h1>{shared ? 'Shared JEE Main test' : 'JEE Main practice tests'}</h1>
        <p>Attempt a timed paper and review your score and answers.</p>
      </section>
      <div className="catalogue">
        <section>
          <h2>{shared ? 'Your test' : 'Available tests'}</h2>
          {loading && <p role="status">Loading tests…</p>}
          {!loading && !papers.length && !error && <p>There are no published tests yet.</p>}
          {papers.map((paper) => <article className="paper" key={paper.id}>
            <div>
              <p className="eyebrow">{paper.uploadedPdf ? 'Uploaded PDF' : `${paper.kind === 'full' ? 'Full mock' : 'Diagnostic'} · ${paper.examYear}`}</p>
              <h3>{paper.title}</h3>
              <p>{paper.questionCount} questions · {Math.round(paper.durationSeconds * (extended ? 4 / 3 : 1) / 60)} min · {paper.questionCount * 4} marks</p>
            </div>
            <button type="button" className="button primary" disabled={starting}
              onClick={() => void onStart(paper, extended)}>{starting ? 'Starting…' : 'Start exam'}</button>
          </article>)}
          {error && <p className="error" role="alert">{error}</p>}
        </section>
        <aside className="exam-guide">
          <h2>Before you start</h2>
          <p>The test opens in fullscreen. Leaving fullscreen, switching tabs, or switching windows locks the paper and records one violation.</p>
          <p>Return to fullscreen to continue. The timer keeps running and the 10th violation submits your saved answers.</p>
          <label className="time-option"><input type="checkbox" checked={extended}
            onChange={(event) => setExtended(event.target.checked)} /> Use extended time</label>
        </aside>
      </div>
    </main>
  </>;
}

function answerText(question, value) {
  if (value === null) return 'Unanswered';
  if (question.type === 'numeric') return String(value);
  const option = question.options.find((item) => item.id === value);
  if (question.blocks?.length || question.figures?.length) return option?.text ?? String(value);
  return option ? `${option.id}. ${option.text}` : String(value);
}

function Results({ attempt, token, onBack, shared }) {
  const [filter, setFilter] = useState('all');
  const [solutionsStatus, setSolutionsStatus] = useState('');

  async function downloadSolutions() {
    setSolutionsStatus('Downloading…');
    try {
      const response = await fetch(`/api/attempts/${attempt.id}/solutions`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Could not download the PDF.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'worked-solutions.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setSolutionsStatus('');
    } catch {
      setSolutionsStatus('Could not download the PDF. Try again.');
    }
  }
  useEffect(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  const result = attempt.result;
  const reason = {
    fullscreen_limit: 'The exam ended after the 10th fullscreen or focus violation.',
    time_limit: 'The exam ended when time ran out.',
    manual: 'Your saved responses were submitted.'
  }[attempt.completionReason] ?? 'Your attempt is complete.';

  return <>
    <Brand><button type="button" className="button secondary" onClick={onBack}>{shared ? 'Back to test' : 'Back to tests'}</button></Brand>
    <main className="page results">
      <section className="intro">
        <p className="eyebrow">{attempt.paper.title}</p>
        <h1>Test results</h1>
        <p role="status">{reason}</p>
        {attempt.paper.hasSolutions && <>
          <button type="button" className="button secondary" onClick={() => void downloadSolutions()}
            disabled={solutionsStatus === 'Downloading…'}>Download worked solutions</button>
          {solutionsStatus && <p role="status">{solutionsStatus}</p>}
        </>}
      </section>
      <dl className="scores">
        <div><dt>Score</dt><dd>{result.score} <small>/ {result.maxScore}</small></dd></div>
        <div><dt>Correct</dt><dd>{result.correct}</dd></div>
        <div><dt>Incorrect</dt><dd>{result.wrong}</dd></div>
        <div><dt>Unanswered</dt><dd>{result.unanswered}</dd></div>
      </dl>
      <div className="subject-scores" aria-label="Subject scores">
        {Object.entries(result.bySubject).map(([subject, marks]) => <div key={subject}>
          <span>{subjectLabels[subject]}</span><strong>{marks.score} / {marks.maxScore}</strong>
        </div>)}
      </div>
      <div className="review-header">
        <h2>Review answers</h2>
        <label>Show <select value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="all">All questions</option>
          <option value="correct">Correct</option>
          <option value="wrong">Incorrect</option>
          <option value="unanswered">Unanswered</option>
          <option value="flagged">Marked for review</option>
        </select></label>
      </div>
      {result.questions.map((question, index) => {
        if (filter !== 'all' && (filter === 'flagged' ? !question.flagged : question.outcome !== filter)) return null;
        return <article className="review-question" key={question.id}>
          <div className="question-meta">
            <h3>Question {index + 1}</h3>
            <span>{{ correct: 'Correct', wrong: 'Incorrect', unanswered: 'Unanswered' }[question.outcome]}
              {' · '}{question.marks > 0 ? '+' : ''}{question.marks} marks</span>
          </div>
          {question.blocks?.length ? <PrintedContent blocks={question.blocks} />
            : question.figures?.length ? <QuestionImages question={question} />
              : <p className="prompt"><MathText>{question.prompt}</MathText></p>}
          {question.options?.some((option) => option.blocks?.length) &&
            <ul className="review-structured-options">{question.options.map((option) => <li key={option.id}>
              <strong>{option.text}</strong><PrintedContent blocks={option.blocks} compact />
            </li>)}</ul>}
          {question.options && !question.blocks?.length && !question.figures?.length && <ol className="review-options" type="A">
            {question.options.map((option) => <li key={option.id}><MathText>{option.text}</MathText></li>)}
          </ol>}
          <div className="review-answers">
            <p><strong>Your answer</strong><MathText>{answerText(question, question.answer)}</MathText></p>
            <p><strong>Correct answer</strong><MathText>{answerText(question, question.correctAnswer)}</MathText></p>
          </div>
          {question.solution && <p className="solution"><strong>Worked solution</strong><MathText>{question.solution}</MathText></p>}
        </article>;
      })}
    </main>
  </>;
}

function App({ paperId }) {
  const [restorable] = useState(() => {
    const saved = readSession();
    return !paperId || saved?.paperId === paperId ? saved : null;
  });
  const [session, setSession] = useState(restorable);
  const [attempt, setAttempt] = useState(null);
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [resuming, setResuming] = useState(() => Boolean(session));
  const [resumeError, setResumeError] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let active = true;
    request(paperId ? `/papers/${paperId}` : '/papers')
      .then((items) => { if (active) setPapers(paperId ? [items] : items); })
      .catch((failure) => {
        if (active) setError(paperId && failure.status === 404
          ? 'This test link is unavailable. Check the link with your teacher.'
          : 'Could not load tests. Refresh to try again.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [paperId]);

  const resume = useCallback(async () => {
    if (!session) return;
    setResuming(true);
    setResumeError('');
    try {
      setAttempt(await request(`/attempts/${session.id}`, { token: session.token }));
    } catch (failure) {
      if (failure.status === 401 || failure.status === 404) {
        setSession(null);
        writeSession(null);
      } else {
        setResumeError('Could not reconnect to your exam. Your saved responses and deadline are kept on the server.');
      }
    } finally {
      setResuming(false);
    }
  }, [session]);

  useEffect(() => {
    if (session?.id === restorable?.id) void resume();
  }, [restorable, resume, session?.id]);

  const acceptAttempt = useCallback((updated) => {
    setAttempt((current) => {
      if (current?.id !== updated.id || current.revision > updated.revision) return current;
      return updated;
    });
  }, []);

  async function begin(paper, extended) {
    setStarting(true);
    setError('');
    try {
      writeSession(null);
      try {
        await enterFullscreen();
      } catch {
        throw new Error('Fullscreen is required. Allow fullscreen or open this exam in a compatible browser.');
      }
      const next = await request(`/papers/${paper.id}/attempts`, {
        method: 'POST', body: { timing: extended ? 'extended' : 'standard' }
      });
      const record = { id: next.id, token: next.accessToken, paperId: paper.id };
      writeSession(record);
      setSession(record);
      setAttempt(next);
    } catch (failure) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setError(failure.message || 'The exam could not start. Please try again.');
    } finally {
      setStarting(false);
    }
  }

  function back() {
    writeSession(null);
    setAttempt(null);
    setSession(null);
    setResumeError('');
  }

  if (attempt?.status === 'submitted') return <Results attempt={attempt} token={session?.token} onBack={back} shared={Boolean(paperId)} />;
  if (attempt && session) return <Exam attempt={attempt} session={session} acceptAttempt={acceptAttempt} />;
  if (resuming || resumeError) return <><Brand /><main className="page">
    <h1>Resuming your test</h1>
    {resuming ? <p role="status">Retrieving saved responses…</p> : <>
      <p className="error" role="alert">{resumeError}</p>
      <button type="button" className="button primary" onClick={() => void resume()}>Reconnect</button>
    </>}
  </main></>;
  return <Catalogue papers={papers} error={error} loading={loading} onStart={begin} starting={starting} shared={Boolean(paperId)} />;
}

const pathname = window.location.pathname;
const sharedPaper = /^\/test\/([a-z0-9-]{1,64})$/.exec(pathname)?.[1];
createRoot(document.getElementById('root')).render(pathname === '/teacher'
  ? <Suspense fallback={<p className="page" role="status">Loading the PDF workspace…</p>}><Teacher /></Suspense>
  : <App paperId={sharedPaper} />);
