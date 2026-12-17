/** Every open form with unsaved work, for the ways of leaving that are not page navigation:
 * closing the window, restarting for an update, and a session that ended. */
export interface UnsavedForm {
  isDirty: () => boolean;
  /** Asks the user; runs `leave` when they discard their changes, `stay` when they do not. */
  ask: (leave: () => void, stay: () => void) => void;
}

const forms = new Set<UnsavedForm>();

export function registerUnsavedForm(form: UnsavedForm): () => void {
  forms.add(form);
  return () => { forms.delete(form); };
}

const dirtyForm = () => [...forms].reverse().find(form => form.isDirty());

export const hasUnsavedWork = () => Boolean(dirtyForm());

let pending: Promise<boolean> | null = null;

/** Resolves true when the app may leave: nothing is unsaved, or the user chose to discard it. */
export function confirmLeave(): Promise<boolean> {
  const form = dirtyForm();
  if (!form) return Promise.resolve(true);
  return pending ??= new Promise<boolean>(resolve => form.ask(() => resolve(true), () => resolve(false)))
    .finally(() => { pending = null; });
}
