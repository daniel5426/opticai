/// <reference path="../../types/electron.d.ts" />
import { Family, Client } from "./schema-interface";
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';
import { createOnce } from '../create-once';

export async function getAllFamilies(clinicId?: number): Promise<Family[]> {
  return expectData(await apiClient.getFamilies(clinicId)) || [];
}

export async function getPaginatedFamilies(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; search?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean },
  companyId?: number
): Promise<{ items: (Family & { clients?: Client[] })[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'created_desc' as const };
  const payload = expectData(await apiClient.getFamiliesPaginated(clinicId, effectiveOptions, companyId));
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

export async function getFamilyById(id: number): Promise<Family | undefined> {
  return expectRecord(await apiClient.getFamily(id)) || undefined;
}

export async function createFamily(family: Omit<Family, 'id'>, requestKey?: string): Promise<Family> {
  return createOnce(async () => expectData(await apiClient.createFamily(family, requestKey)), id => updateFamily(id, family));
}

export async function updateFamily(id: number, changes: Partial<Family> & { base_values?: Record<string, unknown> }): Promise<Family> {
  return expectData(await apiClient.updateFamily(id, changes));
}

export async function deleteFamily(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteFamily(id);
    if (response.error) {
      console.error('Error deleting family:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting family:', error);
    return false;
  }
}

export async function getFamilyMembers(familyId: number): Promise<Client[]> {
  return expectData(await apiClient.getFamilyMembers(familyId)) || [];
}

export async function addClientToFamily(clientId: number, familyId: number, role: string): Promise<void> {
  expectData(await apiClient.addClientToFamily(clientId, familyId, role));
}

export async function removeClientFromFamily(clientId: number, familyId: number): Promise<void> {
  expectData(await apiClient.removeClientFromFamily(clientId, familyId));
}
