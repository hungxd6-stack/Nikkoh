import JSZip from 'jszip';

const BLOCKED_TAGS = new Set([
  'SCRIPT',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'LINK',
  'META',
  'BASE',
  'FORM',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
]);

function isSafeUrlAttribute(attrName: string, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true;
  const lower = trimmed.toLowerCase().replace(/[\u0000-\u0020]+/g, '');
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/') ||
    lower.startsWith('data:application/')
  ) {
    return false;
  }
  if (attrName === 'src' && lower.startsWith('data:image/')) {
    return true;
  }
  return (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('tel:') ||
    lower.startsWith('blob:')
  );
}

/**
 * Làm sạch HTML khi lưu chế độ sửa trực tiếp WYSIWYG (contentEditable) trên form A4:
 * - Loại bỏ toàn bộ thẻ nguy hiểm (script, iframe, object, embed, form...)
 * - Loại bỏ toàn bộ thuộc tính sự kiện (on*) và URL không an toàn (javascript:, vbscript:, data:text/html)
 * - Loại bỏ thuộc tính contenteditable & các nút .no-print để lưu sạch 100% khung giấy A4
 */
export function sanitizeEditableFormHtml(rawHtml: string): string {
  const input = (rawHtml || '').trim();
  if (!input) return '';

  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return input
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${input}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';

  const walk = (node: Element) => {
    const children = Array.from(node.children);
    for (const child of children) {
      const tag = child.tagName.toUpperCase();
      if (BLOCKED_TAGS.has(tag) || child.classList.contains('no-print')) {
        child.remove();
        continue;
      }

      const attrs = Array.from(child.attributes);
      for (const attr of attrs) {
        const name = attr.name.toLowerCase();
        if (
          name.startsWith('on') ||
          name === 'contenteditable' ||
          name === 'spellcheck' ||
          name === 'srcdoc'
        ) {
          child.removeAttribute(attr.name);
          continue;
        }
        if (
          (name === 'href' || name === 'src' || name === 'action' || name === 'formaction') &&
          !isSafeUrlAttribute(name, attr.value)
        ) {
          child.removeAttribute(attr.name);
        }
      }

      walk(child);
    }
  };

  walk(root);
  return root.innerHTML.trim();
}

function escapeXml(text: string): string {
  return (text || '')
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isSignatureBlockText(text: string): boolean {
  const upper = text.normalize('NFC').toUpperCase();
  const hasPartyA = upper.includes('ĐẠI DIỆN BÊN A') || upper.includes('DAI DIEN BEN A');
  const hasPartyB = upper.includes('ĐẠI DIỆN BÊN B') || upper.includes('DAI DIEN BEN B');
  return hasPartyA && hasPartyB;
}

function isSignatureElement(el: Element): boolean {
  if (
    el.classList.contains('nikkoh-signature-keep') ||
    el.classList.contains('nikkoh-signature-page-end')
  ) {
    return true;
  }
  const text = (el.textContent || '').trim();
  return text.length > 0 && text.length < 900 && isSignatureBlockText(text);
}

interface DocxBlock {
  xml: string;
  isSignatureEnd: boolean;
  hasPageBreakBefore: boolean;
}

function buildParagraphXml(
  text: string,
  opts?: {
    bold?: boolean;
    italic?: boolean;
    align?: 'left' | 'center' | 'right' | 'both';
    fontSizeHalfPt?: number;
    spaceBefore?: number;
    spaceAfter?: number;
    keepNext?: boolean;
    pageBreakBefore?: boolean;
  }
): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const align = opts?.align ?? 'left';
  const sz = opts?.fontSizeHalfPt ?? 24; // 12pt
  const sb = opts?.spaceBefore ?? 40;
  const sa = opts?.spaceAfter ?? 60;
  const rPr = [
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>',
    opts?.bold ? '<w:b/>' : '',
    opts?.italic ? '<w:i/>' : '',
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
  ].join('');
  const pPr = [
    `<w:jc w:val="${align}"/>`,
    `<w:spacing w:before="${sb}" w:after="${sa}" w:line="276" w:lineRule="auto"/>`,
    opts?.keepNext ? '<w:keepNext/>' : '',
    opts?.pageBreakBefore ? '<w:pageBreakBefore/>' : '',
  ].join('');
  return `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r></w:p>`;
}

