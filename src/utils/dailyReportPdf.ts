import {
  DailyProgressReport,
  DailyReportManpowerRow,
  DailyReportPhotoGroup,
  Project,
  UserAccount,
} from '../types/nikkoh';

export const NIKKOH_DAILY_REPORT_CONTRACTOR =
  'NIKKOH construction & trading joint stock Co., Ltd';

export const NIKKOH_DEFAULT_WORKING_HOURS = '08 h';

export const DEFAULT_MANPOWER_ROLES: string[] = [
  'Site Engineer / Giám sát',
  'M&E Workers / Thợ cơ điện',
  'Civil & Finishing / Thợ xây trát - sơn bả',
  'Gypsum & Ceiling / Thợ thạch cao',
  'Furniture & Woodwork / Thợ mộc nội thất',
];

export function formatDateSlashVN(iso?: string): string {
  if (!iso) return '';
  const trimmed = iso.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return trimmed;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatDateDotVN(iso?: string): string {
  if (!iso) return '';
  const trimmed = iso.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return trimmed.replace(/\//g, '.');
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function getTomorrowDateIso(iso: string): string {
  const match = (iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return iso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + 1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildDailyReportPdfFileName(
  dateIso: string,
  projectCode: string
): string {
  const dotDate = formatDateDotVN(dateIso) || formatDateDotVN(new Date().toISOString().slice(0, 10));
  const safeCode = (projectCode || 'DU_AN')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'DU_AN';
  return `${dotDate}._Daily_report_${safeCode}.pdf`;
}

export function chunkDailyReportPhotoGroups<T>(groups: T[], perPage = 3): T[][] {
  const safePerPage = Math.max(1, Math.floor(perPage));
  if (!Array.isArray(groups) || groups.length === 0) return [];
  const pages: T[][] = [];
  for (let i = 0; i < groups.length; i += safePerPage) {
    pages.push(groups.slice(i, i + safePerPage));
  }
  return pages;
}

export function computeManpowerTotals(
  rows?: DailyReportManpowerRow[]
): { todayTotal: number; tomorrowTotal: number } {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { todayTotal: 0, tomorrowTotal: 0 };
  }
  return rows.reduce(
    (acc, r) => ({
      todayTotal: acc.todayTotal + Math.max(0, Number(r.todayCount) || 0),
      tomorrowTotal: acc.tomorrowTotal + Math.max(0, Number(r.tomorrowCount) || 0),
    }),
    { todayTotal: 0, tomorrowTotal: 0 }
  );
}

export function splitMultilineItems(text: string): string[] {
  return (text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
}

export function joinMultilineItems(items?: string[]): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items.join('\n');
}

export function normalizeLegacyDailyReport(
  report: DailyProgressReport,
  project: Project,
  users: UserAccount[] = []
): DailyProgressReport {
  const pmUser = project.leadPmId ? users.find((u) => u.id === project.leadPmId) : undefined;
  const fallbackWork = report.todayWorkContent?.length
    ? report.todayWorkContent
    : report.summary?.trim()
    ? splitMultilineItems(report.summary)
    : [];

  let normalizedGroups: DailyReportPhotoGroup[] = Array.isArray(report.photoGroups)
    ? report.photoGroups
        .filter((g) => (g.photoUrls && g.photoUrls.length > 0) || Boolean(g.locationImageUrl))
        .map((g, idx) => ({
          ...g,
          index: g.index || idx + 1,
          locationImageUrl: g.locationImageUrl || report.layoutMapUrl || project.dailyReportLayoutUrl,
        }))
    : [];

  if (normalizedGroups.length === 0 && Array.isArray(report.photoUrls) && report.photoUrls.length > 0) {
    const legacyGroups: DailyReportPhotoGroup[] = [];
    for (let i = 0; i < report.photoUrls.length; i += 2) {
      legacyGroups.push({
        id: `legacy-pg-${i}`,
        index: legacyGroups.length + 1,
        locationImageUrl: report.layoutMapUrl || project.dailyReportLayoutUrl,
        photoUrls: report.photoUrls.slice(i, i + 2),
      });
    }
    normalizedGroups = legacyGroups;
  }

  return {
    ...report,
    tomorrowDate: report.tomorrowDate || getTomorrowDateIso(report.date),
    projectName: report.projectName || project.name,
    location: report.location || project.location || '',
    contractorName: report.contractorName || NIKKOH_DAILY_REPORT_CONTRACTOR,
    scheduleFrom: report.scheduleFrom || project.startDate,
    scheduleTo: report.scheduleTo || project.endDate,
    pmName: report.pmName || pmUser?.name || '',
    siteEngineerName: report.siteEngineerName || report.reporterName,
    workingHours: report.workingHours || NIKKOH_DEFAULT_WORKING_HOURS,
    manpowerRows: Array.isArray(report.manpowerRows) ? report.manpowerRows : [],
    todayMaterials: Array.isArray(report.todayMaterials) ? report.todayMaterials : [],
    tomorrowMaterials: Array.isArray(report.tomorrowMaterials) ? report.tomorrowMaterials : [],
    todayWorkContent: fallbackWork,
    tomorrowWorkContent: Array.isArray(report.tomorrowWorkContent) ? report.tomorrowWorkContent : [],
    todayIncidents: Array.isArray(report.todayIncidents) ? report.todayIncidents : [],
    tomorrowIncidents: Array.isArray(report.tomorrowIncidents) ? report.tomorrowIncidents : [],
    issues: Array.isArray(report.issues) ? report.issues : [],
    layoutMapUrl: report.layoutMapUrl || project.dailyReportLayoutUrl,
    photoGroups: normalizedGroups,
  };
}

/**
 * Compress a photo on the client via HTML5 Canvas so every uploaded site image stays < 1MB.
 */
export async function compressImageForDailyReport(
  file: File,
  maxWidth = 1100,
  quality = 0.72
): Promise<File> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return file;
  }
  if (!file.type.startsWith('image/')) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const tryEncode = (q: number) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                URL.revokeObjectURL(objectUrl);
                resolve(file);
                return;
              }
              if (blob.size > 950 * 1024 && q > 0.45) {
                tryEncode(Math.max(0.45, q - 0.12));
                return;
              }
              URL.revokeObjectURL(objectUrl);
              const baseName = file.name.replace(/\.[^.]+$/, '') || 'site_photo';
              const compressedFile = new File([blob], `${baseName}.jpg`, {
                type: 'image/jpeg',
                lastModified: Date.now(),
              });
              resolve(compressedFile);
            },
            'image/jpeg',
            q
          );
        };

        tryEncode(quality);
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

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

