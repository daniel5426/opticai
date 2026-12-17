/// <reference path="../../types/electron.d.ts" />
import { User } from './schema-interface'
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

// Reads throw when they fail, so a failure never looks like "no users".

export async function getAllUsers(clinicId?: number, forRecords = false): Promise<User[]> {
  return expectData(forRecords ? await apiClient.getRecordStaff() : clinicId
    ? await apiClient.getUsersByClinic(clinicId)
    : await apiClient.getUsers()) || [];
}

export async function getPaginatedUsers(
  options?: {
    limit?: number
    offset?: number
    order?: string
    q?: string
    roleLevel?: number
    clinic_id?: number
    columnFilters?: string
    includeTotal?: boolean
    countOnly?: boolean
  }
): Promise<{ items: User[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'id_desc' as const };
  const page = expectData(await apiClient.getUsersPaginated(effectiveOptions));
  return {
    items: page?.items || [],
    total: page?.total ?? null,
    hasMore: page?.has_more ?? false,
  };
}

export async function getUsersByClinic(clinicId: number): Promise<User[]> {
  return expectData(await apiClient.getUsersByClinic(clinicId)) || [];
}

export async function getUsersByCompanyId(companyId: number): Promise<User[]> {
  return expectData(await apiClient.getUsersByCompany(companyId)) || [];
}

export async function getUserById(userId: number): Promise<User | null> {
  return expectRecord(await apiClient.getUser(userId)) ?? null;
}

export async function getUserByUsername(username: string): Promise<User | null> {
  return expectRecord(await apiClient.getUserByUsername(username)) ?? null;
}

export async function createUser(userData: Omit<User, 'id' | 'created_at' | 'updated_at'>): Promise<any | null> {
  return expectData(await apiClient.createUser(userData)) || null;
}

/** Sends only the fields it is given. */
export async function updateUser({ id, ...changes }: Partial<User> & { id: number; base_values?: Record<string, unknown> }): Promise<User | null> {
  return expectData(await apiClient.updateUser(id, changes)) || null;
}

export async function deleteUser(userId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteUser(userId);
    if (response.error) {
      console.error('Error deleting user:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting user:', error);
    return false;
  }
}

export async function authenticateUser(): Promise<User | null> {
  try {
    const userResponse = await apiClient.getCurrentUser();
    if (userResponse.error) {
      console.error('Error getting current user:', userResponse.error);
      return null;
    }
    return (userResponse.data as User) || null;
  } catch (error) {
    console.error('Error authenticating user:', error);
    return null;
  }
}
