export interface ConfirmQuestion {
  title: string;
  description: string;
  confirmText: string;
}

type Ask = (question: ConfirmQuestion) => Promise<boolean>;
let ask: Ask | null = null;

/** Called by the one `ConfirmHost`. Returns the cleanup. */
export function registerConfirmDialog(next: Ask) {
  ask = next;
  return () => { if (ask === next) ask = null; };
}

/**
 * Asks a yes/no question inside the app; true only when confirmed.
 * Never use `window.confirm`, `alert` or `prompt`: in the Windows app the fields can stop accepting typing after
 * one closes, until the user switches to another window and back (electron/electron#41603).
 */
export function askConfirm(question: ConfirmQuestion): Promise<boolean> {
  return ask ? ask(question) : Promise.resolve(false);
}