function buildTableXml(tableEl: HTMLTableElement, isBorderless = false): string {
  const rows = Array.from(tableEl.querySelectorAll('tr')).filter(
    (tr) => !tr.classList.contains('no-print')
  );
  if (rows.length === 0) return '';

  const bordersXml = isBorderless
    ? `<w:tblBorders>
        <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      </w:tblBorders>`
    : `<w:tblBorders>
        <w:top w:val="single" w:sz="4" w:space="0" w:color="334155"/>
        <w:left w:val="single" w:sz="4" w:space="0" w:color="334155"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="334155"/>
        <w:right w:val="single" w:sz="4" w:space="0" w:color="334155"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="334155"/>
        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="334155"/>
      </w:tblBorders>`;

  const trXmlList = rows.map((tr) => {
    const cells = Array.from(tr.children).filter(
      (c): c is HTMLTableCellElement =>
        (c.tagName === 'TD' || c.tagName === 'TH') && !c.classList.contains('no-print')
    );
    const tcXmlList = cells.map((cell) => {
      const isHeader = cell.tagName === 'TH';
      const colSpan = Number(cell.getAttribute('colspan') || '1');
      const cls = cell.className || '';
      const align: 'left' | 'center' | 'right' = cls.includes('text-right')
        ? 'right'
        : cls.includes('text-center')
        ? 'center'
        : isHeader
        ? 'center'
        : 'left';
      const lines = (cell.innerText || cell.textContent || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const cellParagraphs =
        lines.length > 0
          ? lines
              .map((line) =>
                buildParagraphXml(line, {
                  bold: isHeader || cls.includes('font-bold') || cls.includes('font-extrabold'),
                  italic: cls.includes('italic'),
                  align,
                  fontSizeHalfPt: 21, // 10.5pt
                  spaceBefore: 20,
                  spaceAfter: 20,
                })
              )
              .join('')
          : '<w:p/>';
      const shd = isHeader && !isBorderless ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
      const gridSpan = colSpan > 1 ? `<w:gridSpan w:val="${colSpan}"/>` : '';
      return `<w:tc><w:tcPr>${gridSpan}${shd}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>${cellParagraphs}</w:tc>`;
    });
    return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${tcXmlList.join('')}</w:tr>`;
  });

  return `<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/>${bordersXml}</w:tblPr>${trXmlList.join('')}</w:tbl>`;
}

function buildSignatureGridTableXml(sigEl: Element): string {
  const cols = Array.from(sigEl.children).filter(
    (c) => !c.classList.contains('no-print') && (c.textContent || '').trim().length > 0
  );
  if (cols.length >= 2) {
    const colWidth = Math.floor(9638 / cols.length);
    const cellsXml = cols
      .map((col) => {
        const lines = ((col as HTMLElement).innerText || col.textContent || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const paras = lines
          .map((line, idx) =>
            buildParagraphXml(line, {
              bold: idx === 0 || idx === lines.length - 1,
              italic: line.startsWith('(') && line.endsWith(')'),
              align: 'center',
              fontSizeHalfPt: 22,
              spaceBefore: idx === lines.length - 1 && lines.length >= 2 ? 720 : 20,
              spaceAfter: 30,
              keepNext: idx < lines.length - 1,
            })
          )
          .join('');
        return `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/></w:tcPr>${paras || '<w:p/>'}</w:tc>`;
      })
      .join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/><w:tblBorders><w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/><w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr><w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml}</w:tr></w:tbl>`;
  }

  const lines = ((sigEl as HTMLElement).innerText || sigEl.textContent || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines
    .map((line, idx) =>
      buildParagraphXml(line, {
        bold: idx === 0,
        align: 'center',
        keepNext: idx < lines.length - 1,
      })
    )
    .join('');
}

function collectDocxBlocks(root: Element): DocxBlock[] {
  const blocks: DocxBlock[] = [];

  const traverse = (el: Element) => {
    if (el.classList.contains('no-print')) return;
    const tag = el.tagName.toUpperCase();
    if (BLOCKED_TAGS.has(tag)) return;

    const hasBreakBefore =
      el.classList.contains('nikkoh-print-page-break-before') ||
      el.classList.contains('nikkoh-print-page-break-both') ||
      el.classList.contains('break-before-page');

    if (tag === 'TABLE') {
      const tbl = el as HTMLTableElement;
      const isSig = isSignatureElement(tbl);
      const xml = buildTableXml(tbl, isSig);
      if (xml) {
        blocks.push({
          xml,
          isSignatureEnd: isSig || tbl.classList.contains('nikkoh-signature-page-end'),
          hasPageBreakBefore: hasBreakBefore,
        });
      }
      return;
    }

    if (isSignatureElement(el)) {
      const xml = buildSignatureGridTableXml(el);
      if (xml) {
        blocks.push({
          xml,
          isSignatureEnd: true,
          hasPageBreakBefore: hasBreakBefore,
        });
      }
      return;
    }

    const childElements = Array.from(el.children).filter(
      (c) => !c.classList.contains('no-print')
    );

    const hasStructuralChild = childElements.some((c) => {
      const ct = c.tagName.toUpperCase();
      return (
        ct === 'DIV' ||
        ct === 'P' ||
        ct === 'TABLE' ||
        ct === 'SECTION' ||
        ct === 'ARTICLE' ||
        ct === 'UL' ||
        ct === 'OL' ||
        ct === 'H1' ||
        ct === 'H2' ||
        ct === 'H3' ||
        ct === 'H4'
      );
    });

    if (hasStructuralChild) {
      if (hasBreakBefore) {
        blocks.push({
          xml: '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
          isSignatureEnd: false,
          hasPageBreakBefore: false,
        });
      }
      for (const child of childElements) {
        traverse(child);
      }
      return;
    }

    const text = ((el as HTMLElement).innerText || el.textContent || '').trim();
    if (!text) return;

    const cls = el.className || '';
    const align: 'left' | 'center' | 'right' | 'both' = cls.includes('text-center')
      ? 'center'
      : cls.includes('text-right')
      ? 'right'
      : cls.includes('text-justify')
      ? 'both'
      : 'left';
    const isHeading = tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4';
    const isBold =
      isHeading ||
      cls.includes('font-bold') ||
      cls.includes('font-extrabold') ||
      Boolean(el.querySelector('strong, b'));
    const isItalic = cls.includes('italic');
    const fontSizeHalfPt = tag === 'H1' ? 28 : tag === 'H2' ? 26 : 24;

    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    lines.forEach((line, idx) => {
      const xml = buildParagraphXml(line, {
        bold: isBold,
        italic: isItalic,
        align,
        fontSizeHalfPt,
        keepNext: isHeading || cls.includes('nikkoh-keep-with-next'),
        pageBreakBefore: idx === 0 && hasBreakBefore,
      });
      if (xml) {
        blocks.push({
          xml,
          isSignatureEnd: false,
          hasPageBreakBefore: idx === 0 && hasBreakBefore,
        });
      }
    });
  };

  traverse(root);
  return blocks;
}

/**
 * Xuất trực tiếp nội dung tờ giấy A4 đang hiển thị (kể cả nội dung vừa sửa inline WYSIWYG)
 * ra file Word (.docx) chuẩn khổ A4, giữ khóa khối chữ ký và tự động ngắt trang cứng ngay sau
 * khối chữ ký (ĐẠI DIỆN BÊN A — ĐẠI DIỆN BÊN B) khi phía sau còn Bảng tham chiếu / Phụ lục / Biên bản.
 */
export async function exportA4ElementToDocx(
  element: HTMLElement | null,
  fileNameBase: string,
  fallbackTitle = 'ChungTu_Nikkoh'
): Promise<void> {
  if (!element) return;

  const blocks = collectDocxBlocks(element);
  const bodyParts: string[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    bodyParts.push(blk.xml);
    // Ngắt trang cứng ngay sau khối chữ ký nếu phía sau vẫn còn nội dung (Bảng tham chiếu, Phụ lục, Biên bản...)
    if (blk.isSignatureEnd && i < blocks.length - 1) {
      const next = blocks[i + 1];
      if (next && !next.hasPageBreakBefore && !next.xml.includes('w:type="page"')) {
        bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      }
    }
  }

  if (bodyParts.length === 0) {
    bodyParts.push(buildParagraphXml(fallbackTitle, { bold: true, align: 'center' }));
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', documentXml);

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  const safeName = (fileNameBase || fallbackTitle)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
