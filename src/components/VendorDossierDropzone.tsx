import React, { useMemo, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import type { Project, PurchaseOrder, UserAccount } from '../types/nikkoh';
import { uploadFileToNikkohStorage } from '../services/storageService';
import { updateDuAnDirect } from '../services/nikkohStore';
import { listPoVaultDocs } from '../utils/projectProgress';

type VaultDoc = {
  id?: string;
  category: 'SIGNED_CONTRACT' | 'ACCEPTANCE' | 'LIQUIDATION_OTHER' | 'PAYMENT_REQUEST';
  fileName: string;
  fileUrl: string;
  uploadedAt?: string;
  uploadedByName?: string;
};

function inferCategory(fileName: string): VaultDoc['category'] {
  const name = fileName.toLowerCase();
  if (name.includes('dntt') || name.includes('thanh toan') || name.includes('đề nghị') || name.includes('de nghi')) {
    return 'PAYMENT_REQUEST';
  }
  if (name.includes('bbnt') || name.includes('nghiem thu') || name.includes('nghiệm thu')) {
    return 'ACCEPTANCE';
  }
  if (name.includes('thanh ly') || name.includes('thanh lý')) {
    return 'LIQUIDATION_OTHER';
  }
  return 'SIGNED_CONTRACT';
}

function readVault(project: Project, poId: string): VaultDoc[] {
  const fromProject = listPoVaultDocs(project, poId) as VaultDoc[];
  if (typeof window === 'undefined') return fromProject;
  try {
    const raw = window.localStorage.getItem(`nikkoh_po_doc_vault_${project.id}`);
    if (!raw) return fromProject;
    const parsed = JSON.parse(raw) as Record<string, VaultDoc[]>;
    const local = Array.isArray(parsed?.[poId]) ? parsed[poId] : [];
    const seen = new Set(fromProject.map((d) => `${d.category}|${d.fileName}|${d.fileUrl}`));
    return [...fromProject, ...local.filter((d) => !seen.has(`${d.category}|${d.fileName}|${d.fileUrl}`))];
  } catch {
    return fromProject;
  }
}

export const VendorDossierDropzone: React.FC<{
  project: Project;
  po: PurchaseOrder;
  currentUser: UserAccount;
  canUpload: boolean;
}> = ({ project, po, currentUser, canUpload }) => {
  const [docs, setDocs] = useState<VaultDoc[]>(() => readVault(project, po.id));
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [message, setMessage] = useState('');

  const grouped = useMemo(
    () => ({
      contract: docs.filter((d) => d.category === 'SIGNED_CONTRACT'),
      acceptance: docs.filter((d) => d.category === 'ACCEPTANCE'),
      payment: docs.filter((d) => d.category === 'PAYMENT_REQUEST'),
    }),
    [docs]
  );

  const saveDocs = async (nextDocs: VaultDoc[]) => {
    setDocs(nextDocs);
    let vault: Record<string, VaultDoc[]> = {};
    try {
      const raw = window.localStorage.getItem(`nikkoh_po_doc_vault_${project.id}`);
      if (raw) vault = JSON.parse(raw) as Record<string, VaultDoc[]>;
    } catch {
      vault = {};
    }
    vault[po.id] = nextDocs;
    try {
      window.localStorage.setItem(`nikkoh_po_doc_vault_${project.id}`, JSON.stringify(vault));
    } catch {
      // ignore storage error
    }
    try {
      await updateDuAnDirect({
        ...project,
        sampleHeader: {
          ...(project.sampleHeader ?? {}),
          _contractDocVault: vault,
        } as Project['sampleHeader'],
      });
    } catch {
      // ignore offline write error
    }
  };

  const uploadFiles = async (files: File[]) => {
    if (!canUpload || files.length === 0) return;
    setBusy(true);
    setMessage('');
    try {
      const added: VaultDoc[] = [];
      for (const file of files) {
        const up = await uploadFileToNikkohStorage(file, 'signed-contracts', project.id);
        added.push({
          id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          category: inferCategory(file.name),
          fileName: file.name,
          fileUrl: up.ok && up.publicUrl ? up.publicUrl : URL.createObjectURL(file),
          uploadedAt: new Date().toISOString(),
          uploadedByName: currentUser.name,
        });
      }
      await saveDocs([...docs, ...added]);
      setMessage(`Đã nhận ${added.length} tệp hồ sơ do thầu phụ / NCC gửi.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="no-print max-w-5xl mx-auto mt-3 px-3 sm:px-0">
      <div
        onDragOver={(e) => {
          if (!canUpload) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!canUpload) return;
          e.preventDefault();
          setOver(false);
          void uploadFiles(Array.from(e.dataTransfer.files || []));
        }}
        className={`rounded-xl border px-4 py-3 space-y-2 ${
          over ? 'border-blue-500 bg-blue-50 border-dashed' : 'border-slate-200 bg-white'
        }`}
      >
        <p className="text-sm font-extrabold text-slate-900">
          Hồ sơ do thầu phụ / nhà cung cấp gửi
        </p>
        <p className="text-sm text-slate-700">
          Hợp đồng, biên bản nghiệm thu và đề nghị thanh toán thường do bên bán lập. Kéo thả file scan vào đây, không cần Purchasing soạn lại mẫu.
        </p>
        {canUpload && (
          <label className="inline-flex items-center gap-2 min-h-[44px] px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-sm font-bold text-slate-800 cursor-pointer">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span>{busy ? 'Đang tải...' : 'Chọn file HĐ / BBNT / ĐNTT'}</span>
            <input
              type="file"
              multiple
              accept=".pdf,image/*,.doc,.docx"
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                e.currentTarget.value = '';
                void uploadFiles(picked);
              }}
            />
          </label>
        )}
        <div className="flex flex-wrap gap-2 text-sm">
          <span className={grouped.contract.length ? 'text-emerald-800 font-bold' : 'text-slate-600'}>
            Hợp đồng: {grouped.contract.length || 'chưa có'}
          </span>
          <span className={grouped.acceptance.length ? 'text-emerald-800 font-bold' : 'text-slate-600'}>
            Nghiệm thu: {grouped.acceptance.length || 'chưa có'}
          </span>
          <span className={grouped.payment.length ? 'text-emerald-800 font-bold' : 'text-slate-600'}>
            ĐNTT: {grouped.payment.length || 'chưa có'}
          </span>
        </div>
        {docs.length > 0 && (
          <ul className="space-y-1">
            {docs.map((doc) => (
              <li key={`${doc.fileName}-${doc.fileUrl}`}>
                <a
                  href={doc.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-semibold text-blue-700 hover:underline break-words"
                >
                  {doc.fileName}
                </a>
              </li>
            ))}
          </ul>
        )}
        {message && <p className="text-sm font-semibold text-emerald-800">{message}</p>}
      </div>
    </div>
  );
};
