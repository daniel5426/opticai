import type { Client } from './db/schema-interface';

export type MatchReason = 'national_id' | 'name' | 'phone' | 'email';

/** An existing file that may belong to the same person, with what it has in common. */
export type ClientDuplicate = Client & { matched_on: MatchReason[] };

export interface ClientDuplicateGroup {
  matched_on: MatchReason[];
  clients: Client[];
}

export interface MergeOption {
  client_id: number;
  /** A plain value, or the fields of a group such as the address. */
  value: unknown;
  asked_at?: string | null;
}

export interface ClientMergePreview {
  canonical_client_id: number;
  /** Records that will move, by table name. */
  counts: Record<string, number>;
  /** Empty fields of the surviving file that the other file fills. */
  filled: Array<MergeOption & { field: string }>;
  conflicts: Array<{ field: string; both: boolean; options: MergeOption[] }>;
  families: Record<string, string>;
}

/** Field -> id of the client whose value to keep, or "both" for notes and phones. */
export type MergeChoices = Record<string, number | 'both'>;
