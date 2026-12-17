import type { ClientSearchFields } from "@/lib/client-search-fields";
/// <reference path="../../types/electron.d.ts" />
import { Client } from "./schema-interface";
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';
import { createOnce } from '../create-once';

const CLIENT_REQUEST_TIMEOUT_MS = 10_000;

export async function getAllClients(clinicId?: number): Promise<Client[]> {
  return expectData(await apiClient.getClients(clinicId)) as Client[] || [];
}

export async function getPaginatedClients(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; gender?: string; columnFilters?: string; nationalIdExact?: string; excludeClientId?: number; allClinics?: boolean; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: Client[]; total: number | null; hasMore: boolean }> {
  const effective = options ?? { limit: 25, offset: 0, order: 'id_desc' as const };
  const payload = expectData(await apiClient.getClientsPaginated(clinicId, effective));
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

export async function getClientById(id: number): Promise<Client | undefined> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(
    () => controller.abort(),
    CLIENT_REQUEST_TIMEOUT_MS,
  );
  try {
    return expectRecord(await apiClient.getClient(id, { signal: controller.signal })) || undefined;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/** With a request key, a retry after a lost answer updates the file already created instead of adding another. */
export async function createClient(client: Omit<Client, 'id'>, requestKey?: string): Promise<Client> {
  return createOnce(async () => expectData(await apiClient.createClient(client, requestKey)), id => updateClient(id, client));
}

export async function updateClient(id: number, changes: Partial<Client> & { base_values?: Record<string, unknown> }): Promise<Client> {
  return expectData(await apiClient.updateClient(id, changes));
}

export async function deleteClient(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteClient(id);
    if (response.error) {
      console.error('Error deleting client:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting client:', error);
    return false;
  }
} 
