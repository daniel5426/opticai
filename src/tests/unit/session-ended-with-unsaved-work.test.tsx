import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.unmock('@/lib/api-client')

const clinic = { id: 33, company_id: 1, name: 'Clinic', unique_id: 'clinic-33', location: '' }
const worker = { id: 7, username: 'worker', full_name: 'Worker', clinic_id: 33, company_id: 1, role_level: 1 as const, has_password: true }
const response = (status: number, data: unknown) => ({ ok: status < 400, status, json: async () => data })
const signedIn = (user: object) => ({ status: 'authenticated', user, clinic, access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'bearer', expires_in: 900 })
const request = vi.fn()
const navigate = vi.fn()
let dirty = true
let apiClient: typeof import('@/lib/api-client').apiClient
let authService: typeof import('@/lib/auth/AuthService').authService
let passwords: string[]
let loginAs: object
let stopListening: () => void

beforeEach(async () => {
  vi.resetModules()
  localStorage.clear()
  localStorage.setItem('selectedClinic', JSON.stringify(clinic))
  localStorage.setItem('clinicTrustToken', 'trust'); localStorage.setItem('clinicTrustClinicId', '33')
  dirty = true; passwords = []; loginAs = worker
  let accepted = 'new-access'
  request.mockReset().mockImplementation(async (url: string, options: any = {}) => {
    if (url.endsWith('/login/password')) {
      const { password } = JSON.parse(options.body)
      passwords.push(password)
      return password === 'right' ? response(200, signedIn(loginAs)) : response(401, { detail: 'Invalid credentials' })
    }
    if (url.endsWith('/auth/logout')) return response(200, {})
    return options.headers?.Authorization === `Bearer ${accepted}` ? response(200, { id: 1 }) : response(401, { detail: 'Not authenticated' })
  })
  vi.stubGlobal('fetch', request)
  apiClient = (await import('@/lib/api-client')).apiClient
  authService = (await import('@/lib/auth/AuthService')).authService
  const { registerUnsavedForm } = await import('@/lib/unsaved-work')
  const { SignInAgainHost } = await import('@/components/SignInAgainHost')
  registerUnsavedForm({ isDirty: () => dirty, ask: () => {} })
  authService.setRouter({ navigate, state: { location: { pathname: '/clients/2/exams/7' } } }, null)
  const listen = vi.spyOn(window, 'addEventListener')
  ;(authService as any).setupUnauthorizedListener()
  const listener = listen.mock.calls[0][1] as EventListener
  stopListening = () => window.removeEventListener('auth:unauthorized', listener)
  listen.mockRestore()
  authService.setClinicSession(clinic as any, worker as any)
  navigate.mockClear()
  apiClient.setSessionTokens('old-access', 'old-refresh')
  render(<SignInAgainHost />)
})
afterEach(() => { stopListening(); cleanup(); vi.unstubAllGlobals() })

const password = () => document.querySelector<HTMLInputElement>('#sign-in-again-secret')!
const submit = async (value: string) => {
  fireEvent.change(password(), { target: { value } })
  await act(async () => { fireEvent.submit(password().form!) })
}

it('keeps the form open and continues after the same person signs in', async () => {
  await act(async () => { await apiClient.getClient(2) })
  await waitFor(() => expect(password()).toBeInTheDocument())
  expect(authService.getSession()?.user).toMatchObject({ id: 7 })
  await submit('wrong')
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await submit('right')
  await waitFor(() => expect(password()).toBeNull())
  expect(passwords).toEqual(['wrong', 'right'])
  expect(authService.getSession()?.user).toMatchObject({ id: 7 })
  expect(navigate).not.toHaveBeenCalled()
  await expect(apiClient.getClient(2)).resolves.toMatchObject({ data: { id: 1 } })
})

it('does not continue under another person', async () => {
  loginAs = { ...worker, id: 8 }
  await act(async () => { await apiClient.getClient(2) })
  await waitFor(() => expect(password()).toBeInTheDocument())
  await submit('right')
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(localStorage.getItem('auth_token')).toBeNull()
})

it('leaves as before when they choose to sign out, or nothing is unsaved', async () => {
  await act(async () => { await apiClient.getClient(2) })
  await waitFor(() => expect(password()).toBeInTheDocument())
  await act(async () => { fireEvent.click(screen.getAllByRole('button')[0]) })
  await waitFor(() => expect(authService.getAuthState()).toBe('clinic_selected'))
  expect(authService.getSession()?.user).toBeUndefined()
  dirty = false
  authService.setClinicSession(clinic as any, worker as any)
  apiClient.setSessionTokens('old-access', 'old-refresh')
  await act(async () => { await apiClient.getClient(2) })
  await waitFor(() => expect(authService.getAuthState()).toBe('clinic_selected'))
  expect(password()).toBeNull()
})
