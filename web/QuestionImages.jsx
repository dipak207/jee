import { useState } from 'react';

function PrintedImage({ figure, description }) {
  const [retry, setRetry] = useState(0);
  const [phase, setPhase] = useState('loading');

  return <div className="printed-image">
    {phase === 'loading' && <p role="status">Loading question image…</p>}
    {phase === 'error' && <div className="teacher-inline">
      <p role="alert" className="error">Could not load this part of the question.</p>
      <button type="button" className="button secondary" onClick={() => {
        setPhase('loading');
        setRetry(retry + 1);
      }}>Retry image</button>
    </div>}
    <img key={retry} src={retry ? `${figure.url}?retry=${retry}` : figure.url} alt={description}
      width={figure.width} height={figure.height} hidden={phase !== 'ready'}
      onLoad={() => setPhase('ready')} onError={() => setPhase('error')} />
  </div>;
}

export function QuestionImages({ question }) {
  const [zoom, setZoom] = useState(false);
  if (!question.figures?.length) return null;
  return <section className={`printed-question${zoom ? ' printed-question--zoom' : ''}`} aria-label="Printed question">
    <button type="button" className="button secondary image-zoom" aria-pressed={zoom}
      onClick={() => setZoom(!zoom)}>{zoom ? 'Fit image' : 'Enlarge image'}</button>
    {question.figures.map((figure, index) => <PrintedImage key={figure.url} figure={figure}
      description={index === 0 && question.transcript ? question.transcript
        : `${question.prompt}, part ${index + 1}`} />)}
  </section>;
}
