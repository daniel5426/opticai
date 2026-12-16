import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PrintPreviewDialog } from '@/components/print-preview/PrintPreviewDialog';
import { isSavedForAllPrints, loadPrintSettings } from '@/lib/print/print-settings';
import i18n from '@/localization/i18n';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each(['he', 'en', 'fr'])('switches an order to a DL envelope that fits the page, and remembers it in %s', async (locale) => {
  await i18n.changeLanguage(locale);
  const text = (key: string, options?: Record<string, unknown>) => i18n.t(`printPreview.${key}`, options);
  const { unmount } = render(<PrintPreviewDialog html="<p>הזמנה</p>" kind="order" onClose={() => {}} />);

  expect(screen.getByRole('dialog')).toHaveAttribute('dir', locale === 'he' ? 'rtl' : 'ltr');
  fireEvent.click(screen.getByRole('radio', { name: text('mediaEnvelope') }));

  expect(screen.getByRole('combobox', { name: text('envelopeSize') }))
    .toHaveTextContent(text('envelopeOption', { name: 'DL', width: 110, height: 220, unit: text('mm') }));
  expect(screen.getByText(text('envelopeHint'))).toBeInTheDocument();
  expect(loadPrintSettings('order')).toMatchObject({ paper: 'DL', scaleMode: 'fit', margins: 'default' });
  expect(loadPrintSettings('referral').paper).toBe('A4');

  unmount();
  render(<PrintPreviewDialog html="<p>הזמנה</p>" kind="order" onClose={() => {}} />);
  expect(screen.getByRole('radio', { name: text('mediaEnvelope') })).toHaveAttribute('data-state', 'on');
});

it('takes a custom envelope size once a side is complete, short side first', async () => {
  await i18n.changeLanguage('he');
  const text = (key: string, options?: Record<string, unknown>) => i18n.t(`printPreview.${key}`, options);
  localStorage.setItem('print-preview-settings:order', JSON.stringify({ paper: 'custom', customSize: { width: 120, height: 235 } }));
  render(<PrintPreviewDialog html="<p>הזמנה</p>" kind="order" onClose={() => {}} />);

  const longSide = screen.getByRole('spinbutton', { name: text('longSide', { unit: text('mm') }) });
  fireEvent.change(longSide, { target: { value: '100' } });
  expect(loadPrintSettings('order').customSize).toEqual({ width: 120, height: 235 });
  fireEvent.blur(longSide);
  expect(loadPrintSettings('order').customSize).toEqual({ width: 100, height: 120 });
  expect(screen.getByRole('spinbutton', { name: text('shortSide', { unit: text('mm') }) })).toHaveValue(100);
});

it.each(['he', 'en', 'fr'])('marks the chosen paper and orientation, and saves the settings for all prints in %s', async (locale) => {
  await i18n.changeLanguage(locale);
  const text = (key: string) => i18n.t(`printPreview.${key}`);
  render(<PrintPreviewDialog html="<p>הזמנה</p>" kind="order" onClose={() => {}} />);

  expect(screen.getByRole('radio', { name: text('mediaPaper') })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('radio', { name: text('landscape') }));
  expect(screen.getByRole('radio', { name: text('landscape') })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('radio', { name: text('portrait') })).toHaveAttribute('aria-checked', 'false');

  const save = screen.getByRole('switch', { name: new RegExp(text('saveForAll')) });
  expect(save).not.toBeChecked();
  expect(screen.getByText(text('saveForAllOff'))).toBeInTheDocument();
  fireEvent.click(save);
  expect(save).toBeChecked();
  expect(screen.getByText(text('saveForAllOn'))).toBeInTheDocument();
  expect(isSavedForAllPrints()).toBe(true);
  expect(loadPrintSettings('referral').orientation).toBe('landscape');

  // A later change updates the saved settings.
  fireEvent.click(screen.getByRole('radio', { name: text('mediaEnvelope') }));
  expect(loadPrintSettings('attendance').paper).toBe('DL');

  fireEvent.click(save);
  expect(isSavedForAllPrints()).toBe(false);
  expect(loadPrintSettings('order').paper).toBe('DL');
  expect(loadPrintSettings('referral').paper).toBe('A4');
});
