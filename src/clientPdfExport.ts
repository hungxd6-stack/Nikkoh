import { triggerFileDownload } from './dailyReportPdf';

export type ClientPdfPaperFormat = 'a3' | 'a4';
export type ClientPdfOrientation = 'portrait' | 'landscape';

export interface ExportClientPdfOptions {
  format: ClientPdfPaperFormat;
  orientation: ClientPdfOrientation;
  fileName: string;
}

const PAPER_DIMENSIONS_MM: Record<
  ClientPdfPaperFormat,
  Record<ClientPdfOrientation, { width: number; height: number }>
> = {
  a3: {
    portrait: { width: 297, height: 420 },
    landscape: { width: 420, height: 297 },
  },
  a4: {
    portrait: { width: 210, height: 297 },
    landscape: { width: 297, height: 210 },
  },
};

async function waitForImagesInElement(el: HTMLElement): Promise<void> {
  const imgs = Array.from(el.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = window.setTimeout(resolve, 4000);
          img.onload = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            resolve();
          };
        })
    )
  );
}

function resolveCssColorToRgba(
  ctx: CanvasRenderingContext2D,
  expr: string,
  cache: Map<string, string>
): string | null {
  const key = expr.trim();
  if (cache.has(key)) return cache.get(key)!;
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && !CSS.supports('color', key)) {
    return null;
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#010203';
  ctx.fillStyle = key;
  // Detect whether browser accepted the color expression (if invalid, fillStyle remains #010203)
  if (ctx.fillStyle === '#010203' && !/1,\s*2,\s*3|#010203/i.test(key)) {
    return null;
  }
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  const r = data[0];
  const g = data[1];
  const b = data[2];
  const a = data[3];
  const out = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
  cache.set(key, out);
  return out;
}

function replaceModernColorFunctionsInCss(
  cssText: string,
  ctx: CanvasRenderingContext2D,
  cache: Map<string, string>
): string {
  const fnPattern = /\b(oklch|oklab|color-mix|color)\(/gi;
  let result = '';
  let cursor = 0;

  while (cursor < cssText.length) {
    fnPattern.lastIndex = cursor;
    const match = fnPattern.exec(cssText);
    if (!match) {
      result += cssText.slice(cursor);
      break;
    }

    const start = match.index;
    result += cssText.slice(cursor, start);

    let depth = 0;
    let end = start;
    while (end < cssText.length) {
      const ch = cssText[end];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          end++;
          break;
        }
      }
      end++;
    }

    const expr = cssText.slice(start, end);
    const resolved = expr.includes('var(') ? null : resolveCssColorToRgba(ctx, expr, cache);
    if (resolved) {
      result += resolved;
    } else if (/^color-mix\(/i.test(expr)) {
      // Unresolved color-mix with CSS vars: inline element computed styles will paint the exact color
      result += 'rgba(15, 23, 42, 0.08)';
    } else {
      result += 'rgb(15, 23, 42)';
    }
    cursor = end;
  }

  return result;
}

const SANITIZED_CSS_CACHE = new Map<string, string>();

