import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/localization/i18n';
import { ConfirmHost } from '@/components/ConfirmHost';
import { CustomModal } from '@/components/ui/custom-modal';
import { askConfirm } from '@/lib/confirm-dialog';

const question = { title: 'Move?', description: 'To trash', confirmText: 'Move' };
const ask = async () => {
  let answer!: Promise<boolean>;
  await act(async () => { answer = askConfirm(question); });
  return answer;
};
const start = async () => {
  const result = vi.fn();
  await act(async () => { void askConfirm(question).then(result); });
  return result;
};

beforeEach(() => i18n.changeLanguage('en'));
afterEach(cleanup);

describe('in-app confirmation', () => {
  it('is true only when confirmed', async () => {
    render(<ConfirmHost />);
    const yes = await start();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Move' })); });
    expect(yes).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    const no = await start();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); });
    expect(no).toHaveBeenCalledWith(false);
  });

  it('closes on Escape without closing the form underneath', async () => {
    const closeForm = vi.fn();
    render(<><CustomModal isOpen onClose={closeForm} title="Form" /><ConfirmHost /></>);
    const result = await start();
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(result).toHaveBeenCalledWith(false);
    expect(closeForm).not.toHaveBeenCalled();
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(closeForm).toHaveBeenCalledTimes(1);
  });

  it('never deletes when nothing can ask', async () => {
    expect(await ask()).toBe(false);
  });

  it('is the only kind of confirmation in the app', () => {
    const native = /(?<![\w.])(?:window\.|globalThis\.)?(?:confirm|alert|prompt)\(/;
    const offenders = (fs.readdirSync('src', { recursive: true }) as string[])
      .filter(file => /\.tsx?$/.test(file) && !file.startsWith(`tests${path.sep}`))
      .filter(file => native.test(fs.readFileSync(path.join('src', file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
