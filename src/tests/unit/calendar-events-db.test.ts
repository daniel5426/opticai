import { beforeEach, expect, test, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ apiClient: { calendarEventRequest: mocks.request } }))
import { saveCalendarEvent } from '@/lib/db/calendar-events-db'

beforeEach(() => mocks.request.mockResolvedValue({ data: { id: 4 } }))

test('never sends the read-only Google marker when moving an entry', async () => {
  await saveCalendarEvent({ id: 4, clinic_id: 2, date: '2026-12-10', time: '12:00', duration: 60, text: '', from_google: true })
  const [path, options] = mocks.request.mock.calls[0]
  expect(path).toBe('/4')
  expect(JSON.parse(options.body)).toEqual({ date: '2026-12-10', time: '12:00', duration: 60, text: '' })
})
