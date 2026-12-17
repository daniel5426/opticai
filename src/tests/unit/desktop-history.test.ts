import { expect, it, vi } from 'vitest';
import { createDesktopHistory } from '@/lib/desktop-history';

it('moves like a browser when nothing blocks', async () => {
  const history = createDesktopHistory(['/']);
  const moved = vi.fn();
  history.subscribe(moved);
  history.push('/clients'); history.push('/clients/2');
  expect(history.location.pathname).toBe('/clients/2');
  history.back(); await Promise.resolve();
  expect(history.location.pathname).toBe('/clients');
  expect(history.canGoBack()).toBe(true);
  history.forward(); await Promise.resolve();
  expect(history.location.pathname).toBe('/clients/2');
  history.back(); await Promise.resolve();
  history.push('/orders');
  history.forward(); await Promise.resolve();
  expect(history.location.pathname).toBe('/orders');
  history.replace('/calendar'); history.go(-2); await Promise.resolve();
  expect(history.location.pathname).toBe('/');
  expect(history.canGoBack()).toBe(false);
  expect(moved).toHaveBeenCalled();
});

it('asks blockers before every way of leaving', async () => {
  const history = createDesktopHistory(['/', '/clients', '/exam']);
  const blockerFn = vi.fn(async () => true);
  const release = history.block({ blockerFn });
  history.push('/orders'); history.replace('/orders'); history.back(); history.go(-2);
  await new Promise(resolve => setTimeout(resolve));
  expect(blockerFn).toHaveBeenCalledTimes(4);
  expect(blockerFn).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'GO', nextLocation: expect.objectContaining({ pathname: '/' }) }));
  expect(history.location.pathname).toBe('/exam');
  history.back({ ignoreBlocker: true });
  expect(history.location.pathname).toBe('/clients');
  history.forward({ ignoreBlocker: true });
  release();
  history.back(); await Promise.resolve();
  expect(history.location.pathname).toBe('/clients');
});
