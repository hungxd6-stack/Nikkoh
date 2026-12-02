import { isSupabaseConfigured, supabase } from '../lib/supabaseClient';

export const NIKKOH_STORAGE_BUCKET = 'nikkoh_files';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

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
  | 'site-advances';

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

/**
 * Uploads an image or PDF document directly to Supabase Storage bucket `nikkoh_files`
 * and returns its public URL (never stores heavy base64 strings in PostgreSQL).
 */
export async function uploadFileToNikkohStorage(
  file: File,
  folder: StorageFolder,
  projectId?: string
): Promise<UploadResult> {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return {
      ok: false,
      error: 'Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh (.jpg, .png, .webp) hoặc .pdf.',
    };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: 'Dung lượng tệp vượt quá giới hạn 10 MB.',
    };
  }

  const safeName = sanitizeFilename(file.name);
  const scopePrefix = projectId ? `${folder}/${projectId}` : folder;
  const objectPath = `${scopePrefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeName}`;

  if (!isSupabaseConfigured || !supabase) {
    // Local preview fallback without storing base64 in state/DB
    const previewUrl = URL.createObjectURL(file);
    return {
      ok: true,
      publicUrl: previewUrl,
      fileName: file.name,
    };
  }

  try {
    const { error: uploadError } = await supabase.storage
      .from(NIKKOH_STORAGE_BUCKET)
      .upload(objectPath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type,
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
