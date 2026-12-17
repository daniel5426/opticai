import React, { useState } from 'react';
import '@/localization/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientMedicalRecordTab, hasUnsavedMedicalRecords } from '@/components/client/ClientMedicalRecordTab';
import { NavigationGuardProvider, useNavigationGuard } from '@/contexts/NavigationGuardContext';
import { useUnsavedChanges } from '@/hooks/shared/useUnsavedChanges';
import { UnsavedChangesDialog } from '@/components/unsaved-changes-dialog';

const fixture = vi.hoisted(() => ({ query: { data: [{ id: 1, client_id: 1, log: 'Saved note', log_date: '2026-11-01' }], isLoading: false } }));
vi.mock('@/lib/db/medical-logs-db', () => ({ updateMedicalLog: vi.fn(), createMedicalLog: vi.fn(), deleteMedicalLog: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useParams: () => ({ clientId: '1' }), useBlocker: () => ({ status: 'idle' }) }));
vi.mock('@/components/migration/ImportedSourceDataDialog', () => ({ ImportedSourceDataDialog: () => null }));
vi.mock('@/hooks/client/useClientTabQueries', async original => ({ ...await original<object>(), useClientMedicalLogsQuery: () => fixture.query }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const PLACEHOLDER = 'הזן את תוכן הרשומה הרפואית...';
const saved = [{ id: 1, client_id: 1, log: 'Saved note', log_date: '2026-11-01' }];

describe('hasUnsavedMedicalRecords', () => {
  it('ignores closed notes and empty new notes', () => {
    expect(hasUnsavedMedicalRecords([{ ...saved[0], isEditing: false }], saved)).toBe(false);
    expect(hasUnsavedMedicalRecords([{ ...saved[0], isEditing: true }], saved)).toBe(false);
    expect(hasUnsavedMedicalRecords([{ id: -2, client_id: 1, log: '  ', isEditing: true }], saved)).toBe(false);
  });
  it('flags typed text in a new note and changed text or date in an existing one', () => {
    expect(hasUnsavedMedicalRecords([{ id: -2, client_id: 1, log: 'new', isEditing: true }], saved)).toBe(true);
    expect(hasUnsavedMedicalRecords([{ ...saved[0], log: 'edited', isEditing: true }], saved)).toBe(true);
    expect(hasUnsavedMedicalRecords([{ ...saved[0], log_date: '2026-11-02', isEditing: true }], saved)).toBe(true);
  });
});

const renderTab = (onDirtyChange: (dirty: boolean) => void) => {
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}><ClientMedicalRecordTab onDirtyChange={onDirtyChange} /></QueryClientProvider>);
};

describe('ClientMedicalRecordTab dirty reporting', () => {
  it('reports a new entry only once text is typed', () => {
    const onDirty = vi.fn();
    const view = renderTab(onDirty);
    fireEvent.click(view.container.querySelector('svg.lucide-plus')!.closest('button')!);
    expect(onDirty).toHaveBeenLastCalledWith(false);
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'typed' } });
    expect(onDirty).toHaveBeenLastCalledWith(true);
    view.unmount();
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('reports an edited existing entry and clears when the text is restored', () => {
    const onDirty = vi.fn();
    const view = renderTab(onDirty);
    fireEvent.click(view.container.querySelector('svg.lucide-pencil')!.closest('button')!);
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: 'Saved note plus' } });
    expect(onDirty).toHaveBeenLastCalledWith(true);
    fireEvent.change(input, { target: { value: 'Saved note' } });
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('saves the open note with Ctrl+S on a Hebrew keyboard layout', async () => {
    const { updateMedicalLog } = await import('@/lib/db/medical-logs-db');
    vi.mocked(updateMedicalLog).mockResolvedValue({ ...saved[0], log: 'via shortcut' } as any);
    const view = renderTab(vi.fn());
    fireEvent.click(view.container.querySelector('svg.lucide-pencil')!.closest('button')!);
    fireEvent.change(screen.getByPlaceholderText(PLACEHOLDER), { target: { value: 'via shortcut' } });
    await act(async () => { fireEvent.keyDown(window, { key: 'ד', code: 'KeyS', ctrlKey: true }); });
    expect(updateMedicalLog).toHaveBeenCalledWith(1, { log: 'via shortcut', base_values: { log: 'Saved note' } });
  });
});

function GuardHarness({ externalDirty }: { externalDirty: boolean }) {
  const guard = useUnsavedChanges({ getSerializedState: () => '{}', isEditing: false, isNewMode: false, externalDirty });
  return <UnsavedChangesDialog open={guard.showUnsavedDialog} onConfirm={guard.handleUnsavedConfirm} onCancel={guard.handleUnsavedCancel} />;
}
function Navigator({ onLeave }: { onLeave: () => void }) {
  const { runGuard } = useNavigationGuard();
  return <button onClick={() => runGuard(onLeave)}>go elsewhere</button>;
}
function Page({ onLeave, initiallyDirty }: { onLeave: () => void; initiallyDirty: boolean }) {
  const [dirty] = useState(initiallyDirty);
  return <NavigationGuardProvider><GuardHarness externalDirty={dirty} /><Navigator onLeave={onLeave} /></NavigationGuardProvider>;
}

describe('useUnsavedChanges externalDirty', () => {
  it('navigates straight away when nothing is unsaved', () => {
    const onLeave = vi.fn();
    render(<Page onLeave={onLeave} initiallyDirty={false} />);
    fireEvent.click(screen.getByText('go elsewhere'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('שינויים שלא נשמרו')).toBeNull();
  });

  it('asks first, stays on cancel and leaves on confirm', () => {
    const onLeave = vi.fn();
    render(<Page onLeave={onLeave} initiallyDirty />);
    fireEvent.click(screen.getByText('go elsewhere'));
    expect(screen.getByText('שינויים שלא נשמרו')).toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('המשך עריכה'));
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('go elsewhere'));
    fireEvent.click(screen.getByText('עזיבה ללא שמירה'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});
