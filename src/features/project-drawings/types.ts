import type { RoleId } from '../../types/nikkoh';

export const DRAWING_PRODUCTION_ROLES: RoleId[] = [
  'SUPER_ADMIN',
  'PROJECT_DIRECTOR',
  'PM',
  'SITE_SUPERVISOR',
  'QS',
];

export const DRAWING_PIN_CREATOR_ROLES: RoleId[] = [
  'SUPER_ADMIN',
  'PROJECT_DIRECTOR',
  'PM',
  'SITE_SUPERVISOR',
];

export type DrawingFileKind = 'image' | 'pdf';

export interface DrawingRevision {
  id: string;
  revLabel: string;
  fileName: string;
  fileUrl: string;
  mimeType: string;
  fileKind: DrawingFileKind;
  width?: number;
  height?: number;
  note?: string;
  uploadedByUserId: string;
  uploadedByName: string;
  uploadedAt: string;
  isDemoSeed?: boolean;
}

export interface DrawingChangeAck {
  userId: string;
  userName: string;
  role: RoleId;
  revisionId: string;
  acknowledgedAt: string;
}

export interface SignatureCheckResult {
  checked: boolean;
  status: 'verified' | 'missing' | 'offline_fallback' | 'error';
  hasWetSignature: boolean | null;
  confidence?: number;
  signerNameGuess?: string;
  reason: string;
}

export interface FieldSketchPin {
  id: string;
  pinNumber: number;
  sheetId: string;
  revisionId: string;
  xPercent: number;
  yPercent: number;
  sketchImageUrl: string;
  sketchFileName: string;
  signerName: string;
  fieldNote: string;
  createdByUserId: string;
  createdByName: string;
  createdByRole: RoleId;
  createdAt: string;
  wetSignatureConfirmed: boolean;
  aiSignatureCheck?: SignatureCheckResult;
  isDemoSeed?: boolean;
}

export interface DrawingSheet {
  id: string;
  code: string;
  title: string;
  discipline?: string;
  revisions: DrawingRevision[];
  acknowledgements: DrawingChangeAck[];
  pins: FieldSketchPin[];
  updatedAt: string;
}

export interface ProjectDrawingsState {
  version: 1;
  isPromotedToProduction: boolean;
  promotedAt?: string;
  promotedByName?: string;
  updatedAt: string;
  sheets: DrawingSheet[];
}

export type DrawingsCompareMode = 'overlay' | 'slider' | 'latest';

export interface DrawingActor {
  id: string;
  name: string;
  role: RoleId;
}
