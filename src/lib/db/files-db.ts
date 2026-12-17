import type { ClientSearchFields } from "@/lib/client-search-fields";
import { File } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

/** One key per upload still in progress or without an answer, so a double click or a retry stores the file once. */
const uploadKeys = new Map<string, string>();

function describeUpload(data: Partial<File> | FormData): string {
  if (!(data instanceof FormData)) return JSON.stringify(data);
  return JSON.stringify(Array.from(data as unknown as Iterable<[string, FormDataEntryValue]>).map(([name, value]) =>
    value instanceof Blob ? [name, (value as globalThis.File).name, value.size, (value as globalThis.File).lastModified] : [name, value]));
}

export async function createFile(data: Partial<File> | FormData): Promise<File | null> {
  const upload = describeUpload(data);
  const requestKey = uploadKeys.get(upload) ?? crypto.randomUUID();
  uploadKeys.set(upload, requestKey);
  try {
    const response = await apiClient.createFile(data, requestKey);
    if (response.error) {
      console.error('Error creating file:', response.error);
      if (!response.outcomeUnknown) uploadKeys.delete(upload);
      return null;
    }
    uploadKeys.delete(upload);
    return response.data || null;
  } catch (error) {
    console.error('Error creating file:', error);
    return null;
  }
}

export async function getFileById(id: number): Promise<File | null> {
  return expectRecord(await apiClient.getFile(id)) || null;
}

export async function getFilesByClientId(clientId: number): Promise<File[]> {
  return expectData(await apiClient.getFilesByClient(clientId)) || [];
}

export async function getAllFiles(clinicId?: number): Promise<File[]> {
  return expectData(await apiClient.getFiles(clinicId)) || [];
}

export async function getPaginatedFiles(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; fileCategory?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: File[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'upload_date_desc' as const };
  const payload = expectData(await apiClient.getFilesPaginated(clinicId, effectiveOptions));
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

export async function updateFile(data: Pick<File, 'id'> & Partial<Pick<File, 'file_name' | 'notes'>>): Promise<File | null> {
  try {
    if (!data.id) {
      console.error('Error updating file: No file ID provided');
      return null;
    }
    const response = await apiClient.updateFile(data.id, data);
    if (response.error) {
      console.error('Error updating file:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating file:', error);
    return null;
  }
}

export async function deleteFile(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteFile(id);
    if (response.error) {
      console.error('Error deleting file:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting file:', error);
    return false;
  }
} 
