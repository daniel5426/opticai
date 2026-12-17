import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { authService, ClinicTrustRequiredError } from '@/lib/auth/AuthService';
import { registerSignInAgain } from '@/lib/auth/sign-in-again';

/** Signs the same person in again over a form with unsaved work. Mounted once, inside UserProvider, which Input needs. */
export function SignInAgainHost() {
  const { t, i18n } = useTranslation();
  const answer = useRef<((signedIn: boolean) => void) | null>(null);
  const [open, setOpen] = useState(false);
  const [needsPin, setNeedsPin] = useState(false);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => registerSignInAgain(() => new Promise(resolve => {
    answer.current?.(false);
    answer.current = resolve;
    setNeedsPin(false); setSecret(''); setError(''); setOpen(true);
  })), []);

  if (!open) return null;
  const user = authService.getSession()?.user;
  const clinic = authService.getSession()?.clinic;
  const usesGoogle = Boolean(clinic) && user?.auth_provider === 'google' && !user.has_password;
  const usesPassword = !usesGoogle && (user?.has_password !== false || !clinic);
  const close = (signedIn: boolean) => { answer.current?.(signedIn); answer.current = null; setOpen(false); };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (needsPin && clinic) {
        if (!await authService.createClinicTrustSession(clinic.unique_id, secret)) throw new ClinicTrustRequiredError();
        setNeedsPin(false); setSecret('');
        // The password was cleared for the clinic code; passwordless staff can continue at once.
        if (usesPassword) return;
      }
      if (await authService.renewSession(usesPassword ? secret : undefined)) close(true);
      else { setSecret(''); setError('authLogin.invalidPassword'); }
    } catch (reason) {
      setSecret('');
      if (reason instanceof ClinicTrustRequiredError) setNeedsPin(true);
      else setError(needsPin && reason instanceof Error && reason.message === 'Invalid clinic credentials' ? 'authLogin.invalidClinicPin' : 'authLogin.failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open>
      <DialogContent dir={i18n.dir()} showCloseButton={false} onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t(needsPin ? 'authLogin.clinicVerificationTitle' : 'saveStatus.signInAgain.title')}</DialogTitle>
            <DialogDescription>{needsPin ? t('authLogin.clinicVerificationDescription')
              : t('saveStatus.signInAgain.description', { name: user?.full_name?.trim() || user?.username })}</DialogDescription>
          </DialogHeader>
          {(needsPin || usesPassword) && (
            <div className="space-y-2">
              <Label htmlFor="sign-in-again-secret">{t(needsPin ? 'authLogin.clinicPin' : 'authLogin.password')}</Label>
              <Input key={needsPin ? 'pin' : 'password'} id="sign-in-again-secret" type="password" dir="ltr" autoFocus
                autoComplete={needsPin ? 'off' : 'current-password'} value={secret} disabled={busy} onChange={event => setSecret(event.target.value)} />
            </div>
          )}
          {error && <p role="alert" className="text-destructive text-sm">{t(error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => close(false)}>{t('saveStatus.signInAgain.signOut')}</Button>
            <Button type="submit" disabled={busy || ((needsPin || usesPassword) && !secret)}>{t(busy ? 'loading' : 'authLogin.continue')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
