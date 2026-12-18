import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  ContractBoqItem,
  HdtcContractData,
  Project,
  PurchaseOrder,
} from '../../types/nikkoh';
import { formatDateVN } from '../../utils/formatters';
import {
  computePoFinancials,
  computePoLivePaymentProgress,
  getWarrantyModeLabel,
} from '../../utils/purchaseOrders';
import { numberToVietnameseWords } from '../../utils/vietnameseNumberWords';
import { NikkohLogo } from '../NikkohLogo';
import { WordA4Sheet } from './WordA4PageSheet';

interface HdtcContractTemplateProps {
  project: Project;
  po: PurchaseOrder;
  contractNumber: string;
  data: HdtcContractData;
  editMode: boolean;
  onChangeContractNumber: (val: string) => void;
  onChangeData: (next: HdtcContractData) => void;
}

function splitDateParts(iso: string): { dd: string; mm: string; yyyy: string } {
  const clean = (iso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [yyyy = '2026', mm = '01', dd = '01'] = clean.split('-');
  return { dd, mm, yyyy };
}

export const HdtcContractTemplate: React.FC<HdtcContractTemplateProps> = ({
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

  const firstInstallment = liveProgress.installments[0];
  const lastInstallments = liveProgress.installments.slice(1);
  const effectiveLocation = data.projectLocationOverride?.trim() || project.location;

  const updateBoqItem = (id: string, patch: Partial<ContractBoqItem>) => {
    const nextItems = data.boqItems.map((item) => {
      if (item.id !== id) return item;
      const merged = { ...item, ...patch };
      if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
        merged.amount = Math.round(
          (Number(merged.quantity) || 0) * (Number(merged.unitPrice) || 0)
        );
      }
      return merged;
    });
    onChangeData({ ...data, boqItems: nextItems });
  };

  const addBoqItem = () => {
    onChangeData({
      ...data,
      boqItems: [
        ...data.boqItems,
        {
          id: `boq-${Date.now()}`,
          name: '',
          quantity: 1,
          unit: 'Gói',
          unitPrice: 0,
          amount: 0,
        },
      ],
    });
  };

  const removeBoqItem = (id: string) => {
    onChangeData({
      ...data,
      boqItems: data.boqItems.filter((i) => i.id !== id),
    });
  };

  const boqTotal = data.boqItems.reduce((s, i) => s + (Number(i.amount) || 0), 0);

  return (
    <div
      data-testid="hdtc-contract-document"
      className="nikkoh-contract-doc text-slate-950"
    >
      {/* TRANG 1: TRANG BÌA */}
      <WordA4Sheet
        pageNumber={1}
        subtitle="Trang bìa Hợp đồng"
        hardPageBreakAfter={true}
        className="flex flex-col justify-center items-center text-center"
      >
        <div className="mb-10">
          <NikkohLogo variant="dark" size="lg" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-bold uppercase tracking-wide">HỢP ĐỒNG</h1>
          <p className={`text-sm font-bold ${slotClass('contractNumber')}`}>
            (
            {editMode ? (
              <input
                type="text"
                value={contractNumber}
                onChange={(e) => onChangeContractNumber(e.target.value)}
                className="no-print border border-slate-400 rounded px-2 py-0.5 text-center font-mono-tabular bg-white"
              />
            ) : (
              contractNumber || `......../${dateParts.yyyy}/HĐTC/NIKKOH – ${po.partnerCode}`
            )}
            )
          </p>
        </div>

        <div className="my-16 space-y-2">
          <p className="italic text-sm font-semibold">VỀ VIỆC</p>
          <p className="text-lg font-bold uppercase">
            THI CÔNG <span className={slotClass()}>{po.workScope}</span>
          </p>
        </div>

        <div className="my-12 space-y-2">
          <p className="text-sm font-bold uppercase">DỰ ÁN</p>
          <p className={`text-xl font-extrabold uppercase ${slotClass()}`}>
            {project.name}
          </p>
        </div>
      </WordA4Sheet>

      {/* TRANG 2: CÁC BÊN & XÉT VÌ */}
      <WordA4Sheet
        pageNumber={2}
        subtitle="Thông tin Các bên"
        hardPageBreakBefore={true}
        className="space-y-4"
      >
        <p>
          Hợp đồng này được lập tại Việt Nam vào ngày{' '}
          {editMode ? (
            <input
              type="date"
              value={data.contractDate || po.poDate}
              onChange={(e) => onChangeData({ ...data, contractDate: e.target.value })}
              className="no-print border border-slate-400 rounded px-2 py-0.5 font-mono-tabular text-xs bg-white"
            />
          ) : (
            <span className={slotClass('contractDate')}>
              [{dateParts.dd}] tháng [{dateParts.mm}] năm [{dateParts.yyyy}]
            </span>
          )}
          , bởi và giữa:
        </p>

        <table className="w-full border-collapse border border-slate-900 text-[11.5px]">
          <tbody>
            <tr>
              <td colSpan={3} className="border border-slate-900 px-2.5 py-1.5 font-bold uppercase">
                CÔNG TY CỔ PHẦN XÂY DỰNG &amp; THƯƠNG MẠI NIKKOH
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[28%]">Địa chỉ</td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5 italic">
                Tầng 1, Tòa nhà Newtech, số 125 Hoàng Văn Thái, Phường Phương Liệt, Thành phố Hà Nội, Việt Nam.
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Số điện thoại</td>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[42%]">: 0936 056 339</td>
              <td className="border border-slate-900 px-2.5 py-1.5">Fax:</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Giấy Chứng nhận Đăng ký Doanh nghiệp
              </td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5 italic">
                : Số 0107745076
                <br />
                Cấp lần đầu ngày 02/03/2017 Sở kế hoạch và đầu tư Hà Nội
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Mã số Thuế</td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">
                : 0107745076
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Đại diện</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-bold">
                : Ông <span className="uppercase">NGUYỄN DUY HƯNG</span>
              </td>
              <td className="border border-slate-900 px-2.5 py-1.5">Director/ Giám Đốc</td>
            </tr>
            <tr>
              <td colSpan={3} className="border border-slate-900 px-2.5 py-1">
                (Sau đây được gọi là “Bên A”)
              </td>
            </tr>
            <tr>
              <td colSpan={3} className="border border-slate-900 px-2.5 py-1 font-bold">
                VÀ
              </td>
            </tr>
            <tr>
              <td colSpan={3} className="border border-slate-900 px-2.5 py-1.5">
                <strong className={`uppercase ${slotClass()}`}>{po.partnerName}</strong>, một chủ thể được thành lập và tồn tại hợp pháp theo Pháp luật Việt Nam với các thông tin chi tiết sau:
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Địa chỉ</td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5">
                : <span className={slotClass()}>{po.partnerAddress || '...........................'}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Số điện thoại</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                : <span className={`font-mono-tabular ${slotClass()}`}>{po.partnerMobile || '.......................'}</span>
              </td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Số điện thoại:{' '}
                {editMode ? (
                  <input
                    type="text"
                    value={data.partyBPhoneSecondary ?? ''}
                    onChange={(e) =>
                      onChangeData({ ...data, partyBPhoneSecondary: e.target.value })
                    }
                    className="no-print border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white w-28"
                  />
                ) : (
                  data.partyBPhoneSecondary || ''
                )}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Giấy Chứng nhận Đăng ký Doanh nghiệp
              </td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5">
                : <span className={`font-mono-tabular ${slotClass()}`}>{po.partnerTaxCode || '.......................'}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Mã số Thuế</td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5">
                : <span className={`font-mono-tabular ${slotClass()}`}>{po.partnerTaxCode || '.......................'}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Số tài khoản</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                : (VND) <span className={`font-mono-tabular ${slotClass()}`}>{po.bankAccountNumber || '.......................'}</span>
              </td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                &amp; (USD): {data.partyBUsdAccount || ''}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tên tài khoản</td>
              <td colSpan={2} className="border border-slate-900 px-2.5 py-1.5">
                : <span className={`uppercase ${slotClass()}`}>{po.bankAccountHolder || po.partnerName}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Tên ngân hàng</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Ngân hàng: <span className={slotClass()}>{po.bankName || '.......................'}</span>
              </td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Swift code: {data.partyBSwiftCode || ''}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5">Đại diện</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                : Mr./Ông{' '}
                {editMode ? (
                  <input
                    type="text"
                    value={data.partyBRepName ?? ''}
                    onChange={(e) =>
                      onChangeData({ ...data, partyBRepName: e.target.value })
                    }
                    className="no-print border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white"
                  />
                ) : (
                  <span className={`font-semibold ${slotClass('partyBRepName')}`}>
                    {data.partyBRepName || po.partnerAttention || '...................'}
                  </span>
                )}
              </td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                Chức vụ/{' '}
                {editMode ? (
                  <input
                    type="text"
                    value={data.partyBRepTitle ?? ''}
                    onChange={(e) =>
                      onChangeData({ ...data, partyBRepTitle: e.target.value })
                    }
                    className="no-print border border-slate-300 rounded px-1.5 py-0.5 text-xs bg-white w-28"
                  />
                ) : (
                  <span className={slotClass('partyBRepTitle')}>
                    {data.partyBRepTitle || '...................'}
                  </span>
                )}
              </td>
            </tr>
            <tr>
              <td colSpan={3} className="border border-slate-900 px-2.5 py-1">
                (Sau đây được gọi là “Bên B”)
              </td>
            </tr>
          </tbody>
        </table>

        <p>Bên A và Bên B sau đây được gọi chung là “Các Bên” và gọi riêng rẽ là mỗi “Bên”.</p>
        <p className="font-bold">XÉT VÌ,</p>
        <p>
          Bên A và Bên B cùng mong muốn tiến tới một thỏa thuận trong đó Bên A giao cho Bên B hoàn tất phần việc Thi công{' '}
          <strong className={slotClass()}>{po.workScope}</strong> cho công trình{' '}
          <strong className={slotClass()}>
            {project.name} địa điểm {effectiveLocation}
          </strong>{' '}
          (sau đây được gọi là “Dự án”) và Bên B đồng ý sẽ phụ trách toàn bộ phần Vật tư, nhân công và Thiết bị để tiến hành thực hiện và hoàn tất toàn bộ Công việc theo Hợp đồng này.
        </p>
        <p>
          <strong>VÌ VẬY,</strong> Các bên cùng đồng ý ký kết Hợp đồng với những thỏa thuận và điều khoản như sau:
        </p>
      </WordA4Sheet>

      {/* TRANG 3: CÁC ĐIỀU KHOẢN HỢP ĐỒNG (ĐIỀU 1 - ĐIỀU 3) */}
      <WordA4Sheet
        pageNumber={3}
        subtitle="Các điều khoản (Điều 1 – Điều 3)"
        className="space-y-3 text-justify"
      >
        <h2 className="text-center font-bold text-sm uppercase pt-1">
          CÁC ĐIỀU KHOẢN HỢP ĐỒNG
        </h2>

        <p className="font-bold">ĐIỀU 1. ĐỊNH NGHĨA VÀ DIỄN GIẢI</p>
        <p className="font-semibold">1.1 Định nghĩa</p>
        <p>Với mục đích của Hợp đồng này, các thuật ngữ sau đây được định nghĩa như sau:</p>
        <p>(a) “Hợp đồng” là thỏa thuận toàn bộ của Bên A và Bên B liên quan đến Công việc bao gồm:</p>
        <ul className="list-disc pl-6 space-y-0.5">
          <li>Các Điều Khoản Hợp đồng;</li>
          <li>
            Các Phụ lục gồm: Bảng Tham Chiếu; Bảng Kê Chi Tiết Khối Lượng; Bản Mô Tả Chi Tiết Kỹ Thuật (nếu có); Bản Vẽ (nếu có); Tiến Độ Công việc (nếu có); Các Bản Tu Chỉnh trong suốt quá trình thực hiện Hợp đồng (nếu có).
          </li>
          <li>Các tài liệu khác có liên quan đến Hợp đồng.</li>
        </ul>
        <p>(b) “Bảng Kê Chi Tiết Khối Lượng” là danh sách các hạng mục Công việc và giá cả của từng hạng mục được quy định trong Phụ lục của Hợp đồng này.</p>
        <p>(c) “Bản Mô Tả Chi Tiết Kỹ Thuật” là những tài liệu được quy định trong Phụ lục của Hợp đồng này (nếu có), bao gồm cả những yêu cầu của Bên A về những bản vẽ do Bên B thực hiện, nếu có, và bất kỳ thay đổi nào đối với tài liệu này.</p>
        <p>(d) “Các Bản Vẽ” là Bản Vẽ Cơ Bản và/hoặc Bản Vẽ Chi Tiết được quy định trong Phụ lục của Hợp đồng này (nếu có), và bất kỳ thay đổi nào đối với các bản vẽ này.</p>
        <p>(e) “Bản Tiến độ Công việc” là thời gian cần để hoàn tất Công việc theo từng giai đoạn theo dự kiến của Bên B và được Bên A phê duyệt.</p>
        <p>(f) “Ngày bắt đầu” là ngày mà Bên B sẽ bắt đầu thực hiện Công việc theo Hợp đồng này được ghi nhận tại Mục 3 của BẢNG THAM CHIẾU.</p>
        <p>(g) “Ngày hoàn tất” là ngày mà Bên B sẽ hoàn thành toàn bộ Công việc theo Hợp đồng này được ghi nhận tại Mục 4 của BẢNG THAM CHIẾU của Hợp đồng này. Ngày hoàn tất có thể được thay đổi bằng sự chấp thuận của Bên A.</p>
        <p>(h) “Giá trị Hợp đồng” là giá trị toàn bộ Công việc được quy định tại Khoản 5.1 của Hợp đồng và Mục 5 của BẢNG THAM CHIẾU.</p>
        <p>(i) “Thiết bị” là tất cả các dụng cụ, máy móc, phương tiện vận chuyển, và những vật dụng khác của Bên B được yêu cầu nhằm phục vụ cho quá trình thực hiện Công việc nhưng không bao gồm Vật tư, Dụng cụ.</p>
        <p>(j) “Vật tư” là tất cả vật liệu (không phải Dụng cụ) cho mục đích hình thành một phần Công việc chính thức.</p>
        <p>(k) “Dụng cụ” là tất cả các thiết bị, máy móc góp phần hình thành một phần Công việc.</p>
        <p>(l) “Công trường” là khu vực Bên A bàn giao cho Bên B để Bên B tiến hành Công Việc, hoặc những khu vực khác được đề cập cụ thể trong Hợp đồng góp phần hình thành một phần của Công trường.</p>
        <p>(m) “Công việc” là công việc chính thức và/hoặc công việc tạm thời, Công việc không chỉ bao gồm các hạng mục theo Bảng Kê Chi Tiết Khối Lượng mà còn tất cả các hạng mục phụ trợ cần thiết để hoàn thành đầy đủ khối lượng Công việc theo Hợp đồng, bao gồm nhưng không giới hạn, việc đệ trình bản vẽ hoàn công, hướng dẫn vận hành và bảo trì, trừ trường hợp Bên A có quyết định khác.</p>
        <p>(n) “Thay đổi” là bất kỳ thay đổi nào đối với Công việc, được hướng dẫn hoặc chấp thuận bởi Bên A theo quy định tại Điều 13 của Hợp đồng này.</p>
        <p>(o) “Thời hạn Bảo hành” là khoảng thời gian được đề cập tại Mục 8 – BẢNG THAM CHIẾU để Bên B thực hiện nghĩa vụ bảo hành cho các khiếm khuyết Công việc (nếu có) của Bên B và sẽ bắt đầu từ ngày phát hành Giấy Chứng Nhận Nghiệm Thu.</p>

        <p className="font-semibold">1.2 Diễn giải</p>
        <p>Trong Hợp đồng, ngoại trừ trường hợp khác theo yêu cầu ngữ cảnh:</p>
        <p>(a) Khi đề cập đến Bên A là đề cập đến Bên A hoặc đại diện có thẩm quyền của Bên A, bên thứ ba được Bên A chỉ định là bên chỉ định Bên B thực hiện Công việc theo Hợp đồng này.</p>
        <p>(b) Khi đề cập đến Bên B là đề cập đến Bên B hoặc đại diện có thẩm quyền Bên B, là bên được Bên A chỉ định thực hiện Công việc theo Hợp đồng này.</p>
        <p>(c) Nghĩa của từ: (i) từ chỉ một giới tính sẽ bao gồm tất cả giới tính; (ii) từ chỉ số ít sẽ bao gồm số nhiều và ngược lại; (iii) một người bao gồm một cá nhân, một thể nhân và một công ty;</p>
        <p>(d) Các điều khoản có chứa từ &quot;thỏa thuận&quot;, &quot;đã thỏa thuận&quot;, hoặc &quot;sự thỏa thuận&quot; đều mang nghĩa là một sự thỏa thuận được ghi chép lại bằng văn bản;</p>
        <p>(e) &quot;Được viết&quot; hoặc &quot;bằng văn bản&quot; đều mang nghĩa là bất kể hình thức ghi chép lại các thỏa thuận ví dụ như viết tay, đánh máy, hoặc in ấn.</p>
        <p>(f) “Ngày làm việc” là bất kỳ ngày nào trừ Thứ 7, Chủ Nhật và ngày lễ theo quy định của pháp luật.</p>
        <p>(g) Khi đề cập đến một điều khoản (bao gồm nhưng không giới hạn, một quyền, một nghĩa vụ) tức là đã bao gồm bất kỳ phần nào của điều khoản đó.</p>
        <p>(h) Khi đề cập đến một quy định, tức là đề cập đến: tất cả các quy định, pháp lệnh và văn bản dưới luật ban hành theo quy định đó; tất cả các sửa đổi của quy định đó cho dù theo quy định đến sau hay không; và một quy định được thông qua nhằm thay thế cho quy định được đề cập theo đây hoặc cấu thành bất kỳ quy định nào của nó;</p>
        <p>(i) Không có quy tắc xây dựng hợp đồng nào được áp dụng đối với các điểm bất lợi của một bên chỉ vì bên đó đã phải chịu trách nhiệm cho việc chuẩn bị Hợp đồng này, hoặc bất kỳ phần nào của Hợp đồng;</p>
        <p>(j) Khi đề cập đến một thể nhân mà là một hiệp hội, cơ quan nhà nước, công ty, viện hoặc công ty con mà theo luật định hoặc theo thể chế thì nó đã: (i) không còn tồn tại; (ii) được tái cơ cấu, đổi tên hoặc thay thế; hoặc (iii) có quyền hạn hoặc chức năng được chuyển giao cho bất kỳ thể nhân nào khác; thì sẽ tức là đang đề cập đến các thể nhân thay thế hoặc, theo ý kiến hợp lý của Bên A, phục vụ đáng kể cho cùng mục tiêu hoặc có cùng quyền hạn hoặc chức năng của thể nhân được đề cập tại mục (i), (ii) và (iii) trên đây;</p>
        <p>(k) Khi đề cập đến một tài liệu, tức là đã bao gồm tất cả các sửa đổi, bổ sung hoặc thay thế hoặc sự thay mới của tài liệu đó.</p>
        <p>(l) Khi đề cập đến Hợp đồng này tức là đề cập đến Các Điều Khoản Hợp đồng, Bảng Tham Chiếu, Bảng Kê Chi Tiết Khối Lượng, Bản Mô Tả Chi Tiết Kỹ Thuật (nếu có), Bản Vẽ (nếu có), Tiến Độ Công việc, Các tài liệu khác có liên quan đến Hợp đồng và Các Bản Tu Chỉnh trong suốt quá trình thực hiện Hợp đồng.</p>
        <p>(m) Những từ ngữ được ghi chú bên lề hoặc các tiêu đề khác sẽ không được xét vào điều khoản này.</p>

        <p className="font-bold">ĐIỀU 2. CAM KẾT CỦA BÊN A</p>
        <p><strong>2.1 Quyền ra vào Công trường:</strong> Bên A sẽ cấp cho Bên B quyền ra vào Công trường trong thời hạn được yêu cầu nhằm cho phép Bên B thực hiện Công việc theo Hợp đồng này.</p>
        <p><strong>2.2 Giấy phép:</strong> Bên A sẽ, nếu được Bên B yêu cầu, hỗ trợ Bên B để Bên B có thể đệ trình hồ sơ để được cấp các giấy phép cần thiết hoặc được sự chấp thuận cho việc thực hiện yêu cầu của Công việc.</p>
        <p><strong>2.3 Hướng dẫn của Bên A:</strong> Bên A sẽ hướng dẫn một cách đầy đủ nhất cho Bên B về Công việc và tạo điều kiện để Bên B thực hiện Công việc một cách thuận lợi.</p>
        <p><strong>2.4 Sự chấp thuận:</strong> Việc thực hiện một phần hoặc toàn bộ Công việc của Bên B được xem là hoàn tất sau khi nhận được sự chấp thuận bằng văn bản của Bên A.</p>
        <p><strong>2.5 Sự không khước từ:</strong> Nếu Bên A thiếu sót trong việc thực thi bất cứ quyền và biện pháp khắc phục thiệt hại nào đối với Bên B theo Hợp đồng này sẽ không đương nhiên tự tạo thành việc từ bỏ quyền thực hiện những việc đó của Bên A vào bất cứ lúc nào. Việc Bên A từ bỏ đối với việc tuân thủ hoặc đối với việc thực hiện các điều kiện và điều khoản của Hợp đồng này, hoặc đối với bất cứ các vi phạm cam kết, vi phạm nghĩa vụ hoặc quy định trong Hợp đồng này, vào bất cứ lúc nào, sẽ không tự lập thành một việc từ bỏ đối với những tuân thủ khác hoặc đối với việc thực hiện các điều kiện và điều khoản khác của Hợp đồng này, hoặc đối với bất cứ các vi phạm cam kết, vi phạm nghĩa vụ hoặc quy định khác trong Hợp đồng này. Và theo đó, sẽ không có bất kỳ sự từ bỏ nào của Bên A đối với việc tuân thủ hoặc đối với việc vi phạm như trên sẽ được xem như là sự tự từ bỏ quyền liên quan đến bất kỳ vi phạm nào của Bên B đối với Hợp đồng này.</p>

        <p className="font-bold">ĐIỀU 3. CAM KẾT CỦA BÊN B</p>
        <p><strong>3.1 Các nghĩa vụ khái quát:</strong></p>
        <p>(a) Bên B phải đệ trình thiết kế (nếu có, trong phạm vi được xác định trong Hợp đồng), thực hiện và hoàn thành Công việc theo đúng Hợp đồng và chỉ dẫn của Bên A;</p>
        <p>(b) Bên B phải cung cấp sự giám sát, nhân sự, Vật liệu, Dụng cụ và các Thiết bị của Bên B (có tính chất tạm thời hoặc lâu dài), được yêu cầu cho việc thiết kế (nếu có), thi công và hoàn thành Công việc cũng như sửa chữa khiếm khuyết;</p>
        <p>(c) Bên B phải tuân thủ các quy định của Bên A trong thời gian thực hiện Công việc và chịu trách nhiệm về sự đầy đủ, ổn định và an toàn của mọi hoạt động trên Công trường và mọi biện pháp thi công. Trong chừng mực được quy định theo Hợp đồng này, Bên B phải chịu trách nhiệm về toàn bộ vật liệu của Bên B, công trình tạm và thiết kế (nếu có) của mỗi hạng mục thiết bị, vật liệu đòi hỏi cho hạng mục đó theo đúng Hợp đồng;</p>
        <p>(d) Bên B phải cung cấp bộ bản vẽ hoàn công cho Bên A sau khi Bên A cấp Giấy Chứng Nhận Nghiệm Thu đối với toàn bộ Công việc theo Hợp đồng.</p>
        <p><strong>3.2 Đại diện của Bên B:</strong> Bên B sẽ trình cho Bên A văn bản ghi rõ tên và thông tin chi tiết của người được ủy quyền thay mặt Bên B nhận hướng dẫn của Bên A.</p>
        <p><strong>3.3 Tuân thủ hướng dẫn của Bên A:</strong> Bên B sẽ tuân theo mọi hướng dẫn của Bên A về Công việc bao gồm cả việc đình chỉ toàn bộ hoặc một phần Công việc.</p>
        <p><strong>3.4 Thuế và các nghĩa vụ:</strong> Bên B có trách nhiệm chi trả thuế thu nhập công ty, thuế thu nhập cá nhân và bất kỳ khoản thuế nào khác do Nhà nước Cộng Hòa Xã Hội Chủ Nghĩa Việt Nam áp đặt và ấn định cho Bên B theo quy định của luật thuế Việt Nam.</p>

      </WordA4Sheet>

      {/* TRANG 4: ĐIỀU 4 - ĐIỀU 9 */}
      <WordA4Sheet
        pageNumber={4}
        subtitle="Các điều khoản (Điều 4 – Điều 9)"
        className="space-y-3 text-justify"
      >
        <p className="font-bold">ĐIỀU 4. THỜI GIAN HOÀN TẤT</p>
        <p><strong>4.1 Thực hiện Công việc:</strong> Bên B sẽ bắt đầu Công việc vào Ngày bắt đầu và tiến hành Công việc một cách liên tục không chậm trễ và sẽ kết thúc Công việc vào Ngày hoàn tất.</p>
        <p><strong>4.2 Tiến độ Công việc:</strong> (a) Tiến độ công việc theo thời gian ghi trên Bảng tham chiếu (đính kèm hợp đồng này), Bên B sẽ nộp cho Bên A bản chi tiết về Tiến độ Công việc. Bản Tiến độ Công việc này phải khả thi và tuân theo yêu cầu của Bên A. (b) Nếu có bất kỳ sự thay đổi nào đối với bất kỳ phần nào trong Tiến độ Công việc, Bên B phải trình cho Bên A biết để được duyệt, trước khi thực hiện sự thay đổi. Trong suốt quá trình thực hiện Hợp đồng, Bên B phải kịp thời trình nộp cho Bên A các báo cáo sau đây: (i) Báo cáo hàng ngày (nếu Bên A yêu cầu); (ii) Báo cáo tuần và Bản Tiến độ Công việc thực tế; (iii) Báo cáo tháng và Bản Tiến độ Công việc thực tế.</p>
        <p><strong>4.3 Gia hạn thời gian hoàn tất:</strong> Nếu tiến độ Công việc của Bên B bị chậm trễ bởi bất kỳ lý do nào vượt ngoài tầm kiểm soát hợp lý và không phải lỗi của Bên B, trong vòng ba (3) ngày làm việc kể từ ngày bắt đầu sự chậm trễ này, Bên B sẽ thông báo cho Bên A bằng văn bản, và Bên A sẽ xác định thời hạn cho việc chậm trễ này và gia hạn Tiến độ Công việc sao cho phù hợp. Thất bại trong việc gửi thông báo sẽ là cơ sở để Bên A từ chối việc gia hạn Tiến độ Công việc.</p>
        <p><strong>4.4 Hoàn tất chậm trễ:</strong> (a) Chậm trễ trong việc hoàn tất Tiến độ Công việc do có sự điều chỉnh và phát sinh thêm xuất phát từ nhu cầu của Bên A sẽ được điều chỉnh lại ngày hoàn tất sao cho tương ứng theo thỏa thuận của Các Bên và Bên B sẽ được miễn hoàn toàn trách nhiệm trong trường hợp chậm trễ này. (b) Nếu Bên B thất bại trong việc hoàn tất Công việc vào Ngày hoàn tất, trách nhiệm của Bên B đối với Bên A cho việc thất bại này là Bên B sẽ phải trả số tiền quy định tại Điều 4.5 sau đây cho mỗi ngày Bên B thất bại trong việc hoàn tất Công việc.</p>
        <p><strong>4.5 Bồi thường thiệt hại cho việc chậm trễ:</strong> (a) Trong trường hợp Bên B không hoàn tất Công việc kịp vào Ngày hoàn tất, Bên B phải trả cho Bên A khoản bồi thường thiệt hại do việc chậm trễ gây ra. Ngoài ra Bên B phải chịu phạt với mức phạt theo quy định tại Mục 9 – BẢNG THAM CHIẾU. Phạt chậm trễ được áp dụng kể từ ngày mà Bên B đáng lẽ phải hoàn thành Công việc cho đến và bao gồm cả ngày Bên B hoàn tất tất cả những khâu kiểm tra liên quan để cho phép Bên A chấp thuận Giấy Chứng Nhận Nghiệm Thu. (b) Nếu Bên A nhận thấy rằng Bên B không thể hoàn thành một hoặc nhiều cột mốc được nêu trong Bản Tiến độ Công việc quy định tại Điều 4.2 mà có khả năng gây trì hoãn Ngày hoàn tất, Bên A có quyền gửi thông báo bằng văn bản đến Bên B chỉ rõ thời gian phải hoàn thành phần/ các phần việc đó. Trường hợp Bên B vẫn không thể khắc phục trong thời hạn được Bên A đề cập trong thông báo, Bên A có quyền giao lại phần/các phần Công việc này cho một Bên Thứ Ba và Bên B phải trả toàn bộ chi phí và/hoặc thiệt hại bao gồm cả giá trị phần/các phần việc chi trả bởi Bên A một cách vô điều kiện và thanh toán cho Bên A trong vòng mười (10) ngày kể từ ngày nhận được yêu cầu chi trả của Bên A; (c) Bên B sẽ không chịu trách nhiệm cho việc bồi thường thiệt hại do chậm trễ nếu Công việc bị chậm trễ do lỗi của Bên A.</p>
        <p><strong>4.6 Thiệt hại do chất lượng:</strong> Bất cứ phần Công việc nào không đáp ứng được các yêu cầu của Hợp đồng này cũng như yêu cầu quản lý chất lượng, Bên B phải phát hiện và thực hiện lại phần Công việc này bằng chi phí của chính mình. Ngoài ra, Bên B còn phải chịu bồi thường cho những tổn thất và thiệt hại (nếu có) xảy ra cho Bên A do các sai sót này gây ra.</p>
        <p><strong>4.7</strong> Bên A có quyền khấu trừ tiền bồi thường thiệt hại từ bất kỳ phần tiền nào của Bên B và/hoặc rút tiền bồi thường thiệt hại từ Chứng Thư Bảo Đảm Thực Hiện Hợp đồng và Chứng Thư Bảo Đảm Tạm Ứng được phát hành tuân theo Hợp đồng này và/hoặc khấu trừ thanh toán từ các Hợp đồng khác và/hoặc đưa ra một văn kiện yêu cầu Bên B bồi thường.</p>
        <p><strong>4.8</strong> Việc Bên A khấu trừ hoặc là việc Bên B trả bất kỳ khoản tiền bồi thường thiệt hại nào sẽ không giảm bớt nghĩa vụ của Bên B trong việc hoàn thành Công việc.</p>

        <p className="font-bold">ĐIỀU 5. GIÁ TRỊ HỢP ĐỒNG</p>
        <p>5.1 Giá trị Hợp đồng cho phần Công việc của Dự án là khoản tiền theo quy định tại Mục 5 của BẢNG THAM CHIẾU;</p>
        <p>5.2 Chi tiết về Giá trị Hợp đồng được quy định trong Bảng Kê Chi Tiết Khối Lượng đính kèm Hợp đồng này;</p>
        <p>5.3 Đơn giá của mỗi hạng mục trong Bảng Kê Chi Tiết Khối Lượng là cố định trong suốt quá trình thực hiện Hợp đồng và sẽ không phải là đối tượng được điều chỉnh do bất kỳ sự thay đổi nào về khối lượng thực hiện;</p>
        <p>5.4 Việc thay đổi khối lượng Công việc (nếu có) do Bên A quyết định và được ghi nhận thành Phụ lục đính kèm Hợp đồng.</p>

        <p className="font-bold">ĐIỀU 6. ĐIỀU KIỆN THANH TOÁN</p>
        <p>Tất cả các khoản thanh toán sẽ được chuyển vào tài khoản ngân hàng của Bên B nêu tại phần thông tin Các Bên đầu Hợp đồng, cụ thể như sau:</p>
        <p><strong>6.1 Thanh toán Tạm ứng:</strong> Sau khi ký Hợp đồng, Bên A sẽ thanh toán cho Bên B một khoản tạm ứng theo quy định tại Mục 6.1 của BẢNG THAM CHIẾU của Hợp đồng này trong vòng mười lăm (15) ngày làm việc kể từ ngày Bên A nhận được đầy đủ hồ sơ theo quy định.</p>
        <p><strong>6.2 Thanh toán theo tiến độ:</strong> Miễn là Bên B đã hoàn thành khối lượng Công việc được ghi nhận tại Giấy Chứng Nhận Nghiệm Thu khối lượng hoàn thành có chữ ký của Các bên, Bên A sẽ thanh toán theo tiến độ quy định tại Mục 6.2 của BẢNG THAM CHIẾU trong vòng mười lăm (15) ngày làm việc kể từ ngày Bên A nhận được đầy đủ: (a) Đề nghị thanh toán; (b) Hóa đơn giá trị gia tăng tương ứng với giá trị Công việc hoàn thành; (c) Giấy Chứng Nhận Nghiệm Thu phần khối lượng Công việc hoàn thành.</p>
        <p><strong>6.3 Thanh toán đợt cuối:</strong> Sau khi Bên B hoàn tất Công việc và Bên A xác nhận Giấy Chứng Nhận Nghiệm Thu được chuẩn bị bởi Bên B, Bên A sẽ thanh toán phần còn lại của Giá trị Hợp đồng sau khi trừ đi Tiền giữ lại trong vòng mười lăm (15) ngày làm việc kể từ ngày Bên A nhận được đầy đủ: (a) Đề nghị thanh toán; (b) Hóa đơn giá trị gia tăng tương ứng với giá trị Công việc hoàn thành; (c) Giấy Chứng Nhận Nghiệm Thu toàn bộ Công việc; (d) Bản vẽ hoàn công.</p>
        <p><strong>6.4 Tiền giữ lại:</strong> (a) Bên A sẽ giữ lại một khoản Tiền giữ lại theo quy định tại Mục 7 của BẢNG THAM CHIẾU nhằm đảm bảo cho nghĩa vụ bảo hành của Bên B trong suốt Thời hạn Bảo hành. (b) Còn tùy thuộc vào sự tuân thủ nghĩa vụ bảo hành của Bên B, số tiền này sẽ không được tính lãi và được hoàn trả cho Bên B sau khi hết hạn bảo hành và trong vòng mười lăm (15) ngày làm việc kể từ ngày Bên A nhận được đầy đủ đề nghị thanh toán và văn bản có xác nhận việc Bên B hoàn tất nghĩa vụ bảo hành bởi Bên A hoặc ngày nhận được Chứng Thư Bảo Đảm Bảo Hành phát hành bởi ngân hàng do Bên B chỉ định và được Bên A chấp thuận.</p>

        <p className="font-bold">ĐIỀU 7. KIỂM TRA PHẦN CÔNG VIỆC HOÀN TẤT</p>
        <p>7.1 Bên B sẽ cung cấp tất cả dụng cụ, phương pháp hỗ trợ, chứng từ, các thông tin khác, điện, Thiết bị, dầu, thiết bị hao mòn, công cụ, nhân công, Vật tư, và nhân viên có kinh nghiệm, trình độ chuyên môn phù hợp, để thực hiện một cách có hiệu quả từng khâu kiểm tra. Bên B sẽ đồng ý, với Bên A, thời gian và địa điểm tiến hành các khâu kiểm tra máy móc, Vật tư và các phần khác của Công việc.</p>
        <p>7.2 Bên A có thể thay đổi địa điểm hoặc chi tiết của các khâu kiểm tra, hoặc hướng dẫn Bên B thực hiện thêm các khâu kiểm tra khác. Nếu việc kiểm tra được thay đổi và phát sinh thêm này chỉ ra các máy móc, Vật tư hoặc tay nghề của công nhân đã được kiểm tra không tuân theo Hợp đồng, chi phí thực hiện những thay đổi này sẽ do Bên B chi trả, bất kể các quy định khác của điều khoản khác trong Hợp đồng.</p>

        <p className="font-bold">ĐIỀU 8. NGHIỆM THU</p>
        <p>8.1 Bất kỳ phần nào của Công việc sẽ được Bên A nghiệm thu tại thời điểm hoàn tất tuân theo Tiến độ Công việc nếu như không tìm thấy bất kỳ khiếm khuyết nào.</p>
        <p>8.2 Dựa trên những phần Công việc đã hoàn tất, Bên B sẽ gửi đề nghị bằng văn bản cho Bên A để Bên A có thể xác nhận Giấy Chứng Nhận Nghiệm Thu được phát hành bởi Bên B. Trong vòng mười (10) ngày làm việc kể từ ngày nhận được giấy đề nghị nêu trên, Bên A sẽ gửi Giấy Chứng Nhận Nghiệm Thu được ký bởi Bên A cho Bên B hoặc ghi chú một cách rõ ràng bằng văn bản cho Bên B biết được những khiếm khuyết được tìm thấy trong phần Công việc đã hoàn tất.</p>
        <p>8.3 Bên B phải nhanh chóng di chuyển tất cả các Vật tư phế thải, dư thừa ra khỏi Công trường và giữ cho Công trường trong điều kiện gọn gàng và sạch sẽ sau khi Công việc đã hoàn tất.</p>

        <p className="font-bold">ĐIỀU 9. KHẮC PHỤC CÁC KHIẾM KHUYẾT VÀ BẢO HÀNH</p>
        <p>9.1 Thời gian bảo hành các khiếm khuyết cho bất kỳ phần nào của Công việc được bắt đầu kể từ ngày phát hành Giấy Chứng Nhận Nghiệm Thu theo Điều 8 của Hợp đồng này.</p>
        <p>9.2 Bên B sẽ chịu trách nhiệm sửa chữa, khắc phục bất kỳ các lỗi hoặc hư hỏng đối với bất kỳ phần Công việc nào xuất hiện hoặc xảy ra trong thời gian bảo hành khiếm khuyết và phát sinh do: (a) Bất kỳ khiếm khuyết nào về Vật tư hoặc Dụng cụ hoặc tay nghề, hoặc (b) Bất kỳ hành vi hoặc sự chểnh mảng nào của Bên B trong Thời hạn Bảo hành.</p>
        <p>9.3 Nếu có bất kỳ khiếm khuyết hay thiếu sót nào phát sinh cho bất kỳ hạng mục nào của Công việc trong suốt Thời hạn Bảo hành, Bên B phải, trong thời hạn được chỉ định bởi Bên A, sửa chữa những khiếm khuyết hay thiếu sót trên bằng chính chi phí của mình mà không có bất cứ sự trì hoãn nào.</p>
        <p>9.4 Nếu Bên B thất bại trong việc sửa chữa bất kỳ khiếm khuyết hay thiếu sót theo quy định tại Hợp đồng này, Bên A có quyền giao lại các Công việc bảo hành này cho bên thứ ba và khấu trừ toàn bộ chi phí/giá trị tiền chi trả cho Công việc này từ Tiền giữ lại (nếu có) hoặc rút tiền từ Chứng Thư Bảo Đảm Bảo Hành và/hoặc từ bất kỳ phần tiền nào của Bên B và/hoặc khấu trừ thanh toán từ các Hợp đồng khác và/hoặc đưa ra một văn kiện yêu cầu Bên B thanh toán.</p>

      </WordA4Sheet>

      {/* TRANG 5: ĐIỀU 10 - ĐIỀU 16 */}
      <WordA4Sheet
        pageNumber={5}
        subtitle="Các điều khoản (Điều 10 – Điều 16)"
        className="space-y-3 text-justify"
      >
        <p className="font-bold">ĐIỀU 10. VI PHẠM HỢP ĐỒNG</p>
        <p>10.1 Đối với Bên A: (a) Nếu Bên A không thanh toán theo quy định của Hợp đồng, hoặc, mặc dù đã nhận được thông báo bằng văn bản về việc vi phạm nghĩa vụ thanh toán từ Bên B, thì Bên B có thể đưa ra thông báo tham chiếu đến tiểu khoản này và nêu rõ việc vi phạm. Nếu việc vi phạm không được khắc phục trong vòng mười bốn (14) ngày sau khi Bên A nhận được thông báo này, thì Bên B có thể tạm ngưng thực hiện tất cả hay một phần Công việc cho đến khi Bên A thực hiện thanh toán. (b) Nếu Bên A thất bại trong việc thực hiện bất kỳ điều khoản và điều kiện nào của Hợp đồng và không khắc phục vi phạm trong vòng hai mươi tám (28) ngày sau khi Bên A nhận được thông báo của Bên B, thì Bên B có thể gửi tiếp thông báo bằng văn bản thứ hai để chấm dứt Hợp đồng trong vòng hai mươi mốt (21) ngày sau đó.</p>
        <p>10.2 Đối với Bên B: (a) Nếu Bên B không thực hiện Công việc theo đúng Hợp đồng này hoặc cẩu thả trong việc thực hiện các nghĩa vụ quy định theo đó gây ảnh hưởng nghiêm trọng đến việc thực hiện Công việc, Bên A có thể gửi thông báo bằng văn bản cho Bên B yêu cầu Bên B khắc phục vi phạm hoặc sự cẩu thả đó. (b) Nếu Bên B không khắc phục vi phạm hoặc sự cẩu thả nói trên trong vòng bảy (07) ngày làm việc kể từ ngày nhận được thông báo nói trên, Bên A có quyền chấm dứt Hợp đồng. Việc chấm dứt đó sẽ không làm phương hại đến các quyền khác của Bên A trong Hợp đồng này.</p>

        <p className="font-bold">ĐIỀU 11. CÁC YÊU CẦU CÔNG VIỆC</p>
        <p>11.1 Các tiêu chuẩn của Công việc: (a) Các nguyên vật liệu Bên B sử dụng và Công việc Bên B thực hiện phải đúng theo Bảng Kê Chi Tiết Khối Lượng, Bản Mô Tả Chi Tiết Kỹ Thuật và Bản Vẽ theo Hợp đồng này. Các nguyên vật liệu và phần Công việc nào không theo quy định nêu trên thì phải được Các Bên nhất trí bằng việc xem xét dựa trên các tiêu chuẩn Việt Nam theo từng thời điểm; (b) Bên B không tự ý bổ sung hoặc sửa đổi bất kỳ phần Công việc nào; (c) Bên B không được che giấu bất kỳ khiếm khuyết nào trong Công việc mà phải lập tức bằng chi phí của mình sửa chữa, khắc phục mà không đòi hỏi bất kỳ điều kiện nào, bất kể Bên A có yêu cầu khắc phục hay không.</p>
        <p>11.2 An toàn, sức khỏe và bảo vệ công trình: (a) Bên B chịu trách nhiệm tuân thủ nghiêm ngặt luật lệ của địa phương, tỉnh thành và luật pháp của nhà nước Việt Nam áp dụng đối với Bên B hoặc đối với việc thực hiện Công việc của Bên B. Bên B phải tuân thủ các quy định an toàn đã có hiệu lực hoặc bắt đầu có hiệu lực trong suốt thời gian thực hiện Hợp đồng này. (b) Bên B sẽ trình nộp cho Bên A bản chương trình về an toàn, sức khỏe và bảo vệ công trình chi tiết, ghi rõ đầy đủ các ý định, mục đích của Bên B và hoàn toàn tuân thủ các luật lệ, luật pháp về môi trường và an toàn sức khỏe do địa phương, tỉnh thành và Nhà nước quy định bắt buộc đối với dự án và Công việc do Bên B thực hiện. Tối thiểu, Bên B phải duy trì tại Công trường ít nhất là một thông tin được cập nhật có liên quan đến việc an toàn xây dựng; (c) Bên B phải có người quản đốc an toàn làm việc toàn thời gian là người chịu trách nhiệm về an toàn tại Công trường và phải có mặt tại Công trường trong suốt quá trình thi công kể cả những phiên đổi ca hoặc nghỉ cuối tuần. (d) Bên B phải tuân thủ các quy định an toàn, sức khỏe và bảo vệ công trình áp dụng cho các công nhân làm việc tại Công trường; (e) Tất cả công nhân của Bên B có mặt tại Công trường phải được Bên B trang bị thiết bị bảo hộ theo quy định an toàn và các thiết bị bảo hộ này phải được công nhân sử dụng mọi lúc khi có mặt tại khu vực trong phạm vi Công trường; (f) Bên B sẽ chịu trách nhiệm bắt đầu, duy trì và giám sát tất cả các biện pháp và chương trình an toàn liên quan đến việc thực hiện Hợp đồng.</p>
        <p>11.3 Bảo đảm chất lượng và quản lý chất lượng: (a) Bên B phải thiết lập và duy trì quy trình kiểm tra chất lượng để đảm bảo việc tuân thủ các chi tiết kỹ thuật của Hợp đồng và các yêu cầu về đảm bảo chất lượng và quản lý chất lượng; (b) Bất kỳ Công việc nào được xem là không đúng với Hợp đồng, ngay lập tức sẽ được tháo dỡ và thay thế hoặc sửa chữa lại cho đúng với quy định đã được chấp thuận.</p>

        <p className="font-bold">ĐIỀU 12. CÁC CHỨNG THƯ BẢO ĐẢM</p>
        <p>Theo bảng tham chiếu đính kèm hợp đồng này.</p>

        <p className="font-bold">ĐIỀU 13. SỰ THAY ĐỔI</p>
        <p>13.1 Sự thay đổi có thể được bắt đầu bởi Bên A vào bất kỳ thời điểm nào trước khi xác nhận Giấy Chứng Nhận Nghiệm Thu cho Công việc, hoặc bằng hướng dẫn, hoặc bằng việc yêu cầu Bên B gửi đề nghị bằng văn bản cho sự thay đổi.</p>
        <p>13.2 Bên B sẽ tiến hành Công việc và bị giới hạn theo mỗi Thay đổi, trừ khi Bên B lập tức gửi thông báo bằng văn bản cho Bên A (với những thông tin hỗ trợ) theo đó nêu rõ việc Bên B không thể sẵn sàng cho sự thay đổi, hoặc thay đổi như vậy gây ra sự xáo trộn cho trình tự hoặc tiến trình Công việc. Căn cứ vào việc nhận được thông báo này, Bên A sẽ hủy bỏ, xác nhận hoặc thay đổi hướng dẫn.</p>
        <p>13.3 Bên B sẽ không thay đổi và/hoặc tu chỉnh bất kỳ Công việc chính thức nào, trừ khi và cho tới khi Bên A hướng dẫn hoặc chấp thuận Thay đổi.</p>

        <p className="font-bold">ĐIỀU 14. SỰ ĐÌNH CHỈ CÔNG VIỆC</p>
        <p>14.1 Bên A sẽ phát hành thông báo cho Bên B bằng văn bản để đình chỉ hoặc trì hoãn hoặc ngưng toàn phần hoặc một phần Công việc theo Hợp đồng nếu xảy ra các sự cố sau: (a) Bất kỳ tai nạn hoặc sự cố nào gây nguy hiểm cho tính mạng con người hoặc gây thiệt hại đối với tài sản; (b) Bất kỳ khiếm khuyết hoặc thiệt hại nào xảy ra trong bất kỳ phần Công việc nào có thể gây ảnh hưởng đến chất lượng Công việc; (c) Xảy ra các sự kiện bất khả kháng theo Điều 18; (d) Trong trường hợp lỗi của Bên B theo Khoản 10.2; (e) Trong trường hợp có bất kỳ sự Thay đổi của bất kỳ phần Công việc nào theo Điều 13; (f) Bất kỳ sự thay đổi nào về hoàn cảnh xung quanh Công việc.</p>
        <p>14.2 Chi phí đình chỉ, trì hoãn hoặc ngưng Công việc đã nêu tuân theo Khoản 14.1 sẽ không do Bên A chịu, trừ trường hợp nêu tại Mục (e) Khoản 14.1 sẽ tùy thuộc vào sự thống nhất của Các Bên tại thời điểm có sự Thay đổi.</p>

        <p className="font-bold">ĐIỀU 15: CHẤM DỨT HỢP ĐỒNG</p>
        <p>15.1 Trong trường hợp Bên B không thực hiện Công việc theo Hợp đồng và/hoặc chểnh mãng trong việc thực hiện nghĩa vụ của mình đến mức gây ảnh hưởng đến Công việc, Bên A bảo lưu quyền chấm dứt Hợp đồng nếu trong thời hạn 07 (bảy) ngày kể từ ngày Bên A gửi thông báo bằng văn bản yêu cầu Bên B khắc phục mà Bên B không thể khắc phục hoặc không khắc phục.</p>
        <p>15.2 Bên A sẽ thông báo cho Bên B và chỉ rõ toàn bộ hoặc bất kỳ phần Công việc nào phải được chấm dứt và ngày có hiệu lực chấm dứt. Bên A sẽ thanh toán cho Bên B toàn bộ số tiền tương ứng cho phần việc thực hiện đến ngày đó dựa trên việc nhận và xác minh hóa đơn của Bên B. Bên B phải chấm dứt việc thực hiện phần Công việc vào ngày được nêu trong thông báo của Bên A và Bên A có thể tự mình hoặc giao cho bên thứ ba hoàn thành phần Công việc này.</p>
        <p>15.3 Trong trường hợp bất khả kháng theo quy định tại Điều 18 của Hợp đồng này.</p>
        <p>15.4 Các trường hợp khác theo thỏa thuận của Các Bên.</p>
        <p>15.5 Trong trường hợp việc chấm dứt Hợp đồng gây ra bất kỳ thiệt hại nào cho một Bên vì lỗi của bên kia, Bên bị thiệt hại có quyền yêu cầu bồi thường theo quy định của Hợp đồng này và/hoặc những quy định khác của Pháp luật Việt Nam.</p>
        <p>15.6 Trong vòng mười (10) ngày kể từ ngày chấm dứt Hợp đồng, cả Các Bên phải tiến hành ký kết các tài liệu về lý do kết thúc Hợp đồng, trách nhiệm của mỗi Bên, thỏa thuận cuối cùng và bản thanh lý Hợp đồng.</p>

        <p className="font-bold">ĐIỀU 16: THIỆT HẠI VỀ TÀI SẢN VÀ THƯƠNG TỔN VỀ CON NGƯỜI</p>
        <p>Bên B sẽ chịu trách nhiệm bồi thường cho Bên A về việc gây ra bất kỳ hay tất cả các mất mát, các phí tổn (kể cả chi phí luật sư), các thiệt hại, các nghĩa vụ pháp lý, các đơn kiện, các nguyên nhân ảnh hưởng hoặc khiếu nại phát sinh, liên quan đến việc chết chóc hoặc gây thương tổn hoặc gây thiệt hại về người và tài sản, hoặc gây thiệt hại cho Công việc, có liên quan đến việc thi công Công việc. Trừ phi việc đó xảy ra là do lỗi của Bên A.</p>

      </WordA4Sheet>

      {/* TRANG 6: ĐIỀU 17 - ĐIỀU 20 & KHỐI CHỮ KÝ */}
      <WordA4Sheet
        pageNumber={6}
        subtitle="Điều 17 – Điều 20 & Ký kết Hợp đồng"
        hardPageBreakAfter={true}
        className="space-y-3 text-justify"
      >
        <p className="font-bold">ĐIỀU 17: BẢO HIỂM</p>
        <p>17.1 Trước khi bắt đầu thực hiện Công việc vào Ngày bắt đầu, Bên B sẽ, bằng chính chi phí của mình, cung cấp bằng chứng bảo hiểm kể từ Ngày bắt đầu cho đến khi chấm dứt Thời hạn Bảo hành cho các trường hợp rủi ro sau đây: (a) Mất mát hoặc thiệt hại về Công việc, Vật tư, Dụng cụ, Thiết bị; (b) Chết hoặc chấn thương cho nhân sự của Bên B; (c) Trách nhiệm công cộng: đối với tổn thất, thiệt hại, chết hoặc thương tật của bên thứ ba hay tài sản của bên thứ ba phát sinh từ việc thực hiện Hợp đồng của Bên B, bao gồm cả trách nhiệm của Bên B đối với tổn thất cho tài sản của Bên A ngoài Công việc.</p>
        <p>17.2 Nếu Bên B thất bại trong việc hiệu lực hóa hoặc duy trì các bảo hiểm quy định tại Khoản 17.1, hoặc thất bại trong việc cung cấp các bằng chứng, hợp đồng hoặc giấy biên nhận bảo hiểm thỏa đáng, Bên A bảo lưu quyền (nhưng không phải là nghĩa vụ), không làm phương hại đến các quyền và biện pháp khắc phục khác, hiệu lực hóa bảo hiểm cho mỗi bảo hiểm nêu tại Khoản 17.1 còn thiếu và thanh toán phí bảo hiểm và sau đó thu lại trọn vẹn số tiền đã trả bằng cách khấu trừ từ bất kỳ phần tiền nào của Bên B trong phạm vi Hợp đồng này.</p>
        <p>17.3 Bên B có trách nhiệm cung cấp danh sách đầy đủ công nhân tham gia dự án qua email Nikkoh@gmail.com.</p>
        <p>17.4 Bên B có trách nhiệm thông báo sự thay đổi nhân sự tham gia dự án (nếu có) cho bên A trước ít nhất 2 ngày làm việc qua email Nikkoh@gmail.com.</p>
        <p>17.5 Mọi sự chậm trễ liên quan đến việc thay đổi nhân sự tham gia dự án, bên B sẽ phải chịu hoàn toàn trách nhiệm với những thiệt hại phát sinh (nếu có) liên quan đến sự chậm trễ thông báo nêu trên.</p>

        <p className="font-bold">ĐIỀU 18: TRƯỜNG HỢP BẤT KHẢ KHÁNG</p>
        <p>18.1 Định nghĩa về Trường hợp bất khả kháng: “Sự Kiện Bất Khả Kháng” là những sự kiện hoặc hoàn cảnh đặc biệt mà: (a) nằm ngoài kiểm soát một cách hợp lý của (các) Bên bị ảnh hưởng; và (b) không thể lường trước được khi ký Hợp đồng này, và không được gây ra bởi lỗi của bất cứ bên nào; và (c) dẫn đến hậu quả là không thể tránh khỏi sau khi đã áp dụng tất cả các phương pháp cải thiện cần thiết.</p>
        <p>18.2 Lỗ và thiếu hụt tài chính hoặc khả năng nhân sự hoặc khả năng thanh toán sẽ không bao giờ được coi là một sự kiện nằm ngoài kiểm soát một cách hợp lý của một trong (các) Bên.</p>
        <p>18.3 Trong trường hợp Sự Kiện Bất Khả Kháng và miễn là: Bên chịu Sự Kiện Bất Khả Kháng sẽ nỗ lực hết sức để vượt qua Sự Kiện Bất Khả Kháng sớm nhất có thể, và Bên chịu Sự Kiện Bất Khả Kháng sẽ ngay lập tức, sau khi biết có Sự Kiện Bất Khả Kháng, thông báo cho Bên kia về Sự Kiện Bất Khả Kháng, nguyên nhân và dự kiến thời gian diễn ra. Thì việc không thực hiện hoặc thực hiện không phù hợp hoặc trì hoãn (được gây ra bởi Sự Kiện Bất Khả Kháng) thực hiện nghĩa vụ của mình của Các Bên theo Hợp đồng này sẽ không cấu thành việc vi phạm Hợp đồng hoặc là cơ sở của bất cứ khiếu nại nào, và việc thực thi nghĩa vụ của Các Bên theo Hợp đồng này sẽ tạm dừng trong suốt khoảng thời gian của Sự Kiện Bất Khả Kháng và tất cả các quy định của Hợp đồng này sẽ được gia hạn một khoảng thời gian tương đương với khoảng thời gian diễn ra Sự Kiện Bất Khả Kháng.</p>
        <p>18.4 Nghĩa vụ giảm đến mức tối thiểu việc chậm trễ: (a) Mỗi Bên lúc nào cũng phải cố gắng giảm thiểu việc chậm trễ trong việc thực hiện Hợp đồng vì hậu quả của Trường hợp bất khả kháng. (b) Bên bị cản trở sẽ thông báo bằng văn bản cho Bên còn lại khi Trường hợp bất khả kháng không còn ảnh hưởng đến việc thực hiện Hợp đồng.</p>
        <p>18.5 Bên A sẽ thông báo tới Bên B về việc chấm dứt thực hiện Hợp đồng này nếu việc không thực hiện Hợp đồng tiếp tục hoặc, theo quan điểm của Bên A, là sẽ tiếp tục diễn ra trong khoảng thời gian quá ba mươi (30) ngày, mà không có khoản bồi thường nào từ Bên A hoặc Bên B, và trong trường hợp đó không có nghĩa vụ nào phát sinh vì lý do chấm dứt này.</p>

        <p className="font-bold">ĐIỀU 19: GIẢI QUYẾT TRANH CHẤP</p>
        <p>19.1 Nếu có phát sinh bất kỳ tranh chấp khiếu nại nào giữa Bên A và Bên B mà Các Bên không thể giải quyết được theo tinh thần của Hợp đồng này thì tranh chấp hoặc khiếu nại đó sẽ được giải quyết bằng thương lượng giữa Các Bên căn cứ vào nguyên tắc công bằng, bình đẳng.</p>

        <p className="font-bold">ĐIỀU 20: CÁC ĐIỀU KHOẢN KHÁC</p>
        <p>20.1 Sự thông tin/ Việc thông báo: (a) Tất cả các thông báo, yêu cầu, khiếu nại hoặc liên lạc được một Bên gửi đến Bên còn lại phải bằng văn bản hoặc các hình thức khác có giá trị tương đương văn bản theo quy định của pháp luật và sẽ được coi là đã được gửi một cách hợp lệ nếu được gửi qua fax/thư điện tử/trực tiếp hoặc bằng thư bảo đảm đến địa chỉ của mỗi Bên được quy định tại Hợp đồng này hoặc bất cứ địa chỉ nào khác mà Bên kia thông báo trước. (b) Tất cả các thông báo, yêu cầu, khiếu nại hoặc liên lạc giữa Các Bên theo Hợp đồng này sẽ được coi là đã nhận được: (i) Vào ngày gửi nếu được gửi bằng thư điện tử/fax hoặc nếu gửi trực tiếp với sự xác nhận của người nhận; (ii) Căn cứ vào ngày gửi thư được ghi theo dấu xác nhận của Bưu điện, nếu có gửi cho Bên kia bằng thư đảm bảo hoặc thư có đóng dấu xác nhận; (iii) Căn cứ vào ngày gửi thư do Bên kia ghi nếu không gửi bằng thư bảo đảm hoặc thư có đóng dấu xác nhận.</p>
        <p>20.2 Luật áp dụng: Hợp đồng này được diễn giải và điều chỉnh mọi khía cạnh theo pháp luật của nước Cộng Hòa Xã Hội Chủ Nghĩa Việt Nam.</p>
        <p>20.3 Tính riêng rẽ: Bất cứ điều khoản, điều kiện, quy định, ràng buộc hoặc cam đoan nào được quy định trong Hợp đồng này vô hiệu, không thể thực hiện được hoặc mất hiệu lực sẽ không có hiệu lực trong phạm vi vô hiệu, không thể thực hiện của điều khoản đó, nhưng sẽ không ảnh hưởng đến hiệu lực của những điều khoản còn lại trong Hợp đồng; và bất cứ sự vô hiệu, không thể thực hiện được hoặc mất hiệu lực này sẽ không làm vô hiệu hoặc khiến cho các điều khoản, điều kiện, quy định, ràng buộc hoặc các cam đoan trong Hợp đồng này trở nên vô hiệu, không thể thực hiện được hoặc mất hiệu lực.</p>
        <p>20.4 Quyền ưu tiên của các tài liệu: Các tài liệu hình thành nên Hợp đồng sẽ được coi như là sự giải thích lẫn nhau giữa tài liệu này với tài liệu khác. Trong trường hợp có bất kỳ sự mơ hồ hay khác biệt được tìm thấy trong các tài liệu này, Bên A sẽ đưa ra những hướng dẫn cần thiết cho Bên B, và quyền ưu tiên của các tài liệu sẽ theo trình tự ưu tiên từ (1) đến (7) như sau (nếu có): (1) Các điều khoản Hợp đồng; (2) Bảng Tham Chiếu; (3) Bảng Kê Chi Tiết Khối Lượng; (4) Bản Mô Tả Chi Tiết Kỹ Thuật; (5) Các Bản Vẽ; (6) Tiến độ Công việc; (7) Các tài liệu khác hình thành nên Hợp đồng.</p>
        <p>20.5 Bảo mật thông tin: (a) Mỗi Bên sẽ bảo mật các thông tin nhận được từ Bên kia trong quá trình thực hiện Hợp đồng trừ khi: (i) được Bên kia cho phép tiết lộ thông tin đó; (ii) bị pháp luật yêu cầu tiết lộ thông tin đó; (iii) bị cơ quan nhà nước yêu cầu tiết lộ thông tin, trong trường hợp đó, và trong phạm vi được phép thực hiện, Bên đó sẽ nỗ lực để thông báo sớm nhất có thể cho Bên kia về việc tiết lộ theo yêu cầu đó. (b) Điều khoản này tiếp tục duy trì tính ràng buộc và có hiệu lực sau khi Hợp đồng này thanh lý hoặc chấm dứt.</p>
        <p>20.6 Thỏa thuận toàn phần: Thỏa thuận này là thỏa thuận toàn phần giữa Các Bên và sẽ thay thế cho tất cả các đề nghị, thương lượng, phản đối, thỏa thuận sơ bộ, kể cả các dịch vụ được yêu cầu trước đây. Sự bổ sung sửa đổi bất kỳ điều khoản của thỏa thuận này bao gồm cả sự thay đổi các Công việc, sẽ chỉ ràng buộc Bên A và Bên B tuân theo bằng các văn bản tu chỉnh được ký xác nhận bởi cả Các bên.</p>
        <p>20.7 Sự chuyển nhượng và hợp đồng thầu phụ: Bên B sẽ không chuyển nhượng và/ hoặc ký hợp đồng thầu phụ đối với toàn bộ hoặc bất kỳ phần nào của Công việc, trừ trường hợp có sự đồng ý trước bằng văn bản của Bên A.</p>
        <p>20.8 Ngôn ngữ: Hợp đồng này được lập thành hai (02) bản gốc có hiệu lực như nhau, mỗi Bên giữ một (01) bản.</p>

        <p className="nikkoh-keep-with-next">
          <strong>ĐỂ CHỨNG MINH,</strong> Các Bên ký kết Hợp đồng này thông qua những đại diện được ủy quyền vào ngày tháng năm được ghi ở trên và có hiệu lực kể từ ngày ký cho đến ngày Các Bên hoàn tất mọi nghĩa vụ quy định trong Hợp đồng.
        </p>

        {/* Signature Block */}
        <table className="nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break w-full border-collapse border border-slate-900 mt-4 text-[11.5px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 p-3 w-1/2 font-bold align-top">
                ĐẠI DIỆN BÊN A
                <div className="h-20" />
              </td>
              <td className="border border-slate-900 p-3 w-1/2 font-bold align-top">
                ĐẠI DIỆN BÊN B
                <div className="h-20" />
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-3 py-2">
                <strong>Tên: NGUYỄN DUY HƯNG</strong>
                <br />
                Chức danh: Giám đốc
              </td>
              <td className="border border-slate-900 px-3 py-2">
                Tên:{' '}
                <strong className={slotClass('partyBRepName')}>
                  {data.partyBRepName || po.partnerAttention || '...................'}
                </strong>
                <br />
                Chức danh:{' '}
                <span className={slotClass('partyBRepTitle')}>
                  {data.partyBRepTitle || '...................'}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </WordA4Sheet>

      {/* TRANG 7: BẢNG THAM CHIẾU (TÁCH RIÊNG TỜ A4 ĐỘC LẬP SAU KHỐI CHỮ KÝ) */}
      <WordA4Sheet
        pageNumber={7}
        subtitle="Bảng Tham Chiếu"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        className="space-y-3"
      >
        <div className="text-center">
          <h2 className="text-base font-bold uppercase">BẢNG THAM CHIẾU</h2>
          <p className="text-[11.5px]">
            Là một phần không tách rời Hợp đồng số{' '}
            <strong className={slotClass('contractNumber')}>
              {contractNumber || `......../${dateParts.yyyy}/HĐTC/NIKKOH-${po.partnerCode}`}
            </strong>{' '}
            ngày {dateParts.dd}/{dateParts.mm}/{dateParts.yyyy}
          </p>
        </div>

        <table className="w-full border-collapse border border-slate-900 text-[11.5px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[7%]">Số</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[28%]">THUẬT NGỮ</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[65%]">CHI TIẾT</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">1</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Công việc</td>
              <td className="border border-slate-900 px-2 py-1.5">
                Thi công <span className={`font-semibold ${slotClass()}`}>{po.workScope}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">2</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Dự án</td>
              <td className="border border-slate-900 px-2 py-1.5 font-bold uppercase">
                <span className={slotClass()}>{project.name}</span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">3</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Ngày bắt đầu thi công</td>
              <td className="border border-slate-900 px-2 py-1.5 font-mono-tabular">
                <span className={slotClass()}>
                  {startParts.dd}/{startParts.mm}/{startParts.yyyy}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">4</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Ngày hoàn tất thi công</td>
              <td className="border border-slate-900 px-2 py-1.5 font-mono-tabular">
                <span className={slotClass()}>
                  {endParts.dd}/{endParts.mm}/{endParts.yyyy}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">5</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Giá trị Hợp Đồng</td>
              <td className="border border-slate-900 px-2 py-1.5">
                <strong className={`font-mono-tabular ${slotClass()}`}>
                  {fin.totalAmount.toLocaleString('vi-VN')} VND
                </strong>{' '}
                (<em>Bằng chữ: <span className={slotClass()}>{fin.totalInWords}</span></em>),
                <br />
                Bao gồm thuế GTGT ({fin.vatPercent}%).
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold" rowSpan={2}>
                6
              </td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                6.1 Thanh toán lần tạm ứng
              </td>
              <td className="border border-slate-900 px-2 py-1.5">
                <span className={slotClass()}>
                  {firstInstallment
                    ? `${firstInstallment.label} ${firstInstallment.termBracketText} — ${firstInstallment.dueCondition || 'sau khi bên A ký hợp đồng với bên B'}`
                    : 'Theo thỏa thuận PO'}
                </span>
                <br />
                Hồ sơ bao gồm: (a) Đề nghị thanh toán; (b) Hóa đơn giá trị gia tăng tương ứng với giá trị tạm ứng.
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                6.2 Thanh toán theo tiến độ &amp; đợt cuối
              </td>
              <td className="border border-slate-900 px-2 py-1.5">
                {lastInstallments.length > 0 ? (
                  <div className="space-y-0.5 mb-1">
                    {lastInstallments.map((inst) => (
                      <p key={inst.id} className={slotClass()}>
                        - {inst.label} {inst.termBracketText} — {inst.dueCondition || 'Theo nghiệm thu hoàn thành'}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className={slotClass()}>
                    Giá trị còn lại của Hợp đồng sau khi nghiệm thu, quyết toán và bên B cung cấp đầy đủ hồ sơ.
                  </p>
                )}
                Hồ sơ bao gồm: (a) Đề nghị thanh toán; (b) Hóa đơn giá trị gia tăng tương ứng với giá trị Công việc hoàn thành; (c) Biên bản Nghiệm Thu toàn bộ Công việc.
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">7</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Tiền giữ lại</td>
              <td className="border border-slate-900 px-2 py-1.5">
                <span className={slotClass()}>
                  {getWarrantyModeLabel(po.warrantyMode, po.warrantyRetentionPercent)}
                </span>
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">8</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Thời hạn Bảo hành</td>
              <td className="border border-slate-900 px-2 py-1.5">
                Cam kết bảo hành <strong className={slotClass()}>{po.warrantyMonths}</strong> tháng.
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">9</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                Phạt do chậm Tiến độ Công việc
              </td>
              <td className="border border-slate-900 px-2 py-1.5">
                {data.delayPenaltyNote ||
                  'Tối đa là mười hai phần trăm (12%) của Giá trị Hợp đồng với mức phạt một phần trăm (1%) của Giá trị Hợp đồng cho mỗi ngày trì hoãn'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">10</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Chứng Bảo Đảm Tạm Ứng</td>
              <td className="border border-slate-900 px-2 py-1.5">{data.advanceGuaranteeNote || 'Không áp dụng'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">11</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                Chứng Thư Bảo Đảm Thực Hiện Hợp Đồng
              </td>
              <td className="border border-slate-900 px-2 py-1.5">{data.performanceGuaranteeNote || 'Không áp dụng'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">12</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                Chứng Thư Bảo Đảm Bảo Hành
              </td>
              <td className="border border-slate-900 px-2 py-1.5">{data.warrantyGuaranteeNote || 'Không áp dụng'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">13</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                Bảo hiểm trách nhiệm công cộng
              </td>
              <td className="border border-slate-900 px-2 py-1.5">{data.publicLiabilityInsuranceNote || 'Không áp dụng'}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">14</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">
                Tiêu chuẩn thi công Nikkoh
              </td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Áp dụng</td>
            </tr>
          </tbody>
        </table>
      </WordA4Sheet>

      {/* TRANG 8: TIÊU CHUẨN THI CÔNG & PHỤ LỤC BẢNG KÊ CHI TIẾT KHỐI LƯỢNG (BOQ) */}
      <WordA4Sheet
        pageNumber={8}
        subtitle="Tiêu chuẩn thi công & Phụ lục BOQ"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        className="space-y-4"
      >
      {/* TIÊU CHUẨN THI CÔNG NIKKOH - PHẦN HOÀN THIỆN */}
      <div className="print-avoid-break space-y-2">
        <p className="font-bold italic uppercase text-[12px]">
          TIÊU CHUẨN THI CÔNG NIKKOH - PHẦN HOÀN THIỆN
        </p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[6%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[16%]">Nội dung</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[18%]">Yêu cầu kỹ thuật</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[52%]">Trách nhiệm của nhà thầu</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[8%]">Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">1</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Vật liệu sử dụng</td>
              <td className="border border-slate-900 px-2 py-1.5">Tiêu chuẩn Việt nam</td>
              <td className="border border-slate-900 px-2 py-1.5">
                Trong trường hợp bảng giá nhà thầu/ BOQ không ghi rõ cấp, loại vật liệu. Nhà thầu phải sử dụng loại tốt nhất, loại 1, loại A ...
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">2</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Tiêu chuẩn hoàn thiện &amp; nghiệm thu</td>
              <td className="border border-slate-900 px-2 py-1.5">Áp dụng cho cả công tác làm mới và sửa chữa</td>
              <td className="border border-slate-900 px-2 py-1.5">
                Trong trường hợp hiện trạng công trình hoặc tính chất công việc được giao khiến nhà thầu không thể hoàn thiện công việc đảm bảo chất lượng, thẩm mỹ thì cần báo trước cho bên A. Nếu tự ý thực hiện công việc và không đảm bảo chất lượng thì sẽ không được nghiệm thu thanh toán.
                <br />
                Chất lượng hoàn thiện phải đạt TCVN 5674:1992, TCVN 6934: 2001, TCVN 9377:2012
              </td>
              <td className="border border-slate-900 px-2 py-1.5 text-center font-bold">F</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">3</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Vệ sinh công trường</td>
              <td className="border border-slate-900 px-2 py-1.5" />
              <td className="border border-slate-900 px-2 py-1.5">
                Nhà thầu phải có trách nhiệm giữ vệ sinh chung công trường.
                <br />
                Phải tự thu dọn phần rác thải do công việc thi công của mình tạo ra.
                <br />
                Nếu không giữ gìn vệ sinh sẽ bị phạt và phải trả tiền phí vệ sinh.
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">4</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Chấp hành nội quy</td>
              <td className="border border-slate-900 px-2 py-1.5" />
              <td className="border border-slate-900 px-2 py-1.5">
                Nhà thầu phải có trách nhiệm chấp hành nội quy công trường.
                <br />
                Tuân thủ Nội quy an toàn lao động và các quy định ATLĐ hiện hành.
                <br />
                Không chấp hành sẽ bị phạt tiền và đình chỉ thi công. Mọi thiệt hại liên quan đến việc vi phạm Nhà thầu phải chịu hoàn toàn trách nhiệm.
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">5</td>
              <td className="border border-slate-900 px-2 py-1.5 font-semibold">Tiến độ thi công</td>
              <td className="border border-slate-900 px-2 py-1.5" />
              <td className="border border-slate-900 px-2 py-1.5">
                Nhà thầu phải báo nghiệm thu các hạng mục liên quan trước khi đóng trần.
              </td>
              <td className="border border-slate-900 px-2 py-1.5" />
            </tr>
          </tbody>
        </table>
      </div>

      {/* PHỤ LỤC: BẢNG KÊ CHI TIẾT KHỐI LƯỢNG (BOQ) */}
      <div className="print-avoid-break space-y-2 pt-2">
        <div className="flex items-center justify-between">
          <p className="font-bold uppercase text-[12px]">
            PHỤ LỤC: BẢNG KÊ CHI TIẾT KHỐI LƯỢNG (BOQ)
          </p>
          {editMode && (
            <button
              type="button"
              onClick={addBoqItem}
              className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-900 text-white font-sans text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm dòng khối lượng</span>
            </button>
          )}
        </div>
        <table className={`w-full border-collapse border border-slate-900 text-[11px] ${slotClass('boqItems')}`}>
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[6%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[38%]">Hạng mục công việc</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[10%]">ĐVT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[12%] text-right">Khối lượng</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[16%] text-right">Đơn giá (VNĐ)</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[18%] text-right">Thành tiền (VNĐ)</th>
              {editMode && <th className="no-print border border-slate-900 px-1 py-1.5 w-8" />}
            </tr>
          </thead>
          <tbody>
            {data.boqItems.map((item, idx) => (
              <tr key={item.id}>
                <td className="border border-slate-900 px-2 py-1.5 text-center font-mono-tabular">
                  {idx + 1}
                </td>
                <td className="border border-slate-900 px-2 py-1.5">
                  {editMode ? (
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => updateBoqItem(item.id, { name: e.target.value })}
                      className="no-print w-full border border-slate-300 rounded px-1.5 py-0.5 bg-white font-sans"
                    />
                  ) : (
                    item.name
                  )}
                </td>
                <td className="border border-slate-900 px-2 py-1.5 text-center">
                  {editMode ? (
                    <input
                      type="text"
                      value={item.unit}
                      onChange={(e) => updateBoqItem(item.id, { unit: e.target.value })}
                      className="no-print w-full border border-slate-300 rounded px-1 py-0.5 text-center bg-white font-sans"
                    />
                  ) : (
                    item.unit
                  )}
                </td>
                <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                  {editMode ? (
                    <input
                      type="number"
                      step="any"
                      value={item.quantity}
                      onChange={(e) =>
                        updateBoqItem(item.id, { quantity: Number(e.target.value) || 0 })
                      }
                      className="no-print w-full border border-slate-300 rounded px-1 py-0.5 text-right bg-white"
                    />
                  ) : (
                    item.quantity
                  )}
                </td>
                <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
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
                      className="no-print w-full border border-slate-300 rounded px-1 py-0.5 text-right bg-white"
                    />
                  ) : (
                    item.unitPrice.toLocaleString('vi-VN')
                  )}
                </td>
                <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-bold">
                  {item.amount.toLocaleString('vi-VN')}
                </td>
                {editMode && (
                  <td className="no-print border border-slate-900 px-1 text-center">
                    <button
                      type="button"
                      onClick={() => removeBoqItem(item.id)}
                      className="text-rose-600 hover:text-rose-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            <tr className="bg-slate-50 font-bold">
              <td colSpan={5} className="border border-slate-900 px-2 py-1.5 text-right">
                Tổng cộng theo Bảng Kê (tham chiếu Giá trị Hợp đồng {formatDateVN(po.poDate)}):
              </td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                {boqTotal.toLocaleString('vi-VN')} VNĐ
              </td>
              {editMode && <td className="no-print border border-slate-900" />}
            </tr>
          </tbody>
        </table>
      </div>
      </WordA4Sheet>

      {/* TRANG 9: BIÊN BẢN NGHIỆM THU HOÀN THÀNH CÔNG VIỆC */}
      <WordA4Sheet
        pageNumber={9}
        subtitle="Biên bản Nghiệm thu"
        hardPageBreakBefore={true}
        hardPageBreakAfter={true}
        dataTestId="hdtc-acceptance-minutes"
        className="space-y-3"
      >
        <div className="text-center space-y-0.5">
          <p className="font-bold uppercase text-[12px]">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
          <p className="font-bold text-[11.5px] underline underline-offset-4">
            Độc lập - Tự do - Hạnh phúc
          </p>
          <h2 className="text-base font-extrabold uppercase pt-2">
            BIÊN BẢN NGHIỆM THU HOÀN THÀNH CÔNG VIỆC
          </h2>
          <p className="italic text-[11.5px]">
            Căn cứ Hợp đồng số: {contractNumber || po.contractNumber || po.poNumber} · PO: {po.poNumber}
          </p>
        </div>

        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 w-[32%] font-semibold">Bên A (Chủ đầu tư / Nhà thầu chính)</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <strong>CÔNG TY CỔ PHẦN XÂY DỰNG &amp; THƯƠNG MẠI NIKKOH</strong> — Đại diện: <strong>Ông NGUYỄN DUY HƯNG</strong> (Giám đốc)
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 font-semibold">Bên B (Nhà thầu phụ / NCC)</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-bold uppercase">{po.partnerName}</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 font-semibold">Công trình / Hạng mục</td>
              <td className="border border-slate-900 px-2.5 py-1.5">
                <strong>{project.name}</strong> — {po.workScope}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2.5 py-1.5 font-semibold">Thời gian hoàn thành &amp; nghiệm thu</td>
              <td className="border border-slate-900 px-2.5 py-1.5 font-mono-tabular">
                {formatDateVN(po.startDate)} đến {formatDateVN(po.endDate)}
              </td>
            </tr>
          </tbody>
        </table>

        <p className="font-bold">1. Kết quả nghiệm thu khối lượng &amp; giá trị hoàn thành</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[8%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[50%] text-left">Nội dung đối chiếu</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[24%] text-right">Giá trị (VNĐ)</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[18%]">Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">1</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Hợp đồng gốc đã ký (bao gồm VAT {fin.vatPercent}%)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liveProgress.baseContractAmount.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5 text-center">Theo HĐ/PO gốc</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">2</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Phụ lục / Phát sinh nghiệm thu (+/-)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liveProgress.variationAmount > 0
                  ? `+${liveProgress.variationAmount.toLocaleString('vi-VN')} VNĐ`
                  : liveProgress.variationAmount < 0
                  ? `-${Math.abs(liveProgress.variationAmount).toLocaleString('vi-VN')} VNĐ`
                  : '0 VNĐ'}
              </td>
              <td className="border border-slate-900 px-2 py-1.5 text-center">
                {liveProgress.variationAmount === 0 ? 'Không phát sinh' : 'Điều chỉnh/VO'}
              </td>
            </tr>
            <tr className="bg-slate-50 font-bold">
              <td className="border border-slate-900 px-2 py-1.5 text-center">3</td>
              <td className="border border-slate-900 px-2 py-1.5 uppercase">Tổng giá trị nghiệm thu / quyết toán cuối cùng</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                {liveProgress.finalSettlementGross.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5 text-center">ĐẠT YÊU CẦU</td>
            </tr>
          </tbody>
        </table>

        <p className="italic text-[11.5px]">
          (Bằng chữ: <strong>{numberToVietnameseWords(liveProgress.finalSettlementGross)}</strong>)
        </p>
        <p className="nikkoh-keep-with-next">
          <strong>2. Kết luận:</strong> Hai bên thống nhất nghiệm thu toàn bộ khối lượng công việc hoàn thành đạt yêu cầu kỹ thuật, chất lượng, tiến độ làm cơ sở thanh toán và thanh lý Hợp đồng.
        </p>

        <div className="nikkoh-signature-keep nikkoh-signature-page-end break-inside-avoid break-after-page print-avoid-break grid grid-cols-2 gap-6 text-center pt-5">
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên và đóng dấu)</p>
            <div className="h-16" />
            <p className="font-bold">NGUYỄN DUY HƯNG</p>
          </div>
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN B</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên và đóng dấu)</p>
            <div className="h-16" />
            <p className="font-bold uppercase">{data.partyBRepName || po.partnerAttention || po.partnerName}</p>
          </div>
        </div>
      </WordA4Sheet>

      {/* TRANG 10: BIÊN BẢN THANH LÝ HỢP ĐỒNG */}
      <WordA4Sheet
        pageNumber={10}
        subtitle="Biên bản Thanh lý Hợp đồng"
        hardPageBreakBefore={true}
        dataTestId="hdtc-liquidation-minutes"
        className="space-y-3"
      >
        <div className="text-center space-y-0.5">
          <p className="font-bold uppercase text-[12px]">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
          <p className="font-bold text-[11.5px] underline underline-offset-4">
            Độc lập - Tự do - Hạnh phúc
          </p>
          <h2 className="text-base font-extrabold uppercase pt-2">
            BIÊN BẢN THANH LÝ HỢP ĐỒNG
          </h2>
          <p className="italic text-[11.5px]">
            Hợp đồng số: {contractNumber || po.contractNumber || po.poNumber} · Dự án: {project.name}
          </p>
        </div>

        <p className="font-bold">1. Đối chiếu giá trị quyết toán &amp; công nợ thanh toán</p>
        <table className="w-full border-collapse border border-slate-900 text-[11px]">
          <thead>
            <tr className="bg-slate-100">
              <th className="border border-slate-900 px-2 py-1.5 w-[7%]">STT</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[48%] text-left">Nội dung đối chiếu</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[27%] text-right">Số tiền (VNĐ)</th>
              <th className="border border-slate-900 px-2 py-1.5 w-[18%]">Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">1</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Hợp đồng gốc đã ký</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liveProgress.baseContractAmount.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">Đã gồm VAT {fin.vatPercent}%</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">2</td>
              <td className="border border-slate-900 px-2 py-1.5">Giá trị Phụ lục / Phát sinh (+/-)</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liveProgress.variationAmount > 0
                  ? `+${liveProgress.variationAmount.toLocaleString('vi-VN')} VNĐ`
                  : liveProgress.variationAmount < 0
                  ? `-${Math.abs(liveProgress.variationAmount).toLocaleString('vi-VN')} VNĐ`
                  : '0 VNĐ'}
              </td>
              <td className="border border-slate-900 px-2 py-1.5">
                {liveProgress.variationAmount === 0 ? 'Không phát sinh' : 'Theo nghiệm thu/VO'}
              </td>
            </tr>
            <tr className="bg-slate-50 font-bold">
              <td className="border border-slate-900 px-2 py-1.5 text-center">3</td>
              <td className="border border-slate-900 px-2 py-1.5 uppercase">Tổng giá trị Quyết toán cuối cùng</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                {liveProgress.finalSettlementGross.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">= (1) + (2)</td>
            </tr>
            <tr>
              <td className="border border-slate-900 px-2 py-1.5 text-center">4</td>
              <td className="border border-slate-900 px-2 py-1.5">Số tiền Bên A đã thanh toán các đợt</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                {liveProgress.actualPaidTotal.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">Đã chuyển khoản</td>
            </tr>
            <tr className="bg-slate-100 font-bold">
              <td className="border border-slate-900 px-2 py-1.5 text-center">5</td>
              <td className="border border-slate-900 px-2 py-1.5 uppercase">Số tiền còn lại Bên A phải thanh toán</td>
              <td className="border border-slate-900 px-2 py-1.5 text-right font-mono-tabular">
                {liveProgress.remainingPayable.toLocaleString('vi-VN')} VNĐ
              </td>
              <td className="border border-slate-900 px-2 py-1.5">= (3) - (4)</td>
            </tr>
          </tbody>
        </table>

        <p className="italic text-[11.5px]">
          Số tiền còn lại bằng chữ:{' '}
          <strong>
            {liveProgress.remainingPayable === 0
              ? 'Đã thanh toán đủ 100% giá trị quyết toán'
              : liveProgress.remainingPayableInWords}
          </strong>
        </p>

        <p className="font-bold">2. Thỏa thuận thanh lý</p>
        <p>
          2.1. Bên A thanh toán nốt số tiền còn lại là{' '}
          <strong className="font-mono-tabular">
            {liveProgress.remainingPayable.toLocaleString('vi-VN')} VNĐ
          </strong>{' '}
          vào tài khoản của Bên B (STK: <strong className="font-mono-tabular">{po.bankAccountNumber || '—'}</strong> tại {po.bankName || '—'}) sau khi nhận đủ hồ sơ thanh toán và hóa đơn hợp lệ.
        </p>
        <p className="nikkoh-keep-with-next">
          2.2. Sau khi Bên A hoàn tất thanh toán theo Mục 2.1, Hợp đồng số {contractNumber || po.contractNumber || po.poNumber} mặc nhiên được thanh lý; nghĩa vụ bảo hành {po.warrantyMonths} tháng của Bên B tiếp tục có hiệu lực theo điều khoản Hợp đồng.
        </p>

        <div className="nikkoh-signature-keep break-inside-avoid print-avoid-break grid grid-cols-2 gap-6 text-center pt-5">
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN A</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên và đóng dấu)</p>
            <div className="h-16" />
            <p className="font-bold">NGUYỄN DUY HƯNG</p>
          </div>
          <div>
            <p className="font-bold uppercase">ĐẠI DIỆN BÊN B</p>
            <p className="italic text-[11px]">(Ký, ghi rõ họ tên và đóng dấu)</p>
            <div className="h-16" />
            <p className="font-bold uppercase">{data.partyBRepName || po.partnerAttention || po.partnerName}</p>
          </div>
        </div>
      </WordA4Sheet>
    </div>
  );
};
