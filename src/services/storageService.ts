import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';

export const NIKKOH_STORAGE_BUCKET = 'nikkoh_files';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/rtf',
  'text/rtf',
  'text/plain',
]);

const ALLOWED_EXTENSIONS = /\.(jpg|jpeg|png|webp|gif|pdf|xlsx|xls|csv|doc|docx|rtf|txt)$/i;

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

export type StorageFolder =
  | 'company-logo'
  | 'materials'
  | 'samples'
  | 'progress'
  | 'acceptance'
  | 'warranty'
  | 'expenses'
  | 'purchase-orders'
  | 'field-proposals'
  | 'site-advances'
  | 'signatures'
  | 'avatars'
  | 'preliminary-schedules'
  | 'contract-drafts'
  | 'signed-contracts'
  | 'contract-templates'
  | 'settlement-sheets'
  | 'ai-training';

export interface UploadResult {
  ok: boolean;
  publicUrl?: string;
  fileName?: string;
  error?: string;
}

function sanitizeFilename(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  return base || 'nikkoh_file';
}

const COMPRESSIBLE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

/**
 * Tự động nén nhẹ hình ảnh (như ảnh CCCD 2 mặt) phía client trước khi đẩy lên Supabase Storage `nikkoh_files`.
 */
export async function compressImageFileForUpload(
  file: File,
  maxDimension = 1400,
  quality = 0.78
): Promise<File> {
  if (
    !COMPRESSIBLE_IMAGE_TYPES.has(file.type) ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (!width || !height) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(width, height));
        const targetW = Math.max(1, Math.round(width * scale));
        const targetH = Math.max(1, Math.round(height * scale));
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
        const targetMime = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
            const renamed = file.name.replace(/\.[^.]+$/, '') + `.${ext}`;
            resolve(
              new File([blob], renamed, {
                type: targetMime,
                lastModified: Date.now(),
              })
            );
          },
          targetMime,
          quality
        );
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

/**
 * Uploads an image or PDF document directly to Supabase Storage bucket `nikkoh_files`
 * and returns its public URL (never stores heavy base64 strings in PostgreSQL).
 */
export async function uploadFileToNikkohStorage(
  file: File,
  folder: StorageFolder,
  projectId?: string,
  options?: { preserveTransparency?: boolean }
): Promise<UploadResult> {
  if (!ALLOWED_MIME_TYPES.has(file.type) && !ALLOWED_EXTENSIONS.test(file.name || '')) {
    return {
      ok: false,
      error:
        'Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh (.jpg, .png, .webp), .pdf, Word (.docx, .doc, .rtf) hoặc Excel (.xlsx, .xls, .csv).',
    };
  }

  const shouldSkipCompress =
    Boolean(options?.preserveTransparency) || folder === 'signatures';
  const processedFile = shouldSkipCompress
    ? file
    : await compressImageFileForUpload(file);

  if (processedFile.size > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: 'Dung lượng tệp vượt quá giới hạn 50 MB.',
    };
  }

  const safeName = sanitizeFilename(processedFile.name);
  const scopePrefix = projectId ? `${folder}/${projectId}` : folder;
  const objectPath = `${scopePrefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;

  if (!isSupabaseConfigured || !supabase) {
    // Local fallback: for lightweight transparent PNG signatures, encode as data URL so it survives reloads
    if (folder === 'signatures' && typeof FileReader !== 'undefined') {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve(URL.createObjectURL(processedFile));
        reader.readAsDataURL(processedFile);
      });
      return {
        ok: true,
        publicUrl: dataUrl || URL.createObjectURL(processedFile),
        fileName: processedFile.name,
      };
    }
    const previewUrl = URL.createObjectURL(processedFile);
    return {
      ok: true,
      publicUrl: previewUrl,
      fileName: processedFile.name,
    };
  }

  try {
    const { error: uploadError } = await supabase.storage
      .from(NIKKOH_STORAGE_BUCKET)
      .upload(objectPath, processedFile, {
        cacheControl: '3600',
        upsert: false,
        contentType: processedFile.type,
      });

    if (uploadError) {
      return {
        ok: false,
        error: `Lỗi tải tệp lên Supabase Storage (${NIKKOH_STORAGE_BUCKET}): ${uploadError.message}`,
      };
    }

    const { data } = supabase.storage
      .from(NIKKOH_STORAGE_BUCKET)
      .getPublicUrl(objectPath);

    return {
      ok: true,
      publicUrl: data.publicUrl,
      fileName: file.name,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể kết nối Supabase Storage.',
    };
  }
}
