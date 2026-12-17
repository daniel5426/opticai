export interface SaveConflict {
  key: string;
  label: string;
  /** Display text, already formatted for the user's language. Empty means the field is blank. */
  mine: string;
  theirs: string;
}
export type ConflictChoice = 'mine' | 'theirs';
export type ConflictChoices = Record<string, ConflictChoice>;

/** Why the values differ: another computer saved the record, or an older copy is being restored over it. */
export type ConflictCause = 'saved' | 'restore';

type Asker = (conflicts: SaveConflict[], cause: ConflictCause) => Promise<ConflictChoices | null>;
let asker: Asker | null = null;

export function registerConflictDialog(next: Asker): () => void {
  asker = next;
  return () => { if (asker === next) asker = null; };
}

/** The same field has two values. Shows both and returns the choice per key, or null when cancelled. */
export function askSaveConflicts(conflicts: SaveConflict[], cause: ConflictCause = 'saved'): Promise<ConflictChoices | null> {
  return asker ? asker(conflicts, cause) : Promise.resolve(null);
}