export function sanitizeCloneForHtml2Canvas(
  clonedDoc: Document,
  options?: { inlineOnly?: boolean }
): void {
  const scopeRoot =
    (clonedDoc.querySelector('[data-pdf-capture-root="true"]') as HTMLElement | null) ||
    clonedDoc.body;
  if (!scopeRoot) return;

  // Prune unrelated sibling subtrees so html2canvas doesn't parse/layout hidden modals, backdrops, or charts
  let cur: HTMLElement | null = scopeRoot;
  while (cur && cur.parentElement && cur !== clonedDoc.body) {
    const parent: HTMLElement = cur.parentElement;
    for (const child of Array.from(parent.children)) {
      if (child !== cur && child.tagName !== 'STYLE' && child.tagName !== 'LINK') {
        child.remove();
      }
    }
    cur = parent;
  }

  if (options?.inlineOnly) {
    // Pure inline-styled templates (e.g. DailyReportPrintableSheet) need zero Tailwind CSS rules
    for (const styleEl of Array.from(clonedDoc.querySelectorAll('style'))) {
      styleEl.textContent = '*, *::before, *::after { box-sizing: border-box; }';
    }
    for (const linkEl of Array.from(clonedDoc.querySelectorAll('link[rel="stylesheet"]'))) {
      linkEl.remove();
    }
    return;
  }

  const canvas = clonedDoc.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const cache = new Map<string, string>();
  const styleNodes = Array.from(clonedDoc.querySelectorAll('style'));
  for (const styleEl of styleNodes) {
    const raw = styleEl.textContent;
    if (raw && /(oklch|oklab|color-mix|color\()/i.test(raw)) {
      const cached = SANITIZED_CSS_CACHE.get(raw);
      if (cached !== undefined) {
        styleEl.textContent = cached;
      } else {
        const cleaned = replaceModernColorFunctionsInCss(raw, ctx, cache);
        if (SANITIZED_CSS_CACHE.size < 8) {
          SANITIZED_CSS_CACHE.set(raw, cleaned);
        }
        styleEl.textContent = cleaned;
      }
    }
  }

  const win = clonedDoc.defaultView;
  if (!win) return;
  // Force synchronous stylesheet recomputation in the cloned iframe
  void clonedDoc.documentElement?.offsetHeight;

  const colorProps = [
    'color',
    'backgroundColor',
    'borderTopColor',
    'borderRightColor',
    'borderBottomColor',
    'borderLeftColor',
    'outlineColor',
    'textDecorationColor',
    'webkitTextStrokeColor',
    'caretColor',
    'columnRuleColor',
    'fill',
    'stroke',
  ] as const;

  const complexColorProps = ['boxShadow', 'textShadow', 'backgroundImage'] as const;

  const ancestors: HTMLElement[] = [];
  let anc: HTMLElement | null = scopeRoot.parentElement;
  while (anc) {
    ancestors.push(anc);
    anc = anc.parentElement;
  }

  const scopedElements = [
    ...ancestors,
    scopeRoot,
    ...(Array.from(scopeRoot.querySelectorAll('*')) as HTMLElement[]),
  ];
  for (const el of scopedElements) {
    const cs = win.getComputedStyle(el);
    const styleObj = (el as HTMLElement).style;
    if (!styleObj) continue;
    for (const prop of colorProps) {
      const val = cs[prop];
      if (val && /(oklch|oklab|color-mix|color\()/i.test(val)) {
        const rgba = resolveCssColorToRgba(ctx, val, cache) || 'rgb(15, 23, 42)';
        styleObj[prop] = rgba;
      }
    }
    for (const prop of complexColorProps) {
      const val = cs[prop];
      if (val && /(oklch|oklab|color-mix|color\()/i.test(val)) {
        styleObj[prop] = replaceModernColorFunctionsInCss(val, ctx, cache);
      }
    }
  }
}

/**
 * Generates a real fit-to-page PDF File (A3 Portrait, A3 Landscape, or A4 Portrait)
 * from DOM container elements using html2canvas + jsPDF, without opening print dialogs or popups.
 */
export async function generateClientDocumentPdfFile(
  pageElements: HTMLElement[],
  options: ExportClientPdfOptions
): Promise<File> {
  if (pageElements.length === 0) {
    throw new Error('Không tìm thấy nội dung tài liệu để xuất PDF.');
  }

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const dims = PAPER_DIMENSIONS_MM[options.format][options.orientation];
  const marginMm = 5;
  const usableW = dims.width - marginMm * 2;
  const usableH = dims.height - marginMm * 2;

  const pdf = new jsPDF({
    orientation: options.orientation,
    unit: 'mm',
    format: options.format,
    compress: true,
  });

  for (let i = 0; i < pageElements.length; i++) {
    const el = pageElements[i];
    await waitForImagesInElement(el);

    el.setAttribute('data-pdf-capture-root', 'true');
    let canvas: HTMLCanvasElement;
    try {
      canvas = await html2canvas(el, {
        scale: 1.4,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        logging: false,
        imageTimeout: 8000,
        onclone: (clonedDoc) => {
          sanitizeCloneForHtml2Canvas(clonedDoc);
        },
      });
    } finally {
      el.removeAttribute('data-pdf-capture-root');
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.9);
    if (i > 0) {
      pdf.addPage(options.format, options.orientation);
    }

    const ratio = canvas.height / Math.max(1, canvas.width);
    let renderW = usableW;
    let renderH = renderW * ratio;
    if (renderH > usableH) {
      renderH = usableH;
      renderW = renderH / ratio;
    }

    const offsetX = marginMm + (usableW - renderW) / 2;
    const offsetY = marginMm;
    pdf.addImage(imgData, 'JPEG', offsetX, offsetY, renderW, renderH, undefined, 'FAST');
  }

  const blob = pdf.output('blob');
  return new File([blob], options.fileName, {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
}

export async function exportAndDownloadClientPdf(
  pageElements: HTMLElement[],
  options: ExportClientPdfOptions
): Promise<void> {
  const file = await generateClientDocumentPdfFile(pageElements, options);
  triggerFileDownload(file, options.fileName);
}

export function sanitizePdfCode(code?: string): string {
  return (
    (code || 'NIKKOH')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'NIKKOH'
  );
}
