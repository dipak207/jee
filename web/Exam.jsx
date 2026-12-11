import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { QuestionImages } from './QuestionImages.jsx';
import { PrintedContent } from './PrintedContent.jsx';
import { MathText } from './MathText.jsx';
import { request, secondsLabel, subjectLabels } from './client.js';
import { useExamGuard } from './useExamGuard.js';

const statuses = {
  pending: 'Unanswered', answered: 'Answered',
  review: 'Marked for review', both: 'Answered and marked for review'
};

function statusOf(response) {
  if (response?.flagged) return response.answer === null ? 'review' : 'both';
  return response?.answer != null ? 'answered' : 'pending';
}

function useCountdown(attempt) {
  const [deadline] = useState(() => performance.now() + attempt.deadlineAt - attempt.serverNow);
  const remaining = () => Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  useEffect(() => {
    const interval = setInterval(() => setSeconds(remaining()), 200);
    return () => clearInterval(interval);
  }, [deadline]);
  return seconds;
}

function NumericAnswer({ value, onChange }) {
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '−', '0', '⌫'];
  function append(digit) {
    if (digit === '⌫') onChange(value.slice(0, -1));
    else if (digit === '−') onChange(value.startsWith('-') ? value.slice(1) : `-${value}`);
    else onChange(value + digit);
  }
  return <div className="numerical">
    <label htmlFor="numeric-answer">Your answer</label>
    <input id="numeric-answer" type="text" inputMode="numeric" autoComplete="off"
      value={value} onChange={(event) => onChange(event.target.value)} placeholder="Enter an integer" />
    <div className="keypad" aria-label="Numeric keypad">
      {digits.map((digit) => <button type="button" key={digit}
        aria-label={digit === '⌫' ? 'Backspace' : digit === '−' ? 'Toggle minus sign' : digit}
        onClick={() => append(digit)}>{digit}</button>)}
    </div>
  </div>;
}

function Alert({ title, children }) {
  const heading = useRef(null);
  useLayoutEffect(() => heading.current?.focus(), [title]);
  return <div className="modal-layer">
    <section className="modal" role="alertdialog" aria-modal="true" aria-labelledby="exam-alert-title">
      <h2 id="exam-alert-title" tabIndex={-1} ref={heading}>{title}</h2>
      {children}
    </section>
  </div>;
}

