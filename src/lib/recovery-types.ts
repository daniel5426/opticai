/** What the recovery list shows about a kept copy. */
export interface RecoveryInfo {
  id: string;
  form: 'exam';
  clinicId: number;
  clientId: number;
  clientName: string;
  /** Null while the record was never saved. */
  recordId: number | null;
  title: string;
  userName: string;
  savedAt: number;
  /** Set once the work was saved, or its owner chose to leave without saving. Such a copy stays in the list only. */
  closed?: 'saved' | 'discarded';
}

export interface RecoveryCopy {
  info: RecoveryInfo;
  /** JSON owned by the form that wrote it. */
  data: string;
}
