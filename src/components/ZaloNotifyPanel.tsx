import React, { useEffect, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';
import type { UserAccount } from '../types/nikkoh';

interface ZaloPublicStatus {
  configured: boolean;
  tokenConfigured: boolean;
  groupConfigured: boolean;
  templateConfigured: boolean;
  notifyPersonal: boolean;
  notifyGroup: boolean;
  groupId: string;
  templateId: string;
  appOrigin: string;
  source: 'env' | 'runtime' | 'none';
}

interface ZaloNotifyPanelProps {
  currentUser: UserAccount;
  onClose: () => void;
  onSaveOwnZalo: (zaloUserId: string, zaloNotifyEnabled: boolean) => void;
}

export const ZaloNotifyPanel: React.FC<ZaloNotifyPanelProps> = ({
  currentUser,
  onClose,
  onSaveOwnZalo,
}) => {
  const isDirector = currentUser.role === 'SUPER_ADMIN';
  const [status, setStatus] = useState<ZaloPublicStatus | null>(null);
  const [zaloUserId, setZaloUserId] = useState(currentUser.zaloUserId ?? '');
  const [enabled, setEnabled] = useState(currentUser.zaloNotifyEnabled !== false);
  const [accessToken, setAccessToken] = useState('');
  const [refreshToken, setRefreshToken] = useState('');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [groupId, setGroupId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [appOrigin, setAppOrigin] = useState('');
  const [notifyPersonal, setNotifyPersonal] = useState(true);
  const [notifyGroup, setNotifyGroup] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = async () => {
    const res = await fetch('/api/zalo-notify');
    const json = (await res.json()) as ZaloPublicStatus & { ok?: boolean };
    setStatus(json);
    setGroupId(json.groupId || '');
    setTemplateId(json.templateId || '');
    setAppOrigin(json.appOrigin || window.location.origin);
    setNotifyPersonal(json.notifyPersonal !== false);
    setNotifyGroup(json.notifyGroup !== false);
  };

  useEffect(() => {
    void loadStatus().catch(() => {
      setFeedback('Không đọc được trạng thái kết nối Zalo.');
    });
  }, []);

  const saveOwn = () => {
    onSaveOwnZalo(zaloUserId.trim(), enabled);
    setFeedback(
      enabled
        ? 'Đã lưu Zalo của bạn. Việc mới sẽ được báo vào Zalo cá nhân khi OA đã kết nối.'
        : 'Đã tắt nhận việc qua Zalo cho tài khoản này.'
    );
  };

  const saveConfig = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/zalo-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-config',
          accessToken,
          refreshToken,
          appId,
          appSecret,
          groupId,
          templateId,
          appOrigin,
          notifyPersonal,
          notifyGroup,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string } & Partial<ZaloPublicStatus>;
      if (!res.ok || json.ok === false) {
        setFeedback(json.error || 'Không lưu được cấu hình Zalo.');
        return;
      }
      setAccessToken('');
      setRefreshToken('');
      setAppSecret('');
      await loadStatus();
      setFeedback('Đã lưu cấu hình Zalo trên máy chủ.');
    } catch {
      setFeedback('Không lưu được cấu hình Zalo.');
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/zalo-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          test: true,
          notificationId: `zalo-test-${Date.now()}`,
          title: 'Thử thông báo Zalo',
          message: `${currentUser.name} vừa gửi tin thử. Mở link để vào Nikkoh xử lý việc.`,
          origin: window.location.origin,
          recipients: [
            {
              id: currentUser.id,
              name: currentUser.name,
              roleLabel: currentUser.position || currentUser.role,
              phone: currentUser.phone,
              zaloUserId: zaloUserId.trim(),
              zaloNotifyEnabled: true,
            },
          ],
        }),
      });
      const json = (await res.json()) as {
        status?: string;
        personalSent?: number;
        groupSent?: number;
        attempts?: Array<{ detail: string }>;
        preview?: { group?: string };
      };
      if (json.status === 'SENT' || json.status === 'PARTIAL') {
        setFeedback(
          `Đã gửi thử: ${json.personalSent ?? 0} tin cá nhân, ${json.groupSent ?? 0} tin nhóm.`
        );
      } else if (json.status === 'NOT_CONFIGURED') {
        setFeedback(
          'Chưa có access token OA. Tin thử đã được soạn sẵn nhưng chưa gửi ra Zalo.'
        );
      } else {
        setFeedback(json.attempts?.[0]?.detail || 'Chưa gửi được tin thử Zalo.');
      }
    } catch {
      setFeedback('Không gửi được tin thử Zalo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-slate-950/50 flex items-end sm:items-center justify-center p-3 pt-16 sm:pt-3">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zalo-notify-title"
        data-testid="zalo-notify-panel"
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="zalo-notify-title" className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-blue-600" />
              Thông báo Zalo
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Việc mới được báo vào Zalo cá nhân hoặc nhóm để tài khoản vào Nikkoh xử lý.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt Zalo"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
            <p className="font-bold text-slate-800">
              {status?.tokenConfigured ? 'Official Account đã có access token.' : 'Chưa kết nối Official Account.'}
            </p>
            <p className="text-slate-600">
              Zalo cá nhân ở đây là tin do OA công ty gửi vào Zalo của từng người. Nhóm là nhóm chat do OA quản lý.
              Zalo không cho phần mềm tự gửi từ một tài khoản cá nhân sang tài khoản khác.
            </p>
            <p className="text-slate-600">
              Cá nhân: {status?.notifyPersonal === false ? 'đang tắt' : 'đang bật'} · Nhóm:{' '}
              {status?.groupConfigured ? status.groupId : 'chưa gắn group id'} · Mẫu SĐT:{' '}
              {status?.templateConfigured ? 'đã gắn' : 'chưa gắn'}
            </p>
          </div>

          <div className="space-y-2">
            <p className="font-bold text-slate-800">Zalo của tài khoản đang đăng nhập</p>
            <label className="block font-semibold text-slate-700">
              Zalo user id
              <input
                value={zaloUserId}
                onChange={(e) => setZaloUserId(e.target.value)}
                data-testid="zalo-user-id-input"
                placeholder="Dán user id sau khi quan tâm OA"
                className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </label>
            <label className="flex items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              Nhận việc qua Zalo
            </label>
            <p className="text-slate-500">
              SĐT trên hồ sơ: {currentUser.phone || 'chưa có'}. Nếu đã gắn mẫu tin ZBS, hệ thống gửi theo SĐT này.
            </p>
            <button
              type="button"
              onClick={saveOwn}
              className="min-h-[40px] px-3 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
            >
              Lưu Zalo của tôi
            </button>
          </div>

          {isDirector && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <p className="font-bold text-slate-800">Cấu hình OA cho Giám đốc</p>
              <label className="block font-semibold text-slate-700">
                OA access token
                <input
                  type="password"
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  placeholder={status?.tokenConfigured ? 'Đã lưu, để trống nếu giữ nguyên' : 'Dán access token'}
                  className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block font-semibold text-slate-700">
                  App ID
                  <input
                    value={appId}
                    onChange={(e) => setAppId(e.target.value)}
                    className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </label>
                <label className="block font-semibold text-slate-700">
                  App secret
                  <input
                    type="password"
                    value={appSecret}
                    onChange={(e) => setAppSecret(e.target.value)}
                    className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                </label>
              </div>
              <label className="block font-semibold text-slate-700">
                Refresh token
                <input
                  type="password"
                  value={refreshToken}
                  onChange={(e) => setRefreshToken(e.target.value)}
                  placeholder="Để tự làm mới access token sau 25 giờ"
                  className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </label>
              <label className="block font-semibold text-slate-700">
                Group id nhóm nhận việc
                <input
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  data-testid="zalo-group-id-input"
                  className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </label>
              <label className="block font-semibold text-slate-700">
                Template id gửi theo SĐT
                <input
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </label>
              <label className="block font-semibold text-slate-700">
                Địa chỉ app để mở việc
                <input
                  value={appOrigin}
                  onChange={(e) => setAppOrigin(e.target.value)}
                  className="mt-1 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg text-sm"
                />
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={notifyPersonal}
                  onChange={(e) => setNotifyPersonal(e.target.checked)}
                />
                Gửi Zalo cá nhân
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={notifyGroup}
                  onChange={(e) => setNotifyGroup(e.target.checked)}
                />
                Gửi nhóm Zalo
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveConfig()}
                  data-testid="zalo-save-config-btn"
                  className="min-h-[40px] px-3 rounded-lg bg-blue-700 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  Lưu cấu hình OA
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendTest()}
                  data-testid="zalo-test-send-btn"
                  className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white font-bold cursor-pointer disabled:opacity-50"
                >
                  Gửi tin thử
                </button>
              </div>
            </div>
          )}

          {feedback && (
            <p data-testid="zalo-notify-feedback" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-950 font-semibold">
              {feedback}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
