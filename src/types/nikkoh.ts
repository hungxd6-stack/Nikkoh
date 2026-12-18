export type ExternalPartnerRoleId =
  | 'CLIENT_OWNER'
  | 'CLIENT_DESIGNER'
  | 'CLIENT_CONSULTANT';

export type RoleId =
  | 'SUPER_ADMIN'
  | 'PROJECT_DIRECTOR'
  | 'PM'
  | 'SITE_SUPERVISOR'
  | 'ACCOUNTANT'
  | 'ADMIN'
  | 'PURCHASING'
  | 'QS'
  | 'DESIGN_MARKETING'
  | ExternalPartnerRoleId;

export type PartnerAccessStage =
  | 'ACTIVE_CONSTRUCTION'
  | 'LOCKED_SETTLED'
  | 'WARRANTY_ONLY';

export type AccountStatus = 'ACTIVE' | 'PENDING_APPROVAL' | 'REJECTED' | 'ARCHIVED';

export type NhanSuTrangThaiVN =
  | 'Đã kích hoạt'
  | 'Chờ Giám đốc phê duyệt'
  | 'Từ chối'
  | 'Đã nghỉ việc';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  isFirstLogin?: boolean;
  position?: string; // Chức vụ cụ thể
  role: RoleId;
  subRoleLabel?: string;
  status: AccountStatus;
  archivedAt?: string;
  archivedReason?: string;
  createdBy: string;
  createdById?: string;
  createdAt: string;
  phone: string;
  salary: number;
  onTimeRate: number;
  qaScore: number;
  completedCount: number;
  specialty: string;
  personalTaxRate?: number;
  /** Thông tin tài khoản ngân hàng cá nhân để nhận chi thưởng dự án */
  bankAccountNumber?: string;
  bankName?: string;
  /** URL ảnh chữ ký điện tử trong suốt (PNG) lưu trên Supabase Storage (nikkoh_files) */
  signatureUrl?: string;
  /** URL ảnh đại diện cá nhân (Avatar) lưu trên Supabase Storage (nikkoh_files) */
  avatarUrl?: string;
  /** Danh sách ID dự án được cấp quyền truy cập (dành cho Đối tác bên ngoài) */
  assignedProjectIds?: string[];
  /** Đơn vị công tác / Tên tổ chức của Đối tác */
  partnerCompany?: string;
  /** Vòng đời bảo mật 3 giai đoạn của tài khoản Khách hàng / Đối tác */
  partnerAccessStage?: PartnerAccessStage;
  /** Mã PIN 6 số đơn giản để copy nhanh vào mẫu tin nhắn Zalo */
  partnerAccessPin?: string;
  /** Thời điểm tự động khóa khi hoàn tất quyết toán */
  partnerLockedAt?: string;
  /** Thời điểm mở khóa chế độ Bảo hành */
  partnerWarrantyUnlockedAt?: string;
  partnerWarrantyUnlockedByName?: string;
}

export type ProjectTabStatus = 'PENDING' | 'ACTIVE' | 'COMPLETED';

export type ProjectWorkflowStage =
  | 'WAITING_DIRECTOR_APPROVAL'
  | 'WAITING_DIRECTOR_CLAIM'
  | 'OPEN_QUEST_BOARD'
  | 'IN_EXECUTION'
  | 'COMPLETED';

export type StandardMaterialCategory =
  | 'Trần'
  | 'Tường'
  | 'Sàn'
  | 'Đồ nội thất'
  | 'M&E'
  | 'Đèn'
  | 'Khác';

export type LegacyMaterialCategory =
  | 'Sơn'
  | 'Gỗ – Laminate – Melamine – Chỉ nẹp'
  | 'Gạch – Đá'
  | 'Bọc nệm'
  | 'Thiết bị/Phụ kiện';

export type MaterialCategory = StandardMaterialCategory | LegacyMaterialCategory;

export type MaterialApprovalDecision = 'YES' | 'NO' | 'RE-SUBMIT';

export type MaterialOrderStatus =
  | 'Chưa đặt hàng'
  | 'Đang sản xuất'
  | 'Đang vận chuyển'
  | 'Đã tới công trường';

export interface MaterialItem {
  id: string;
  category: MaterialCategory;
  code: string;
  colorCode: string;
  swatchColor?: string;
  photoUrl?: string;
  nameAndSpec: string;
  manufacturerAndDrawingCode: string;
  areaAndLocation: string;
  drawingRefAndNotes: string;
  productionDays: number;
  orderDate: string;
  requiredOnSiteDate: string;
  status: MaterialOrderStatus;
  approvalStatus?: MaterialApprovalDecision;
  approvedByName?: string;
  approvedDate?: string;
}

export type SampleApprovalStatus =
  | 'Chưa trình'
  | 'Đã trình - Chờ duyệt'
  | 'Đã duyệt - Approved'
  | 'Không duyệt - Rejected'
  | 'Yêu cầu trình lại - Revise & Resubmit';

export interface SampleHeaderInfo {
  docCode: string;
  revision: string;
  issueDate: string;
  designer: string;
  drawingBasis: string;
  contactPerson: string;
}

export interface SampleItem {
  id: string;
  photoUrl?: string;
  swatchColor?: string;
  sampleCode: string;
  revision: string;
  materialAndSpec: string;
  locationAndDrawingRef: string;
  submittedDate: string;
  responseDueDate: string;
  status: SampleApprovalStatus;
  approvalDecision?: MaterialApprovalDecision;
  clientFeedback: string;
  approverName: string;
  approvedDate: string;
}

export type ExpenseCategory =
  | 'Thầu phụ thi công'
  | 'Vật tư hoàn thiện'
  | 'Nhân công công trường'
  | 'Chi phí quản lý'
  | 'Chi phí ngoại giao'
  | 'Phát sinh thầu phụ'
  | 'Chi phí khác'
  | 'Nộp Thuế TNCN'
  | 'Phí xử lý hóa đơn'
  | 'Chi phí quản lý / Chi phí ngoài không hóa đơn';

export type ExpenseApprovalStatus = 'Chờ duyệt' | 'Đã duyệt' | 'Từ chối';

export type ExpenseRecordState = 'ACTIVE' | 'DELETED' | 'TRANSFERRED_OUT';

export type OtherExpenseFlowType =
  | 'NEW_ADVANCE'
  | 'COMPANY_PREPAID'
  | 'PERSONAL_REIMBURSEMENT';

export type OtherExpenseWorkflowStatus =
  | 'PENDING_LEADER_APPROVAL'
  | 'APPROVED_WAITING_ACCOUNTANT_DISBURSE'
  | 'APPROVED_WAITING_ACCOUNTANT_RECORD'
  | 'PENDING_ACCOUNTANT_DOC_CHECK'
  | 'NEED_MORE_DOCS'
  | 'PENDING_DIRECTOR_DNTT_APPROVAL'
  | 'APPROVED_WAITING_REIMBURSEMENT_PAY'
  | 'COMPLETED'
  | 'REJECTED';

export interface OtherExpenseAttachment {
  id: string;
  name: string;
  url: string;
  fileType?: string;
  uploadedAt: string;
  uploadedByName: string;
  kind?: 'RECEIPT' | 'UNC';
}

export interface OtherExpenseDnttLineItem {
  id: string;
  description: string;
  preTaxAmount: number;
  taxAmount: number;
  totalAmount: number;
}

export interface OtherExpenseDnttData {
  requestNumber: string;
  requestDate: string;
  dnttProjectId: string;
  dnttProjectCode: string;
  dnttProjectName: string;
  recipientName: string;
  bankAccountNumber: string;
  bankName: string;
  flowType: OtherExpenseFlowType;
  paymentStatusActual: 'UNPAID' | 'PREPAID';
  prepaidDate?: string;
  prepaidVoucherNumber?: string;
  items: OtherExpenseDnttLineItem[];
  totalPreTax: number;
  totalTax: number;
  totalAmount: number;
  note?: string;
  createdById?: string;
  createdByName?: string;
  approvedByDirectorName?: string;
  approvedByDirectorAt?: string;
  paidByAccountantName?: string;
  paidByAccountantAt?: string;
  updatedAt: string;
}

export interface ExpenseItem {
  id: string;
  category: ExpenseCategory;
  description: string;
  preTaxAmount: number;
  vatPercent: number;
  tncnPercent: number;
  approvalStatus?: ExpenseApprovalStatus; // 'Đã duyệt' counts toward real-time budget & bonus
  enteredBy: string;
  enteredById?: string;
  enteredByRole: RoleId;
  attachmentName: string;
  attachmentUrl?: string;
  date: string;
  isVariation?: boolean;
  note?: string;
  flowType?: OtherExpenseFlowType;
  workflowStatus?: OtherExpenseWorkflowStatus;
  companyPrepaidDate?: string;
  companyPrepaidVoucher?: string;
  recipientName?: string;
  bankAccountNumber?: string;
  bankName?: string;
  receiptAttachments?: OtherExpenseAttachment[];
  uncAttachments?: OtherExpenseAttachment[];
  docReturnReason?: string;
  docCheckedByName?: string;
  docCheckedAt?: string;
  leaderReviewedById?: string;
  leaderReviewedByName?: string;
  leaderReviewedAt?: string;
  rejectionReason?: string;
  directorDnttApprovedById?: string;
  directorDnttApprovedByName?: string;
  directorDnttApprovedAt?: string;
  accountantCompletedById?: string;
  accountantCompletedByName?: string;
  accountantCompletedAt?: string;
  dntt?: OtherExpenseDnttData;
  /** Trạng thái lưu vết (mặc định undefined = ACTIVE) */
  recordState?: ExpenseRecordState;
  deletedById?: string;
  deletedByName?: string;
  deletedAt?: string;
  deleteReason?: string;
  transferredById?: string;
  transferredByName?: string;
  transferredAt?: string;
  transferReason?: string;
  transferredToProjectId?: string;
  transferredToProjectCode?: string;
  transferredToProjectName?: string;
  transferredTargetId?: string;
  transferredFromProjectId?: string;
  transferredFromProjectCode?: string;
  transferredFromProjectName?: string;
  transferredFromById?: string;
  transferredFromByName?: string;
  transferredFromAt?: string;
  transferInReason?: string;
  transferredFromId?: string;
  /** Liên kết tới khoản Chi phí ngoài / Hoàn ứng gốc (khi cộng thêm Thuế TNCN / Phí xử lý HĐ) */
  linkedExpenseId?: string;
  /** True = Hạch toán trực tiếp vào tổng chi phí dự án, KHÔNG tạo lệnh chuyển khoản cá nhân */
  isNoPersonalTransfer?: boolean;
  /** Nguồn thanh toán (tương thích ngược dữ liệu Supabase): 'SITE_ADVANCE' = chi từ Tạm ứng công trường */
  paymentSource?: 'DIRECT' | 'SITE_ADVANCE' | string;
  /** True = Khoản chi này thanh toán từ nguồn Tạm ứng công trường (trừ vào Hoàn ứng, không cộng trùng Tổng Thực Chi) */
  isPaidFromAdvance?: boolean;
  /** ID hồ sơ Tạm ứng công trường được trừ tiền */
  linkedAdvanceId?: string;
}

export interface ContractVariation {
  id: string;
  title: string;
  amount: number;
  createdAt: string;
  createdBy: string;
  note: string;
}

export interface ScheduleTask {
  id: string;
  wbs: string;
  name: string;
  plannedStart: string;
  plannedEnd: string;
  actualStart?: string;
  actualEnd?: string;
  plannedProgress: number;
  actualProgress: number;
  assigneeRole: string;
  assigneeUserId?: string;
  assigneeUserName?: string;
}

export interface DailyReportManpowerRow {
  id: string;
  role: string;
  todayCount: number;
  tomorrowCount: number;
}

export interface DailyReportCameraCone {
  id: string;
  origin: { x: number; y: number };
  target: { x: number; y: number };
  fovDegrees?: number;
}

export interface DailyReportPhotoGroup {
  id: string;
  index: number;
  locationImageUrl?: string;
  /** Ảnh mặt bằng gốc chưa đánh dấu để hỗ trợ Vẽ lại / Xóa hết đánh dấu */
  locationBaseImageUrl?: string;
  /** Danh sách nón hướng nhìn camera (tọa độ chuẩn hóa 0..1 trên ảnh mặt bằng) */
  locationCones?: DailyReportCameraCone[];
  photoUrls: string[];
  caption?: string;
}

