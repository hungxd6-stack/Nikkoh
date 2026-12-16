import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Building2,
  FileText,
  Landmark,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  PartnerKnowledgeProfile,
  Project,
  ProjectContractManagement,
  UserAccount,
} from '../../types/nikkoh';
import {
  hydratePartnerKnowledgeBaseFromRemote,
  loadPartnerKnowledgeBase,
  PARTNER_KB_UPDATED_EVENT,
} from '../../utils/contractWorkflow';
import { fetchPartnerKnowledgeProfilesFromSupabase } from '../../services/partnerKnowledgeStore';
import { formatDateVN } from '../../utils/formatters';
import { PartnerProfileModal } from './PartnerProfileModal';

interface PartnerKnowledgeBasePanelProps {
  project?: Project;
  currentUser: UserAccount;
  onSaveContractManagement?: (
    projectId: string,
    next: ProjectContractManagement
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onKnowledgeUpdated?: () => void;
}

type PartnerTypeFilter = 'ALL' | 'CLIENT' | 'GENERAL_CONTRACTOR';

export const PartnerKnowledgeBasePanel: React.FC<PartnerKnowledgeBasePanelProps> = ({
  currentUser,
  onKnowledgeUpdated,
}) => {
  const [profiles, setProfiles] = useState<PartnerKnowledgeProfile[]>(() =>
    loadPartnerKnowledgeBase()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<PartnerTypeFilter>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<PartnerKnowledgeProfile | null>(null);

  useEffect(() => {
    const syncLocal = () => {
      setProfiles(loadPartnerKnowledgeBase());
    };
    window.addEventListener(PARTNER_KB_UPDATED_EVENT, syncLocal);

    let cancelled = false;
    void fetchPartnerKnowledgeProfilesFromSupabase().then((remote) => {
      if (!cancelled && remote.length > 0) {
        const merged = hydratePartnerKnowledgeBaseFromRemote(remote);
        setProfiles(merged);
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener(PARTNER_KB_UPDATED_EVENT, syncLocal);
    };
  }, []);

  const counts = useMemo(() => {
    let clientCount = 0;
    let gcCount = 0;
    for (const p of profiles) {
      if (p.partnerType === 'GENERAL_CONTRACTOR') gcCount += 1;
      else clientCount += 1;
    }
    return { total: profiles.length, clientCount, gcCount };
  }, [profiles]);

  const filteredProfiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return profiles.filter((p) => {
      if (typeFilter !== 'ALL' && p.partnerType !== typeFilter) return false;
      if (!q) return true;
      const hay = [
        p.partnerName,
        p.partnerLegal?.companyName,
        p.partnerLegal?.companyNameEn,
        p.partnerLegal?.taxCode,
        p.partnerLegal?.representative,
        p.partnerLegal?.address,
        p.partnerLegal?.addressEn,
        p.partnerLegal?.phone,
        p.partnerLegal?.email,
        ...(p.signatories ?? []).map((s) => `${s.fullName} ${s.title} ${s.titleEn || ''}`),
        ...(p.templates ?? []).map((t) => `${t.title} ${t.workCategory || ''}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [profiles, searchQuery, typeFilter]);

  const handleOpenCreate = () => {
    setEditingProfile(null);
    setModalOpen(true);
  };

  const handleOpenDetail = (profile: PartnerKnowledgeProfile) => {
    setEditingProfile(profile);
    setModalOpen(true);
  };

  const handleAfterSaveOrDelete = () => {
    setProfiles(loadPartnerKnowledgeBase());
    onKnowledgeUpdated?.();
  };

  return (
    <div className="space-y-4" data-testid="partner-directory-panel">
      {/* Thanh tìm kiếm, lọc loại đối tác và nút thêm mới */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm tên CĐT / Tổng thầu, MST, người đại diện, thể loại công việc..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `Tất cả (${counts.total})` },
                { id: 'CLIENT', label: `Chủ đầu tư (${counts.clientCount})` },
                { id: 'GENERAL_CONTRACTOR', label: `Tổng thầu (${counts.gcCount})` },
              ] as Array<{ id: PartnerTypeFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                  typeFilter === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleOpenCreate}
            data-testid="add-partner-kb-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-xs cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Thêm CĐT / Tổng thầu mới
          </button>
        </div>
      </div>

      {/* Lưới Danh bạ CĐT & Tổng thầu */}
      {filteredProfiles.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center space-y-3">
          <Building2 className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">
            {profiles.length === 0
              ? 'Chưa có hồ sơ Chủ đầu tư / Tổng thầu nào trong Danh bạ.'
              : 'Không tìm thấy đối tác khớp bộ lọc.'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Hệ thống sẽ tự động trích xuất &amp; lưu thông tin CĐT mỗi khi bạn tải lên Hợp đồng mẫu hoặc Hợp đồng đã ký, hoặc bạn có thể bấm nút bên dưới để thêm thủ công.
          </p>
          <div>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Thêm CĐT / Tổng thầu mới
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredProfiles.map((profile) => {
            const templates = profile.templates ?? [];
            const contractTemplates = templates.filter(
              (t) => t.category === 'CONTRACT' || /hợp đồng|hop dong|contract/i.test(t.title)
            );
            const workCategories = Array.from(
              new Set(
                templates
                  .map((t) => (t.workCategory || '').trim())
                  .filter(Boolean)
              )
            );
            const signatoriesCount = (profile.signatories ?? []).length;
            const noticesCount = (profile.changeNotices ?? []).length;
            const isGc = profile.partnerType === 'GENERAL_CONTRACTOR';

            return (
              <div
                key={profile.id}
                onClick={() => handleOpenDetail(profile)}
                data-testid={`partner-directory-card-${profile.id}`}
                className="group rounded-2xl border border-slate-200 bg-white hover:border-indigo-400 hover:shadow-md transition-all p-5 flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-[11px] font-extrabold uppercase tracking-wide ${
                        isGc ? 'text-amber-700' : 'text-indigo-700'
                      }`}
                    >
                      {isGc ? 'Tổng thầu' : 'Chủ đầu tư'}
                    </span>
                    {profile.partnerLegal?.taxCode && (
                      <span className="text-[11px] font-mono-tabular font-bold text-slate-500">
                        MST: {profile.partnerLegal.taxCode}
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-extrabold text-slate-900 group-hover:text-indigo-700 transition-colors leading-snug line-clamp-2">
                      {profile.partnerName}
                    </h3>
                    {profile.partnerLegal?.companyNameEn && (
                      <div className="text-xs font-semibold text-slate-500 mt-0.5 truncate">
                        {profile.partnerLegal.companyNameEn}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 text-xs text-slate-600">
                    {profile.partnerLegal?.representative && (
                      <div className="flex items-center gap-1.5 truncate">
                        <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          <strong className="text-slate-800">
                            {profile.partnerLegal.representative}
                          </strong>
                          {profile.partnerLegal.title ? ` · ${profile.partnerLegal.title}` : ''}
                        </span>
                      </div>
                    )}
                    {profile.partnerLegal?.address && (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                        <Landmark className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{profile.partnerLegal.address}</span>
                      </div>
                    )}
                  </div>

                  {workCategories.length > 0 && (
                    <div className="pt-1 text-[11px] text-indigo-800 font-semibold flex items-start gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                      <span className="line-clamp-1">
                        Thể loại HĐ: {workCategories.slice(0, 3).join(' · ')}
                      </span>
                    </div>
                  )}

                  {noticesCount > 0 && profile.changeNotices?.[0] && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px] text-rose-900 flex items-center gap-1.5">
                      <BellRing className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <span className="truncate font-semibold">
                        {profile.changeNotices[0].title}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <div className="flex items-center gap-3 font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                      {contractTemplates.length} mẫu HĐ / {templates.length} tệp
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-emerald-600" />
                      {signatoriesCount} người ký
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    {profile.updatedAt ? formatDateVN(profile.updatedAt.slice(0, 10)) : ''}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Chi tiết / Thêm / Sửa Đối tác (max-w-3xl) */}
      <PartnerProfileModal
        isOpen={modalOpen}
        initialProfile={editingProfile}
        currentUser={currentUser}
        onClose={() => setModalOpen(false)}
        onSaved={handleAfterSaveOrDelete}
        onDeleted={handleAfterSaveOrDelete}
      />
    </div>
  );
};
