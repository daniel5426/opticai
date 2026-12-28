import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useExamFit } from '@/hooks/exam/useExamContentZoom';

const screen = { width: 1100, height: 600, content: 1000 };
let resized: () => void;

function Exam({ view = 'first', scaleToWidth = false }) {
  const area = React.useRef<HTMLDivElement>(null);
  const content = React.useRef<HTMLFormElement>(null);
  useExamFit(area, content, scaleToWidth, [view]);
  return <div ref={area} data-area><form ref={content} /></div>;
}
const form = () => document.querySelector('form')!;
const zoom = () => Number(form().style.zoom);
const size = (name: 'clientWidth' | 'clientHeight' | 'scrollHeight', value: () => number) =>
  vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.area === undefined ? 0 : value(); });

beforeEach(() => {
  Object.assign(screen, { width: 1100, height: 600, content: 1000 });
  vi.stubGlobal('innerWidth', 1366);
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
  size('clientWidth', () => screen.width);
  size('clientHeight', () => screen.height);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => screen.content);
  size('scrollHeight', () => Math.max(screen.height, Math.round(screen.content * zoom())));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('fits before the first paint and lets the cards keep their width', () => {
  render(<Exam />);
  expect(zoom()).toBe(0.6);
  expect(Number(form().style.getPropertyValue('--exam-card-stretch'))).toBeCloseTo(1 / 0.6);
});

it('follows the window and a growing card both ways, and then rests', () => {
  render(<Exam />);
  screen.content = 1200; act(() => resized());
  expect(zoom()).toBe(0.5);
  screen.height = 900; act(() => resized());
  expect(zoom()).toBe(0.75);
  screen.content = 700; act(() => resized());
  expect(zoom()).toBe(1);
  const written = vi.spyOn(form().style, 'setProperty');
  act(() => resized());
  expect(written).not.toHaveBeenCalled();
});

it('fits another tab as soon as it is shown', () => {
  const { rerender } = render(<Exam />);
  screen.content = 800;
  rerender(<Exam view="second" />);
  expect(zoom()).toBe(0.75);
});

it('starts from the size of a wide screen in views without a template', () => {
  Object.assign(screen, { width: 1640, content: 400 });
  render(<Exam scaleToWidth />);
  expect(zoom()).toBe(1.17);
});

it('leaves a phone-sized window as it was', () => {
  vi.stubGlobal('innerWidth', 390);
  render(<Exam />);
  expect(zoom()).toBe(1);
});
