import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  ContractBoqItem,
  HdgktgContractData,
  Project,
  PurchaseOrder,
} from '../../types/nikkoh';
import { formatDateVN } from '../../utils/formatters';
import {
  computeHdgktgLiquidation,
  computePoFinancials,
  computePoLivePaymentProgress,
  suggestContractNumber,
} from '../../utils/purchaseOrders';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';
import { NikkohLogo } from '../NikkohLogo';
import { WordA4Sheet } from './WordA4PageSheet';

interface HdgktgContractTemplateProps {
  project: Project;
  po: PurchaseOrder;
  contractNumber: string;
  data: HdgktgContractData;
  editMode: boolean;
  onChangeContractNumber: (val: string) => void;
  onChangeData: (next: HdgktgContractData) => void;
}

function splitDateParts(iso: string): { dd: string; mm: string; yyyy: string } {
  const clean = (iso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  return { dd, mm, yyyy };
}

export const HdgktgContractTemplate: React.FC<HdgktgContractTemplateProps> = ({
  project,
  po,
  contractNumber,
  data,
  editMode,
  onChangeContractNumber,
  onChangeData,
}) => {
  const fin = computePoFinancials(po);
  const liveProgress = computePoLivePaymentProgress(
    po,
    project.paymentRequests,
    project.purchaseOrders
  );
  const liq = computeHdgktgLiquidation(
    po,
    data,
    project.paymentRequests,
    project.purchaseOrders
  );
  const isApprovedForPrint = Boolean(po.contractApprovedForPrint);
  const editedSet = new Set(po.contractPostCompletionEditedFields ?? []);
  const dateParts = splitDateParts(data.contractDate || po.poDate);
  const startParts = splitDateParts(po.startDate);
  const endParts = splitDateParts(po.endDate);

  const slotClass = (fieldKey?: string): string => {
    if (fieldKey && editedSet.has(fieldKey)) {
      return 'nikkoh-review-highlight border border-amber-400 print:border-0';
    }
    if (!isApprovedForPrint) {
      return 'nikkoh-review-highlight';
    }
    return '';
  };

  const displayNo =
    contractNumber ||
    suggestContractNumber(
      data.contractDate || po.poDate,
      'LABOR',
      po.partnerCode || 'B'
    );
  const workLocation = data.workLocation?.trim() || project.location;
  const boqItems = data.boqItems ?? [];
  const resolvedPartyBDob = data.partyBDob?.trim() || po.partnerDob?.trim() || '';

  const updateBoqItem = (id: string, patch: Partial<ContractBoqItem>) => {
    const next = boqItems.map((item) => {
      if (item.id !== id) return item;
      const merged = { ...item, ...patch };
      if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
        merged.amount = Math.round(
          (Number(merged.quantity) || 0) * (Number(merged.unitPrice) || 0)
        );
      }
      return merged;
    });
    onChangeData({ ...data, boqItems: next });
  };

  const addBoqItem = () => {
    onChangeData({
      ...data,
      boqItems: [
        ...boqItems,
        {
          id: `gktg-boq-${Date.now()}`,
          name: '',
          quantity: 1,
          unit: 'Gói',
          unitPrice: 0,
          amount: 0,
          acceptanceCriteria: 'Đạt yêu cầu kỹ thuật',
          deadline: po.endDate,
          inspectionResult: 'Hoàn thành',
          conclusion: 'ĐẠT',
        },
      ],
    });
  };

  const removeBoqItem = (id: string) => {
    onChangeData({
      ...data,
      boqItems: boqItems.filter((i) => i.id !== id),
    });
  };

  return (
    <div
      data-testid="hdgktg-contract-document"
      className="nikkoh-contract-doc text-slate-950"
    >
      {/* TRANG 1: QUỐC HIỆU, TÊN HỢP ĐỒNG & THÔNG TIN CÁC BÊN */}
      <WordA4Sheet
        pageNumber={1}
        subtitle="Hợp đồng Giao khoán — Thông tin Các bên"
        className="space-y-4"
      >
      {/* HEADER LOGO & QUỐC HIỆU */}
      <div className="flex items-start justify-between gap-4 pb-2 border-b border-slate-200">
        <NikkohLogo variant="dark" size="sm" />
        <div className="flex-1 text-center space-y-1">
          <p className="font-bold uppercase text-[13px]">
            CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
          </p>
          <p className="font-bold text-[12.5px]">Độc lập - Tự do - Hạnh phúc</p>
          <p className="text-xs">________________________</p>
        </div>
        <div className="w-[72px] shrink-0" />
      </div>
      <div className="text-center space-y-1">
        <h1 className="text-lg font-extrabold uppercase pt-2">
          HỢP ĐỒNG GIAO KHOÁN TRỌN GÓI
        </h1>
        <p className={`italic text-[12px] ${slotClass('contractNumber')}`}>
          Số:{' '}
          {editMode ? (
            <input
              type="text"
              value={contractNumber}
              onChange={(e) => onChangeContractNumber(e.target.value)}
              className="no-print border border-slate-400 rounded px-2 py-0.5 font-mono-tabular bg-white not-italic"
            />
          ) : (
            <strong className="not-italic">{displayNo}</strong>
          )}
        </p>
      </div>

      {/* CĂN CỨ PHÁP LÝ */}
      <div className="italic text-[11.5px] space-y-0.5">
        <p>Căn cứ:</p>
        <p>- Bộ luật Dân sự số 91/2015/QH13, đặc biệt các quy định về hợp đồng dịch vụ;</p>
        <p>
          - Bộ luật Lao động số 45/2019/QH14 và Luật Bảo hiểm xã hội số 41/2024/QH15 về việc nhận diện quan hệ lao động và đối tượng tham gia bảo hiểm xã hội bắt buộc;
        </p>
        <p>
          - Luật Thuế thu nhập cá nhân số 109/2025/QH15; Nghị định số 253/2026/NĐ-CP; Nghị định số 68/2026/NĐ-CP được sửa đổi bởi Nghị định số 141/2026/NĐ-CP; Thông tư số 89/2026/TT-BTC và các quy định quản lý thuế có liên quan;
        </p>
        <p>- Nhu cầu của Bên giao khoán và năng lực cung cấp dịch vụ độc lập của Bên nhận khoán.</p>
      </div>

      <p>
        Hôm nay, ngày{' '}
        {editMode ? (
          <input
            type="date"
            value={data.contractDate || po.poDate}
            onChange={(e) => onChangeData({ ...data, contractDate: e.target.value })}
            className="no-print border border-slate-400 rounded px-2 py-0.5 font-mono-tabular text-xs bg-white"
          />
        ) : (
          <span className={slotClass('contractDate')}>
            {dateParts.dd} tháng {dateParts.mm} năm {dateParts.yyyy}
          </span>
        )}
        , tại văn phòng công ty Xây dựng &amp; Thương mại Nikkoh, các bên gồm:
      </p>

      {/* BÊN A */}
      <div className="space-y-1.5">
        <p className="font-bold uppercase">BÊN GIAO KHOÁN (BÊN A)</p>
        <table className="w-full border-collapse border border-slate-900 text-[11.5px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[28%]">Tên đơn vị</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-bold uppercase">
                CÔNG TY CỔ PHẦN XÂY DỰNG &amp; THƯƠNG MẠI NIKKOH
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Mã số thuế</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">0107745076</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Địa chỉ trụ sở</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Tầng 1 tòa Newtech, số 125 Hoàng Văn Thái, Phường Phương Liệt, Hà Nội
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Đại diện</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <strong>NGUYỄN DUY HƯNG</strong> &nbsp;&nbsp;&nbsp;&nbsp; Chức vụ: Giám đốc
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Giấy ủy quyền (nếu có)</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.powerOfAttorney || ''}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Điện thoại/Email</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">0936056339</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tài khoản ngân hàng</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">
                19134553332017 tại Ngân hàng: Techcombank
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* BÊN B */}
      <div className="space-y-1.5">
        <p className="font-bold uppercase">BÊN NHẬN KHOÁN/BÊN CUNG CẤP DỊCH VỤ (BÊN B)</p>
        <table className="w-full border-collapse border border-slate-900 text-[11.5px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[28%]">Họ và tên</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-bold uppercase">
                <span className={slotClass('partnerName')}>{po.partnerName}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Ngày sinh/Quốc tịch</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                {editMode ? (
                  <input
                    type="text"
                    value={resolvedPartyBDob}
                    placeholder="DD/MM/YYYY"
                    onChange={(e) => onChangeData({ ...data, partyBDob: e.target.value })}
                    className="no-print border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white w-36 mr-3"
                  />
                ) : (
                  <span className={`mr-4 font-mono-tabular ${slotClass('partyBDob')}`}>
                    {resolvedPartyBDob || '......................'}
                  </span>
                )}
                Quốc tịch: {data.partyBNationality || 'Việt Nam'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Số định danh cá nhân/CCCD</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <strong className={`font-mono-tabular ${slotClass('partnerIdCard')}`}>
                  {po.partnerIdCard || '....................'}
                </strong>{' '}
                Ngày cấp:{' '}
                <span className={`font-mono-tabular ${slotClass('partnerIdCardDate')}`}>
                  {po.partnerIdCardDate || '................'}
                </span>{' '}
                Nơi cấp:{' '}
                <span className={slotClass('partnerIdCardPlace')}>
                  {po.partnerIdCardPlace || '..........................'}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Mã số thuế cá nhân</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">
                <span className={slotClass('partnerTaxCode')}>
                  {po.partnerTaxCode || po.partnerIdCard || '........................'}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Địa chỉ cư trú</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <span className={slotClass('partnerAddress')}>
                  {po.partnerAddress || '........................'}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Điện thoại/Email</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <span className={`font-mono-tabular ${slotClass('partnerMobile')}`}>
                  {po.partnerMobile || '—'}
                </span>
                {po.partnerEmail ? ` / ${po.partnerEmail}` : ''}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tài khoản nhận tiền</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Tên tài khoản:{' '}
                <strong className={slotClass('bankAccountHolder')}>
                  {po.bankAccountHolder || po.partnerName}
                </strong>
                <br />
                Số tài khoản:{' '}
                <strong className={`font-mono-tabular ${slotClass('bankAccountNumber')}`}>
                  {po.bankAccountNumber || '...............'}
                </strong>
                <br />
                Ngân hàng:{' '}
                <span className={slotClass('bankName')}>
                  {po.bankName || '...................'}
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <div className="space-y-1 text-[11.5px] pt-1">
          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-1.5">
              <span>[{data.isResident !== false ? 'x' : ' '}] Cá nhân cư trú tại Việt Nam</span>
              {editMode && (
                <input
                  type="checkbox"
                  checked={data.isResident !== false}
                  onChange={(e) => onChangeData({ ...data, isResident: e.target.checked })}
                  className="no-print"
                />
              )}
            </label>
            <span>[{data.isResident === false ? 'x' : ' '}] Cá nhân không cư trú (phải rà soát lại điều khoản thuế)</span>
          </div>
          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-1.5">
              <span>[{data.isNonBusinessIndividual !== false ? 'x' : ' '}] Thực hiện với tư cách cá nhân không kinh doanh</span>
              {editMode && (
                <input
                  type="checkbox"
                  checked={data.isNonBusinessIndividual !== false}
                  onChange={(e) =>
                    onChangeData({ ...data, isNonBusinessIndividual: e.target.checked })
                  }
                  className="no-print"
                />
              )}
            </label>
            <span>[{data.isNonBusinessIndividual === false ? 'x' : ' '}] Có đăng ký hộ/cá nhân kinh doanh (phải hoàn thiện Điều 4.6 và hồ sơ hóa đơn)</span>
          </div>
        </div>
      </div>
      </WordA4Sheet>

      {/* TRANG 2: ĐIỀU 1 – ĐIỀU 4 */}
      <WordA4Sheet
        pageNumber={2}
        subtitle="Các điều khoản (Điều 1 – Điều 4)"
        className="space-y-2.5 text-justify"
      >
        <p>Sau khi trao đổi trên cơ sở tự nguyện, bình đẳng và trung thực, các bên thống nhất ký Hợp đồng với các điều khoản sau:</p>

        <p className="font-bold">ĐIỀU 1. PHẠM VI CÔNG VIỆC VÀ KẾT QUẢ BÀN GIAO</p>
        <p>1.1. Bên A giao và Bên B nhận thực hiện công việc: <strong className={slotClass()}>{po.workScope}</strong> tại công trình <strong className={slotClass()}>{project.name}</strong>.</p>
        <p>1.2. Kết quả phải bàn giao: Công việc được liệt kê theo phụ lục 01.</p>
        <p>1.3. Tiêu chuẩn nghiệm thu gồm: đúng phạm vi; đủ số lượng; đáp ứng yêu cầu kỹ thuật/chuyên môn; sử dụng được cho mục đích đã thỏa thuận; bàn giao đúng định dạng và thời hạn. Tiêu chí chi tiết được ghi tại Phụ lục 01.</p>
        <p>1.4. Nội dung ngoài phạm vi nêu trên chỉ được thực hiện khi hai bên xác nhận bằng phụ lục hoặc văn bản điện tử có thể truy xuất được, trong đó nêu rõ công việc bổ sung, thời hạn và thù lao tương ứng.</p>

        <p className="font-bold">ĐIỀU 2. BẢN CHẤT HỢP ĐỒNG VÀ TÍNH ĐỘC LẬP CỦA BÊN B</p>
        <p>2.1. Đây là hợp đồng giao khoán trọn gói theo Bộ luật Dân sự. Bên B thực hiện một công việc độc lập để tạo ra kết quả bàn giao; khoản tiền Bên A trả là thù lao dịch vụ theo kết quả nghiệm thu, không phải tiền lương theo quan hệ lao động.</p>
        <p>2.2. Bên B không giữ chức danh trong cơ cấu nhân sự của Bên A; không thuộc bảng lương; không hưởng chế độ nghỉ phép, phụ cấp, thưởng nhân viên, phúc lợi hoặc chế độ bảo hiểm dành cho người lao động của Bên A, trừ khoản hoàn trả chi phí được ghi riêng tại Hợp đồng.</p>
        <p>2.3. Bên B được cung cấp dịch vụ cho bên thứ ba, miễn không xung đột lợi ích, không vi phạm bảo mật và không ảnh hưởng tiến độ. Việc sử dụng người hỗ trợ/thầu phụ phải được Bên A chấp thuận trước bằng văn bản khi công việc phụ thuộc vào năng lực cá nhân hoặc có dữ liệu mật; Bên B vẫn chịu trách nhiệm toàn bộ về kết quả.</p>
        <p>2.4. Khi thực hiện tại địa điểm của Bên A, Bên B phải tuân thủ quy định về an ninh, an toàn, bảo vệ dữ liệu và kiểm soát ra vào. Việc tuân thủ các quy định này không được hiểu là sự quản lý, điều hành công việc hằng ngày.</p>

        <p className="font-bold">ĐIỀU 3. THỜI GIAN, TIẾN ĐỘ VÀ ĐỊA ĐIỂM THỰC HIỆN</p>
        <p>
          3.1. Thời hạn thực hiện từ ngày{' '}
          <strong className={`font-mono-tabular ${slotClass()}`}>
            {startParts.dd}/{startParts.mm}/{startParts.yyyy}
          </strong>{' '}
          đến hết ngày{' '}
          <strong className={`font-mono-tabular ${slotClass()}`}>
            {endParts.dd}/{endParts.mm}/{endParts.yyyy}
          </strong>
          .
        </p>
        <p>
          3.2. Địa điểm giao nhận kết quả/thực hiện phần việc cần hiện diện:{' '}
          <strong className={slotClass()}>{workLocation}</strong>.
        </p>
        <p>3.3. Các mốc tiến độ chính:</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[8%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[28%]">Mốc bàn giao</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[44%]">Tiêu chí kiểm tra</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[20%]">Hạn hoàn thành</th>
            </tr>
          </thead>
          <tbody>
            {(data.progressMilestones ?? []).map((ms, idx) => (
              <tr key={ms.id}>
                <td className="border border-slate-900 px-2 py-1.5 text-center">{idx + 1}</td>
                <td className="border border-slate-900 px-2 py-1.5">{ms.milestone}</td>
                <td className="border border-slate-900 px-2 py-1.5">{ms.criteria}</td>
                <td className="border border-slate-900 px-2 py-1.5 text-center font-mono-tabular">
                  {ms.deadline}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>3.4. Khi có nguy cơ chậm tiến độ, Bên B phải thông báo ngay, chậm nhất trong 02 ngày làm việc kể từ khi biết sự kiện, nêu nguyên nhân, ảnh hưởng và phương án khắc phục. Gia hạn chỉ có giá trị khi Bên A chấp thuận bằng văn bản.</p>

        <p className="font-bold">ĐIỀU 4. GIÁ TRỊ HỢP ĐỒNG, THUẾ, HÓA ĐƠN VÀ THANH TOÁN</p>
        <p>
          4.1. Tổng thù lao trước khi khấu trừ thuế thu nhập cá nhân (giá trị gross):{' '}
          <strong className={`font-mono-tabular ${slotClass()}`}>
            {fin.totalAmount.toLocaleString('vi-VN')} VND
          </strong>{' '}
          (Bằng chữ: <em className={slotClass()}>{fin.totalInWords}</em>).
        </p>
        <p>[x] Giá trị nêu trên đã bao gồm toàn bộ chi phí của Bên B &nbsp;&nbsp;&nbsp; [{data.expenseReimbursedByReceipt ? 'x' : ' '}] Chi phí được hoàn trả theo chứng từ và hạn mức tại Phụ lục 01</p>
        <p>4.2. Trừ khi ô “giá trị net” dưới đây được chọn và có bảng tính quy đổi kèm theo, số tiền tại khoản 4.1 là giá trị gross; thuế thu nhập cá nhân bị khấu trừ được trừ trực tiếp khỏi số tiền Bên B nhận.</p>
        <p>[{data.isGrossDefault !== false ? 'x' : ' '}] Giá trị gross (mặc định)</p>
        <p>4.3. Bên A kê khai, nộp số thuế đã khấu trừ và cấp chứng từ khấu trừ theo yêu cầu hợp lệ. Nếu truy thu, tiền chậm nộp hoặc tiền phạt phát sinh do Bên B cung cấp thông tin/cam kết sai, Bên B hoàn trả phần thiệt hại tương ứng có chứng từ; nếu phát sinh do lỗi kê khai, khấu trừ hoặc nộp thuế của Bên A, Bên A chịu trách nhiệm.</p>
        <p>4.4. Thanh toán theo kết quả bàn giao:</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[14%]">Đợt</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[30%]">Điều kiện thanh toán</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[14%] text-right">Số tiền Gross</th>
              {liq.tncnRate > 0 && (
                <>
                  <th className="border border-slate-900 px-2 py-1.5 w-[14%] text-right">
                    Khấu trừ TNCN ({liq.tncnRate}%)
                  </th>
                  <th className="border border-slate-900 px-2 py-1.5 w-[15%] text-right">
                    Bên A thực chuyển (Net)
                  </th>
                </>
              )}
              <th className="border border-slate-900 px-2 py-1.5 w-[13%]">Hạn thanh toán</th>
            </tr>
          </thead>
          <tbody>
            {liveProgress.installments.map((inst) => {
              const instGross = inst.displayAmount;
              const instTncn =
                liq.tncnRate > 0 ? Math.round((instGross * liq.tncnRate) / 100) : 0;
              const instNet = Math.max(0, instGross - instTncn);
              return (
                <tr key={inst.id}>
                  <td className="border border-slate-900 px-2 py-1.5 font-semibold">{inst.label}</td>
                  <td className="border border-slate-900 px-2 py-1.5">{inst.dueCondition}</td>
                  <td className={`border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold ${slotClass()}`}>
                    {instGross.toLocaleString('vi-VN')} VNĐ
                  </td>
                  {liq.tncnRate > 0 && (
                    <>
                      <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                        -{instTncn.toLocaleString('vi-VN')} VNĐ
                      </td>
                      <td className={`border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-bold ${slotClass()}`}>
                        {instNet.toLocaleString('vi-VN')} VNĐ
                      </td>
                    </>
                  )}
                  <td className="border border-slate-900 px-2 py-1.5 text-center">
                    Trong {String(inst.paymentDays ?? 7).padStart(2, '0')} ngày làm việc
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p>4.5. Các đợt thanh toán phải gắn với đầu ra, khối lượng hoặc mốc nghiệm thu và có chứng từ.</p>
        <p>4.6. Hình thức thanh toán: chuyển khoản vào tài khoản đứng tên Bên B nêu tại phần thông tin các bên.</p>

      </WordA4Sheet>

      {/* TRANG 3: ĐIỀU 5 – ĐIỀU 8 */}
      <WordA4Sheet
        pageNumber={3}
        subtitle="Các điều khoản (Điều 5 – Điều 8)"
        className="space-y-2.5 text-justify"
      >
        <p className="font-bold">ĐIỀU 5. BÀN GIAO, KIỂM TRA VÀ NGHIỆM THU</p>
        <p>5.1. Khi hoàn thành từng mốc hoặc toàn bộ công việc, Bên B gửi kết quả kèm danh mục bàn giao và đề nghị nghiệm thu. Ngày gửi phải có bằng chứng có thể truy xuất.</p>
        <p>5.2. Trong 07 ngày làm việc kể từ khi nhận đủ hồ sơ, Bên A phải: (i) ký nghiệm thu; hoặc (ii) nghiệm thu có điều kiện và nêu lỗi cần sửa; hoặc (iii) từ chối nghiệm thu bằng văn bản, chỉ rõ tiêu chí chưa đạt và căn cứ kiểm tra. Đối với sản phẩm chuyên môn phức tạp được xác định tại Phụ lục 01, thời hạn kiểm tra là 10 ngày làm việc.</p>
        <p>5.3. Bên B sửa lỗi thuộc trách nhiệm của mình trong thời hạn [05] ngày làm việc kể từ khi nhận thông báo. Việc sửa lỗi không làm tăng thù lao, trừ khi yêu cầu của Bên A vượt phạm vi đã thống nhất.</p>
        <p>5.4. Nếu hết thời hạn tại khoản 5.2 mà Bên A không phản hồi, Bên B gửi thông báo nhắc nghiệm thu. Sau 03 ngày làm việc kể từ thông báo nhắc mà Bên A vẫn không có ý kiến có căn cứ, kết quả được coi là chấp nhận để xác định nghĩa vụ thanh toán, trừ lỗi ẩn chỉ có thể phát hiện sau khi sử dụng.</p>
        <p>5.5. Biên bản nghiệm thu theo mẫu kèm Hợp đồng là căn cứ xác định khối lượng, giá trị được chấp nhận, phần phải sửa và nghĩa vụ thanh toán; không làm mất quyền yêu cầu đối với lỗi ẩn, vi phạm bảo mật hoặc quyền sở hữu trí tuệ.</p>

        <p className="font-bold">ĐIỀU 6. QUYỀN VÀ NGHĨA VỤ CỦA BÊN A</p>
        <p>6.1. Cung cấp đúng hạn thông tin, dữ liệu, tài liệu, quyền truy cập và đầu mối phối hợp đã cam kết; chịu trách nhiệm về tính hợp pháp của dữ liệu do mình cung cấp.</p>
        <p>6.2. Giải thích yêu cầu đầu ra; kiểm tra tiến độ theo mốc; yêu cầu sửa kết quả không đạt tiêu chí, nhưng không can thiệp vào phương pháp chuyên môn độc lập của Bên B.</p>
        <p>6.3. Nghiệm thu và thanh toán đúng hạn phần công việc đạt yêu cầu; thực hiện khấu trừ, kê khai và cung cấp chứng từ thuế theo Điều 4.</p>
        <p>6.4. Từ chối nghiệm thu phần công việc không đúng phạm vi, không đạt chất lượng hoặc vi phạm pháp luật; yêu cầu Bên B hoàn trả tài liệu, tài sản và dữ liệu.</p>
        <p>6.5. Không sử dụng kết quả ngoài phạm vi quyền được chuyển giao; không yêu cầu Bên B thực hiện hành vi trái pháp luật hoặc trái chuẩn mực nghề nghiệp áp dụng cho công việc.</p>

        <p className="font-bold">ĐIỀU 7. QUYỀN VÀ NGHĨA VỤ CỦA BÊN B</p>
        <p>7.1. Tự mình tổ chức thực hiện, bàn giao đúng hạn và chịu trách nhiệm về chất lượng, tính trung thực, tính hợp pháp của kết quả; bảo đảm có năng lực, chứng chỉ hoặc giấy phép hành nghề nếu pháp luật chuyên ngành yêu cầu.</p>
        <p>7.2. Yêu cầu Bên A cung cấp thông tin, phối hợp và thanh toán; tạm dừng phần việc bị cản trở nếu đã thông báo mà Bên A không khắc phục trong thời hạn hợp lý.</p>
        <p>7.3. Tự chịu chi phí, công cụ và nghĩa vụ của bên cung cấp dịch vụ độc lập, trừ nội dung được Bên A chấp thuận hoàn trả; bảo quản và hoàn trả tài sản Bên A giao.</p>
        <p>7.4. Không nhân danh Bên A giao dịch, cam kết hoặc phát sinh nghĩa vụ với bên thứ ba nếu không có ủy quyền riêng bằng văn bản.</p>
        <p>7.5. Cung cấp bản sao giấy tờ nhận diện, thông tin mã số thuế, thông tin tài khoản; ký biên bản nghiệm thu, thanh lý và chứng từ thanh toán; cung cấp Mẫu 08/CK-TNCN nếu đề nghị tạm thời chưa khấu trừ; thông báo kịp thời việc đăng ký hoặc thay đổi tư cách hộ kinh doanh, cá nhân kinh doanh và cung cấp hồ sơ thuế, hóa đơn tương ứng.</p>

        <p className="font-bold">ĐIỀU 8. BẢO MẬT, DỮ LIỆU VÀ QUYỀN SỞ HỮU TRÍ TUỆ</p>
        <p>8.1. Thông tin mật gồm dữ liệu kinh doanh, tài chính, khách hàng, nhân sự, bí quyết, tài liệu nội bộ, dữ liệu cá nhân và thông tin được đánh dấu hoặc có thể hợp lý nhận biết là mật. Bên nhận thông tin chỉ sử dụng để thực hiện Hợp đồng và áp dụng biện pháp bảo vệ phù hợp.</p>
        <p>8.2. Nghĩa vụ bảo mật không áp dụng với thông tin đã công khai hợp pháp, đã có trước khi nhận, được bên có quyền đồng ý công bố, hoặc phải cung cấp theo yêu cầu hợp pháp của cơ quan có thẩm quyền; bên cung cấp phải được thông báo trước nếu pháp luật cho phép.</p>
        <p>8.3. Trong 05 ngày làm việc sau khi hoàn thành/chấm dứt Hợp đồng, Bên B hoàn trả hoặc xóa dữ liệu của Bên A theo yêu cầu, trừ bản lưu bắt buộc theo pháp luật hoặc chuẩn mực nghề nghiệp. Nghĩa vụ bảo mật duy trì 03 năm; đối với bí mật kinh doanh và dữ liệu cá nhân, duy trì cho đến khi thông tin hết tính bảo mật theo pháp luật.</p>
        <p>8.4. Sau khi Bên A thanh toán đầy đủ, quyền tài sản đối với sản phẩm được tạo riêng theo Hợp đồng được chuyển cho Bên A trong phạm vi pháp luật cho phép. Công cụ, phương pháp, mẫu nền, tri thức và tài sản có trước của Bên B vẫn thuộc Bên B; Bên A được quyền sử dụng không độc quyền phần cần thiết được tích hợp trong kết quả để khai thác đúng mục đích Hợp đồng.</p>
        <p>8.5. Quyền nhân thân của tác giả, nếu phát sinh, được tôn trọng theo pháp luật sở hữu trí tuệ. Việc Bên B nêu tên dự án, trích dẫn hoặc sử dụng sản phẩm trong hồ sơ năng lực (Portfolio) phải tuân thủ lựa chọn dưới đây. Nếu không đánh dấu lựa chọn thì mặc định áp dụng Phương án A.</p>
        <div className={`pl-2 space-y-1 ${slotClass('portfolioClauseOption')}`}>
          <label className="block">
            {editMode && (
              <input
                type="radio"
                name="portfolioOpt"
                checked={(data.portfolioClauseOption ?? 'A') === 'A'}
                onChange={() => onChangeData({ ...data, portfolioClauseOption: 'A' })}
                className="no-print mr-1.5"
              />
            )}
            [{(data.portfolioClauseOption ?? 'A') === 'A' ? 'x' : ' '}] Phương án A - Bảo mật: Bên B không sử dụng sản phẩm dưới bất kỳ hình thức nào, kể cả đưa vào Portfolio, nếu chưa có văn bản đồng ý của Bên A.
          </label>
          <label className="block">
            {editMode && (
              <input
                type="radio"
                name="portfolioOpt"
                checked={data.portfolioClauseOption === 'B'}
                onChange={() => onChangeData({ ...data, portfolioClauseOption: 'B' })}
                className="no-print mr-1.5"
              />
            )}
            [{data.portfolioClauseOption === 'B' ? 'x' : ' '}] Phương án B - Cho phép có điều kiện: Sau khi Bên A đã công khai sản phẩm, Bên B được nêu tên dự án hoặc trích dẫn phần giới hạn để chứng minh kinh nghiệm; không được tiết lộ thông tin mật, dữ liệu cá nhân, mã nguồn, tài liệu nội bộ hoặc bí mật kinh doanh của Bên A.
          </label>
        </div>
        <p>8.6. Bên B cam kết kết quả không xâm phạm quyền của bên thứ ba. Nếu sử dụng tài liệu/phần mềm/dữ liệu của bên thứ ba, Bên B phải thông báo điều kiện cấp phép trước khi bàn giao.</p>

      </WordA4Sheet>

      {/* TRANG 4: ĐIỀU 9 – ĐIỀU 13 & TRANG KÝ KẾT */}
      <WordA4Sheet
        pageNumber={4}
        subtitle="Điều 9 – Điều 13 & Trang ký kết"
        hardPageBreakAfter={true}
        className="space-y-2.5 text-justify"
      >
        <p className="font-bold">ĐIỀU 9. VI PHẠM, PHẠT VI PHẠM VÀ BỒI THƯỜNG</p>
        <p>9.1. Trước khi áp dụng chế tài, bên bị vi phạm gửi thông báo nêu hành vi, chứng cứ, thời hạn khắc phục và chế tài dự kiến; trừ vi phạm không thể khắc phục hoặc cần ngăn chặn ngay. Bên bị vi phạm phải áp dụng biện pháp hợp lý để hạn chế thiệt hại.</p>
        <p>9.2. Chậm tiến độ do lỗi của Bên B: phạt 0,05%/ngày trên giá trị phần công việc bị chậm, tối đa 8% giá trị phần nghĩa vụ bị vi phạm. Không phạt thời gian chậm do Bên A, sự kiện bất khả kháng hoặc thay đổi phạm vi đã được chấp thuận.</p>
        <p>9.3. Không đạt chất lượng: Bên B phải sửa miễn phí trong thời hạn tại Điều 5. Nếu không sửa, sửa không đạt sau 02 lần hoặc từ chối sửa mà không có lý do hợp lý, Bên A được thuê bên khác khắc phục và phạt 5% giá trị phần công việc không đạt; tổng mức phạt đối với phần nghĩa vụ đó không quá 8%.</p>
        <p>9.4. Vi phạm bảo mật, dữ liệu, quyền sở hữu trí tuệ hoặc tự ý chuyển giao công việc: phạt 8% giá trị phần nghĩa vụ bị vi phạm; nếu không thể tách giá trị, lấy tổng giá trị Hợp đồng làm căn cứ.</p>
        <p>9.5. Bên A chậm thanh toán khoản không có tranh chấp phải trả lãi 0,03%/ngày trên số tiền và thời gian chậm trả, nhưng không vượt giới hạn lãi suất theo pháp luật. Bên A vẫn phải thanh toán đúng hạn phần giá trị không có tranh chấp.</p>
        <p>9.6. Tổng tiền phạt vi phạm của mỗi bên không vượt 8% tổng giá trị Hợp đồng, trừ khi pháp luật bắt buộc hoặc cho phép cách xác định khác. Phạt vi phạm không loại trừ quyền yêu cầu bồi thường phần thiệt hại thực tế, trực tiếp, hợp lý, có chứng cứ và chưa được bù đắp bằng khoản phạt.</p>

        <p className="font-bold">ĐIỀU 10. TẠM NGỪNG VÀ CHẤM DỨT HỢP ĐỒNG</p>
        <p>10.1. Một bên được tạm ngừng phần nghĩa vụ liên quan nếu bên kia vi phạm và không khắc phục trong 05 ngày làm việc từ thông báo; thời gian tạm ngừng hợp lý không bị tính là chậm tiến độ của bên tạm ngừng.</p>
        <p>10.2. Bên A được chấm dứt nếu Bên B chậm quá 10 ngày, vi phạm chất lượng nghiêm trọng, vi phạm bảo mật/quyền sở hữu trí tuệ, mất điều kiện hành nghề hoặc không khắc phục vi phạm trong thời hạn thông báo.</p>
        <p>10.3. Bên B được chấm dứt nếu Bên A chậm thanh toán quá 15 ngày kể từ thông báo, không cung cấp đầu vào làm công việc không thể tiếp tục, hoặc yêu cầu thực hiện hành vi trái pháp luật.</p>
        <p>10.4. Bên A có quyền chấm dứt vì nhu cầu sử dụng dịch vụ không còn, với thông báo trước 07 ngày làm việc; Bên A thanh toán phần công việc đã hoàn thành, chi phí hợp lý không thể thu hồi và bồi thường thiệt hại thực tế do chấm dứt không xuất phát từ lỗi của Bên B.</p>
        <p>10.5. Khi chấm dứt, Bên B bàn giao phần kết quả đã thực hiện, hoàn trả tài sản/dữ liệu; Bên A thanh toán giá trị được nghiệm thu sau khi bù trừ hợp pháp. Các điều khoản về thuế, bảo mật, sở hữu trí tuệ, trách nhiệm và giải quyết tranh chấp tiếp tục có hiệu lực.</p>

        <p className="font-bold">ĐIỀU 11. SỰ KIỆN BẤT KHẢ KHÁNG</p>
        <p>11.1. Sự kiện bất khả kháng là sự kiện khách quan, không thể lường trước và không thể khắc phục dù đã áp dụng mọi biện pháp cần thiết trong khả năng hợp lý theo Bộ luật Dân sự.</p>
        <p>11.2. Bên bị ảnh hưởng phải thông báo trong 03 ngày làm việc kể từ khi có thể thông báo, cung cấp bằng chứng và phương án giảm thiểu. Nghĩa vụ bị ảnh hưởng được gia hạn tương ứng; nghĩa vụ thanh toán cho phần đã nghiệm thu không được miễn.</p>
        <p>11.3. Nếu sự kiện kéo dài quá 30 ngày liên tục và làm mục đích Hợp đồng không thể đạt được, mỗi bên có quyền chấm dứt bằng thông báo; các bên quyết toán phần công việc đã thực hiện mà không phạt do việc chấm dứt này.</p>

        <p className="font-bold">ĐIỀU 12. HỒ SƠ CHỨNG TỪ VÀ THANH LÝ</p>
        <p>12.1. Bộ hồ sơ tối thiểu gồm: Hợp đồng và phụ lục; giấy tờ nhận diện và thông tin mã số thuế của Bên B; tài liệu giao việc/đầu vào; sản phẩm bàn giao; Biên bản nghiệm thu; đề nghị thanh toán; chứng từ chuyển khoản/chi trả; chứng từ khấu trừ và nộp thuế hoặc Mẫu 08/CK-TNCN hợp lệ; hóa đơn điện tử/chứng từ hợp pháp nếu Bên B thuộc diện hộ kinh doanh, cá nhân kinh doanh; Biên bản thanh lý; cùng tài liệu chuyên ngành khác nếu có.</p>
        <p>12.2. Hồ sơ nêu trên là căn cứ chứng minh giao dịch thực tế và phục vụ hạch toán, kê khai thuế. Việc khoản chi được tính vào chi phí được trừ còn phụ thuộc mối liên hệ với hoạt động kinh doanh, tính trung thực của giao dịch, điều kiện thanh toán không dùng tiền mặt và quy định có hiệu lực tại kỳ tính thuế.</p>
        <p>12.3. Trong 05 ngày làm việc kể từ khi hoàn tất thanh toán và nghĩa vụ bàn giao, hai bên ký Biên bản thanh lý theo mẫu kèm theo. Việc thanh lý không miễn trách nhiệm đối với nghĩa vụ thuế, lỗi ẩn, bảo mật, dữ liệu, sở hữu trí tuệ và bồi thường phát sinh từ hành vi xảy ra trong thời hạn Hợp đồng.</p>

        <p className="font-bold">ĐIỀU 13. THÔNG BÁO, GIẢI QUYẾT TRANH CHẤP VÀ HIỆU LỰC</p>
        <p>13.1. Thông báo phải được gửi trực tiếp có ký nhận, qua dịch vụ bưu chính có xác nhận hoặc email của người có thẩm quyền nêu tại phần thông tin các bên. Thay đổi đầu mối phải được thông báo trước; bên không thông báo chịu rủi ro từ thông tin cũ.</p>
        <p>13.2. Tranh chấp được ưu tiên giải quyết bằng thương lượng trong 15 ngày kể từ khi một bên nhận thông báo tranh chấp. Nếu không giải quyết được, mỗi bên có quyền khởi kiện tại Tòa án có thẩm quyền theo pháp luật tố tụng dân sự.</p>
        <p>13.3. Hợp đồng, Phụ lục 01, Biên bản nghiệm thu và các sửa đổi có chữ ký/xác nhận hợp lệ tạo thành toàn bộ thỏa thuận. Nếu có mâu thuẫn: phụ lục sửa đổi ký sau được ưu tiên; tiếp đến Hợp đồng; sau đó là Phụ lục 01.</p>
        <p>13.4. Nếu một điều khoản vô hiệu hoặc không thể thực hiện, các điều khoản còn lại vẫn có hiệu lực; hai bên thay thế điều khoản đó bằng thỏa thuận hợp pháp gần nhất với mục đích ban đầu.</p>
        <p className="nikkoh-keep-with-next">
          13.5. Hợp đồng có hiệu lực từ ngày{' '}
          <strong className={slotClass()}>
            {dateParts.dd}/{dateParts.mm}/{dateParts.yyyy}
          </strong>{' '}
          đến khi các bên hoàn tất nghĩa vụ, trừ các điều khoản tiếp tục có hiệu lực theo bản chất. Hợp đồng được lập thành 02 (hai) bản có giá trị như nhau; Bên A giữ 01 (một) bản, Bên B giữ 01 (một) bản.
        </p>

        {/* TRANG KÝ KẾT */}
        <div className="nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break text-center pt-4 space-y-2">
          <p className="font-bold uppercase text-sm">TRANG KÝ KẾT</p>
          <p className="font-semibold">
            Các bên đã đọc, hiểu rõ quyền, nghĩa vụ, hậu quả pháp lý và ký xác nhận dưới đây.
          </p>
          <div className="grid grid-cols-2 gap-6 pt-3">
            <div>
              <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
              <p className="italic text-[11px]">(Ký, ghi rõ họ tên, đóng dấu)</p>
              <div className="h-16" />
              <p className="font-bold">NGUYỄN DUY HƯNG</p>
            </div>
            <div>
              <p className="font-bold uppercase">BÊN B</p>
              <p className="italic text-[11px]">(Ký, ghi rõ họ tên)</p>
              <div className="h-16" />
              <p className="font-bold uppercase">{po.partnerName}</p>
            </div>
          </div>
        </div>
      </WordA4Sheet>

      {/* TRANG 5: PHỤ LỤC 01 (TÁCH RIÊNG TỜ A4 ĐỘC LẬP SAU TRANG KÝ KẾT) */}
      <WordA4Sheet
        pageNumber={5}
        subtitle="Phụ lục 01 — Mô tả công việc & Nghiệm thu"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        dataTestId="hdgktg-page-8-appendix"
        className="space-y-3"
      >
        <div className="text-center">
          <p className="font-bold uppercase">PHỤ LỤC 01</p>
          <h2 className="text-base font-extrabold uppercase">
            MÔ TẢ CÔNG VIỆC VÀ TIÊU CHÍ NGHIỆM THU
          </h2>
          <p className="italic text-[11.5px]">
            Kèm theo Hợp đồng số <strong className="not-italic">{displayNo}</strong> ngày{' '}
            {dateParts.dd}/{dateParts.mm}/{dateParts.yyyy}
          </p>
        </div>

        <div className="flex items-center justify-between">
          <p className="italic text-[11px]">
            Phụ lục này phải được điền đủ trước khi ký và phải phản ánh đúng cách thức thực hiện thực tế.
          </p>
          {editMode && (
            <button
              type="button"
              onClick={addBoqItem}
              className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-sans text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm dòng</span>
            </button>
          )}
        </div>

        <table className={`w-full border-collapse border border-slate-900 text-[11px] ${slotClass('boqItems')}`}>
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-1.5 py-1">STT</th>
              <th className="border border-slate-900 px-1.5 py-1">Hạng mục</th>
              <th className="border border-slate-900 px-1.5 py-1">Khối lượng</th>
              <th className="border border-slate-900 px-1.5 py-1">Đơn vị</th>
              <th className="border border-slate-900 px-1.5 py-1">Đơn giá</th>
              <th className="border border-slate-900 px-1.5 py-1">Thành tiền</th>
              <th className="border border-slate-900 px-1.5 py-1">Tiêu chí nghiệm thu</th>
              <th className="border border-slate-900 px-1.5 py-1">Hạn bàn giao</th>
              {editMode && <th className="no-print border border-slate-900 px-1 py-1" />}
            </tr>
          </thead>
          <tbody>
            {boqItems.map((item, idx) => (
              <tr key={item.id}>
                <td className="border border-slate-900 px-1.5 py-1 text-center">{idx + 1}</td>
                <td className="border border-slate-900 px-1.5 py-1">
                  {editMode ? (
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => updateBoqItem(item.id, { name: e.target.value })}
                      className="no-print w-full border border-slate-300 rounded px-1 py-0.5 bg-white font-sans"
                    />
                  ) : (
                    item.name
                  )}
                </td>
                <td className="border border-slate-900 px-1.5 py-1 text-right font-mono-tabular">
                  {editMode ? (
                    <input
                      type="number"
                      step="any"
                      value={item.quantity}
                      onChange={(e) =>
                        updateBoqItem(item.id, { quantity: Number(e.target.value) || 0 })
                      }
                      className="no-print w-16 border border-slate-300 rounded px-1 py-0.5 text-right bg-white"
                    />
                  ) : (
                    item.quantity
                  )}
                </td>
                <td className="border border-slate-900 px-1.5 py-1 text-center">{item.unit}</td>
                <td className="border border-slate-900 px-1.5 py-1 text-right font-mono-tabular">
                  {editMode ? (
                    <input
                      type="number"
                      step={1}
                      value={item.unitPrice}
                      onChange={(e) =>
                        updateBoqItem(item.id, {
                          unitPrice: Math.round(Number(e.target.value) || 0),
                        })
                      }
                      className="no-print w-24 border border-slate-300 rounded px-1 py-0.5 text-right bg-white"
                    />
                  ) : (
                    item.unitPrice.toLocaleString('vi-VN')
                  )}
                </td>
                <td className="border border-slate-900 px-1.5 py-1 text-right font-mono-tabular font-bold">
                  {item.amount.toLocaleString('vi-VN')}
                </td>
                <td className="border border-slate-900 px-1.5 py-1">
                  {editMode ? (
                    <input
                      type="text"
                      value={item.acceptanceCriteria ?? ''}
                      onChange={(e) =>
                        updateBoqItem(item.id, { acceptanceCriteria: e.target.value })
                      }
                      placeholder="Đúng kỹ thuật, mỹ thuật"
                      className="no-print w-full border border-slate-300 rounded px-1 py-0.5 bg-white font-sans text-[11px]"
                    />
                  ) : (
                    item.acceptanceCriteria || 'Đúng kỹ thuật, mỹ thuật'
                  )}
                </td>
                <td className="border border-slate-900 px-1.5 py-1 text-center font-mono-tabular">
                  {formatDateVN(item.deadline || po.endDate)}
                </td>
                {editMode && (
                  <td className="no-print border border-slate-900 px-1 text-center">
                    <button
                      type="button"
                      onClick={() => removeBoqItem(item.id)}
                      className="text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>

        <p><strong>Thời hạn Bên A kiểm tra nghiệm thu:</strong> 01 ngày làm việc.</p>
        <p>
          <strong>Tài liệu/đầu vào Bên A phải cung cấp:</strong>{' '}
          {data.appendixInputDocs || 'Bản vẽ kỹ thuật, mặt bằng thi công và chỉ dẫn kỹ thuật của Bên A'}
        </p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[32%]">Chi phí được hoàn trả</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.appendixReimbursableExpense || 'Không'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tài sản/công cụ Bên A giao</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.appendixAssetsProvided || 'Không'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Thời hạn hoàn trả</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.appendixReturnDeadline || 'Không'}</td>
            </tr>
          </tbody>
        </table>

        {/* Khung ký xác nhận 2 bên cuối Phụ lục 01 */}
        <div
          data-testid="hdgktg-appendix-signatures"
          className="grid grid-cols-2 gap-6 pt-8 text-center nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break"
        >
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên và đóng dấu)</p>
            <div className="h-20" />
            <p className="font-bold uppercase">NGUYỄN DUY HƯNG</p>
          </div>
          <div>
            <p className="font-bold uppercase">BÊN B</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên)</p>
            <div className="h-20" />
            <p className="font-bold uppercase">{po.partnerName}</p>
          </div>
        </div>
      </WordA4Sheet>

      {/* TRANG 6: BIÊN BẢN NGHIỆM THU CÔNG VIỆC */}
      <WordA4Sheet
        pageNumber={6}
        subtitle="Biên bản Nghiệm thu công việc"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        dataTestId="hdgktg-page-9-acceptance"
        className="space-y-3"
      >
        <div className="text-center">
          <h2 className="text-base font-extrabold uppercase">BIÊN BẢN NGHIỆM THU CÔNG VIỆC</h2>
          <p className="italic text-[11.5px]">
            Số: {data.acceptanceNo || `01/BBNT/NIKKOH-${po.partnerCode}`} - Hợp đồng số: {displayNo}
          </p>
        </div>

        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[32%]">Bên A/Đại diện</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <strong>{data.acceptancePartyARep || 'NGUYỄN DUY HƯNG'}</strong> &nbsp;&nbsp; Chức vụ: {data.acceptancePartyARepTitle || 'Giám đốc'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Bên B</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-semibold">{po.partnerName}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Thời gian nghiệm thu</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">
                {formatDateVN(data.acceptanceDate || po.endDate)}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tài liệu bàn giao</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                {data.acceptanceDeliveredDocs || 'Kết quả công việc hoàn thành theo Phụ lục 01'}
              </td>
            </tr>
          </tbody>
        </table>

        <p className="font-bold">1. Kết quả kiểm tra</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1">STT</th>
              <th className="border border-slate-900 px-2 py-1">Hạng mục</th>
              <th className="border border-slate-900 px-2 py-1">Khối lượng</th>
              <th className="border border-slate-900 px-2 py-1">Đơn vị</th>
              <th className="border border-slate-900 px-2 py-1">Kết quả/ghi chú</th>
              <th className="border border-slate-900 px-2 py-1">Kết luận</th>
            </tr>
          </thead>
          <tbody>
            {boqItems.map((item, idx) => (
              <tr key={item.id}>
                <td className="border border-slate-900 px-2 py-1 text-center">{idx + 1}</td>
                <td className="border border-slate-900 px-2 py-1">{item.name}</td>
                <td className="border border-slate-900 px-2 py-1 text-right font-mono-tabular">{item.quantity}</td>
                <td className="border border-slate-900 px-2 py-1 text-center">{item.unit}</td>
                <td className="border border-slate-900 px-2 py-1">{item.inspectionResult || 'Hoàn thành đúng yêu cầu'}</td>
                <td className="border border-slate-900 px-2 py-1 text-center font-bold">
                  {item.conclusion || 'ĐẠT'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="font-bold">2. Kết luận nghiệm thu</p>
        <p>
          [{(data.acceptanceConclusionType ?? 'FULL') === 'FULL' ? 'x' : ' '}] Nghiệm thu toàn bộ &nbsp;&nbsp;
          [{data.acceptanceConclusionType === 'CONDITIONAL' ? 'x' : ' '}] Nghiệm thu có điều kiện &nbsp;&nbsp;
          [{data.acceptanceConclusionType === 'NOT_ACCEPTED' ? 'x' : ' '}] Chưa nghiệm thu
        </p>

        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[38%]">Giá trị Hợp đồng gốc đã ký (gross)</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular font-semibold">
                {liq.contractGross.toLocaleString('vi-VN')} VNĐ
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Giá trị Phụ lục / Phát sinh (+/-)</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular font-semibold">
                {liq.variationGross > 0
                  ? `+${liq.variationGross.toLocaleString('vi-VN')} VNĐ`
                  : liq.variationGross < 0
                  ? `-${Math.abs(liq.variationGross).toLocaleString('vi-VN')} VNĐ`
                  : '0 VNĐ'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tổng giá trị quyết toán / đề nghị nghiệm thu (gross)</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular font-semibold">
                {liq.acceptanceProposedGross.toLocaleString('vi-VN')} VNĐ
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Giá trị được chấp nhận (gross)</td>
              <td className={`border border-slate-900 px-2.5 py-1.5 font-mono-tabular font-bold ${slotClass('acceptanceApprovedGross')}`}>
                {editMode ? (
                  <input
                    type="number"
                    step={1}
                    value={data.acceptanceApprovedGross ?? liq.acceptanceApprovedGross}
                    onChange={(e) =>
                      onChangeData({
                        ...data,
                        acceptanceApprovedGross: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      })
                    }
                    className="no-print border border-slate-300 rounded px-2 py-0.5 bg-white font-mono-tabular"
                  />
                ) : (
                  `${liq.acceptanceApprovedGross.toLocaleString('vi-VN')} VNĐ`
                )}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Nội dung phải sửa/bổ sung</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.acceptanceFixRequired || 'Không'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Hạn sửa/bàn giao lại</td>
              <td className="border border-slate-900 px-2.5 py-1.5">{data.acceptanceFixDeadline || 'Không'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Kiến nghị thanh toán</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                {data.acceptancePaymentRecommendation || 'Thanh toán theo giá trị nghiệm thu tại Điều 4'}
              </td>
            </tr>
          </tbody>
        </table>

        <div className="nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break grid grid-cols-2 gap-6 text-center pt-5">
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên)</p>
            <div className="h-16" />
            <p className="font-bold">{data.acceptancePartyARep || 'NGUYỄN DUY HƯNG'}</p>
          </div>
          <div>
            <p className="font-bold uppercase">BÊN B</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên)</p>
            <div className="h-16" />
            <p className="font-bold uppercase">{po.partnerName}</p>
          </div>
        </div>
      </WordA4Sheet>

      {/* TRANG 7: BIÊN BẢN THANH LÝ HỢP ĐỒNG */}
      <WordA4Sheet
        pageNumber={7}
        subtitle="Biên bản Thanh lý Hợp đồng"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        dataTestId="hdgktg-page-10-liquidation"
        className="space-y-3"
      >
        <div className="text-center">
          <h2 className="text-base font-extrabold uppercase">BIÊN BẢN THANH LÝ HỢP ĐỒNG</h2>
          <p className="italic text-[11.5px]">
            Số: {data.liquidationNo || `01/BBTL/NIKKOH-${po.partnerCode}`} - Hợp đồng số: {displayNo}
          </p>
        </div>

        <p className="font-bold">1. Đối chiếu giá trị và thanh toán</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[7%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[38%]">Nội dung</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[30%] text-right">Số tiền (VNĐ)</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[25%]">Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">1</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Hợp đồng gốc (gross)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liq.contractGross.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">Theo HĐ/PO gốc</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">2</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Phụ lục / Phát sinh (+/-)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liq.variationGross > 0
                  ? `+${liq.variationGross.toLocaleString('vi-VN')} VNĐ`
                  : liq.variationGross < 0
                  ? `-${Math.abs(liq.variationGross).toLocaleString('vi-VN')} VNĐ`
                  : '0 VNĐ'}
              </td>
              <td className="border border-slate-900 px-2 py-1.5">
                {liq.variationGross === 0 ? 'Không phát sinh' : 'Điều chỉnh/VO'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">3</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Tổng giá trị Quyết toán cuối cùng (gross)</td>
              <td className={`border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold ${slotClass('acceptanceApprovedGross')}`}>
                {liq.acceptanceApprovedGross.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">= (1) + (2)</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">4</td>
              <td className="border border-slate-900 px-2 py-1.5">Giảm trừ/phạt/bồi thường</td>
              <td className={`border border-slate-900 px-2 py-1.5 text-right font-mono-tabular ${slotClass('liquidationDeductionAmount')}`}>
                {editMode ? (
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={data.liquidationDeductionAmount ?? 0}
                    onChange={(e) =>
                      onChangeData({
                        ...data,
                        liquidationDeductionAmount: Math.max(
                          0,
                          Math.round(Number(e.target.value) || 0)
                        ),
                      })
                    }
                    className="no-print w-28 border border-slate-300 rounded px-1.5 py-0.5 text-right bg-white"
                  />
                ) : liq.deductionAmount > 0 ? (
                  `${liq.deductionAmount.toLocaleString('vi-VN')} VNĐ`
                ) : (
                  'Không'
                )}
              </td>
              <td className="border border-slate-900 px-2 py-1.5">{data.liquidationDeductionNote || ''}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">5</td>
              <td className="border border-slate-900 px-2 py-1.5">Thuế TNCN đã khấu trừ</td>
              <td className={`border border-slate-900 px-2 py-1.5 text-right font-mono-tabular ${slotClass('liquidationTncnRate')}`}>
                {liq.tncnWithheld.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5 font-mono-tabular">
                {editMode ? (
                  <div className="no-print flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={data.liquidationTncnRate ?? liq.tncnRate}
                      onChange={(e) =>
                        onChangeData({
                          ...data,
                          liquidationTncnRate: Number(e.target.value) || 0,
                        })
                      }
                      className="w-14 border border-slate-300 rounded px-1 py-0.5 bg-white"
                    />
                    <span>%</span>
                  </div>
                ) : (
                  `${liq.tncnRate}%`
                )}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">6</td>
              <td className="border border-slate-900 px-2 py-1.5">Số tiền thực trả (net)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-bold">
                {liq.netPayable.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">7</td>
              <td className="border border-slate-900 px-2 py-1.5">Số tiền đã thanh toán</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liq.alreadyPaid.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
            <tr className="bg-slate-50 font-bold">
              <td className="border border-slate-900 px-2 py-1.5 text-center">8</td>
              <td className="border border-slate-900 px-2 py-1.5">Số tiền còn lại phải thanh toán/hoàn trả</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                {liq.remainingPayable.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5 font-mono-tabular">
                {formatDateVN(data.liquidationPaymentDeadline || po.endDate)}
              </td>
            </tr>
          </tbody>
        </table>

        <p className="font-bold">2. Xác nhận của các bên</p>
        <p>
          2.1. Bên B đã bàn giao kết quả, hoàn trả tài sản/dữ liệu theo Biên bản nghiệm thu, trừ các nội dung còn tồn tại sau: “{data.liquidationOutstandingIssues || 'KHÔNG CÓ'}”
        </p>
        <p>
          2.2. Bên A sẽ thanh toán số tiền còn lại là{' '}
          <strong className="font-mono-tabular">
            {liq.remainingPayable.toLocaleString('vi-VN')} VND
          </strong>{' '}
          (<em>Bằng chữ: {numberToVietnameseWords(liq.remainingPayable)}</em>) chậm nhất ngày {formatDateVN(data.liquidationPaymentDeadline || po.endDate)} sau khi thực hiện khấu trừ thuế theo quy định.
        </p>
        <p className="nikkoh-keep-with-next">
          2.3. Sau khi hoàn tất khoản 2.2, các bên xác nhận đã quyết toán nghĩa vụ thông thường. Nghĩa vụ thuế, bảo mật, dữ liệu, sở hữu trí tuệ, lỗi ẩn và trách nhiệm do vi phạm xảy ra trước thanh lý vẫn tiếp tục theo Hợp đồng và pháp luật.
        </p>

        <div className="nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break grid grid-cols-2 gap-6 text-center pt-4">
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên, chức vụ, đóng dấu)</p>
            <div className="h-16" />
            <p className="font-bold">NGUYỄN DUY HƯNG</p>
          </div>
          <div>
            <p className="font-bold uppercase">BÊN B</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên)</p>
            <div className="h-16" />
            <p className="font-bold uppercase">{po.partnerName}</p>
          </div>
        </div>
      </WordA4Sheet>

      {/* TRANG 8: BẢN SAO CĂN CƯỚC CÔNG DÂN 2 MẶT */}
      <WordA4Sheet
        pageNumber={8}
        subtitle="Bản sao CCCD 2 mặt"
        hardPageBreakBefore={true}
        dataTestId="hdgktg-page-11-cccd"
        className="print-avoid-break space-y-4"
      >
        <div className="text-center space-y-1">
          <h2 className="text-base font-extrabold uppercase">
            BẢN SAO CĂN CƯỚC CÔNG DÂN 2 MẶT
          </h2>
          <p className="italic text-[11.5px]">
            Đính kèm Hợp đồng giao khoán số <strong className="not-italic">{displayNo}</strong>
          </p>
          <p className="text-[11.5px]">
            Họ và tên: <strong className="uppercase">{po.partnerName}</strong> · Ngày sinh:{' '}
            <strong className="font-mono-tabular">{resolvedPartyBDob || '—'}</strong> · Số CCCD:{' '}
            <strong className="font-mono-tabular">{po.partnerIdCard || '—'}</strong>
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 pt-2">
          <div className="border border-slate-400 rounded-lg p-3 text-center space-y-2">
            <p className="text-[11.5px] font-bold uppercase">MẶT TRƯỚC CCCD</p>
            {po.partnerIdCardFrontUrl ? (
              <img
                src={po.partnerIdCardFrontUrl}
                alt="CCCD Mặt trước Bên B"
                className="max-h-72 w-full object-contain mx-auto"
              />
            ) : (
              <div className="h-44 flex items-center justify-center border border-dashed border-slate-300 text-[11px] italic text-slate-500">
                Chưa đính kèm ảnh CCCD mặt trước
              </div>
            )}
          </div>
          <div className="border border-slate-400 rounded-lg p-3 text-center space-y-2">
            <p className="text-[11.5px] font-bold uppercase">MẶT SAU CCCD</p>
            {po.partnerIdCardBackUrl ? (
              <img
                src={po.partnerIdCardBackUrl}
                alt="CCCD Mặt sau Bên B"
                className="max-h-72 w-full object-contain mx-auto"
              />
            ) : (
              <div className="h-44 flex items-center justify-center border border-dashed border-slate-300 text-[11px] italic text-slate-500">
                Chưa đính kèm ảnh CCCD mặt sau
              </div>
            )}
          </div>
        </div>
      </WordA4Sheet>
    </div>
  );
};
