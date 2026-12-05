import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { enterFullscreen, readSession, request, subjectLabels, writeSession } from './client.js';
import { Exam } from './Exam.jsx';
import { MathText } from './MathText.jsx';
import 'katex/dist/katex.min.css';
import './styles.css';

function Brand({ children }) {
  return <header className="site-header">
    <div className="brand"><span className="brand-icon" aria-hidden="true">J</span>JEE Main Mock Tests</div>
    {children}
  </header>;
}

function Catalogue({ papers, error, loading, onStart, starting }) {
  const [extended, setExtended] = useState(false);
  return <>
    <Brand />
    <main className="page">
      <section className="intro">
        <p className="eyebrow">B.E. / B.Tech · Paper 1</p>
        <h1>JEE Main practice tests</h1>
        <p>Attempt a timed paper and review your score and worked solutions.</p>
      </section>
      <div className="catalogue">
        <section>
          <h2>Available tests</h2>
          {loading && <p role="status">Loading tests…</p>}
          {!loading && !papers.length && !error && <p>There are no published tests yet.</p>}
          {papers.map((paper) => <article className="paper" key={paper.id}>
            <div>
              <p className="eyebrow">{paper.kind === 'full' ? 'Full mock' : 'Diagnostic'} · {paper.examYear}</p>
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
  return option ? `${option.id}. ${option.text}` : String(value);
}

function Results({ attempt, onBack }) {
  const [filter, setFilter] = useState('all');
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
    <Brand><button type="button" className="button secondary" onClick={onBack}>Back to tests</button></Brand>
    <main className="page results">
      <section className="intro">
        <p className="eyebrow">{attempt.paper.title}</p>
        <h1>Test results</h1>
        <p role="status">{reason}</p>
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
          <option value="wrong">Incorrect</option>
          <option value="unanswered">Unanswered</option>
          <option value="flagged">Marked for review</option>
        </select></label>
      </div>
      {result.questions.map((question, index) => {
        if (filter !== 'all' && (filter === 'flagged' ? !question.flagged : question.outcome !== filter)) return null;
        return <article className="review-question" key={question.id}>
          <div className="question-meta">
            <h3>Question {index + 1}</h3><span>{question.marks > 0 ? '+' : ''}{question.marks} marks</span>
          </div>
          <p className="prompt"><MathText>{question.prompt}</MathText></p>
          {question.options && <ol className="review-options" type="A">
            {question.options.map((option) => <li key={option.id}><MathText>{option.text}</MathText></li>)}
          </ol>}
          <div className="review-answers">
            <p><strong>Your answer</strong><MathText>{answerText(question, question.answer)}</MathText></p>
            <p><strong>Correct answer</strong><MathText>{answerText(question, question.correctAnswer)}</MathText></p>
          </div>
          <p className="solution"><strong>Worked solution</strong><MathText>{question.solution}</MathText></p>
        </article>;
      })}
    </main>
  </>;
}

function App() {
  const [restorable] = useState(readSession);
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
    request('/papers').then((items) => { if (active) setPapers(items); })
      .catch(() => { if (active) setError('Could not load tests. Refresh to try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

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
      const record = { id: next.id, token: next.accessToken };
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

  if (attempt?.status === 'submitted') return <Results attempt={attempt} onBack={back} />;
  if (attempt && session) return <Exam attempt={attempt} session={session} acceptAttempt={acceptAttempt} />;
  if (resuming || resumeError) return <><Brand /><main className="page">
    <h1>Resuming your test</h1>
    {resuming ? <p role="status">Retrieving saved responses…</p> : <>
      <p className="error" role="alert">{resumeError}</p>
      <button type="button" className="button primary" onClick={() => void resume()}>Reconnect</button>
    </>}
  </main></>;
  return <Catalogue papers={papers} error={error} loading={loading} onStart={begin} starting={starting} />;
}

createRoot(document.getElementById('root')).render(<App />);