export interface DailyProgressReport {
  id: string;
  date: string;
  tomorrowDate?: string;
  reporterName: string;
  reporterId?: string;
  reporterRole: RoleId;
  summary: string;
  photoUrls: string[];
  projectName?: string;
  location?: string;
  contractorName?: string;
  scheduleFrom?: string;
  scheduleTo?: string;
  actualProgressPercent?: number;
  pmName?: string;
  siteEngineerName?: string;
  workingHours?: string;
  manpowerRows?: DailyReportManpowerRow[];
  todayMaterials?: string[];
  tomorrowMaterials?: string[];
  todayWorkContent?: string[];
  tomorrowWorkContent?: string[];
  todayIncidents?: string[];
  tomorrowIncidents?: string[];
  issues?: string[];
  layoutMapUrl?: string;
  photoGroups?: DailyReportPhotoGroup[];
  pdfUrl?: string;
  pdfFileName?: string;
  createdAt?: string;
}

export type WarrantyStatus = 'Đang xử lý' | 'Đã hoàn thành' | 'Đã khắc phục';

export interface WarrantyIncident {
  id: string;
  title: string;
  description: string;
  severity: 'Nhẹ' | 'Trung bình' | 'Nghiêm trọng';
  status: WarrantyStatus;
  reportedById?: string;
  reportedByName: string;
  reportedAt: string;
  /** Thời gian bắt đầu xử lý (YYYY-MM-DD) */
  startDate?: string;
  /** Thời gian cam kết kết thúc (YYYY-MM-DD) */
  committedEndDate?: string;
  /** Giám sát công trình được phân công xử lý */
  assignedSupervisorId?: string;
  assignedSupervisorName?: string;
  /** Ảnh hiện trạng lỗi tải lên nikkoh_files */
  photoUrls: string[];
  /** Ảnh báo cáo kết quả sau khi sửa chữa (bắt buộc khi hoàn thành) */
  completionPhotoUrls?: string[];
  /** Chi phí phát sinh sửa chữa bảo hành (VNĐ) */
  repairCost?: number;
  /** Ghi chú vật tư/nhân công xử lý của Giám sát */
  completionNote?: string;
  resolvedAt?: string;
  completedById?: string;
  completedByName?: string;
  /** Chủ đầu tư xác nhận đã hoàn thành bảo hành */
  clientConfirmedAt?: string;
  clientConfirmedById?: string;
  clientConfirmedByName?: string;
}

export type DefectCategory =
  | 'Trần - Vách'
  | 'Sơn bả'
  | 'Sàn'
  | 'Đồ gỗ nội thất'
  | 'Điện - Chiếu sáng'
  | 'Cấp thoát nước'
  | 'Điều hòa MEP'
  | 'Kính - Kim loại'
  | 'Khác';

export type DefectPriority = 'Khẩn cấp' | 'Trung bình' | 'Nhẹ';

export type DefectStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'FIXED_PENDING_REVIEW'
  | 'CLOSED_APPROVED';

export interface DefectReviewLog {
  id: string;
  action: 'CREATED' | 'MARKED_FIXED' | 'APPROVED' | 'REJECTED_REWORK';
  actorId: string;
  actorName: string;
  actorRole: RoleId;
  note?: string;
  createdAt: string;
}

export interface ProjectDefectItem {
  id: string;
  /** Mã lỗi tự sinh: DEF-01, DEF-02... */
  code: string;
  /** Khu vực / vị trí cụ thể */
  area: string;
  priority: DefectPriority;
  category: DefectCategory;
  description: string;
  /** Ảnh hiện trạng ban đầu (Before) */
  beforePhotoUrls: string[];
  /** Ảnh thực tế sau khi khắc phục (After) */
  afterPhotoUrls: string[];
  /** Giám sát Nikkoh phụ trách */
  assignedSupervisorId?: string;
  assignedSupervisorName?: string;
  /** Nhà thầu phụ / Tổ thợ liên quan */
  subcontractorName?: string;
  /** Hạn cam kết khắc phục (YYYY-MM-DD) */
  dueDate?: string;
  status: DefectStatus;
  /** Ghi chú xử lý của Giám sát / PM khi báo đã sửa */
  fixNote?: string;
  fixedById?: string;
  fixedByName?: string;
  fixedAt?: string;
  /** Phản hồi / Duyệt của CĐT hoặc TVGS */
  reviewedById?: string;
  reviewedByName?: string;
  reviewedByRole?: RoleId;
  reviewedAt?: string;
  reviewNote?: string;
  /** Người tạo lỗi (Nikkoh hoặc Khách hàng) */
  createdById: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  updatedAt: string;
  history?: DefectReviewLog[];
}

export interface WarrantyRecoveryState {
  recovered: boolean;
  recoveredDate?: string;
  recoveredAmount?: number;
  confirmedById?: string;
  confirmedByName?: string;
  confirmedAt?: string;
  note?: string;
}

export type AcceptanceType = 'NGHIEM_THU_VAT_TU' | 'NGHIEM_THU_HANG_MUC';
export type AcceptanceStatus = 'Chờ nghiệm thu' | 'Đạt' | 'Yêu cầu sửa chữa';

export interface AcceptanceChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  note?: string;
}

export interface AcceptanceRecord {
  id: string;
  projectId: string;
  type: AcceptanceType;
  category: string; // Material lot OR 1 of 7 construction categories
  title: string;
  status: AcceptanceStatus;
  checklist: AcceptanceChecklistItem[];
  fixDeadline?: string; // han_chinh_sua YYYY-MM-DD
  photoUrls: string[]; // hinh_anh_urls stored in nikkoh_files
  createdById: string;
  createdByName: string;
  approvedByName?: string;
  date: string;
  note: string;
}

export interface QuestRoleSlot {
  role: RoleId;
  requiredCount: number;
  claimedUserIds: string[];
  invitedUserIds?: string[];
  openedAt: string;
}

export type ContractorHandoverStatus =
  | 'Dự kiến'
  | 'Chờ Purchasing xử lý'
  | 'Đã chuyển Kế toán'
  | 'Đã lập HĐ & Tạm ứng'
  | 'Đã hủy bỏ';

export type SubcontractorPaymentMethod = 'FULL_100' | 'INSTALLMENT_ADVANCE';

export type ContractorMilestoneKey = 'PO' | 'CONTRACT' | 'DNTT' | 'PAID';

export interface ContractorMilestonesState {
  poCompleted?: boolean;
  poCompletedAt?: string;
  contractCompleted?: boolean;
  contractCompletedAt?: string;
  dnttCompleted?: boolean;
  dnttCompletedAt?: string;
  paidCompleted?: boolean;
  paidCompletedAt?: string;
}

export interface ContractorEditLog {
  id: string;
  contractorId: string;
  contractorName: string;
  action: 'EDITED' | 'REPLACED' | 'DELETED';
  changesSummary: string;
  editedById?: string;
  editedBy: string;
  editedAt: string;
}

export interface ProjectContractor {
  id: string;
  name: string;
  trade: string;
  /** Người liên hệ của nhà thầu */
  contactPerson?: string;
  /** Số điện thoại liên hệ nhà thầu */
  contactPhone?: string;
  /** Giá chào thầu ban đầu (VNĐ - dùng để so sánh với Giá chốt giao thầu) */
  initialQuotedAmount?: number;
  /** Giá chốt giao thầu / Giá hợp đồng (VNĐ) */
  quotedAmount: number;
  /** Hình thức thanh toán đề nghị khi chuyển Purchasing */
  paymentMethod?: SubcontractorPaymentMethod;
  /** Tỷ lệ (%) tạm ứng nếu chọn Tạm ứng theo đợt */
  advancePercent?: number;
  note: string;
  status: ContractorHandoverStatus;
  sentToPurchasingAt?: string;
  sentToPurchasingBy?: string;
  sentToAccountantAt?: string;
  sentToAccountantBy?: string;
  contractPreparedAt?: string;
  contractPreparedBy?: string;
  milestones?: ContractorMilestonesState;
  editHistory?: ContractorEditLog[];
  /** Lưu vết Hủy bỏ hạng mục dự kiến chưa lập PO */
  cancelledById?: string;
  cancelledByName?: string;
  cancelledByRole?: RoleId;
  cancelledAt?: string;
  cancelReason?: string;
}

export type ProjectBudgetMode = 'PROFIT_TARGET' | 'ITEMIZED';

export type Kt02Category =
  | 'Nhà thầu phụ'
  | 'Tổ thợ - Nhân công'
  | 'Vật tư công trường'
  | 'Vật tư - Thiết bị đặt mua'
  | 'Chi phí khác';

export type Kt02WorkflowStatus =
  | 'Chờ Purchasing lập PO & HĐ'
  | 'Đã lập PO/HĐ — Chờ Purchasing lên ĐNTT'
  | 'Chờ Kế toán xử lý (Đã đủ PO & ĐNTT)'
  | 'Chờ Kế toán xử lý'
  | 'Nháp Kế toán'
  | 'Chờ duyệt chi'
  | 'Đã duyệt chi'
  | 'Đã quyết toán';

export interface Kt02Installment {
  id: string;
  label: string;
  amount: number;
  date: string;
  note: string;
  approved: boolean;
  approvedBy?: string;
  approvedAt?: string;
}

export interface Kt02EditHistoryItem {
  id: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  editedBy: string;
  editedAt: string;
}

export interface Kt02Entry {
  id: string;
  contractorId?: string;
  purchaseOrderId?: string;
  poNumberDisplay?: string;
  warrantyIncidentId?: string;
  category: Kt02Category;
  vendorName: string;
  workScope: string;
  preTaxAmount: number;
  vatPercent: number;
  tncnPercent: number;
  variationAmount: number;
  hasAdvance: boolean;
  advancePercent: number;
  requestedAdvanceAmount: number;
  installments: Kt02Installment[];
  isSettled: boolean;
  settledAmount: number;
  hasWarrantyRetention: boolean;
  warrantyPercent: number;
  status: Kt02WorkflowStatus;
  hasEditWarning: boolean;
  editHistory: Kt02EditHistoryItem[];
  note: string;
  createdById: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  updatedAt: string;
  approvedByName?: string;
  approvedAt?: string;
  settledByName?: string;
  settledAt?: string;
  /** Trạng thái lưu vết (mặc định undefined = ACTIVE) */
  recordState?: ExpenseRecordState;
  deletedById?: string;
  deletedByName?: string;
  deletedAt?: string;
  deleteReason?: string;
  transferredById?: string;
  transferredByName?: string;
  transferredAt?: string;
  transferReason?: string;
  transferredToProjectId?: string;
  transferredToProjectCode?: string;
  transferredToProjectName?: string;
  transferredTargetId?: string;
  transferredFromProjectId?: string;
  transferredFromProjectCode?: string;
  transferredFromProjectName?: string;
  transferredFromById?: string;
  transferredFromByName?: string;
  transferredFromAt?: string;
  transferInReason?: string;
  transferredFromId?: string;
}

export interface PenaltyAdjustmentHistoryItem {
  id: string;
  action: 'DIRECT_ADJUST' | 'PROPOSED' | 'APPROVED' | 'REJECTED';
  amount: number;
  previousAmount: number;
  reason: string;
  actorId: string;
  actorName: string;
  actorRole: RoleId;
  timestamp: string;
}

