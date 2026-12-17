/** A session can end while a form holds unsaved work. The app then asks the same person to sign in again over that form,
 * instead of closing it. */
type SignInAgainDialog = () => Promise<boolean>;

let dialog: SignInAgainDialog | null = null;

export function registerSignInAgain(next: SignInAgainDialog): () => void {
  dialog = next;
  return () => { if (dialog === next) dialog = null; };
}

/** Resolves true once the same person is signed in again, false when they chose to sign out. */
export const askSignInAgain = () => dialog?.() ?? Promise.resolve(false);
