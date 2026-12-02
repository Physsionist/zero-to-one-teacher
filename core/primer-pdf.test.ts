import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportPrimerPdf, primerPdfTitle } from '../src/primer-pdf';

// The browser suite checks layout. These stubs check resource and print lifecycles.
class ElementStub extends EventTarget {
  attributes = new Map<string, string>();
  children: ElementStub[] = [];
  parentElement: ElementStub | null = null;
  isConnected = true;
  ownerDocument!: Document;
  matches = new Map<string, ElementStub[]>();
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  querySelectorAll(selector: string) { return this.matches.get(selector) ?? []; }
  append(...elements: ElementStub[]) {
    elements.forEach(element => { element.parentElement = this; this.children.push(element); });
  }
}

class ImageStub extends ElementStub {
  complete = true;
  naturalWidth = 100;
  alt = 'Example diagram';
  decode = vi.fn(async () => {});
  closest() { return null; }
}

function fixture() {
  const body = new ElementStub();
  const workspace = new ElementStub();
  const sidebar = new ElementStub();
  const article = new ElementStub();
  const footer = new ElementStub();
  const details = new ElementStub();
  const alreadyOpen = new ElementStub();
  alreadyOpen.setAttribute('open', '');
  const image = new ImageStub();
  image.setAttribute('loading', 'lazy');
  body.append(sidebar, workspace);
  workspace.append(article, footer);
  article.matches.set('details', [details, alreadyOpen]);
  article.matches.set('img', [image]);
  const view = Object.assign(new EventTarget(), {
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    print: vi.fn(() => {
      view.dispatchEvent(new Event('beforeprint'));
      view.dispatchEvent(new Event('afterprint'));
    }),
  });
  const document = { body, title: 'Original title', defaultView: view, fonts: { ready: Promise.resolve() } };
  article.ownerDocument = document as unknown as Document;
  return { article: article as unknown as HTMLElement, details, alreadyOpen, image, sidebar, footer, body, view, document };
}

afterEach(() => vi.useRealTimers());

describe('primer PDF export', () => {
  it('prepares complete content and restores reader state after printing', async () => {
    const f = fixture();
    f.view.print.mockImplementation(() => {
      expect(f.document.title).toBe('Queues a primer');
      expect(f.details.getAttribute('open')).toBe('');
      expect(f.image.getAttribute('loading')).toBe('eager');
      expect(f.sidebar.getAttribute('data-primer-print-hidden')).toBe('');
      expect(f.footer.getAttribute('data-primer-print-hidden')).toBe('');
      f.view.dispatchEvent(new Event('beforeprint'));
      f.view.dispatchEvent(new Event('afterprint'));
    });
    await exportPrimerPdf(f.article, 'Queues: a / primer');
    expect(f.image.decode).toHaveBeenCalledOnce();
    expect(f.document.title).toBe('Original title');
    expect(f.details.getAttribute('open')).toBeNull();
    expect(f.alreadyOpen.getAttribute('open')).toBe('');
    expect(f.image.getAttribute('loading')).toBe('lazy');
    expect(f.body.getAttribute('data-primer-print-active')).toBeNull();
    expect(f.sidebar.getAttribute('data-primer-print-hidden')).toBeNull();
  });

  it('waits for pending images and fonts before opening the print dialog', async () => {
    const f = fixture();
    f.image.complete = false;
    let finishFonts!: () => void;
    f.document.fonts.ready = new Promise<void>(resolve => { finishFonts = resolve; });
    const exported = exportPrimerPdf(f.article, 'Primer');
    expect(f.view.print).not.toHaveBeenCalled();
    f.image.complete = true;
    f.image.dispatchEvent(new Event('load'));
    await Promise.resolve();
    expect(f.view.print).not.toHaveBeenCalled();
    finishFonts();
    await exported;
    expect(f.view.print).toHaveBeenCalledOnce();
  });

  it('rejects failed images instead of silently printing incomplete content', async () => {
    const f = fixture();
    f.image.naturalWidth = 0;
    await expect(exportPrimerPdf(f.article, 'Primer')).rejects.toThrow('Example diagram');
    expect(f.view.print).not.toHaveBeenCalled();
    expect(f.details.getAttribute('open')).toBeNull();
    expect(f.document.title).toBe('Original title');
    expect(f.body.getAttribute('data-primer-print-active')).toBeNull();
  });

  it('keeps print content ready when the browser returns before afterprint', async () => {
    const f = fixture();
    f.view.print.mockImplementation(() => { f.view.dispatchEvent(new Event('beforeprint')); });
    await exportPrimerPdf(f.article, 'Primer');
    expect(f.details.getAttribute('open')).toBe('');
    await expect(exportPrimerPdf(f.article, 'Another primer')).rejects.toThrow('Close the current print dialog');
    f.view.dispatchEvent(new Event('afterprint'));
    expect(f.details.getAttribute('open')).toBeNull();
    expect(f.document.title).toBe('Original title');
  });

  it('restores state after print errors or suppressed dialogs', async () => {
    const f = fixture();
    f.view.print.mockImplementationOnce(() => { throw new Error('Print unavailable'); });
    await expect(exportPrimerPdf(f.article, 'Primer')).rejects.toThrow('Print unavailable');
    expect(f.details.getAttribute('open')).toBeNull();
    f.view.print.mockImplementationOnce(() => {});
    await exportPrimerPdf(f.article, 'Primer');
    expect(f.body.getAttribute('data-primer-print-active')).toBeNull();
    expect(f.document.title).toBe('Original title');
  });

  it('bounds resource loading and restores the reader after timeout', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.image.complete = false;
    const rejected = expect(exportPrimerPdf(f.article, 'Primer')).rejects.toThrow('did not finish loading');
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(f.view.print).not.toHaveBeenCalled();
    expect(f.details.getAttribute('open')).toBeNull();
    expect(f.image.getAttribute('loading')).toBe('lazy');
  });

  it('creates a safe filename suggestion without losing meaningful title text', () => {
    expect(primerPdfTitle('  What is / entropy?\n  ')).toBe('What is entropy');
    expect(primerPdfTitle('<>:"/\\|?*')).toBe('Zero to One Teacher primer');
    expect(primerPdfTitle('a'.repeat(200))).toHaveLength(120);
  });
});
