import { SourceSchema, type Source } from '../shared/schema';

export interface RetrievalConfig { signal?: AbortSignal; openAlexApiKey?: string }
type Fetcher = typeof fetch;
const DATA_HOSTS = new Set(['api.openalex.org', 'api.crossref.org', 'export.arxiv.org', 'arxiv.org', 'www.arxiv.org']);

export function allowedRetrievalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && DATA_HOSTS.has(url.hostname);
  } catch { return false; }
}

/** Reject redirects and bound downloaded bytes before allocating a complete response. */
export async function fetchResearchText(url: string, signal?: AbortSignal, fetcher: Fetcher = fetch): Promise<string> {
  if (!allowedRetrievalUrl(url)) throw new Error('Research fetch rejected an unsupported URL.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Research request timed out.')), 15_000);
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetcher(url, { signal: controller.signal, redirect: 'manual', headers: { Accept: 'application/json, application/atom+xml, text/html;q=0.8' } });
    if (!response.ok) throw new Error(`Research provider returned HTTP ${response.status}.`);
    if (!response.body) throw new Error('Research provider returned an empty response.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let output = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 600_000) throw new Error('Research response exceeded its download limit.');
        output += decoder.decode(value, { stream: true });
      }
      output += decoder.decode();
      return output;
    } finally { await reader.cancel().catch(() => undefined); }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export function cleanText(value: string): string {
  return value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&#(x[\da-f]+|\d+);/gi, (_, code: string) => {
      const point = code.startsWith('x') ? Number.parseInt(code.slice(1), 16) : Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    })
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}

function abstractFromIndex(index: unknown): string {
  if (!index || typeof index !== 'object') return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) if (Number.isInteger(position) && position >= 0 && position < 2500) words[position] = word;
  }
  return cleanText(words.join(' ')).slice(0, 12_000);
}

export function parseOpenAlex(text: string): Source[] {
  const data = JSON.parse(text) as { results?: Array<Record<string, any>> };
  return (data.results ?? []).slice(0, 6).flatMap(work => {
    const url = safeHttpUrl(work.doi) ?? safeHttpUrl(work.primary_location?.landing_page_url) ?? safeHttpUrl(work.id);
    if (!url || typeof work.title !== 'string') return [];
    const excerpt = abstractFromIndex(work.abstract_inverted_index);
    return [SourceSchema.parse({
      id: '', title: cleanText(work.title).slice(0, 500), url,
      authors: (work.authorships ?? []).slice(0, 8).map((author: any) => author.author?.display_name ?? '').filter(Boolean).join(', ').slice(0, 600),
      publishedAt: String(work.publication_date ?? work.publication_year ?? 'Unknown'),
      accessedAt: new Date().toISOString(), kind: 'paper', access: excerpt ? 'abstract' : 'metadata', excerpt,
      limitation: excerpt ? 'Abstract only. Methods, benchmarks, and conclusions require full-text review.' : 'Bibliographic metadata only. Do not use this record to support substantive claims.',
    })];
  });
}

export function parseArxiv(text: string): Source[] {
  const tag = (entry: string, name: string) => cleanText(entry.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] ?? '');
  return [...text.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].slice(0, 6).flatMap(match => {
    const entry = match[1];
    const rawId = tag(entry, 'id');
    const id = rawId.match(/arxiv\.org\/abs\/([\w./-]+)$/)?.[1];
    if (!id) return [];
    return [SourceSchema.parse({
      id: '', title: tag(entry, 'title').slice(0, 500), url: `https://arxiv.org/abs/${id}`,
      authors: [...entry.matchAll(/<author>([\s\S]*?)<\/author>/gi)].slice(0, 8).map(author => tag(author[1], 'name')).join(', ').slice(0, 600),
      publishedAt: tag(entry, 'published').slice(0, 10) || 'Unknown', accessedAt: new Date().toISOString(),
      kind: 'paper', access: 'abstract', excerpt: tag(entry, 'summary').slice(0, 12_000),
      limitation: 'arXiv preprint abstract only. Peer-review status and detailed claims have not been established.',
    })];
  });
}

export function arxivSearchExpression(query: string): string {
  const stopwords = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'what', 'why', 'how', 'does', 'can', 'are', 'was', 'were', 'that', 'this', 'versus']);
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) ?? []).filter(term => !stopwords.has(term)))].slice(0, 6);
  // Each token is quoted independently. User text never becomes query syntax.
  return terms.length ? terms.map(term => `all:"${term}"`).join(' AND ') : `all:"${query.replace(/["\\]/g, '').slice(0, 240)}"`;
}

