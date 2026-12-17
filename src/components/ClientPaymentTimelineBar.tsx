import React from 'react';
import { CalendarClock, CheckCircle2, Clock } from 'lucide-react';
import { Project } from '../types/nikkoh';
import {
  evaluateClientPaymentTimelineBar,
  formatIsoDateVn,
} from '../utils/clientPayments';
import { formatVND } from '../utils/formatters';

interface ClientPaymentTimelineBarProps {
  project: Project;
  todayStr?: string;
}

export const ClientPaymentTimelineBar: React.FC<ClientPaymentTimelineBarProps> = ({
  project,
  todayStr,
}) => {
  const evaluation = evaluateClientPaymentTimelineBar(project, todayStr);
  const {
    effectiveContractValue,
    totalReceivedFromClient,
    totalRemainingFromClient,
    isBankGuarantee,
    warrantyRetentionPercent,
    hasAnyOverdue,
    segments,
  } = evaluation;

  const gridColsClass =
    segments.length >= 4
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
      : 'grid-cols-1 sm:grid-cols-3';

  return (
    <section
      data-testid="client-payment-timeline-bar"
      aria-label="Tiến độ thanh toán Hợp đồng Chủ đầu tư"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Top Header & Contract Totals */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Tiến độ Thanh toán Hợp đồng
          </p>
          <h3 className="text-base font-bold text-slate-900 mt-0.5">
            Theo dõi 100% Giá trị Hợp đồng &amp; Mốc Thanh toán Dự kiến
          </h3>
        </div>

        <div className="grid grid-cols-3 gap-5 text-right">
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Giá trị HĐ hiệu lực</p>
            <p
              data-testid="client-timeline-contract-total"
              className="text-sm font-extrabold font-mono-tabular text-slate-900 mt-0.5"
            >
              {formatVND(effectiveContractValue)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Đã thanh toán</p>
            <p
              data-testid="client-timeline-received-total"
              className="text-sm font-extrabold font-mono-tabular text-emerald-700 mt-0.5"
            >
              {formatVND(totalReceivedFromClient)}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-slate-500 font-medium">Còn lại</p>
            <p
              data-testid="client-timeline-remaining-total"
              className={`text-sm font-extrabold font-mono-tabular mt-0.5 ${
                hasAnyOverdue ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {formatVND(totalRemainingFromClient)}
            </p>
          </div>
        </div>
      </div>

      {/* Single Horizontal 100% Proportional Bar */}
      <div className="space-y-2">
        <div
          data-testid="client-payment-single-bar"
          role="img"
          aria-label="Thanh tiến độ thanh toán hợp đồng 100%"
          className="w-full h-11 rounded-lg overflow-hidden border border-slate-300 bg-slate-100 flex"
        >
          {segments.map((seg, idx) => {
            const safeWidth = Math.max(0, seg.percent);
            if (safeWidth <= 0) return null;
            const isLightUpcoming = seg.status === 'UPCOMING';
            const textColorClass = isLightUpcoming ? 'text-slate-700' : 'text-white';
            return (
              <div
                key={seg.key}
                data-testid={`client-payment-segment-${seg.key}`}
                data-status={seg.status}
                data-days-overdue={seg.daysOverdue}
                style={{
                  width: `${safeWidth}%`,
                  background: seg.fillBackground,
                }}
                title={`${seg.label} (${seg.percent}%) — ${formatVND(seg.expectedAmount)} — ${
                  seg.overdueLabel || seg.statusLabel
                }`}
                className={`h-full flex items-center justify-center px-2 transition-all duration-300 select-none ${
                  idx > 0 ? 'border-l border-white/80' : ''
                }`}
              >
                <span
                  className={`text-[11px] font-bold font-mono-tabular truncate ${textColorClass} ${
                    !isLightUpcoming ? 'drop-shadow-[0_1px_1px_rgba(0,0,0,0.28)]' : ''
                  }`}
                >
                  {safeWidth >= 14
                    ? `${seg.shortLabel} (${seg.percent}%)`
                    : `${seg.percent}%`}
                </span>
              </div>
            );
          })}
        </div>

        {/* Color Legend + Bank Guarantee Note */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-0.5">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-3 rounded-xs border border-emerald-700/20"
                style={{ backgroundColor: '#10B981' }}
              />
              <span>Đã thanh toán</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-3 rounded-xs border border-slate-300"
                style={{ backgroundColor: '#E2E8F0' }}
              />
              <span>Chưa tới ngày dự kiến</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-7 h-3 rounded-xs"
                style={{
                  background:
                    'linear-gradient(90deg, #10B981 0%, #EAB308 35%, #F97316 70%, #EF4444 100%)',
                }}
              />
              <span>Quá hạn theo số ngày trễ</span>
            </span>
          </div>

          {isBankGuarantee && warrantyRetentionPercent > 0 && (
            <span className="text-slate-600 font-medium">
              Bảo hành {warrantyRetentionPercent}% theo Chứng thư Bảo lãnh Ngân hàng (đã gộp Quyết toán)
            </span>
          )}
        </div>
      </div>

      {/* Milestone Details Aligned Beneath the Bar */}
      <div className={`grid ${gridColsClass} gap-3`}>
        {segments.map((seg) => {
          const isNa = Boolean(seg.isNotApplicable) || (seg.percent <= 0 && seg.status !== 'PAID');
          if (isNa) {
            return (
              <div
                key={`detail-${seg.key}`}
                data-testid={`client-payment-milestone-${seg.key}`}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between gap-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-500">{seg.shortLabel}</span>
                  <span
                    data-testid={`client-payment-status-${seg.key}`}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-500 text-[11px] font-mono-tabular font-extrabold"
                  >
                    N/A
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 font-medium">Không áp dụng</p>
              </div>
            );
          }

          const isPaid = seg.status === 'PAID';
          const isOverdue = seg.status === 'OVERDUE';

          return (
            <div
              key={`detail-${seg.key}`}
              data-testid={`client-payment-milestone-${seg.key}`}
              className={`rounded-lg border p-3.5 space-y-1.5 text-xs ${
                isPaid
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : isOverdue
                  ? 'border-rose-300 bg-rose-50/50'
                  : 'border-slate-200 bg-slate-50/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  {seg.shortLabel}{' '}
                  <span className="font-mono-tabular text-slate-600">({seg.percent}%)</span>
                </span>
                {isPaid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : isOverdue ? (
                  <CalendarClock className="w-4 h-4 text-rose-600 shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </div>

              <p className="text-sm font-extrabold font-mono-tabular text-slate-900">
                {formatVND(seg.expectedAmount)}
              </p>

              <div className="text-[11px] text-slate-600 space-y-0.5 pt-0.5">
                <p>
                  Dự kiến TT:{' '}
                  <strong className="font-mono-tabular text-slate-800">
                    {formatIsoDateVn(seg.expectedDate)}
                  </strong>
                </p>
                {isPaid && seg.receivedDate && (
                  <p className="text-emerald-800">
                    Đã nhận ({formatIsoDateVn(seg.receivedDate)}):{' '}
                    <strong className="font-mono-tabular">{formatVND(seg.actualAmount)}</strong>
                  </p>
                )}
              </div>

              <p
                data-testid={`client-payment-status-${seg.key}`}
                className={`text-[11px] font-bold pt-1 ${
                  isPaid
                    ? 'text-emerald-700'
                    : isOverdue
                    ? 'text-rose-700'
                    : 'text-slate-600'
                }`}
              >
                {isPaid
                  ? 'Đã thanh toán'
                  : isOverdue
                  ? seg.overdueLabel
                  : seg.statusLabel}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
};
