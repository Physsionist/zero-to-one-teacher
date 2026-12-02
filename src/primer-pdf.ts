import './primer-print.css';

const RESOURCE_TIMEOUT_MS = 10_000;
let activePrint: (() => void) | undefined;

/** Browsers use the document title as the suggested PDF filename. */
export function primerPdfTitle(title: string): string {
  return title.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 120).trim() || 'Zero to One Teacher primer';
}

function restoreAttribute(element: Element, name: string, previous: string | null) {
  if (previous === null) element.removeAttribute(name);
  else element.setAttribute(name, previous);
}

function abortable<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    if (signal.aborted) return aborted();
    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}

async function waitForImage(image: HTMLImageElement, signal: AbortSignal) {
  const label = image.alt.trim().slice(0, 100);
  const failed = () => new Error(`An image${label ? ` (${label})` : ''} could not load. Reload the primer before exporting.`);
  if (!image.complete) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        image.removeEventListener('load', loaded);
        image.removeEventListener('error', error);
        signal.removeEventListener('abort', aborted);
      };
      const loaded = () => { cleanup(); resolve(); };
      const error = () => { cleanup(); reject(failed()); };
      const aborted = () => { cleanup(); reject(signal.reason); };
      image.addEventListener('load', loaded, { once: true });
      image.addEventListener('error', error, { once: true });
      signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) aborted();
      else if (image.complete) loaded();
    });
  }
  if (!image.naturalWidth) throw failed();
  if (typeof image.decode === 'function') {
    try { await abortable(image.decode(), signal); }
    catch (error) { if (signal.aborted) throw signal.reason; throw failed(); }
  }
}

/** Open the browser print dialog. The reader chooses Save as PDF there. */
export async function exportPrimerPdf(article: HTMLElement, title: string): Promise<void> {
  const document = article.ownerDocument;
  const view = document.defaultView;
  if (!view || !article.isConnected) throw new Error('Open a primer before exporting it.');
  if (activePrint) throw new Error('Close the current print dialog before exporting another primer.');

  const restorations: (() => void)[] = [];
  const rememberAttribute = (element: Element, name: string, value: string) => {
    const previous = element.getAttribute(name);
    element.setAttribute(name, value);
    restorations.push(() => restoreAttribute(element, name, previous));
  };
  const previousTitle = document.title;
  let beforePrintFired = false;
  let cleaned = false;
  let printSizes: (() => void)[] = [];
  const restoreSizes = () => { printSizes.reverse().forEach(restore => restore()); printSizes = []; };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    view.removeEventListener('beforeprint', beforePrint);
    view.removeEventListener('afterprint', cleanup);
    restoreSizes();
    restorations.reverse().forEach(restore => restore());
    document.title = previousTitle;
    activePrint = undefined;
  };
  const beforePrint = () => {
    beforePrintFired = true;
    restoreSizes();
    // Print layout has its own width. Fit unbreakable equations within that width.
    for (const math of article.querySelectorAll<HTMLElement>('.math-display, .math-inline')) {
      const content = math.querySelector<HTMLElement>('.katex-display, .katex');
      if (!content) continue;
      const width = Math.max(content.scrollWidth, content.getBoundingClientRect().width);
      const available = math.clientWidth;
      if (available > 0 && width > available) {
        const previous = content.getAttribute('style');
        content.style.setProperty('font-size', `${available / width}em`, 'important');
        printSizes.push(() => restoreAttribute(content, 'style', previous));
      }
    }
  };
  activePrint = cleanup;
  view.addEventListener('beforeprint', beforePrint);
  view.addEventListener('afterprint', cleanup);

  try {
    document.title = primerPdfTitle(title);
    rememberAttribute(document.body, 'data-primer-print-active', '');
    rememberAttribute(article, 'data-primer-print-target', '');
    // Hide sibling branches instead of leaving invisible space in the printed pages.
    for (let node: HTMLElement | null = article; node && node !== document.body; node = node.parentElement) {
      const parent: HTMLElement | null = node.parentElement;
      if (!parent) break;
      rememberAttribute(parent, 'data-primer-print-path', '');
      for (const sibling of parent.children) {
        if (sibling !== node) rememberAttribute(sibling, 'data-primer-print-hidden', '');
      }
    }
    for (const details of article.querySelectorAll<HTMLDetailsElement>('details')) {
      rememberAttribute(details, 'open', '');
    }
    const images = [...article.querySelectorAll<HTMLImageElement>('img')]
      .filter(image => !image.closest('.no-print, .feedback-section, .feedback-saved'));
    for (const image of images) rememberAttribute(image, 'loading', 'eager');

    const controller = new AbortController();
    const timeout = view.setTimeout(() => controller.abort(new Error('Fonts or images did not finish loading. Try exporting again.')), RESOURCE_TIMEOUT_MS);
    try {
      await Promise.all([
        document.fonts ? abortable(document.fonts.ready, controller.signal) : Promise.resolve(),
        ...images.map(image => waitForImage(image, controller.signal)),
      ]);
    } finally {
      view.clearTimeout(timeout);
      // Remove outstanding image listeners if another resource failed first.
      controller.abort(new Error('Print preparation finished.'));
    }
    if (!article.isConnected) throw new Error('The primer changed while preparing the PDF. Try again.');
    view.print();
    // A suppressed print dialog may produce no events. Safari can return before afterprint.
    if (!beforePrintFired) cleanup();
  } catch (error) {
    cleanup();
    throw error;
  }
}