export interface PenaltyAdjustmentProposal {
  id: string;
  proposedAmount: number;
  reason: string;
  proposedById: string;
  proposedByName: string;
  proposedAt: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface PenaltyAdjustmentState {
  approvedAmount?: number | null;
  lastUpdatedBy?: string;
  lastUpdatedAt?: string;
  lastReason?: string;
  pendingProposal?: PenaltyAdjustmentProposal | null;
  history: PenaltyAdjustmentHistoryItem[];
}

export type Payment70Status = 'ALERT_OPEN' | 'ACCOUNTANT_CONFIRMED' | 'CLOSED';

export interface Payment70WorkflowState {
  status: Payment70Status;
  accountantConfirmedById?: string;
  accountantConfirmedByName?: string;
  accountantConfirmedAt?: string;
  accountantNote?: string;
  directorClosedById?: string;
  directorClosedByName?: string;
  directorClosedAt?: string;
  directorCloseNote?: string;
}

export interface ProjectBonusShareItem {
  userId: string;
  role: RoleId;
  sharePercent: number;
  note?: string;
}

export type BonusShareHistoryAction =
  | 'INITIAL_CREATE'
  | 'MANUAL_ADJUST'
  | 'AUTO_MEMBER_ADDED'
  | 'AUTO_MEMBER_REMOVED'
  | 'AUTO_MEMBER_REPLACED'
  | 'MEMBER_HANDOVER_REMOVED'
  | 'DEPARTED_BONUS_UPDATED';

export interface BonusShareHistoryItem {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: RoleId;
  action: BonusShareHistoryAction;
  summary: string;
  reason?: string;
  sharesSnapshot: ProjectBonusShareItem[];
  reservePercent: number;
}

export type MemberRemovalReason =
  | 'Nhân sự nghỉ việc'
  | 'Điều chuyển công tác'
  | 'Không đáp ứng tiến độ/chất lượng'
  | 'Lý do khác';

export type DepartedBonusDecision = 'KEEP_BY_PROGRESS' | 'ZERO_OUT';

export interface ProjectMemberHandoverRecord {
  id: string;
  removedAt: string;
  removedById: string;
  removedByName: string;
  removedByRole: RoleId;
  outgoingUserId: string;
  outgoingUserName: string;
  outgoingUserRole: RoleId;
  replacementUserId: string;
  replacementUserName: string;
  replacementUserRole: RoleId;
  reasonCategory: MemberRemovalReason;
  reasonDetail: string;
  handoverNote: string;
  /** % tiến độ hoàn thành thực tế trung bình của dự án tại thời điểm bàn giao */
  projectProgressAtRemoval: number;
  /** % tỷ lệ chia thưởng của nhân sự trước khi rời dự án */
  outgoingSharePercent: number;
  /** Giá trị thưởng dự kiến (gross) của nhân sự tại thời điểm bàn giao */
  expectedBonusAtRemoval: number;
  /** Thưởng tạm tính theo tiến độ = expectedBonusAtRemoval * (projectProgressAtRemoval / 100) */
  proratedBonusAmount: number;
  /** Phương án chốt quyền lợi thưởng (A: KEEP_BY_PROGRESS | B: ZERO_OUT) */
  decision: DepartedBonusDecision;
  /** Giá trị thưởng chốt cố định (VNĐ) — bằng proratedBonusAmount nếu KEEP_BY_PROGRESS, 0 nếu ZERO_OUT */
  lockedBonusAmount: number;
  transferredTaskCount: number;
  transferredWarrantyCount: number;
  transferredAcceptanceCount: number;
  lastDecisionUpdatedAt?: string;
  lastDecisionUpdatedByName?: string;
  lastDecisionNote?: string;
}

export type WarrantyGuaranteeMode = 'CASH_RETENTION' | 'BANK_GUARANTEE';

export type ClientPaymentStageKey = 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT';

export interface ClientSettlementAddendum {
  id: string;
  /** Số Phụ lục Hợp đồng (VD: PLHĐ số 01/2026/NIKKOH-...) */
  addendumNumber: string;
  /** Nội dung / diễn giải Phụ lục (VD: Phát sinh tăng hạng mục... hoặc Giảm trừ khối lượng / Bù trừ thiết bị...) */
  description?: string;
  /** Loại điều chỉnh: Phát sinh tăng (+) hoặc Phát sinh giảm (-) */
  adjustmentType?: 'INCREASE' | 'DECREASE';
  /** Giá trị phát sinh tăng (+) hoặc giảm (-) đã gồm VAT (VNĐ) */
  amount: number;
  /** Ghi chú thêm (tùy chọn) */
  note?: string;
  /** Ngày ký Phụ lục (YYYY-MM-DD, tùy chọn) */
  date?: string;
  /** ID bản ghi khấu trừ/bù trừ cũ được ánh xạ tự động để không mất dữ liệu */
  legacyDeductionId?: string;
  createdById?: string;
  createdByName?: string;
  createdAt?: string;
}

export type PaymentDateSource =
  | 'CONTRACT_DATE'
  | 'CONTRACT_OFFSET'
  | 'MANUAL'
  | 'AUTO_SCHEDULE'
  | 'AUTO_PO_70'
  | 'AUTO_PROGRESS_70'
  | 'AUTO_COMPLETION_15';

export interface ContractPaymentStageRule {
  /** Trường hợp A: Ngày thanh toán cụ thể ghi trong HĐ (YYYY-MM-DD) */
  fixedDate?: string;
  /** Trường hợp B: Số ngày cộng thêm kể từ mốc sự kiện (VD: 5 ngày sau ký HĐ, 7 ngày sau nghiệm thu 70%, 15 ngày sau bàn giao) */
  offsetDays?: number;
  /** Ghi chú điều kiện trích xuất từ Hợp đồng */
  conditionNote?: string;
}

export interface ContractPaymentScheduleDates {
  advance1?: ContractPaymentStageRule;
  payment2?: ContractPaymentStageRule;
  settlement?: ContractPaymentStageRule;
}

export interface ClientPaymentTerms {
  /** Tỷ lệ Tạm ứng lần 1 (% giá trị hợp đồng gốc, bước 0.1) */
  advance1Percent: number;
  /** Tỷ lệ Thanh toán lần 2 (% giá trị hợp đồng gốc, bước 0.1) */
  payment2Percent: number;
  /** Thuế suất VAT đầu ra của Hợp đồng CĐT (mặc định 8%, hỗ trợ 8% hoặc 10%) */
  clientVatRatePercent?: number;
  /** Hình thức bảo hành cuối kỳ: Giữ lại tiền mặt (CASH_RETENTION) hoặc Bảo lãnh ngân hàng (BANK_GUARANTEE) */
  warrantyMode: WarrantyGuaranteeMode;
  /** Ngày bắt đầu hiệu lực Bảo lãnh bảo hành (YYYY-MM-DD) — dùng khi warrantyMode === 'BANK_GUARANTEE' */
  warrantyGuaranteeStartDate?: string;
  /** Ngày kết thúc hiệu lực Bảo lãnh bảo hành (YYYY-MM-DD) — dùng khi warrantyMode === 'BANK_GUARANTEE' */
  warrantyGuaranteeEndDate?: string;
  /** Ngày dự kiến thanh toán Tạm ứng lần 1 (YYYY-MM-DD) */
  expectedAdvance1Date?: string;
  /** Ngày dự kiến thanh toán Thanh toán lần 2 (YYYY-MM-DD) */
  expectedPayment2Date?: string;
  /** Ngày dự kiến thanh toán Quyết toán (YYYY-MM-DD) */
  expectedSettlementDate?: string;
  /** Quy tắc ngày / số ngày thanh toán AI trích xuất trực tiếp từ điều khoản Hợp đồng (Ưu tiên #1) */
  contractPaymentScheduleDates?: ContractPaymentScheduleDates;
  /** Đánh dấu các mốc ngày do Kế toán/Giám đốc chủ động nhập tay */
  manualExpectedDateOverrides?: {
    ADVANCE_1?: boolean;
    PAYMENT_2?: boolean;
    SETTLEMENT?: boolean;
  };
  /** (2) Giá trị Nghiệm thu thực tế theo khối lượng HĐ gốc (Đã gồm VAT). Bỏ trống = bằng (1) Giá trị HĐ gốc */
  actualOriginalContractValue?: number;
  /** (3) Các Phụ lục Hợp đồng phát sinh tăng (+) / giảm (-) đã gồm VAT */
  settlementAddenda?: ClientSettlementAddendum[];
  /** Giảm giá / Chiết khấu quyết toán (VNĐ, số dương — sẽ được trừ khi tính Tổng Quyết toán cuối cùng) */
  settlementDiscountAmount?: number;
  /** True khi Kế toán nhập tay trực tiếp Tổng Giá trị Quyết toán cuối cùng (GRAND TOTAL) */
  manualSettlementOverride?: boolean;
  /** (4) Tổng Giá trị Quyết toán CĐT cuối cùng (Đã gồm VAT) = (2) + tổng (3) - Giảm giá (hoặc giá trị chốt tay của Kế toán) */
  actualSettlementValue?: number;
  /** Số Phụ lục Hợp đồng CĐT (trường tương thích ngược) */
  settlementAddendumNumber?: string;
}

export interface ClientPaymentStageRecord {
  stage: ClientPaymentStageKey;
  received: boolean;
  actualAmount: number;
  receivedDate?: string;
  voucherNumber?: string;
  confirmedById?: string;
  confirmedByName?: string;
  confirmedAt?: string;
}

export interface ClientPaymentRevocationLog {
  id: string;
  stage: ClientPaymentStageKey;
  stageLabel: string;
  previousAmount: number;
  previousReceivedDate?: string;
  previousVoucherNumber?: string;
  reason: string;
  revokedById: string;
  revokedByName: string;
  revokedByRole: RoleId;
  revokedAt: string;
}

export interface ClientSettlementDeduction {
  id: string;
  /** Tên khoản khấu trừ / Số HĐ bù trừ (VD: Hợp đồng thu mua thanh lý máy điều hòa và FCU số 02/2026/NIKKOH-DREAMGAME) */
  title: string;
  /** Số tiền khấu trừ / bù trừ công nợ khi quyết toán với CĐT (VNĐ, luôn >= 0) */
  amount: number;
  /** Ngày ký biên bản / hợp đồng bù trừ (YYYY-MM-DD, tùy chọn) */
  date?: string;
  /** Ghi chú thêm (tùy chọn) */
  note?: string;
  createdById?: string;
  createdByName?: string;
  createdAt?: string;
}

export interface ClientPaymentTracking {
  stages: Record<ClientPaymentStageKey, ClientPaymentStageRecord>;
  revocationHistory: ClientPaymentRevocationLog[];
  /** Các khoản khấu trừ / bù trừ công nợ cũ (tự động ánh xạ sang danh sách Phụ lục Hợp đồng giảm trừ) */
  settlementDeductions?: ClientSettlementDeduction[];
  /** Thời điểm hệ thống đã bắn cảnh báo sắp hết hạn Bảo lãnh bảo hành (15 ngày trước hạn) */
  warrantyGuaranteePreExpiryAlertSentAt?: string;
  /** Thời điểm hệ thống đã bắn cảnh báo hết hạn Bảo lãnh bảo hành (khi đến/quá ngày hết hạn) */
  warrantyGuaranteeExpiryAlertSentAt?: string;
  /** Thời điểm hệ thống đã bắn nhắc việc Kế toán & PM khi nghiệm thu 100% mà chưa thu Quyết toán CĐT */
  settlementReminderSentAt?: string;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  client: string;
  location: string;
  /** Thể loại gói thầu (Fit-out, Cải tạo nhỏ, Phá dỡ, Cung cấp hàng hóa...) — để trống là Tự động nhận diện */
  packageType?: string;
  startDate: string;
  endDate: string;
  expectedCompletionDate?: string;
  completedDate?: string;
  settlementDueDays?: number;
  settlementCompletedDate?: string;
  contractValue: number;
  estimatedSubcontractorCost: number;
  suppliers: string[];
  estimatedMaterialCost: number;
  managementCost: number;
  diplomaticCost: number;
  expectedProfitMargin: number;
  bonusPoolRate: number;
  /** Ngưỡng tỷ suất Lợi nhuận Ròng mục tiêu (%) — mặc định 25% */
  profitThresholdPercent?: number;
  /** Tỷ lệ % chia phần Lợi nhuận vượt ngưỡng cho Team (phần Công ty = 100 - team%) */
  excessProfitTeamSharePercent?: number;
  budgetMode?: ProjectBudgetMode;
  contractors?: ProjectContractor[];
  /** Giám đốc / GĐDA chủ động giao/giữ quyền thêm/sửa/xóa nhà thầu cho PM chính */
  allowPmManageSubcontractors?: boolean;
  /** True khi Giám đốc hoặc GĐDA chủ động thu hồi quyền quản lý nhà thầu của PM */
  pmSubcontractorAccessLocked?: boolean;
  /** Lịch sử xóa nhà thầu đã chuyển Purchasing / Kế toán */
  contractorArchiveHistory?: ContractorEditLog[];

  // Direct PM routing (khong_can_gdda)
  isDirectPM: boolean;
  isAutoSmallProject: boolean;
  directPMNote: string;

  // Ownership & Stage
  createdById: string;
  createdByRole: RoleId;
  stage: ProjectWorkflowStage;
  directorId: string | null;
  directorClaimDeadline?: string;
  rejectedDirectorIds: string[];

  // Team & Quest Board
  teamMemberIds: string[];
  leadPmId: string | null;
  questSlots: QuestRoleSlot[];

