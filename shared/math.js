import katex from 'katex';
import 'katex/contrib/mhchem';

const explicit = /(?<!\\)(?:\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\])/g;
const mathStart = /\\[A-Za-z]+|[A-Za-z0-9][_^](?=\{|\d)|\\[()[\],;!%{}]|\$\$/g;
const blockedCommands = /\\(?:href|url|includegraphics|htmlClass|htmlId|htmlStyle|htmlData)\b/;

function endOfBareMath(text, start) {
  let braces = 0;
  let end = start;
  for (; end < text.length; end++) {
    const char = text[end];
    if (char === '\\' && /[^A-Za-z]/.test(text[end + 1] ?? '')) {
      end++;
      continue;
    }
    if (char === '{') braces++;
    if (char === '}') braces--;
    if (braces > 0 || char === '}') continue;
    if (/\s/.test(char)) {
      const rest = text.slice(end).trimStart();
      const previous = text.slice(start, end).trimEnd().at(-1);
      if (/^(?:[={_^+*/<>-]|\\[A-Za-z]+|[a-zA-Z0-9](?=[=+*/<>^-]))/.test(rest)
        || (/[=+*/<>^-]/.test(previous ?? '') && /^[a-zA-Z0-9({]/.test(rest))) continue;
      break;
    }
    if (/[;,!?]/.test(char) || (char === '.' && !/\d/.test(text[end + 1] ?? ''))) break;
  }
  return end;
}

function addUndelimited(tokens, text) {
  const matcher = new RegExp(mathStart);
  while (text) {
    const match = matcher.exec(text);
    if (!match) {
      tokens.push({ text });
      return;
    }

    const doubleEscape = match[0].startsWith('\\') && text[match.index - 1] === '\\';
    const prefix = text.slice(0, match.index - Number(doubleEscape));
    const mathPrefix = /(?:[\w+*/=<>^-]+[=+*/<>^-]|\d+(?:\.\d+)?|(?<![A-Za-z])[A-Za-z])$/.exec(prefix)?.[0] ?? '';
    const start = match.index - mathPrefix.length;
    if (start > 0) tokens.push({ text: text.slice(0, start) });

    if (/^(?:\\[()[\]]|\$\$)$/.test(match[0])) {
      tokens.push({ tex: '', malformed: true });
      text = text.slice(match.index + match[0].length);
      continue;
    }

    const end = endOfBareMath(text, match.index);
    tokens.push({ tex: (mathPrefix + text.slice(match.index, end)).trim(), display: false });
    text = text.slice(end);
  }
}

export function mathSegments(content) {
  const tokens = [];
  let cursor = 0;
  for (const match of content.matchAll(explicit)) {
    addUndelimited(tokens, content.slice(cursor, match.index));
    tokens.push({
      tex: match[1] ?? match[2] ?? match[3] ?? match[4],
      display: match[1] !== undefined || match[4] !== undefined
    });
    cursor = match.index + match[0].length;
  }
  addUndelimited(tokens, content.slice(cursor));
  return tokens;
}

export function renderFormula(segment) {
  if (segment.malformed || !segment.tex.trim() || blockedCommands.test(segment.tex)) {
    throw new Error('Invalid or unsupported math markup.');
  }
  return katex.renderToString(segment.tex, {
    displayMode: segment.display,
    trust: false,
    strict: 'error',
    throwOnError: true
  });
}

export function validateMath(content) {
  for (const segment of mathSegments(content)) {
    if ('tex' in segment) renderFormula(segment);
  }
}