export function Exam({ attempt, session, acceptAttempt }) {
  const questions = attempt.questions;
  const initial = questions.findIndex((question) => question.id === session.questionId);
  const [current, setCurrent] = useState(initial < 0 ? 0 : initial);
  const [drafts, setDrafts] = useState({});
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const busy = useRef(false);
  const submittedAtExpiry = useRef(false);
  const title = useRef(null);
  const seconds = useCountdown(attempt);
  const guard = useExamGuard(session, acceptAttempt);
  const question = questions[current];
  const response = attempt.responses[question.id];
  const choice = Object.hasOwn(drafts, question.id) ? drafts[question.id] : response?.answer ?? null;
  const subjects = [...new Set(questions.map((item) => item.subject))];
  const subjectQuestions = questions.filter((item) => item.subject === question.subject);
  const answered = Object.values(attempt.responses).filter((item) => item.answer !== null).length;
  const expired = seconds === 0;
  const blocking = guard.locked || confirming || expired;

  function select(index) {
    if (!guard.canInteract() || expired || busy.current || !questions[index]) return;
    setCurrent(index);
    setNotice('');
    setSaveError('');
    guard.retain({ questionId: questions[index].id });
    requestAnimationFrame(() => title.current?.focus());
  }

  function changeChoice(value) {
    if (guard.canInteract() && !busy.current && !expired) {
      setDrafts((state) => ({ ...state, [question.id]: value }));
      setNotice('');
      setSaveError('');
    }
  }

  async function commit({ answer, flagged, next = false }) {
    if (!guard.canInteract() || expired || busy.current) return;
    busy.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const updated = await request(`/attempts/${session.id}/responses/${question.id}`, {
        method: 'PUT', token: session.token, body: { answer, flagged }
      });
      acceptAttempt(updated);
      setDrafts((state) => {
        const applied = { ...state };
        delete applied[question.id];
        return applied;
      });
      busy.current = false;
      if (next && current < questions.length - 1) select(current + 1);
      else setNotice(answer === null && !flagged ? 'Response cleared.' : 'Response saved.');
    } catch (error) {
      if (error.attempt) acceptAttempt(error.attempt);
      else setSaveError(error.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function commitDraft(flagged) {
    if (question.type === 'numeric' && choice != null && !/^-?\d{1,16}$/.test(String(choice))) {
      setSaveError('Enter a whole number, including a minus sign if needed.');
      return;
    }
    void commit({ answer: choice, flagged, next: true });
  }

  const finalize = useCallback(async () => {
    setSubmitting(true);
    setSubmitError('');
    try {
      acceptAttempt(await request(`/attempts/${session.id}/submission`, {
        method: 'PUT', token: session.token
      }));
    } catch {
      setSubmitError('Could not reach the server. Retry to retrieve the submitted result.');
    } finally {
      setSubmitting(false);
    }
  }, [session.id, session.token, acceptAttempt]);

  useEffect(() => {
    if (expired && !submittedAtExpiry.current) {
      submittedAtExpiry.current = true;
      void finalize();
    }
  }, [expired, finalize]);

  return <main className="exam">
    <div className={`exam-surface${blocking ? ' exam-surface--locked' : ''}`}
      inert={blocking || undefined} aria-hidden={blocking || undefined}>
      <header className="exam-header">
        <div className="exam-title">
          <span className="brand-icon" aria-hidden="true">J</span>
          <div><p className="eyebrow">JEE Main · Exam mode</p><h1>{attempt.paper.title}</h1></div>
        </div>
        <div className="header-actions">
          <div className="time" aria-label={`${seconds} seconds remaining`}>
            <span>Time left</span><strong>{secondsLabel(seconds)}</strong>
          </div>
          <button type="button" className="button secondary" disabled={saving}
            onClick={() => { if (guard.canInteract()) setConfirming(true); }}>Submit test</button>
        </div>
      </header>

      <div className="exam-layout">
        <div className="exam-workspace">
          <nav className="subject-tabs" aria-label="Exam subjects">
            {subjects.map((subject) => <button type="button" key={subject}
              aria-pressed={question.subject === subject}
              onClick={() => select(questions.findIndex((item) => item.subject === subject))}>
              {subjectLabels[subject]}
            </button>)}
          </nav>
          <section className="question-panel">
            <div className="question-meta">
              <h2 ref={title} tabIndex={-1}>Question {current + 1}</h2>
              <span>+4 correct · −1 incorrect</span>
            </div>
            {question.blocks?.length ? <PrintedContent key={question.id} blocks={question.blocks} />
              : question.figures?.length ? <QuestionImages key={question.id} question={question} />
                : <p className="prompt"><MathText>{question.prompt}</MathText></p>}
            {question.figures?.length > 0 && question.type === 'mcq' &&
              <p className="printed-option-hint">Select the printed choice. A–D also correspond to 1–4.</p>}
            {question.type === 'mcq'
              ? <div className="options" role="radiogroup" aria-label="Answer choices">
                {question.options.map((option) => <label className="option" key={option.id}>
                  <input type="radio" name={question.id} value={option.id}
                    checked={choice === option.id} onChange={() => changeChoice(option.id)} />
                  {option.blocks?.length ? <span className="structured-option">
                    <span>{option.text}</span><PrintedContent blocks={option.blocks} compact />
                  </span> : <>
                    {!question.figures?.length && !question.blocks?.length && <span className="option-key" aria-hidden="true">{option.id}</span>}
                    <MathText>{option.text}</MathText>
                  </>}
                </label>)}
              </div>
              : <NumericAnswer value={choice === null ? '' : String(choice)} onChange={(value) => {
                if (/^-?\d{0,16}$/.test(value)) changeChoice(value || null);
              }} />}
            <div className="save-feedback" aria-live="polite">
              {saveError && <span className="error">{saveError}</span>}
              {saving ? 'Saving…' : notice}
            </div>
          </section>
          <div className="question-actions">
            <button type="button" className="button secondary" disabled={current === 0 || saving}
              onClick={() => select(current - 1)}>Previous</button>
            <button type="button" className="button secondary" disabled={saving}
              onClick={() => void commit({ answer: null, flagged: response?.flagged ?? false })}>Clear response</button>
            <button type="button" className="button secondary" disabled={saving}
              onClick={() => commitDraft(true)}>Mark for review &amp; next</button>
            <button type="button" className="button primary" disabled={saving}
              onClick={() => commitDraft(false)}>{current === questions.length - 1 ? 'Save response' : 'Save & next'}</button>
          </div>
        </div>

        <aside className="palette">
          <h2>Question palette</h2>
          <p>{answered} / {questions.length} answered</p>
          <div className="palette-grid">
            {subjectQuestions.map((item) => {
              const index = questions.indexOf(item);
              const status = statusOf(attempt.responses[item.id]);
              return <button type="button" key={item.id} className={`status-${status}`}
                aria-label={`Question ${index + 1} · ${statuses[status]}`}
                aria-current={index === current ? 'true' : undefined} onClick={() => select(index)}>
                {index + 1}
              </button>;
            })}
          </div>
          <ul className="status-key">
            {Object.entries(statuses).map(([status, label]) => <li key={status}>
              <span className={`status-${status}`} aria-hidden="true" />{label}
            </li>)}
          </ul>
        </aside>
      </div>
    </div>

    {expired ? <Alert title="Time is up">
      <p>Your saved responses are being submitted.</p>
      {submitError && <p className="error" role="alert">{submitError}</p>}
      {submitError && <button type="button" className="button primary" disabled={submitting}
        onClick={() => void finalize()}>Retry submission</button>}
    </Alert> : guard.locked ? <Alert title="Return to fullscreen">
      <p>The exam is locked until this tab is visible, focused, and in fullscreen. The timer is still running.</p>
      <div className="warning-count" role="status">
        <strong>{attempt.violationCount} of {attempt.violationLimit} violations recorded</strong>
        <span>{secondsLabel(seconds)} remaining</span>
      </div>
      <p>Your test ends automatically on the {attempt.violationLimit}th violation.</p>
      {guard.issue && <p className="error" role="alert">{guard.issue}</p>}
      <button type="button" className="button primary" disabled={guard.restoring}
        onClick={() => void guard.restore()}>{guard.restoring ? 'Returning…' : 'Return to fullscreen'}</button>
    </Alert> : confirming && <Alert title="Submit this attempt?">
      <p>{answered} answered · {questions.length - answered} unanswered. Only saved responses are graded.</p>
      {submitError && <p className="error" role="alert">{submitError}</p>}
      <div className="modal-actions">
        <button type="button" className="button secondary" disabled={submitting}
          onClick={() => setConfirming(false)}>Keep working</button>
        <button type="button" className="button primary" disabled={submitting}
          onClick={() => { if (guard.canInteract()) void finalize(); }}>Submit test</button>
      </div>
    </Alert>}
  </main>;
}