/**
 * Renders the provided A4 printable DOM nodes (.daily-report-pdf-page) into a real multi-page A4 PDF File.
 */
export async function generateDailyReportPdfFile(
  pageElements: HTMLElement[],
  fileName: string
): Promise<File> {
  const [{ default: html2canvas }, { jsPDF }, { sanitizeCloneForHtml2Canvas }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
    import('./clientPdfExport'),
  ]);

  if (pageElements.length === 0) {
    throw new Error('Không tìm thấy trang nội dung Daily Report để xuất PDF.');
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidthMm = 210;
  const pageHeightMm = 297;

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
          sanitizeCloneForHtml2Canvas(clonedDoc, { inlineOnly: true });
        },
      });
    } finally {
      el.removeAttribute('data-pdf-capture-root');
    }

    const imgData = canvas.toDataURL('image/jpeg', 0.88);
    if (i > 0) {
      pdf.addPage('a4', 'portrait');
    }

    const ratio = canvas.height / canvas.width;
    let renderW = pageWidthMm;
    let renderH = renderW * ratio;
    if (renderH > pageHeightMm) {
      renderH = pageHeightMm;
      renderW = renderH / ratio;
    }
    const offsetX = (pageWidthMm - renderW) / 2;
    pdf.addImage(imgData, 'JPEG', offsetX, 0, renderW, renderH, undefined, 'FAST');
  }

  const blob = pdf.output('blob');
  return new File([blob], fileName, {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
}

export function triggerFileDownload(fileOrUrl: File | string, fileName: string): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  if (typeof fileOrUrl === 'string') {
    link.href = fileOrUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
  } else {
    const url = URL.createObjectURL(fileOrUrl);
    link.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
