import katex from 'katex';

export type MathToken =
  | { type: 'text'; text: string }
  | { type: 'math'; latex: string; display: boolean };

const MAX_TEXT_LENGTH = 65_536;
const MAX_LATEX_LENGTH = 4_000;
const MAX_EXPRESSIONS = 128;
const MAX_RENDERED_LENGTH = 262_144;
const UNSAFE_COMMANDS = new Set(['href', 'url', 'includegraphics', 'class', 'cssid', 'style']);
const RAW_MATH_COMMAND = /\\(?:[dt]?frac|sqrt|sum|prod|i{0,3}int|lim|log|ln|sin|cos|tan|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|sigma|phi|psi|omega|cdot|times|partial|nabla|infty|mathbb|mathcal|mathbf|mathrm|operatorname)(?![A-Za-z@])|\\(?:begin|end)\{(?:equation\*?|align\*?|aligned|alignedat|gather\*?|gathered|split|[pbBvV]?matrix|smallmatrix|cases)\}/gi;

export class MathSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MathSyntaxError';
  }
}

function escapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function closingDelimiter(text: string, start: number, delimiter: string, singleLine = false): number {
  for (let cursor = start; cursor < text.length; cursor += 1) {
    if (singleLine && (text[cursor] === '\n' || text[cursor] === '\r')) return -1;
    if (text.startsWith(delimiter, cursor) && !escapedAt(text, cursor)) return cursor;
  }
  return -1;
}

function codeEnd(text: string, start: number): number | undefined {
  const character = text[start];
  if (character !== '`' && !(character === '~' && text.startsWith('~~~', start))) return undefined;
  let width = 1;
  while (text[start + width] === character) width += 1;
  const marker = character.repeat(width);
  const end = text.indexOf(marker, start + width);
  return end < 0 ? text.length : end + width;
}

function hasUndelimitedMath(text: string): boolean {
  let prose = '';
  for (let cursor = 0; cursor < text.length;) {
    const end = codeEnd(text, cursor);
    if (end !== undefined) {
      prose += ' ';
      cursor = end;
    } else {
      prose += text[cursor];
      cursor += 1;
    }
  }
  for (const match of prose.matchAll(RAW_MATH_COMMAND)) {
    const start = match.index;
    if (escapedAt(prose, start)) continue;
    if (start > 0 && /[\w:/\\.-]/.test(prose[start - 1])) continue;
    return true;
  }
  return false;
}

