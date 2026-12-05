import { useMemo } from 'react';
import { mathSegments, renderFormula } from '../shared/math.js';

export function MathText({ children }) {
  const parts = useMemo(() => mathSegments(children ?? '').map((segment) => {
    if ('text' in segment) return segment;
    try {
      return { html: renderFormula(segment), display: segment.display };
    } catch {
      return { unavailable: true };
    }
  }), [children]);

  return <span className="math-text">{parts.map((part, index) => {
    if (part.unavailable) return <span key={index} className="math-error">Formula unavailable</span>;
    if ('text' in part) return <span key={index}>{part.text}</span>;
    return <span key={index} className={part.display ? 'display-math' : 'inline-math'}
      dangerouslySetInnerHTML={{ __html: part.html }} />;
  })}</span>;
}
