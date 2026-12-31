import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OrderGroupList } from '@/components/order-groups/OrderGroupList';
import { useUser } from '@/contexts/UserContext';
import i18n from '@/localization/i18n';

const requests = vi.hoisted(() => [] as string[]);
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), Link: ({ children }: any) => <a>{children}</a> }));
vi.mock('@/lib/api-client', () => ({ apiClient: { orderGroupRequest: async () => ({ data: { available: true } }) } }));
vi.mock('@/lib/order-groups', async original => ({ ...await original<object>(),
  groupRequest: async (path: string) => { requests.push(path); return { items: [], total: 0 }; } }));

const lastFilters = () => JSON.parse(new URLSearchParams(requests.at(-1)!.slice(1)).get('filters') || '{}');

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(useUser).mockReturnValue({ currentClinic: { id: 1 }, currentUser: { id: 1, role_level: 2 } } as any);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe.each(['he', 'en', 'fr'] as const)('orders list column filters in %s', locale => {
  test('filters by payment status and by the full order number', async () => {
    await i18n.changeLanguage(locale);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><OrderGroupList /></QueryClientProvider>);
    await screen.findByText(i18n.t('orderGroupNone'));
    const open = (column: string) => fireEvent.click(within(screen.getAllByRole('columnheader', { hidden: true })
      .find(header => header.textContent === i18n.t(column))!).getByRole('button', { hidden: true }));

    open('orderGroupBalance');
    expect(screen.getAllByRole('checkbox').map(box => box.closest('label')!.textContent))
      .toEqual(['orderGroupPaid', 'orderGroupPartiallyPaid', 'orderGroupUnpaid'].map(key => i18n.t(key)));
    fireEvent.click(screen.getByRole('checkbox', { name: i18n.t('orderGroupPartiallyPaid') }));
    await waitFor(() => expect(lastFilters()).toEqual({ balance: ['partial'] }));

    open('orderGroupOrderNumber');
    const input = await screen.findByPlaceholderText(i18n.t('columnFilters.fullNumberPlaceholder'));
    fireEvent.change(input, { target: { value: '45752' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(lastFilters()).toEqual({ balance: ['partial'], number: '45752' }));
  });
});
