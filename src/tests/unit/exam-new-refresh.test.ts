import { expect, it } from 'vitest';
import { ExamDetailRoute } from '@/routes/routes';

it('keeps the chosen layout of a new exam after a refresh, when the address gives its id as a number', () => {
  const read = ExamDetailRoute.options.validateSearch as (search: Record<string, unknown>) => { layoutId?: string };
  expect(read({ layoutId: 5 })).toEqual({ layoutId: '5' });
  expect(read({ layoutId: '5' })).toEqual({ layoutId: '5' });
  expect(read({})).toEqual({ layoutId: undefined });
});