function parseCrossref(text: string): Source[] {
  const data = JSON.parse(text) as { message?: { items?: Array<Record<string, any>> } };
  return (data.message?.items ?? []).slice(0, 6).flatMap(work => {
    const url = safeHttpUrl(work.URL);
    const title = Array.isArray(work.title) ? work.title[0] : '';
    if (!url || typeof title !== 'string') return [];
    const excerpt = cleanText(String(work.abstract ?? '')).slice(0, 12_000);
    const date = work.published?.['date-parts']?.[0] ?? work.created?.['date-parts']?.[0];
    return [SourceSchema.parse({
      id: '', title: cleanText(title).slice(0, 500), url,
      authors: (work.author ?? []).slice(0, 8).map((author: any) => [author.given, author.family].filter(Boolean).join(' ')).join(', ').slice(0, 600),
      publishedAt: Array.isArray(date) ? date.join('-') : 'Unknown', accessedAt: new Date().toISOString(),
      kind: 'paper', access: excerpt ? 'abstract' : 'metadata', excerpt,
      limitation: excerpt ? 'Publisher-supplied abstract only. Full methods and findings remain unchecked.' : 'Bibliographic metadata only. Do not use this record to support substantive claims.',
    })];
  });
}

export async function searchSources(query: string, order: 'relevance' | 'recent', config: RetrievalConfig): Promise<{ sources: Source[]; warnings: string[] }> {
  const cleanedQuery = query.replace(/[\x00-\x1f]/g, ' ').slice(0, 240);
  const since = new Date(); since.setUTCFullYear(since.getUTCFullYear() - 2);
  const warnings: string[] = [];
  const alex = new URL('https://api.openalex.org/works');
  alex.searchParams.set('search', cleanedQuery);
  alex.searchParams.set('per-page', '6');
  alex.searchParams.set('sort', order === 'recent' ? 'publication_date:desc' : 'relevance_score:desc');
  if (order === 'recent') alex.searchParams.set('filter', `from_publication_date:${since.toISOString().slice(0, 10)}`);
  if (config.openAlexApiKey) alex.searchParams.set('api_key', config.openAlexApiKey);
  try {
    const sources = parseOpenAlex(await fetchResearchText(alex.href, config.signal));
    if (sources.some(source => source.excerpt.length > 60)) return { sources, warnings };
    warnings.push('OpenAlex returned no usable abstracts.');
  } catch (error) { warnings.push(error instanceof Error ? error.message : 'OpenAlex retrieval failed.'); }
  if (config.signal?.aborted) throw config.signal.reason;

  const arxiv = new URL('https://export.arxiv.org/api/query');
  arxiv.searchParams.set('search_query', arxivSearchExpression(cleanedQuery));
  arxiv.searchParams.set('max_results', '6');
  arxiv.searchParams.set('sortBy', order === 'recent' ? 'submittedDate' : 'relevance');
  arxiv.searchParams.set('sortOrder', 'descending');
  try {
    const sources = parseArxiv(await fetchResearchText(arxiv.href, config.signal));
    if (sources.length) return { sources, warnings };
    warnings.push('arXiv returned no matching records.');
  } catch (error) { warnings.push(error instanceof Error ? error.message : 'arXiv retrieval failed.'); }
  if (config.signal?.aborted) throw config.signal.reason;

  const crossref = new URL('https://api.crossref.org/works');
  crossref.searchParams.set('query', cleanedQuery);
  crossref.searchParams.set('rows', '6');
  if (order === 'recent') {
    crossref.searchParams.set('sort', 'published'); crossref.searchParams.set('order', 'desc');
    crossref.searchParams.set('filter', `from-pub-date:${since.toISOString().slice(0, 10)}`);
  }
  try { return { sources: parseCrossref(await fetchResearchText(crossref.href, config.signal)), warnings }; }
  catch (error) { warnings.push(error instanceof Error ? error.message : 'Crossref retrieval failed.'); }
  return { sources: [], warnings };
}

/** Read only known arXiv HTML records. Never follow a URL supplied inside retrieved text. */
export async function readSource(source: Source, config: RetrievalConfig): Promise<Source> {
  const id = source.url.match(/^https:\/\/(?:arxiv\.org\/abs\/|doi\.org\/10\.48550\/arxiv\.)([\d.]+(?:v\d+)?)$/i)?.[1];
  if (!id) return source;
  const text = await fetchResearchText(`https://arxiv.org/html/${id}`, config.signal);
  if (!/<(?:article|section)\b/i.test(text)) throw new Error('No readable arXiv HTML article was available.');
  const article = text.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? text;
  return { ...source, excerpt: cleanText(article).slice(0, 22_000), access: 'full_text', limitation: 'Bounded HTML text extract. Equations, figures, tables, and later sections may be missing. No independent replication.' };
}
