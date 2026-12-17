export interface SaveConflict {
  key: string;
  label: string;
  /** Display text, already formatted for the user's language. Empty means the field is blank. */
  mine: string;
  theirs: string;
}
export type ConflictChoice = 'mine' | 'theirs';
export type ConflictChoices = Record<string, ConflictChoice>;

type Asker = (conflicts: SaveConflict[]) => Promise<ConflictChoices | null>;
let asker: Asker | null = null;

export function registerConflictDialog(next: Asker): () => void {
  asker = next;
  return () => { if (asker === next) asker = null; };
}

/** Two people changed the same field. Shows both values and returns the choice per key, or null when cancelled. */
export function askSaveConflicts(conflicts: SaveConflict[]): Promise<ConflictChoices | null> {
  return asker ? asker(conflicts) : Promise.resolve(null);
}