function looksLikeCurrency(text: string, start: number, close: number): boolean {
  const following = text.slice(start + 1);
  const amount = following.match(/^(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/);
  if (!amount) return false;
  const end = start + 1 + amount[0].length;
  if (end === close) return false;
  const rest = text.slice(end, close < 0 ? undefined : close).trim();
  // Prices can precede other prices. Their dollar signs must never pair.
  if (!rest || /^[+\-*/]\s*$/.test(rest) || /^\/\s*[a-z]/i.test(rest)) return true;
  if (/^\(\s*[A-Za-z]{2,}\b/.test(rest)) return true;
  return !/^[+\-*/^_=<>\\({\[]/.test(rest);
}

function dollarStartsMath(text: string, start: number, close: number): boolean {
  const next = text[start + 1];
  if (!next || /\s/.test(next)) return false;
  if (/[,;:!?]/.test(next) || (next === '.' && !/\d/.test(text[start + 2] ?? ''))) return false;
  if (looksLikeCurrency(text, start, close)) return false;
  if (close >= 0) return true;
  // Preserve ordinary dollar signs and shell-style names without a math ending.
  const following = text.slice(start + 1).split(/[\r\n]/, 1)[0];
  const identifier = following.match(/^([A-Za-z]+)/)?.[1];
  if (identifier && identifier.length > 1 && !/[=+*/^_{}\\]/.test(following)) return false;
  return /^[A-Za-z\d\\({[\-+]/.test(next) || (next === '.' && /\d/.test(text[start + 2] ?? ''));
}

/** Recognize equation delimiters while leaving code and currency as prose. */
export function tokenizeMath(text: string): MathToken[] {
  if (text.length > MAX_TEXT_LENGTH) throw new MathSyntaxError('Text exceeds the equation parsing limit.');
  const tokens: MathToken[] = [];
  let prose = '';
  let count = 0;

  const equation = (latex: string, display: boolean) => {
    if (!latex.trim()) throw new MathSyntaxError('An equation is empty.');
    if (latex.length > MAX_LATEX_LENGTH) throw new MathSyntaxError('An equation exceeds 4,000 characters.');
    count += 1;
    if (count > MAX_EXPRESSIONS) throw new MathSyntaxError('Text contains more than 128 equations.');
    if (prose) tokens.push({ type: 'text', text: prose });
    prose = '';
    tokens.push({ type: 'math', latex, display });
  };

  for (let cursor = 0; cursor < text.length;) {
    const character = text[cursor];
    const endOfCode = codeEnd(text, cursor);
    if (endOfCode !== undefined) {
      prose += text.slice(cursor, endOfCode);
      cursor = endOfCode;
      continue;
    }
    if (character === '\\' && !escapedAt(text, cursor)) {
      const next = text[cursor + 1];
      if (next === '$') {
        prose += '$';
        cursor += 2;
        continue;
      }
      if (next === '(' || next === '[') {
        const delimiter = next === '(' ? '\\)' : '\\]';
        const end = closingDelimiter(text, cursor + 2, delimiter);
        if (end < 0) throw new MathSyntaxError(`An equation is missing its ${delimiter} closing delimiter.`);
        equation(text.slice(cursor + 2, end), next === '[');
        cursor = end + 2;
        continue;
      }
      if (next === ')' || next === ']') throw new MathSyntaxError(`An equation has an unmatched \\${next} closing delimiter.`);
    }
    if (character === '$' && !escapedAt(text, cursor)) {
      if (text[cursor + 1] === '$') {
        const end = closingDelimiter(text, cursor + 2, '$$');
        if (end < 0) throw new MathSyntaxError('An equation is missing its $$ closing delimiter.');
        equation(text.slice(cursor + 2, end), true);
        cursor = end + 2;
        continue;
      }
      const end = closingDelimiter(text, cursor + 1, '$', true);
      if (dollarStartsMath(text, cursor, end)) {
        if (end < 0) throw new MathSyntaxError('An equation is missing its $ closing delimiter.');
        equation(text.slice(cursor + 1, end), false);
        cursor = end + 1;
        continue;
      }
    }
    prose += character;
    cursor += 1;
  }
  if (prose) tokens.push({ type: 'text', text: prose });
  return tokens;
}

/** Compile with identical rules in the browser and the publication workflow. */
export function compileMath(latex: string, display: boolean): string {
  if (!latex.trim()) throw new MathSyntaxError('An equation is empty.');
  if (latex.length > MAX_LATEX_LENGTH) throw new MathSyntaxError('An equation exceeds 4,000 characters.');
  for (const command of latex.matchAll(/\\([A-Za-z@]+)/g)) {
    const name = command[1].toLowerCase();
    if (UNSAFE_COMMANDS.has(name) || name.startsWith('html')) {
      throw new MathSyntaxError(`The equation command \\${command[1]} is not allowed.`);
    }
  }
  try {
    const html = katex.renderToString(latex, {
      displayMode: display,
      output: 'htmlAndMathml',
      throwOnError: true,
      trust: false,
      strict: 'error',
      maxExpand: 200,
      maxSize: 20,
      globalGroup: false,
      macros: {},
    });
    if (/class=["'][^"']*\bkatex-error\b/.test(html)) throw new MathSyntaxError('The equation did not compile.');
    if (html.length > MAX_RENDERED_LENGTH) throw new MathSyntaxError('The rendered equation exceeds the size limit.');
    return html;
  } catch (error) {
    if (error instanceof MathSyntaxError) throw error;
    const message = error instanceof Error ? error.message : 'The equation did not compile.';
    throw new MathSyntaxError(message.replace(/^KaTeX parse error:\s*/, '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 240));
  }
}

export function validateMathText(text: string): string[] {
  let tokens: MathToken[];
  try {
    tokens = tokenizeMath(text);
  } catch (error) {
    return [error instanceof Error ? error.message : 'The equation delimiters are invalid.'];
  }
  const errors: string[] = [];
  for (const token of tokens) {
    if (errors.length >= 10) break;
    if (token.type === 'text') {
      if (hasUndelimitedMath(token.text) && !errors.includes('Use supported math delimiters around LaTeX commands.')) {
        errors.push('Use supported math delimiters around LaTeX commands.');
      }
      continue;
    }
    try {
      compileMath(token.latex, token.display);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'The equation did not compile.');
    }
  }
  return errors;
}
