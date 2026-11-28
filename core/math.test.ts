import { describe, expect, it } from 'vitest';
import { compileMath, MathSyntaxError, tokenizeMath, validateMathText } from '../shared/math';

describe('shared equation compilation', () => {
  it('recognizes all supported delimiters and leaves surrounding prose intact', () => {
    expect(tokenizeMath(String.raw`Use \(E=mc^2\), $x+1$, \[y=\frac{a}{b}\], and $$z=2$$.`)).toEqual([
      { type: 'text', text: 'Use ' }, { type: 'math', latex: 'E=mc^2', display: false },
      { type: 'text', text: ', ' }, { type: 'math', latex: 'x+1', display: false },
      { type: 'text', text: ', ' }, { type: 'math', latex: String.raw`y=\frac{a}{b}`, display: true },
      { type: 'text', text: ', and ' }, { type: 'math', latex: 'z=2', display: true },
      { type: 'text', text: '.' },
    ]);
  });

  it('compiles real fractions, sums, symbols, and multiline derivations into HTML and accessible MathML', () => {
    const expressions = [String.raw`H(X)=-\sum_{x\in\mathcal{X}}p(x)\log_2 p(x)`, String.raw`\begin{aligned} a &= b+c \\ d &= e-f \end{aligned}`];
    for (const expression of expressions) {
      const rendered = compileMath(expression, true);
      expect(rendered).toContain('class="katex-display"');
      expect(rendered).toContain('<math');
      expect(rendered).toContain('class="katex-html"');
      expect(rendered).not.toContain('katex-error');
    }
    expect(validateMathText('An identity:\n$$\nx^2 + y^2 = z^2\n$$')).toEqual([]);
  });

  it('distinguishes prices, price ranges, and ordinary dollar signs from equations', () => {
    for (const text of ['It costs $20 per month.', 'Pay $5 and $10.', '$5 + $10 costs $15.', 'Prices range from $5–$10.', 'It costs $20/hour, plus tax.', 'Pay $5 (or $10 with extras).', 'The dollar sign is $.', 'Use $, then $.', 'Read $PATH from the shell.']) {
      expect(tokenizeMath(text)).toEqual([{ type: 'text', text }]);
      expect(validateMathText(text)).toEqual([]);
    }
    expect(tokenizeMath('Spend $5, then calculate $x+1$.')).toEqual([
      { type: 'text', text: 'Spend $5, then calculate ' },
      { type: 'math', latex: 'x+1', display: false },
      { type: 'text', text: '.' },
    ]);
    expect(tokenizeMath('$5$ and $5 + 2$').filter(token => token.type === 'math')).toHaveLength(2);
  });

  it('treats escaped dollars literally and preserves equation-looking code examples', () => {
    expect(tokenizeMath(String.raw`Pay \$5, then evaluate $x$.`)).toEqual([
      { type: 'text', text: 'Pay $5, then evaluate ' },
      { type: 'math', latex: 'x', display: false },
      { type: 'text', text: '.' },
    ]);
    const code = '`$x$` and ``\\(x\\)``\n```js\nconst price = "$5";\n```\n~~~text\n$$x$$\n~~~';
    expect(tokenizeMath(code)).toEqual([{ type: 'text', text: code }]);
    expect(validateMathText(code)).toEqual([]);
  });

  it('rejects unfinished, unmatched, empty, and mismatched intended equations', () => {
    for (const text of [String.raw`Missing \(x+1`, String.raw`Missing \[x+1`, '$$x+1', '$x+1', String.raw`Wrong \) ending`, String.raw`Wrong \] ending`, String.raw`\(\)`, '$$$$', String.raw`\(x\]`]) {
      expect(() => tokenizeMath(text), text).toThrow(MathSyntaxError);
      expect(validateMathText(text), text).not.toEqual([]);
    }
  });

  it('rejects unsupported commands and mathematically malformed expressions', () => {
    for (const expression of [String.raw`\madeUp{x}`, String.raw`\frac{1}`, 'x^{2', String.raw`\begin{unknown}x\end{unknown}`]) {
      expect(() => compileMath(expression, false)).toThrow(MathSyntaxError);
      expect(validateMathText(`\\(${expression}\\)`)).not.toEqual([]);
    }
  });

  it('rejects obvious raw LaTeX authoring without treating command examples or paths as equations', () => {
    for (const text of [String.raw`The ratio is \frac{a}{b}.`, String.raw`\begin{equation}x=1\end{equation}`, String.raw`The limit is \sum_i x_i.`, String.raw`Use \alpha for the angle.`]) {
      expect(validateMathText(text)).toContain('Use supported math delimiters around LaTeX commands.');
    }
    for (const text of [String.raw`Use LaTeX for equations.`, 'Use the command `\\frac{a}{b}` in an equation.', '```latex\n\\frac{a}{b}\n```', String.raw`Read C:\math\sum and /tmp/\alpha.`, String.raw`The escaped example is \\frac{a}{b}.`]) {
      expect(validateMathText(text), text).toEqual([]);
    }
    expect(tokenizeMath(String.raw`Raw \frac{a}{b}.`)).toEqual([{ type: 'text', text: String.raw`Raw \frac{a}{b}.` }]);
  });

  it('rejects commands that request links, external resources, or raw HTML', () => {
    for (const expression of [String.raw`\href{javascript:alert(1)}{x}`, String.raw`\url{https://example.test}`, String.raw`\includegraphics{https://example.test/tracker}`, String.raw`\htmlClass{injected}{x}`, String.raw`\htmlStyle{position:fixed}{x}`, String.raw`\htmlId{injected}{x}`, String.raw`\htmlData{x=y}{x}`, String.raw`\html@mathml{<script>}{x}`]) {
      expect(() => compileMath(expression, false), expression).toThrow('not allowed');
    }
  });

  it('never treats prose as executable HTML', () => {
    const text = '<img src=x onerror=alert(1)> plus $x$';
    expect(tokenizeMath(text)[0]).toEqual({ type: 'text', text: '<img src=x onerror=alert(1)> plus ' });
    expect(compileMath(String.raw`\text{<script>alert(1)</script>}`, false)).not.toContain('<script>');
  });

  it('bounds expansion, expression size, expression counts, and generated layout dimensions', () => {
    expect(() => compileMath(String.raw`\def\loop{\loop}\loop`, false)).toThrow(MathSyntaxError);
    expect(() => compileMath('x'.repeat(4_001), false)).toThrow('4,000');
    expect(() => tokenizeMath('$x$ '.repeat(129))).toThrow('128 equations');
    expect(() => tokenizeMath('x'.repeat(65_537))).toThrow('parsing limit');
    const rendered = compileMath(String.raw`\rule{1000000em}{1000000em}`, true);
    expect(rendered).toContain('width="20em"');
    expect(rendered).not.toMatch(/style="[^"]*1000000em/);
  });

  it('keeps equation macros isolated across compilation calls', () => {
    expect(compileMath(String.raw`\gdef\temporary{x}\temporary`, false)).toContain('katex-html');
    expect(() => compileMath(String.raw`\temporary`, false)).toThrow('Undefined control sequence');
  });

  it('reports actual compiler failures without accepting an earlier valid equation', () => {
    const errors = validateMathText(String.raw`First $x=1$, then \(\unknown{x}\), then \(\frac{2}\).`);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('Undefined control sequence');
    expect(errors[1]).toContain('Unexpected end of input');
  });
});
