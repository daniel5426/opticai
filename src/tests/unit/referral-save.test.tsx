import React from 'react';
import i18n from '@/localization/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ReferralDetailPage from '@/pages/ReferralDetailPage';
import * as db from '@/lib/db/referral-db';
import { latestOldPrescription } from '@/lib/old-refraction-source';
import { ApiError } from '@/lib/api-error';
import { registerConflictDialog } from '@/lib/save-conflicts';

const route = vi.hoisted(() => ({ clientId: '1', referralId: '10', pathname: '', navigate: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
const sidebar = vi.hoisted(() => ({ currentClient: null as any }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ clientId: route.clientId, referralId: route.referralId }),
  useLocation: () => ({ pathname: route.pathname || `/clients/${route.clientId}/referrals/${route.referralId}` }),
  useNavigate: () => route.navigate,
  useBlocker: () => ({ status: 'idle' }),
}));
vi.mock('@/contexts/UserContext', () => ({ useUser: () => ({ currentClinic: { id: 65 } }) }));
vi.mock('@/contexts/ClientSidebarContext', () => ({ useClientSidebar: () => sidebar }));
vi.mock('@/contexts/NavigationGuardContext', () => ({ useNavigationGuard: () => ({ registerGuard: vi.fn() }) }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/layouts/ClientSpaceLayout', () => ({ ClientSpaceLayout: ({ children }: React.PropsWithChildren) => <>{children}</> }));
vi.mock('@/components/exam/ExamToolbox', () => ({ ExamToolbox: () => null, createToolboxActions: () => ({ clearData: vi.fn() }) }));
vi.mock('@/components/ReferralOldPrescription', () => ({ ReferralOldPrescription: () => null }));
vi.mock('@/components/exam/CompactPrescriptionTab', () => ({
  CompactPrescriptionTab: ({ data, onChange }: any) => <input aria-label="r_sph" value={data.r_sph ?? ''} onChange={event => onChange('r_sph', event.target.value)} />,
}));
vi.mock('@/components/client/ClientMergedNotice', () => ({ ClientMergedNotice: ({ clientId }: { clientId: number }) => <p>merged into {clientId}</p> }));
vi.mock('@/lib/referral-docx', () => ({ exportReferralToDocx: vi.fn(), exportReferralToPdf: vi.fn(), printReferralPdf: vi.fn() }));
vi.mock('@/lib/old-refraction-source', () => ({ latestOldPrescription: vi.fn() }));
vi.mock('@/lib/db/referral-db', () => ({ getReferralById: vi.fn(), createReferral: vi.fn(), updateReferral: vi.fn() }));

const api = vi.mocked(db);
const referral = {
  id: 10, client_id: 1, date: '2026-12-01', type: 'עיניים', recipient: 'Dr. Levi', referral_notes: '', prescription_notes: 'keep me',
  referral_data: { 'clinical-findings': { r_iop: '12', l_iop: '13' }, 'compact-prescription': { r_sph: 1.5, l_sph: 2 }, legacy: { kept: 1 } },
} as any;
let view: ReturnType<typeof render>;
const tree = () => <QueryClientProvider client={new QueryClient()}><ReferralDetailPage /></QueryClientProvider>;
const open = () => { view = render(tree()); };
const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const recipient = () => document.querySelector<HTMLInputElement>('[name="recipient"]')!;
const click = (icon: string) => act(async () => { fireEvent.click(view.container.querySelector(`svg.lucide-${icon}`)!.closest('button')!); });
/** Loaded, with the form opened for editing. */
const edit = async () => {
  await waitFor(() => expect(recipient()).toBeInTheDocument());
  await wait(120);
  await click('square-pen');
};

beforeEach(async () => {
  await i18n.changeLanguage('he');
  Object.assign(route, { clientId: '1', referralId: '10', pathname: '' });
  sidebar.currentClient = null;
  api.getReferralById.mockResolvedValue(referral);
  vi.mocked(latestOldPrescription).mockResolvedValue(null);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('sends only the measurements and details that were changed', async () => {
  api.updateReferral.mockResolvedValue({ ...referral, recipient: 'Dr. Cohen' });
  open();
  await edit();
  fireEvent.change(recipient(), { target: { value: 'Dr. Cohen' } });
  fireEvent.change(screen.getByLabelText('r_sph'), { target: { value: '' } });
  await click('save');
  expect(api.updateReferral).toHaveBeenCalledWith(10, {
    recipient: 'Dr. Cohen',
    referral_data: { 'compact-prescription': { r_sph: '' } },
    base_values: { recipient: 'Dr. Levi', 'referral_data.compact-prescription.r_sph': 1.5 },
  });
  expect(toast.success).toHaveBeenCalled();
});

it('asks when the same measurement was changed by another person', async () => {
  api.updateReferral.mockRejectedValueOnce(new ApiError({ error: 'conflict', status: 409,
    errorDetail: { code: 'field_conflict', fields: { 'referral_data.compact-prescription.r_sph': 3 } } })).mockResolvedValueOnce(referral);
  const ask = vi.fn().mockResolvedValue({ 'referral_data.compact-prescription.r_sph': 'mine' });
  const release = registerConflictDialog(ask);
  open();
  await edit();
  fireEvent.change(screen.getByLabelText('r_sph'), { target: { value: '2' } });
  await click('save');
  expect(ask.mock.calls[0][0]).toEqual([expect.objectContaining({ label: expect.stringMatching(/ · R SPH$/), mine: '2', theirs: '3' })]);
  expect(api.updateReferral.mock.calls[1][1]).toEqual({ referral_data: { 'compact-prescription': { r_sph: '2' } }, base_values: { 'referral_data.compact-prescription.r_sph': 3 } });
  release();
});

it('a client that loads late does not reload the referral over what was typed', async () => {
  open();
  await edit();
  fireEvent.change(recipient(), { target: { value: 'Typed' } });
  sidebar.currentClient = { id: 1, first_name: 'Dana' };
  view.rerender(tree());
  await wait(0);
  expect(recipient()).toHaveValue('Typed');
  expect(api.getReferralById).toHaveBeenCalledTimes(1);
});

it('a late answer for another referral never reaches the one that is open', async () => {
  let answerFirst!: (value: any) => void;
  api.getReferralById.mockReturnValueOnce(new Promise(resolve => { answerFirst = resolve; }))
    .mockResolvedValueOnce({ ...referral, id: 11, recipient: 'Second' });
  open();
  route.referralId = '11';
  view.rerender(tree());
  await waitFor(() => expect(recipient()).toHaveValue('Second'));
  await act(async () => answerFirst({ ...referral, recipient: 'First' }));
  expect(recipient()).toHaveValue('Second');
});

it('a failed load shows an error with Retry and nothing to save over', async () => {
  api.getReferralById.mockRejectedValueOnce(new ApiError({ error: 'down', status: 500 }));
  open();
  const retry = await screen.findByRole('button', { name: i18n.t('saveStatus.retry') });
  expect(recipient()).toBeNull();
  fireEvent.click(retry);
  await waitFor(() => expect(recipient()).toHaveValue('Dr. Levi'));
});

it('creates a new referral once after a lost answer and stays on it', async () => {
  route.referralId = 'new';
  api.createReferral.mockRejectedValueOnce(new ApiError({ error: 'network', outcomeUnknown: true })).mockResolvedValueOnce({ ...referral, id: 20 });
  open();
  await waitFor(() => expect(recipient()).toBeInTheDocument());
  await wait(120);
  await act(async () => { fireEvent.change(document.querySelector('[name="date"]')!, { target: { value: '01/12/2026' } }); fireEvent.blur(document.querySelector('[name="date"]')!); });
  fireEvent.change(recipient(), { target: { value: 'Dr. Levi' } });
  await click('save');
  expect(recipient()).toHaveValue('Dr. Levi');
  await click('save');
  expect(api.createReferral.mock.calls[0][0]).toMatchObject({ client_id: 1, clinic_id: 65, recipient: 'Dr. Levi' });
  expect(api.createReferral.mock.calls[0][1]).toEqual(expect.any(String));
  expect(api.createReferral.mock.calls[1][1]).toBe(api.createReferral.mock.calls[0][1]);
  expect(route.navigate).toHaveBeenCalledWith(expect.objectContaining({ params: { clientId: '1', referralId: '20' } }));
  route.referralId = '20';
  view.rerender(tree());
  await wait(0);
  expect(api.getReferralById).not.toHaveBeenCalled();
  // Saving again changes the same referral.
  api.updateReferral.mockResolvedValue({ ...referral, id: 20, recipient: 'Dr. Cohen' });
  fireEvent.change(recipient(), { target: { value: 'Dr. Cohen' } });
  await click('save');
  expect(api.updateReferral).toHaveBeenCalledWith(20, { recipient: 'Dr. Cohen', base_values: { recipient: 'Dr. Levi' } });
});

it('explains that the client was merged and keeps what was typed', async () => {
  route.referralId = 'new';
  api.createReferral.mockRejectedValue(new ApiError({ error: 'merged', status: 409, errorDetail: { code: 'client_merged', client_id: 44 } }));
  open();
  await waitFor(() => expect(recipient()).toBeInTheDocument());
  await wait(120);
  await act(async () => { fireEvent.change(document.querySelector('[name="date"]')!, { target: { value: '01/12/2026' } }); fireEvent.blur(document.querySelector('[name="date"]')!); });
  fireEvent.change(recipient(), { target: { value: 'Typed' } });
  await click('save');
  expect(await screen.findByText('merged into 44')).toBeInTheDocument();
  expect(recipient()).toHaveValue('Typed');
});

it('a referral that finishes saving after its page was left does not pull the user back', async () => {
  route.referralId = 'new';
  let answer!: (value: any) => void;
  api.createReferral.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  open();
  await waitFor(() => expect(recipient()).toBeInTheDocument());
  await wait(120);
  await act(async () => { fireEvent.change(document.querySelector('[name="date"]')!, { target: { value: '01/12/2026' } }); fireEvent.blur(document.querySelector('[name="date"]')!); });
  await click('save');
  expect(api.createReferral).toHaveBeenCalled();
  Object.assign(route, { clientId: '2', referralId: '11' });
  api.getReferralById.mockResolvedValue({ ...referral, id: 11, client_id: 2, recipient: 'Other client' });
  view.rerender(tree());
  await waitFor(() => expect(recipient()).toHaveValue('Other client'));
  await act(async () => answer({ ...referral, id: 20 }));
  expect(route.navigate).not.toHaveBeenCalled();
  expect(recipient()).toHaveValue('Other client');
});

it('keeps the saved referral on screen when the address changes before the route parameters', async () => {
  route.referralId = 'new';
  api.createReferral.mockResolvedValue({ ...referral, id: 20 });
  api.getReferralById.mockRejectedValue(new ApiError({ error: 'invalid id', status: 422 }));
  open();
  await waitFor(() => expect(recipient()).toBeInTheDocument());
  await wait(120);
  await act(async () => { fireEvent.change(document.querySelector('[name="date"]')!, { target: { value: '01/12/2026' } }); fireEvent.blur(document.querySelector('[name="date"]')!); });
  await click('save');
  route.pathname = '/clients/1/referrals/20';
  view.rerender(tree());
  await act(async () => {
    route.referralId = '20';
    view.rerender(tree());
  });
  expect(api.getReferralById).not.toHaveBeenCalled();
  expect(recipient()).toHaveValue('Dr. Levi');
  expect(recipient()).toBeEnabled();
});