  // Project Modules Data
  expenses: ExpenseItem[];
  kt02Entries?: Kt02Entry[];
  contractVariations: ContractVariation[];
  materials: MaterialItem[];
  sampleHeader: SampleHeaderInfo;
  samples: SampleItem[];
  scheduleTasks: ScheduleTask[];
  dailyReports?: DailyProgressReport[];
  /** Ảnh mặt bằng định vị chung tái sử dụng cho Báo cáo ngày (Daily Report) */
  dailyReportLayoutUrl?: string;
  warrantyIncidents?: WarrantyIncident[];
  /** Thời hạn bảo hành theo hợp đồng (tháng, mặc định 12) */
  warrantyDurationMonths?: number;
  /** Tỷ lệ giữ lại bảo hành (% giá trị hợp đồng, mặc định 5%) */
  warrantyRetentionPercent?: number;
  /** Giám đốc / GĐDA / Người khởi tạo chủ động giao quyền quản lý bảo hành cho PM chính (mặc định false) */
  allowPmManageWarranty?: boolean;
  /** Thời điểm hệ thống đã bắn thông báo tự động trước hạn 15 ngày (chống gửi lặp) */
  warrantyExpiryAlertSentAt?: string;
  /** Trạng thái Kế toán xác nhận nghiệm thu hết hạn & thu hồi tiền bảo hành */
  warrantyRecovery?: WarrantyRecoveryState;
  /** Điều khoản Tạm ứng & Thanh toán Hợp đồng với Chủ đầu tư */
  clientPaymentTerms?: ClientPaymentTerms;
  /** Theo dõi trạng thái thu tiền CĐT, xác nhận sao kê & lịch sử thu hồi */
  clientPaymentTracking?: ClientPaymentTracking;
  handoverAccepted: boolean;
  penaltyAdjustment?: PenaltyAdjustmentState;
  payment70Workflow?: Payment70WorkflowState;
  customBonusShares?: ProjectBonusShareItem[];
  customBonusReservePercent?: number;
  bonusShareHistory?: BonusShareHistoryItem[];
  /** Bảng Quyết toán & Chi thưởng dự án tự động tổng hợp gửi Kế toán khi Hoàn thành & Bàn giao / Chốt quyết toán */
  bonusSettlement?: ProjectBonusSettlement;
  /** Cơ chế Thưởng Khuyến Khích Theo % Doanh Thu dành riêng cho Giám đốc (SUPER_ADMIN) khi LN <= 0 hoặc thưởng đặc biệt */
  revenueBonusConfig?: ProjectRevenueBonusConfig;
  /** Thuế suất VAT đầu ra Hợp đồng CĐT (mặc định 8%, chọn 8% hoặc 10%) */
  clientVatRatePercent?: number;
  /** Tỷ lệ Thuế Thu Nhập Doanh Nghiệp (TNDN) áp dụng cho dự án (mặc định 17%, Kế toán & Giám đốc điều chỉnh được) */
  corporateTaxRate?: number;
  corporateTaxUpdatedByName?: string;
  corporateTaxUpdatedAt?: string;
  /** Lịch sử loại bỏ / thay thế nhân sự & chốt quyền lợi thưởng bàn giao */
  memberHandovers?: ProjectMemberHandoverRecord[];
  /** Danh sách Đơn đặt hàng (PO) & Hợp đồng liên kết (HĐTC / HĐGKTG) */
  purchaseOrders?: PurchaseOrder[];
  /** Danh sách Đề nghị thanh toán (ĐNTT) liên kết theo từng đợt của PO */
  paymentRequests?: PaymentRequest[];
  /** Đề xuất thanh toán Tổ thợ / Vật tư ngoài do Giám sát gửi Purchasing */
  fieldPoProposals?: FieldPoProposal[];
  /** Bảng theo dõi Tạm ứng & Hoàn ứng Chi phí khác công trường */
  siteAdvances?: SiteAdvanceRequest[];
  /** Cảnh báo thay đổi thông tin quan trọng của dự án hiển thị trên thẻ Dự án (tự ẩn khi nhân sự mở xem) */
  recentChangeSummary?: string;
  recentChangeAt?: string;
  recentChangeBy?: string;
  seenByUserIds?: string[];
  /** Bản đồ lưu trữ Phiếu ĐNTT của Chi phí khác & Hoàn ứng đồng bộ cùng bảng chi_phi */
  /** Các khoản Chi phí khác kèm ĐNTT lưu trong sample_header */
  otherExpenseDntts?: Record<string, OtherExpenseDnttData>;
  /** Danh sách Defect Nghiệm thu Bàn giao (Snagging List) lưu trong du_an */
  defectItems?: ProjectDefectItem[];
  /** Cho phép Khách hàng / Đối tác xem Tab Defect (Nghiệm thu lỗi) — mặc định false */
  allowClientDefectTab?: boolean;
  /** Công tắc ủy quyền Kế toán kiêm nhiệm lập PO / Hợp đồng / ĐNTT & yêu cầu BỔ SUNG (mặc định false) */
  allowAccountantPoDelegation?: boolean;
  /** True khi Giám đốc / GĐDA / PM chủ động đóng trạng thái Đang chờ nhận nhiệm vụ (bỏ qua vị trí trống) */
  isQuestClosed?: boolean;
  questClosedAt?: string;
  questClosedBy?: string;
  /** Xác nhận ngoại lệ của Giám đốc khi đóng dự án sớm (VD: đang chờ thu hồi tiền bảo hành) */
  closureException?: ProjectClosureException;
  /** Dữ liệu Giai đoạn 1: Khởi tạo dự án (Hợp đồng CĐT, Hồ sơ ĐK thi công, Đặt cọc tòa nhà, Chuẩn bị mặt bằng) */
  initiationData?: ProjectInitiationData;
  /** Tiến độ sơ bộ (Giai đoạn 1 — Chuẩn bị & Thi công) */
  preliminarySchedule?: PreliminaryScheduleData;
  /** Lệnh Khởi công 12h do Giám đốc ban hành (mở khóa thi công song song hoàn thiện HĐ) */
  launchOrder?: ProjectLaunchOrder;
  /** Quản trị Hợp đồng CĐT, AI Rà soát HĐ, Kho Form Mẫu & Hồ sơ Thanh/Quyết toán GĐ 2 & 3 */
  contractManagement?: ProjectContractManagement;
}

export interface PreliminaryScheduleMilestone {
  id: string;
  category: 'PREP' | 'CONSTRUCTION';
  title: string;
  startDate?: string;
  endDate?: string;
  note?: string;
}

export interface PreliminaryScheduleData {
  prepContractStart?: string;
  prepContractEnd?: string;
  shopDrawingStart?: string;
  shopDrawingEnd?: string;
  registrationStart?: string;
  registrationEnd?: string;
  constructionStart?: string;
  constructionEnd?: string;
  sourceFileUrl?: string;
  sourceFileName?: string;
  milestones?: PreliminaryScheduleMilestone[];
  updatedAt?: string;
  updatedByName?: string;
}

export interface ProjectLaunchOrderAck {
  userId: string;
  userName: string;
  role: RoleId;
  at: string;
}

export interface ProjectLaunchOrder {
  issuedAt: string;
  expiresAt: string;
  issuedById: string;
  issuedByName: string;
  note?: string;
  acknowledgedBy: Record<string, ProjectLaunchOrderAck>;
}

export interface ContractAuditIssue {
  id?: string;
  location: string;
  excerpt: string;
  originalSnippet?: string;
  exactErrorPhrase?: string;
  suggestedReplacement?: string;
  suggestion: string;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface ContractDraftAuditReport {
  scannedAt: string;
  fileName: string;
  fileUrl?: string;
  draftTextPreview?: string;
  extractedText?: string;
  originalFileFormat?: OfficeTemplateFormat;
  spellingErrors: ContractAuditIssue[];
  formatErrors: ContractAuditIssue[];
  mismatchErrors: ContractAuditIssue[];
  unfavorableClauses: ContractAuditIssue[];
  totalErrors?: number;
  passed?: boolean;
  standardSavedAt?: string;
  standardSavedByName?: string;
  autoFilledCount?: number;
  autoReplacements?: DocumentTextReplacement[];
  summary: string;
  extractedPartner?: {
    partnerName?: string;
    partnerType?: 'CLIENT' | 'GENERAL_CONTRACTOR';
    workCategory?: string;
    partnerLegal?: PartnerLegalInfo;
    nikkohLegal?: PartnerLegalInfo;
    signatories?: Array<{
      fullName: string;
      title: string;
      titleEn?: string;
      phone?: string;
      email?: string;
      scopes?: PartnerSignatoryScope[];
      note?: string;
    }>;
  };
  contractTerms?: {
    paymentScenario: ContractPaymentScenario;
    contractNumber?: string;
    signedDate?: string;
    contractValue?: number;
    vatPercent?: number;
    advance1Percent?: number;
    payment2Percent?: number;
    settlementPercent?: number;
    warrantyRetentionPercent?: number;
    expectedAdvance1Date?: string;
    expectedPayment2Date?: string;
    expectedSettlementDate?: string;
    requiredStage2Forms: Array<{ stageKey: string; title: string }>;
    requiredStage3Forms: Array<{ title: string }>;
    summary?: string;
  };
}

export type OfficeTemplateFormat = 'docx' | 'xlsx';

export interface DocumentTextReplacement {
  oldText: string;
  newText: string;
  source?: 'ai' | 'user';
}

export interface ProjectDocumentTemplate {
  id: string;
  owner: 'CLIENT' | 'NIKKOH';
  phase: 'STAGE_2' | 'STAGE_3' | 'BOTH';
  title: string;
  clientName?: string;
  fileName?: string;
  fileUrl?: string;
  /** Tệp nhị phân gốc (.docx / .xlsx) dạng Base64 để ghi đè in-place giữ nguyên 100% format gốc */
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: OfficeTemplateFormat;
  content: string;
  placeholders: string[];
  uploadedByName: string;
  uploadedAt: string;
  /** Đánh dấu biểu mẫu được kéo từ Bộ mẫu chuẩn AI Training */
  fromAiTraining?: boolean;
  aiTrainingProfileId?: string;
  aiTrainingProfileName?: string;
  aiTrainingDocId?: string;
}

export type InlineHighlightKind = 'missing' | 'mismatch' | 'auto_filled';
export type InlineHighlightStatus = 'pending' | 'fixed' | 'confirmed_valid';

export interface DocumentTrackChangeEntry {
  id: string;
  location: string;
  oldText: string;
  newText: string;
  actorId?: string;
  actorName: string;
  editedAt: string;
}

export interface StageFormCheckIssue {
  id?: string;
  kind?: InlineHighlightKind;
  location: string;
  excerpt: string;
  /** Cụm từ gốc chứa lỗi (khớp linh hoạt bỏ qua khoảng trắng thừa/xuống dòng) */
  originalSnippet?: string;
  /** Chính xác cụm từ bị lỗi bên trong excerpt để chỉ thay thế đúng cụm từ đó */
  exactErrorPhrase?: string;
  /** Cụm từ gợi ý thay thế trực tiếp cho exactErrorPhrase */
  suggestedReplacement?: string;
  suggestion: string;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  categoryLabel?: string;
  status?: InlineHighlightStatus;
  fixedValue?: string;
  resolvedAt?: string;
  resolvedByName?: string;
}

export interface ProjectPaymentStageForm {
  id: string;
  phase: 'STAGE_2' | 'STAGE_3';
  stageKey: string;
  stageLabel: string;
  templateId?: string;
  title: string;
  content: string;
  /** Nội dung gốc ngay sau khi AI quét/tự điền để đối chiếu Track-Changes */
  baselineContent?: string;
  /** Lịch sử các lần Kế toán chỉnh sửa (Track-Changes History) */
  trackChangesHistory?: DocumentTrackChangeEntry[];
  sourceFileName?: string;
  sourceFileUrl?: string;
  /** Tệp nhị phân gốc (.docx / .xlsx) dạng Base64 phục vụ xuất file giữ nguyên 100% định dạng */
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: OfficeTemplateFormat;
  /** Danh sách các cặp chuỗi (giá trị cũ -> giá trị mới) từ AI tự điền & Kế toán sửa trực tiếp */
  textReplacements?: DocumentTextReplacement[];
  /** Cờ đánh dấu biểu mẫu ĐNTT này đang tự động dùng chung mẫu ĐNTT của dự án */
  autoReusedProjectDnttTemplate?: boolean;
  /** Nhãn đợt gốc nơi mẫu ĐNTT được tải lên */
  autoReusedFromStageLabel?: string;
  /** Cờ đánh dấu biểu mẫu được tự động gắn từ Bộ mẫu chuẩn AI Training */
  fromAiTraining?: boolean;
  aiTrainingProfileId?: string;
  aiTrainingProfileName?: string;
  aiTrainingDocId?: string;
  amount?: number;
  percent?: number;
  checked: boolean;
  expectedDate?: string;
  lastAuditAt?: string;
  auditPassed?: boolean;
  auditErrorCount?: number;
  spellingErrors?: StageFormCheckIssue[];
  formatErrors?: StageFormCheckIssue[];
  mismatchErrors?: StageFormCheckIssue[];
  /** Danh sách thống nhất các điểm highlight (thiếu thông tin / sai lệch) phục vụ sửa trực tiếp & bấm Giữ nguyên (Hợp lệ) */
  inlineIssues?: StageFormCheckIssue[];
  auditSummary?: string;
  savedStandardAt?: string;
  savedStandardByName?: string;
  assignedToUserId?: string;
  assignedToUserName?: string;
  assignedById?: string;
  assignedByName?: string;
  assignedAt?: string;
  assignmentNote?: string;
  resubmittedAt?: string;
  updatedAt: string;
  updatedByName?: string;
}

export interface ContractPrepStepState {
  negotiated?: boolean;
  negotiatedAt?: string;
  drafted?: boolean;
  draftedAt?: string;
  draftPreparedBy?: 'NIKKOH' | 'CLIENT';
  submittedForSign?: boolean;
  submittedForSignAt?: string;
  signed?: boolean;
  signedAt?: string;
}

export type ContractPaymentScenario =
  | 'SETTLEMENT_100_ONLY'
  | 'EXPLICIT_DOCS'
  | 'UNSPECIFIED_DOCS';

export interface WinningBidBoqItem {
  id: string;
  stt: string;
  description: string;
  specAndBrand?: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  note?: string;
}

export interface WinningQuotationData {
  fileName?: string;
  fileUrl?: string;
  uploadedAt?: string;
  uploadedByName?: string;
  winningBidValue?: number;
  projectName?: string;
  clientName?: string;
  subtotal?: number;
  vatRate?: number;
  vatAmount?: number;
  totalAfterVat?: number;
  warrantyMonths?: number;
  constructionDays?: number;
  paymentTerms?: string;
  scopeOfWork?: string;
  boqItems: WinningBidBoqItem[];
  summary?: string;
  source?: 'PROJECT_INIT' | 'CONTRACT_REVISION';
}

export type ContractAppendixSourceType =
  | 'BOQ'
  | 'SCHEDULE'
  | 'UPLOADED_FILE'
  | 'CUSTOM_TEXT';

export interface ContractAppendixItem {
  id: string;
  order: number;
  title: string;
  sourceType: ContractAppendixSourceType;
  fileName?: string;
  fileUrl?: string;
  mimeType?: string;
  fileFormat?: OfficeTemplateFormat | 'pdf' | 'image' | 'other';
  content: string;
  imageDataUrl?: string;
  updatedAt: string;
  updatedByName?: string;
}

export interface ContractDraftWorkspaceData {
  fileName?: string;
  fileUrl?: string;
  originalFileBase64?: string;
  originalFileMimeType?: string;
  originalFileFormat?: OfficeTemplateFormat;
  content: string;
  /** Nội dung gốc ngay khi upload/quét để đối chiếu Track-Changes */
  baselineContent?: string;
  /** Lịch sử các lần chỉnh sửa dự thảo hợp đồng */
  trackChangesHistory?: DocumentTrackChangeEntry[];
  textReplacements?: DocumentTextReplacement[];
  inlineIssues?: StageFormCheckIssue[];
  /** Danh sách Phụ lục Hợp đồng đính kèm theo thứ tự 01, 02, 03... */
  appendices?: ContractAppendixItem[];
  lastAuditAt?: string;
  auditSummary?: string;
  savedStandardAt?: string;
  savedStandardByName?: string;
  updatedAt?: string;
  updatedByName?: string;
}

export type PartnerKnowledgeTemplateCategory =
  | 'CHANGE_NOTICE'
  | 'CONTRACT'
  | 'QUOTATION'
  | 'ADVANCE_REQUEST'
  | 'ACCEPTANCE_70'
  | 'VOLUME_ACCEPTANCE'
  | 'PAYMENT_REQUEST'
  | 'HANDOVER'
  | 'SETTLEMENT'
  | 'OTHER';

export type PartnerSignatoryScope = 'ACCEPTANCE' | 'VOLUME' | 'HANDOVER' | 'CONTRACT';

export interface PartnerSignatoryPerson {
  id: string;
  fullName: string;
  title: string;
  titleEn?: string;
  phone?: string;
  email?: string;
  scopes: PartnerSignatoryScope[];
  note?: string;
}

export interface PartnerChangeNotice {
  id: string;
  title: string;
  effectiveDate?: string;
  fileName?: string;
  fileUrl?: string;
  summary: string;
  rawText?: string;
  updatedAt: string;
  updatedByName?: string;
}

export interface PartnerLegalInfo {
  companyName?: string;
  companyNameEn?: string;
  taxCode?: string;
  address?: string;
  addressEn?: string;
  representative?: string;
  title?: string;
  titleEn?: string;
  bankAccount?: string;
  bankName?: string;
  phone?: string;
  email?: string;
}

export interface PartnerKnowledgeTemplate extends ProjectDocumentTemplate {
  category?: PartnerKnowledgeTemplateCategory;
  /** Thể loại hạng mục công việc (VD: Thi công Fit-out tổng thể, Cải tạo / Thay sàn, Thi công M&E, Cung cấp nội thất rời...) */
  workCategory?: string;
}

export interface PartnerKnowledgeProfile {
  id: string;
  partnerName: string;
  partnerType: 'CLIENT' | 'GENERAL_CONTRACTOR';
  partnerLegal: PartnerLegalInfo;
  nikkohLegal: PartnerLegalInfo;
  signatories?: PartnerSignatoryPerson[];
  changeNotices?: PartnerChangeNotice[];
  latestChangeNoticeSummary?: string;
  templates: PartnerKnowledgeTemplate[];
  learnedSummary?: string;
  referenceStandards?: string[];
  updatedAt: string;
  updatedByName?: string;
}

export interface ProjectContractManagement {
  status: 'DRAFTING' | 'SIGNED';
  contractNumber?: string;
  signedDate?: string;
  targetSignDate?: string;
  signedFileUrl?: string;
  signedFileName?: string;
  signedUploadedAt?: string;
  clientTaxCode?: string;
  clientAddress?: string;
  clientRepresentative?: string;
  clientBankAccount?: string;
  clientBankName?: string;
  extractedPaymentSummary?: string;
  paymentScenario?: ContractPaymentScenario;
  prepSteps?: ContractPrepStepState;
  draftAuditReport?: ContractDraftAuditReport;
  winningQuotation?: WinningQuotationData;
  draftWorkspace?: ContractDraftWorkspaceData;
  partnerLegalSnapshot?: PartnerLegalInfo;
  templates: ProjectDocumentTemplate[];
  stageForms: ProjectPaymentStageForm[];
  settlementSheetUrl?: string;
  settlementSheetName?: string;
  settlementSheetExtractedAt?: string;
  settlementSheetSummary?: string;
  settlementTargetDate?: string;
  appliedAiTrainingProfileId?: string;
  appliedAiTrainingProfileName?: string;
  appliedAiTrainingAt?: string;
  updatedAt?: string;
  updatedByName?: string;
}

export interface ProjectInitiationAttachment {
  id: string;
  name: string;
  url: string;
  uploadedAt: string;
  uploadedByName?: string;
}

export type InitiationContractStatus =
  | 'NEGOTIATING'
  | 'DRAFTING'
  | 'PENDING_SIGN'
  | 'SIGNED';

export type InitiationPermitStatus =
  | 'NOT_STARTED'
  | 'PREPARING'
  | 'SUBMITTED'
  | 'APPROVED';

export type InitiationDepositStatus =
  | 'NOT_REQUIRED'
  | 'PENDING_PAYMENT'
  | 'PAID_HELD'
  | 'REFUNDED';

export interface InitiationSitePrepItem {
  id: string;
  key: 'SITE_HANDOVER' | 'HOARDING' | 'SITE_MEASUREMENT' | 'SHOP_DRAWING' | 'TEMP_MEP' | 'CUSTOM';
  title: string;
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
  dueDate?: string;
  completedDate?: string;
  ownerName?: string;
  note?: string;
}

export interface ProjectInitiationData {
  clientContract?: {
    status: InitiationContractStatus;
    contractNumber?: string;
    expectedSignDate?: string;
    signedDate?: string;
    contactPerson?: string;
    note?: string;
    attachments?: ProjectInitiationAttachment[];
  };
  buildingPermit?: {
    buildingManagementName?: string;
    buildingContact?: string;
    registrationStatus: InitiationPermitStatus;
    permitStatus: InitiationPermitStatus;
    insuranceStatus: InitiationPermitStatus;
    expectedPermitDate?: string;
    permitNumber?: string;
    note?: string;
    attachments?: ProjectInitiationAttachment[];
  };
  buildingDeposit?: {
    status: InitiationDepositStatus;
    amount: number;
    recipientName?: string;
    paidDate?: string;
    refundDueDate?: string;
    refundedDate?: string;
    receiptUrl?: string;
    receiptName?: string;
    note?: string;
  };
  sitePrep?: {
    items: InitiationSitePrepItem[];
    updatedAt?: string;
  };
  updatedAt?: string;
  updatedByName?: string;
}

export interface ProjectClosureException {
  approvedById: string;
  approvedByName: string;
  approvedAt: string;
  reason: string;
  bypassedConditions: string[];
}

export type FieldPoProposalTargetType = 'LABOR' | 'SUPPLIER';
export type FieldPoProposalStatus =
  | 'PENDING_PM_APPROVAL'
  | 'PENDING_PM_ADVANCE_APPROVAL'
  | 'PM_REVISION_REQUESTED'
  | 'NEEDS_SUPPLEMENT'
  | 'PENDING_PURCHASING'
  | 'PO_CREATED'
  | 'REJECTED'
  | 'CANCELLED';

export interface FieldPoProposalHistoryEntry {
  at: string;
  actorId?: string;
  actorName: string;
  actorRole: RoleId;
  action: string;
  note?: string;
}

export interface LaborWorkItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  acceptanceCriteria: string;
  netAmount: number;
  grossAmount: number;
  unitPriceGross: number;
  deadline?: string;
}

export interface FieldPoProposal {
  id: string;
  projectId: string;
  targetType: FieldPoProposalTargetType;
  partnerName: string;
  partnerDob?: string;
  partnerAddress?: string;
  workScope: string;
  amount: number;
  phone: string;
  idCardNumber: string;
  idCardDate?: string;
  idCardPlace?: string;
  idCardFrontUrl: string;
  idCardFrontName?: string;
  idCardBackUrl: string;
  idCardBackName?: string;
  quotationUrl?: string;
  quotationName?: string;
  bankAccountNumber?: string;
  bankAccountHolder?: string;
  bankName?: string;
  laborWorkItems?: LaborWorkItem[];
  laborTotalNet?: number;
  laborTncnTax?: number;
  laborTotalGross?: number;
  hasInvoice: boolean;
  /** true = Chi từ khoản Tạm ứng công trường (chờ PM duyệt trừ tạm ứng -> Purchasing lập PO lưu hồ sơ, KHÔNG lập ĐNTT); false = Nguồn tiền mới (chờ PM phê duyệt -> Purchasing lập PO & ĐNTT) */
  isPaidFromAdvance: boolean;
  paymentSource?: 'DIRECT_DNTT' | 'SITE_ADVANCE' | string;
  linkedAdvanceId?: string;
  status: FieldPoProposalStatus;
  /** true khi PM/GĐDA đã duyệt đề xuất của Giám sát hoặc chính PM tự gửi đề xuất */
  pmApproved?: boolean;
  /** Snapshot URL ảnh chữ ký trong suốt (PNG) của PM lưu ngay ở bước khởi tạo đề xuất */
  pmSignatureUrl?: string;
  pmReviewedById?: string;
  pmReviewedByName?: string;
  pmReviewedAt?: string;
  pmReviewNote?: string;
  pmRevisionReason?: string;
  pmAdvanceDecision?: 'APPROVED_ADVANCE' | 'REDIRECTED_TO_NEW_FUND';
  pmAdvanceReviewedById?: string;
  pmAdvanceReviewedByName?: string;
  pmAdvanceReviewedAt?: string;
  pmAdvanceNote?: string;
  missingFields?: string[];
  supplementNote?: string;
  supplementRequestedBy?: string;
  supplementRequestedAt?: string;
  supplementedAt?: string;
  supplementedByName?: string;
  history?: FieldPoProposalHistoryEntry[];
  linkedPoId?: string;
  linkedPoNumberDisplay?: string;
  rejectionReason?: string;
  rejectedByName?: string;
  rejectedAt?: string;
  cancelledById?: string;
  cancelledByName?: string;
  cancelledByRole?: RoleId;
  cancelledAt?: string;
  cancelReason?: string;
  createdById: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  updatedAt: string;
}

export type SiteAdvanceStatus =
  | 'PENDING_PM_APPROVAL'
  | 'REJECTED_BY_PM'
  | 'APPROVED_WAITING_ACCOUNTANT'
  | 'DISBURSED_OPEN'
  | 'SETTLEMENT_SUBMITTED'
  | 'SETTLED';

export type SiteAdvanceReconciliationAction =
  | 'NONE'
  | 'SURPLUS_RETURNED'
  | 'OVERAGE_PM_APPROVED'
  | 'OVERAGE_PAID';

export interface SiteAdvanceAttachment {
  id: string;
  name: string;
  url: string;
  uploadedAt: string;
  uploadedByName: string;
}

export interface SiteAdvanceExpenseLineItem {
  id: string;
  date: string;
  description: string;
  amount: number;
  receiptUrl?: string;
  receiptName?: string;
  aiExtracted?: boolean;
}

export interface SiteAdvanceRequest {
  id: string;
  code: string;
  projectId: string;
  description: string;
  requestedAmount: number;
  neededDate: string;
  note?: string;
  requestAttachments?: SiteAdvanceAttachment[];
  status: SiteAdvanceStatus;
  createdById: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  updatedAt: string;
  pmReviewedById?: string;
  pmReviewedByName?: string;
  pmReviewedAt?: string;
  pmRejectionReason?: string;
  disbursedAmount?: number;
  disbursedDate?: string;
  disbursedVoucherNumber?: string;
  disbursedVoucherUrl?: string;
  disbursedVoucherName?: string;
  disbursedById?: string;
  disbursedByName?: string;
  disbursedAt?: string;
  /** Số tiền chi tiêu trực tiếp ngoài các PO đã gắn tạm ứng */
  manualSpentAmount?: number;
  /** Bảng kê chi tiết các khoản chi lẻ ngoài công trường (Ngày · Nội dung · Số tiền · Ảnh hóa đơn) */
  expenseItems?: SiteAdvanceExpenseLineItem[];
  settlementNote?: string;
  settlementAttachments?: SiteAdvanceAttachment[];
  settlementSubmittedAt?: string;
  settlementSubmittedByName?: string;
  reconciliationAction?: SiteAdvanceReconciliationAction;
  overageApprovedById?: string;
  overageApprovedByName?: string;
  overageApprovedByRole?: RoleId;
  overageApprovedAt?: string;
  settledById?: string;
  settledByName?: string;
  settledAt?: string;
  reconciliationNote?: string;
  /** ID bản ghi chi_phi liên kết (chống tính trùng chi phí) */
  linkedExpenseId?: string;
  /** True nếu được tự động đồng bộ từ khoản chi "Tạm ứng thi công / công trường" hiện có */
  isAutoSyncedFromExpense?: boolean;
  sourceExpenseId?: string;
  sourceKt02EntryId?: string;
  /** Tên người giữ tạm ứng hiển thị rõ trên bảng & dropdown */
  holderName?: string;
}

export type PoPartnerType = 'SUBCONTRACTOR' | 'SUPPLIER' | 'LABOR';

export type PoWarrantyMode = 'NONE' | 'BANK_GUARANTEE' | 'RETENTION';

export type PoDocumentStatus = 'DRAFT' | 'COMPLETED' | 'CANCELLED';

export type PoContractType = 'HDTC' | 'HDGKTG';

export interface PoPaymentInstallment {
  id: string;
  label: string;
  percent: number;
  amount: number;
  dueCondition: string;
  paymentDays?: number;
  isPaid: boolean;
  paidDate?: string;
  voucherNumber?: string;
  paidByName?: string;
  /** Số tiền đề nghị ban đầu trước khi Kế toán chia nhỏ/thanh toán một phần */
  originalRequestedAmount?: number;
  /** Đánh dấu dòng bổ sung phần còn lại tự động tách khi Kế toán chi thực tế thấp hơn đề nghị */
  isRemainderSplit?: boolean;
  /** ID đợt thanh toán gốc đã sinh ra phần còn lại này */
  parentInstallmentId?: string;
  /** Đánh dấu đợt thanh toán chia nhỏ / đột xuất */
  isAdHocSplit?: boolean;
  /** ID phiếu Đề nghị thanh toán (ĐNTT) liên kết */
  linkedPaymentRequestId?: string;
}

export type PaymentRequestStatus =
  | 'DRAFT'
  | 'COMPLETED'
  | 'APPROVED_WAITING_PAYMENT'
  | 'PAID';

export type ContractReviewStatus =
  | 'DRAFT'
  | 'PENDING_ACCOUNTANT'
  | 'APPROVED_FOR_PRINT'
  | 'RETURNED_TO_PURCHASING';

export type PoCategoryLabel = 'Nhà thầu phụ' | 'Nhà cung cấp' | 'Nhân công';

export interface PaymentRequestEditLog {
  id: string;
  fieldKey: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  editedBy: string;
  editedByRole?: RoleId;
  editedById?: string;
  editedAt: string;
}

/** Dấu vết chữ ký điện tử & phê duyệt từng cấp (CHỈ áp dụng cho PO và ĐNTT) */
export interface DocumentSignatureStamp {
  userId: string;
  userName: string;
  roleLabel?: string;
  signatureUrl?: string;
  signedAt: string;
}

export interface PaymentRequest {
  id: string;
  requestNumber: string;
  projectId: string;
  poId: string;
  poNumberDisplay: string;
  installmentId: string;
  installmentLabel: string;
  installmentOrder: number;
  isRemainderSplit?: boolean;
  parentPaymentRequestId?: string;
  /** Đánh dấu phiếu ĐNTT chia nhỏ / bổ sung đột xuất ngoài lịch mặc định ban đầu */
  isAdHocSplit?: boolean;
  /** Lý do / nội dung thanh toán đột xuất */
  adHocReason?: string;
  /** Tiêu đề vàng trên đầu phiếu: [Phạm vi công việc] - [Tên dự án] */
  projectTitleHeader: string;
  /** Căn cứ theo Hợp đồng (nếu PO > 5tr) hoặc theo PO (nếu ≤ 5tr) */
  basisType: 'CONTRACT' | 'PO';
  contractNumber: string;
  contractDate: string;
  partnerName: string;
  /** Tổng giá trị hợp đồng / PO đã bao gồm VAT */
  contractTotalAmount: number;
  /** Tỷ lệ (%) của đợt thanh toán */
  installmentPercent: number;
  /** Số tiền đề nghị theo đợt trên PO (VNĐ) */
  requestedAmount: number;
  /** Số tiền thanh toán lần này / thực chi Kế toán xác nhận (VNĐ) */
  actualPaymentAmount: number;
  /** Đánh dấu phiếu ĐNTT dành cho Nhân công / Tổ thợ (HĐGKTG - khấu trừ 10% TNCN) */
  isLaborTncnContract?: boolean;
  laborGrossAmount?: number;
  laborTncnTaxAmount?: number;
  laborNetAmount?: number;
  laborWorkItems?: LaborWorkItem[];
  note: string;
  bankAccountNumber: string;
  beneficiaryName: string;
  bankName: string;
  /** Ngày lập phiếu ĐNTT (YYYY-MM-DD) */
  requestDate: string;
  status: PaymentRequestStatus;
  completedAt?: string;
  completedById?: string;
  completedByName?: string;
  /** Thời điểm gửi Purchasing / chuyển sang Kế toán để theo dõi tiến độ 2 cột */
  purchasingSentAt?: string;
  accountantSentAt?: string;
  /** Trạng thái Kế toán kiểm tra & xác nhận cho phép in PDF ĐNTT */
  accountantApprovedForPrint?: boolean;
  accountantApprovedAt?: string;
  accountantApprovedByName?: string;
  /** Chữ ký điện tử phê duyệt đa cấp trên Phiếu ĐNTT */
  requesterSignature?: DocumentSignatureStamp;
  accountantApproval?: DocumentSignatureStamp;
  technicalApproval?: DocumentSignatureStamp;
  directorApproval?: DocumentSignatureStamp;
  returnedReason?: string;
  returnedByName?: string;
  returnedAt?: string;
  /** Các trường đồng bộ từ PO cần tô vàng #FEF08A cho Purchasing & Kế toán đối chiếu */
  poSyncedFields?: string[];
  /** Các trường đã chỉnh sửa sau khi Hoàn thành để tô vàng cảnh báo */
  postCompletionEditedFields: string[];
  editHistory: PaymentRequestEditLog[];
  paidDate?: string;
  voucherNumber?: string;
  paidById?: string;
  paidByName?: string;
  paidAt?: string;
  accountantAdjustmentNote?: string;
  /** Nội dung HTML A4 đã sửa trực tiếp (WYSIWYG inline editing) kèm lưu vết */
  dnttInlineHtml?: string;
  dnttInlineEditedBy?: string;
  dnttInlineEditedAt?: string;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface PoEditAuditLog {
  id: string;
  target: 'PO' | 'CONTRACT';
  fieldKey: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  editedBy: string;
  editedByRole?: RoleId;
  editedById?: string;
  editedAt: string;
  revisionNo: number;
}

export interface PoRevisionRecord {
  id: string;
  revisionNumber: number;
  editedById: string;
  editedByName: string;
  editedByRole: RoleId;
  editedAt: string;
  reason: string;
  oldTotalAmount: number;
  newTotalAmount: number;
  deltaAmount: number;
  oldTncnTax?: number;
  newTncnTax?: number;
  changedFields: string[];
  changesSummary: string;
}

export interface ContractBoqItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
  acceptanceCriteria?: string;
  deadline?: string;
  inspectionResult?: string;
  conclusion?: 'ĐẠT' | 'KHÔNG ĐẠT';
}

export interface HdtcContractData {
  contractDate?: string;
  projectLocationOverride?: string;
  partyBPhoneSecondary?: string;
  partyBUsdAccount?: string;
  partyBSwiftCode?: string;
  partyBRepName?: string;
  partyBRepTitle?: string;
  delayPenaltyNote?: string;
  advanceGuaranteeNote?: string;
  performanceGuaranteeNote?: string;
  warrantyGuaranteeNote?: string;
  publicLiabilityInsuranceNote?: string;
  boqItems: ContractBoqItem[];
}

export interface HdgktgProgressMilestone {
  id: string;
  milestone: string;
  criteria: string;
  deadline: string;
}

export interface HdgktgContractData {
  contractDate?: string;
  powerOfAttorney?: string;
  partyBDob?: string;
  partyBNationality?: string;
  isResident?: boolean;
  isNonBusinessIndividual?: boolean;
  isGrossDefault?: boolean;
  expenseReimbursedByReceipt?: boolean;
  portfolioClauseOption?: 'A' | 'B';
  workLocation?: string;
  progressMilestones: HdgktgProgressMilestone[];
  appendixNo?: string;
  appendixInputDocs?: string;
  appendixReimbursableExpense?: string;
  appendixAssetsProvided?: string;
  appendixReturnDeadline?: string;
  acceptanceNo?: string;
  acceptanceDate?: string;
  acceptanceLocation?: string;
  acceptancePartyARep?: string;
  acceptancePartyARepTitle?: string;
  acceptanceDeliveredDocs?: string;
  acceptanceConclusionType?: 'FULL' | 'CONDITIONAL' | 'NOT_ACCEPTED';
  acceptanceProposedGross?: number;
  acceptanceApprovedGross?: number;
  acceptanceFixRequired?: string;
  acceptanceFixDeadline?: string;
  acceptancePaymentRecommendation?: string;
  liquidationNo?: string;
  liquidationDate?: string;
  liquidationLocation?: string;
  liquidationCompletionDate?: string;
  liquidationDeductionAmount?: number;
  liquidationDeductionNote?: string;
  liquidationTncnRate?: number;
  liquidationPaymentDeadline?: string;
  liquidationOutstandingIssues?: string;
  boqItems: ContractBoqItem[];
}

export interface PoInlineAddendum {
  id: string;
  addendumPoNumber: string;
  contractAddendumNumber?: string;
  workScope: string;
  /** Giá trị trước thuế (+/- VNĐ: cho phép phát sinh tăng hoặc giảm) */
  preTaxAmount: number;
  vatPercent: number;
  vatAmount: number;
  /** Tổng giá trị sau thuế (+/- VNĐ) */
  totalAmount: number;
  /** Miễn thuế TNCN nếu tổ thợ < 5 triệu */
  isTncnExempt?: boolean;
  createdDate: string;
  note?: string;
  status: 'DRAFT' | 'PENDING_DIRECTOR' | 'APPROVED' | 'CANCELLED';
  requesterSignature?: DocumentSignatureStamp;
  directorApproval?: DocumentSignatureStamp;
  /** Lưu vết nếu được gộp từ một PO trùng bên ngoài */
  mergedFromPoId?: string;
  /** Lịch sử chỉnh sửa từng trường của phụ lục phát sinh */
  editHistory?: PoEditAuditLog[];
  editedFields?: string[];
  createdById?: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  revision: number;
  poDate: string;
  partnerType: PoPartnerType;
  partnerCode: string;
  partnerName: string;
  partnerAttention: string;
  partnerAddress: string;
  partnerEmail: string;
  partnerMobile: string;
  partnerTaxCode: string;
  partnerRepName?: string;
  partnerRepTitle?: string;
  partnerDob?: string;
  partnerIdCard?: string;
  partnerIdCardDate?: string;
  partnerIdCardPlace?: string;
  partnerIdCardFrontUrl?: string;
  partnerIdCardBackUrl?: string;
  refText: string;
  refAttachmentUrl?: string;
  refAttachmentName?: string;
  workScope: string;
  laborWorkItems?: LaborWorkItem[];
  laborTotalNet?: number;
  laborTncnTax?: number;
  laborTotalGross?: number;
  preTaxAmount: number;
  vatPercent: number;
  /** Tổng giá trị HĐ gốc sau thuế (Gross / đã gồm VAT) — đồng bộ chuẩn hóa từ công thức PO */
  totalAmount?: number;
  /** Tổng số tiền thực tế đã thanh toán các đợt (Net cho HĐGKTG có TNCN, Gross/VAT cho NCC/NTP) */
  paidAmount?: number;
  /** Số tiền còn lại phải thanh toán (= Quyết toán cuối cùng - Đã thanh toán cùng hệ quy chiếu) */
  remainingAmount?: number;
  /** Giá chào cho Chủ đầu tư (tùy chọn do PM nhập để đối chiếu chênh lệch lãi/lỗ) */
  clientQuotedAmount?: number;
  contractNumber: string;
  installments: PoPaymentInstallment[];
  /** Danh sách ĐNTT độc lập theo từng đợt (đồng bộ 1-1 với project.paymentRequests) */
  dnttList?: PaymentRequest[];
  finalSettlementAmount?: number;
  /** Ghi chú căn cứ nghiệm thu quyết toán khối lượng thực tế (Trường hợp A — không cần Phụ lục HĐ) */
  finalSettlementNote?: string;
  bankAccountNumber: string;
  bankName: string;
  bankAccountHolder: string;
  startDate: string;
  endDate: string;
  warrantyMode: PoWarrantyMode;
  warrantyRetentionPercent: number;
  warrantyMonths: number;
  termsNote?: string;
  status: PoDocumentStatus;
  completedAt?: string;
  completedById?: string;
  completedByName?: string;
  /** Chữ ký điện tử phê duyệt đa cấp trên Đơn đặt hàng (PO) */
  requesterSignature?: DocumentSignatureStamp;
  pmApproval?: DocumentSignatureStamp;
  directorApproval?: DocumentSignatureStamp;
  postCompletionEditedFields: string[];
  contractStatus: PoDocumentStatus;
  contractCompletedAt?: string;
  contractCompletedByName?: string;
  contractPostCompletionEditedFields: string[];
  /** Luồng kiểm tra & xác nhận cho phép in PDF bởi Kế toán */
  contractReviewStatus?: ContractReviewStatus;
  contractSubmittedToAccountantAt?: string;
  contractSubmittedByName?: string;
  contractApprovedForPrint?: boolean;
  contractApprovedById?: string;
  contractApprovedByName?: string;
  contractApprovedAt?: string;
  contractReturnedReason?: string;
  contractReturnedByName?: string;
  contractReturnedAt?: string;
  /** Nhãn phân loại chuẩn hóa & mốc thời gian theo dõi 2 cột (tương thích dự án cũ) */
  poCategory?: PoCategoryLabel;
  purchasingSentAt?: string;
  accountantSentAt?: string;
  paymentStages?: PoPaymentInstallment[];
  hdtcData?: HdtcContractData;
  hdgktgData?: HdgktgContractData;
  /** Toàn văn hợp đồng chỉnh sửa tự do & bản gốc đối chiếu Track Changes (tương thích dữ liệu cũ) */
  contractCustomText?: string;
  contractBaselineText?: string;
  contractCustomUpdatedBy?: string;
  contractCustomUpdatedAt?: string;
  /** Nội dung HTML A4 đã sửa trực tiếp ngay trên form chuẩn (HĐGKTG / HĐTC / Biên bản nghiệm thu / Biên bản thanh lý) */
  contractInlineHtml?: string;
  contractInlineEditedBy?: string;
  contractInlineEditedAt?: string;
  editHistory: PoEditAuditLog[];
  linkedKt02EntryId?: string;
  linkedContractorId?: string;
  /** Trường hợp A: Đã chi bằng nguồn Tạm ứng công trường -> KHÔNG tạo ĐNTT và không cộng trùng KT-02 */
  isPaidFromAdvance?: boolean;
  paymentSource?: 'DIRECT_DNTT' | 'SITE_ADVANCE' | string;
  linkedAdvanceId?: string;
  linkedFieldProposalId?: string;
  /** Nguồn khởi tạo PO: từ đề xuất PM/Giám sát (tự động tạo Draft PO) hay Purchasing lập trực tiếp */
  proposalOrigin?: 'DRAFT_FROM_PROPOSAL' | 'DIRECT';
  /** Trạng thái rà soát thông tin PO đề xuất giữa Purchasing và PM/Giám sát */
  proposalStatus?:
    | 'PENDING_PURCHASING'
    | 'NEEDS_INFO'
    | 'NEEDS_SUPPLEMENT'
    | 'READY_FOR_PO'
    | 'READY';
  proposalSubmittedById?: string;
  proposalSubmittedByName?: string;
  proposalSubmittedAt?: string;
  /** Giai đoạn chứng từ: 'PR' (Phiếu Yêu Cầu Đặt Hàng chờ Purchasing) vs 'PO' (Đơn Đặt Hàng chính thức) */
  poStage?: 'PR' | 'PO';
  /** Đánh dấu Purchasing đã bấm '⚡ Tạo PO' hoặc lập PO trực tiếp */
  poIssuedByPurchasing?: boolean;
  poIssuedAt?: string;
  poIssuedById?: string;
  poIssuedByName?: string;
  poIssuedBySignatureUrl?: string;
  /** Thời điểm Purchasing xác nhận Checklist kiểm tra PO 3 mục trước khi gửi duyệt */
  purchasingChecklistConfirmedAt?: string;
  /** File báo giá đính kèm & danh sách hạng mục AI trích xuất (PDF/Ảnh/Excel) */
  quotationFileUrl?: string;
  quotationFileName?: string;
  quotationItems?: Array<{
    id: string;
    name: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    totalAmount: number;
  }>;
  /** Danh sách trường thiếu & ghi chú yêu cầu bổ sung (lưu trực tiếp trong bản ghi du_an trên Supabase) */
  missingFields?: Array<
    | 'CCCD_IMAGES'
    | 'CCCD_INFO'
    | 'BANK_INFO'
    | 'WORK_SCOPE'
    | 'CONTACT_TAX'
    | 'QUOTATION_FILE'
    | 'OTHER'
  >;
  supplementNote?: string;
  supplementRequestedBy?: string;
  supplementRequestedById?: string;
  supplementRequestedAt?: string;
  supplementResolvedAt?: string;
  supplementResolvedByName?: string;
  /** Yêu cầu bổ sung thông tin ngược từ Purchasing -> PM/Giám sát */
  missingInfoRequest?: {
    fields: Array<
      | 'CCCD_IMAGES'
      | 'CCCD_INFO'
      | 'BANK_INFO'
      | 'WORK_SCOPE'
      | 'CONTACT_TAX'
      | 'QUOTATION_FILE'
      | 'OTHER'
    >;
    note: string;
    requestedById: string;
    requestedByName: string;
    requestedAt: string;
    resolvedAt?: string;
    resolvedByName?: string;
  };
  /** Đánh dấu bỏ qua Hợp đồng (chỉ làm PO & ĐNTT cho vật tư nhỏ lẻ / không ký HĐ) */
  skipContract?: boolean;
  skipContractReason?: string;
  skipContractByName?: string;
  skipContractAt?: string;
  /** Đánh dấu gói độc lập tách biệt (tắt cảnh báo trùng nhà thầu) */
  isIndependentPackage?: boolean;
  /** Danh sách PO Phát sinh & Phụ lục Hợp đồng lồng ngay trong Thẻ ④ của PO gốc */
  inlineAddendums?: PoInlineAddendum[];
  /** Liên kết PO gốc khi lập PO phát sinh / Phụ lục hợp đồng */
  parentPoId?: string;
  isAddendum?: boolean;
  /** Lưu vết hủy bỏ PO (chưa duyệt / chưa thanh toán) */
  cancelledById?: string;
  cancelledByName?: string;
  cancelledByRole?: RoleId;
  cancelledAt?: string;
  cancelReason?: string;
  /** Lịch sử các lần điều chỉnh PO (Rev.01, Rev.02...) kèm lý do & chênh lệch tài chính */
  poRevisions?: PoRevisionRecord[];
  /** Danh sách field vừa điều chỉnh để tô vàng nhạt trên bản xem trước PO */
  lastAdjustedFields?: string[];
  /** Cờ & lịch sử yêu cầu Purchasing kiểm tra bất thường / nghi ngờ trùng lặp PO */
  needsPurchasingAudit?: boolean;
  auditNote?: string;
  auditRequestedBy?: string;
  auditRequestedById?: string;
  auditRequestedByRole?: RoleId;
  auditRequestedAt?: string;
  auditStatus?: 'PENDING' | 'VERIFIED_VALID' | 'CANCELLED_DUPLICATE';
  auditResolvedNote?: string;
  auditResolvedBy?: string;
  auditResolvedById?: string;
  auditResolvedAt?: string;
  auditHistory?: Array<{
    id: string;
    action: 'REQUESTED' | 'CONFIRMED_VALID' | 'CANCELLED_DUPLICATE';
    actorId: string;
    actorName: string;
    actorRole: RoleId;
    note: string;
    at: string;
  }>;
  createdById: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInfoBudgetUpdate {
  name: string;
  client: string;
  location: string;
  startDate: string;
  endDate: string;
  contractValue: number;
  estimatedSubcontractorCost: number;
  estimatedMaterialCost: number;
  managementCost: number;
  diplomaticCost: number;
  expectedProfitMargin: number;
  bonusPoolRate: number;
  profitThresholdPercent?: number;
  excessProfitTeamSharePercent?: number;
  suppliers: string[];
  budgetMode?: ProjectBudgetMode;
  contractors?: ProjectContractor[];
  warrantyDurationMonths?: number;
  warrantyRetentionPercent?: number;
  clientPaymentTerms?: ClientPaymentTerms;
  /** Giá trị Quyết toán CĐT thực tế (Đã gồm VAT). Nếu <= 0 hoặc undefined thì mặc định theo Giá trúng thầu HĐ */
  actualSettlementValue?: number;
  /** Số Phụ lục Hợp đồng CĐT (nếu có) */
  settlementAddendumNumber?: string;
  /** Các khoản khấu trừ / bù trừ công nợ khi quyết toán với CĐT (nếu có) */
  settlementDeductions?: ClientSettlementDeduction[];
  /** Báo giá trúng thầu & bảng BOQ chi tiết (lưu ngầm khi Upload Báo giá Trúng thầu CĐT) */
  winningQuotation?: WinningQuotationData;
}

export type NotificationTargetTab =
  | 'overview'
  | 'purchaseOrders'
  | 'expenses'
  | 'materials'
  | 'schedule'
  | 'dailyReports'
  | 'handover'
  | 'warranty';

export type NotificationTargetSubTab = 'PO' | 'CONTRACT' | 'DNTT' | 'ADDENDUMS';

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'danger' | 'success';
  targetRoles: RoleId[];
  targetUserIds?: string[];
  projectId?: string;
  targetTab?: NotificationTargetTab;
  targetEntityId?: string;
  targetSubTab?: NotificationTargetSubTab;
  createdAt: string;
  read: boolean;
  pushedToDevice?: boolean;
  emailStatus?: 'SENT' | 'FALLBACK_LOGGED' | 'NOT_CONFIGURED';
  emailRecipients?: string[];
}

export type NotificationItem = AppNotification;

export type WarehouseCategory =
  | 'Gỗ & Ván công nghiệp'
  | 'Sơn & Hóa chất'
  | 'Gạch & Đá hoàn thiện'
  | 'Phụ kiện & Kim khí'
  | 'Thiết bị điện & Chiếu sáng'
  | 'Vật tư MEP & Thạch cao';

export type WarehouseApprovalStatus = 'Đã duyệt' | 'Chờ Giám đốc phê duyệt';

export interface WarehouseItem {
  id: string;
  sku: string;
  name: string;
  category: WarehouseCategory;
  unit: string;
  stockQuantity: number;
  minStockThreshold: number;
  unitPrice: number;
  warehouseLocation: string;
  supplier: string;
  approvalStatus?: WarehouseApprovalStatus;
  proposedBy?: string;
  pendingAddQuantity?: number;
  pendingUnitPrice?: number;
  lastUpdated: string;
}

export type RequisitionStatus = 'Chờ duyệt xuất kho' | 'Đã duyệt xuất kho' | 'Từ chối';

export interface MaterialRequisition {
  id: string;
  code: string;
  projectId: string;
  warehouseItemId: string;
  itemSku: string;
  itemName: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  neededAtSiteTime: string; // thoi_gian_can_tai_cong_truong
  purposeAndArea: string;
  requestedById: string;
  requestedByName: string;
  requestedByRole: RoleId;
  requestedAt: string;
  status: RequisitionStatus;
  approvedByName?: string;
  approvedAt?: string;
  rejectReason?: string;
}

// ============================================================================
// DANH BẠ ĐỐI TÁC TẬP TRUNG (Nhà thầu phụ, Nhà cung cấp vật tư, Tổ thợ)
// ============================================================================

export type DirectoryPartnerGroup = 'SUBCONTRACTOR' | 'SUPPLIER' | 'LABOR';

export interface DirectoryPartnerFieldEdit {
  fieldKey: string;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  editedById: string;
  editedByName: string;
  editedAt: string;
}

export interface DirectoryPartner {
  id: string;
  group: DirectoryPartnerGroup;
  code: string;
  name: string;
  specialty: string;
  taxCode: string;
  repName: string;
  repTitle: string;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  /** Thông tin cá nhân / CCCD (bắt buộc với Tổ thợ / Nhân công) */
  dateOfBirth: string;
  idCardNumber: string;
  idCardDate: string;
  idCardPlace: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
  /** Thông tin tài khoản ngân hàng */
  bankAccountNumber: string;
  bankAccountHolder: string;
  bankName: string;
  note: string;
  /** Các trường đã bị chỉnh sửa & cần tô vàng #FEF08A cho Giám đốc rà soát */
  editedFields: Record<string, DirectoryPartnerFieldEdit>;
  /** Lịch sử đối tác được trích xuất tự động từ dự án cũ */
  sourceProjectCodes?: string[];
  isAutoMigrated?: boolean;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  updatedByName?: string;
}


export type BonusSettlementStatus = 'PENDING_PAYOUT' | 'PAID';

export type RevenueBonusBasis = 'POST_VAT' | 'PRE_VAT';

export interface ProjectRevenueBonusConfig {
  /** Bật cơ chế thưởng khuyến khích theo % Doanh thu (chỉ SUPER_ADMIN có quyền bật/sửa) */
  enabled: boolean;
  /** Tỷ lệ % trên doanh thu (VD: 0.5, 1, 1.5, 2...) */
  percent: number;
  /** Căn cứ doanh thu: Sau VAT (mặc định = Doanh thu Quyết toán/HĐ CĐT) hoặc Trước VAT */
  basis: RevenueBonusBasis;
  /** Thuế suất VAT (%) dùng để quy đổi ngược về Doanh thu trước VAT khi basis === 'PRE_VAT' (mặc định 10%) */
  vatRatePercent?: number;
  updatedById?: string;
  updatedByName?: string;
  updatedAt?: string;
}

export interface BonusSettlementMemberRow {
  slotKey: string;
  userId?: string;
  userName: string;
  roleLabel: string;
  sharePercent: number;
  grossBonus: number;
  penaltyTotal: number;
  tncnPercent?: number;
  tncnAmount: number;
  netBonus: number;
  bankAccountNumber?: string;
  bankName?: string;
  isDeparted?: boolean;
  departedNote?: string;
}

export interface ProjectBonusSettlement {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  status: BonusSettlementStatus;
  generatedAt: string;
  generatedById: string;
  generatedByName: string;
  effectiveContractValue: number;
  actualTotalCost: number;
  actualNetProfit: number;
  actualNetProfitMargin: number;
  /** Chi tiết chiết tính lợi nhuận ròng chuẩn kế toán (loại trừ VAT & sau thuế TNDN) */
  clientVatRatePercent?: number;
  netRevenue?: number;
  netTotalCost?: number;
  profitBeforeTax?: number;
  corporateTaxRate?: number;
  corporateTaxAmount?: number;
  bonusPoolRate: number;
  profitThresholdPercent?: number;
  excessTeamSharePercent?: number;
  excessCompanySharePercent?: number;
  excessProfitAmount?: number;
  excessTeamBonusPool?: number;
  companyExcessShare?: number;
  totalBonusPoolAmount: number;
  totalNetPayable: number;
  /** Chế độ tính quỹ thưởng: theo Lợi nhuận (mặc định) hoặc theo % Doanh thu do Giám đốc phê duyệt */
  bonusMode?: 'PROFIT' | 'REVENUE_OVERRIDE';
  revenueBonusPercent?: number;
  revenueBonusBasis?: RevenueBonusBasis;
  revenueBonusVatRate?: number;
  revenueBonusBaseAmount?: number;
  rows: BonusSettlementMemberRow[];
  sentToAccountantAt: string;
  paidAt?: string;
  paidDate?: string;
  paidById?: string;
  paidByName?: string;
  voucherNumber?: string;
  payoutNote?: string;
}

// ============================================================================
// PHÂN HỆ ĐỘC LẬP: AI TRAINING (Huấn luyện Bộ Hồ Sơ Mẫu Đối Tác & Highlight)
// ============================================================================

export type AiTrainingSlotKey =
  | 'CONTRACT'
  | 'STAGE_1_ADVANCE'
  | 'STAGE_2_INTERIM'
  | 'STAGE_3_SETTLEMENT'
  | 'ADDENDUM'
  | 'SPECIAL_SHEETS';

export type AiTrainingSpecialSheetSubType =
  | 'BOQ'
  | 'SETTLEMENT'
  | 'STAGE_ACCEPTANCE'
  | 'OTHER';

export type AiTrainingLanguage = 'VN' | 'EN' | 'BILINGUAL';

export type AiTrainingHighlightBrushCategory =
  | 'CLIENT_PENDING'
  | 'SOURCE_AUTO_FILL'
  | 'APPENDIX_INSERT';

export type AiTrainingDocumentRole =
  | 'CONTRACT_DRAFT'
  | 'SIGNED_REFERENCE'
  | 'SOURCE_BOQ'
  | 'SOURCE_SCHEDULE'
  | 'SOURCE_SETTLEMENT'
  | 'STAGE_FORM'
  | 'ADDENDUM';

export interface AiTrainingStageSpec {
  id: string;
  stageKey: 'ADVANCE_1' | 'PAYMENT_2' | 'SETTLEMENT' | string;
  stageName: string;
  percent: number;
  amount?: number;
  requiredDocuments: string[];
  note?: string;
}

export interface AiTrainingAggregatedSourceData {
  contractOwnerType?: 'CLIENT' | 'NIKKOH';
  paymentStages?: AiTrainingStageSpec[];
  contractSummary?: string;
  boq?: {
    fileName: string;
    quoteNumber?: string;
    quoteDate?: string;
    projectName?: string;
    clientName?: string;
    subtotal?: number;
    vatRate?: number;
    vatAmount?: number;
    totalAfterVat: number;
    boqItems?: Array<{
      stt: string;
      description: string;
      unit: string;
      quantity: number;
      unitPrice: number;
      totalPrice: number;
    }>;
    summary?: string;
  };
  schedule?: {
    fileName: string;
    startDate?: string;
    endDate?: string;
    durationDays?: number;
    summaryText?: string;
    milestones?: Array<{
      title: string;
      startDate?: string;
      endDate?: string;
      category?: string;
    }>;
  };
  settlement?: {
    fileName: string;
    contractBaseSettled?: number;
    settlementValue: number;
    variationAmount: number;
    variations?: Array<{
      title: string;
      amount: number;
      adjustmentType?: 'INCREASE' | 'DECREASE';
    }>;
    autoProposedAddendum?: boolean;
    summary?: string;
  };
  signedReference?: {
    fileName: string;
    summary?: string;
    layoutNotes?: string;
  };
}

export interface AiTrainingHighlightSpan {
  id: string;
  text: string;
  color?: string;
  brushCategory?: AiTrainingHighlightBrushCategory;
  fieldKey?: string;
  fieldLabel?: string;
  language?: AiTrainingLanguage;
  sourceDocId: string;
  sourceDocName: string;
  slot: AiTrainingSlotKey;
  sheetName?: string;
  cellRef?: string;
  contextExcerpt?: string;
  isAutoDetectedMissing?: boolean;
  reason?: string;
  confirmed: boolean;
}

export interface AiTrainingColumnRule {
  id: string;
  columnKey: string;
  headerText: string;
  mappedField:
    | 'STT'
    | 'ITEM_NAME'
    | 'UNIT'
    | 'CONTRACT_QTY'
    | 'ACTUAL_QTY'
    | 'UNIT_PRICE'
    | 'CONTRACT_AMOUNT'
    | 'ACTUAL_AMOUNT'
    | 'VARIATION_AMOUNT'
    | 'VAT'
    | 'ADVANCE_DEDUCTION'
    | 'WARRANTY_RETENTION'
    | 'NET_PAYABLE'
    | 'OTHER';
  sheetName?: string;
  formulaHint?: string;
}

export interface AiTrainingDocument {
  id: string;
  slot: AiTrainingSlotKey;
  subType?: AiTrainingSpecialSheetSubType;
  docRole?: AiTrainingDocumentRole;
  contractOwnerType?: 'CLIENT' | 'NIKKOH';
  stageKey?: string;
  requiredDocTitle?: string;
  language?: AiTrainingLanguage;
  parseStatus?: 'PARSING' | 'READY' | 'NEEDS_RESCAN';
  parseError?: string;
  fileName: string;
  fileFormat: 'docx' | 'xlsx' | 'pdf' | 'rtf' | 'other';
  mimeType?: string;
  fileSize?: number;
  fileUrl?: string;
  originalFileBase64?: string;
  extractedText: string;
  preFilledText?: string;
  autoFillPreview?: Array<{
    label: string;
    oldText: string;
    newText: string;
  }>;
  aiSummary?: string;
  detectedHighlights: AiTrainingHighlightSpan[];
  columnRules?: AiTrainingColumnRule[];
  uploadedAt: string;
  uploadedByName?: string;
}

export interface AiTrainingFieldRule {
  id: string;
  fieldKey: string;
  fieldLabel: string;
  language?: AiTrainingLanguage;
  sampleValue: string;
  mappedAcrossSlots: AiTrainingSlotKey[];
  sourceType: 'HIGHLIGHT' | 'AI_DETECTED_MISSING' | 'MANUAL';
  confirmed: boolean;
  note?: string;
}

export interface AiTrainingTestDataset {
  projectName: string;
  projectNameEn?: string;
  projectCode: string;
  contractNumber: string;
  signedDate: string;
  clientName: string;
  clientNameEn?: string;
  clientTaxCode: string;
  clientAddress: string;
  clientAddressEn?: string;
  clientRepresentative: string;
  clientRepresentativeEn?: string;
  clientBankAccount: string;
  clientBankName: string;
  clientBankNameEn?: string;
  contractValue: number;
  vatPercent: number;
  advanceAmount: number;
  stage2Amount: number;
  settlementValue: number;
  variationAmount: number;
  warrantyRetentionAmount: number;
  signatoryName: string;
  signatoryNameEn?: string;
  signatoryTitle: string;
  signatoryTitleEn?: string;
  constructionStartDate: string;
  constructionEndDate: string;
}

export interface AiTrainingProfile {
  id: string;
  partnerName: string;
  partnerType: 'CLIENT' | 'GENERAL_CONTRACTOR';
  packageType: string;
  status: 'DRAFT' | 'FINALIZED';
  documents: AiTrainingDocument[];
  fieldRules: AiTrainingFieldRule[];
  missingHighlightAlerts: AiTrainingHighlightSpan[];
  boqColumnSchema: AiTrainingColumnRule[];
  partnerLegal?: PartnerLegalInfo;
  trainingAggregatedData?: AiTrainingAggregatedSourceData;
  learnedSummary?: string;
  lastScannedAt?: string;
  finalizedAt?: string;
  finalizedByName?: string;
  createdAt: string;
  updatedAt: string;
  updatedByName?: string;
}

