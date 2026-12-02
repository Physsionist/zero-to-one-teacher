import React, { useMemo } from 'react';
import { compileMath, tokenizeMath } from '../shared/math';
import 'katex/dist/katex.min.css';

/** Render only compiled math as HTML. Ordinary lesson text stays escaped by React. */
export function MathText({ text }: { text: string }) {
  return useMemo(() => {
    let tokens;
    try {
      tokens = tokenizeMath(text);
    } catch {
      // Saved guides can predate validation. Preserve their complete text if parsing fails.
      return <span className="math-fallback" data-math-error="syntax">{text}<small className="math-error-note"> [Equation formatting could not be rendered.]</small></span>;
    }
    return <>{tokens.map((token, index) => {
      if (token.type === 'text') return <React.Fragment key={index}>{token.text}</React.Fragment>;
      try {
        const html = compileMath(token.latex, token.display);
        return <span key={index} className={token.display ? 'math-display' : 'math-inline'} tabIndex={token.display ? 0 : undefined} data-math-rendered="true" data-review-math={token.latex} dangerouslySetInnerHTML={{ __html: html }} />;
      } catch {
        return <span key={index} className={`math-fallback ${token.display ? 'math-fallback-display' : ''}`} data-math-error="compile"><code>{token.latex}</code><small className="math-error-note"> [Equation could not be rendered.]</small></span>;
      }
    })}</>;
  }, [text]);
}
