/// <reference path="../../types/electron.d.ts" />
import { MedicalLog } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData } from '../api-error';
import { createOnce } from '../create-once';

export async function getMedicalLogsByClientId(clientId: number): Promise<MedicalLog[]> {
  return expectData(await apiClient.getMedicalLogsByClient(clientId)) || [];
}

export async function getAllMedicalLogs(clinicId?: number): Promise<MedicalLog[]> {
  return expectData(await apiClient.getMedicalLogs(clinicId)) || [];
}

export async function createMedicalLog(log: Omit<MedicalLog, 'id'>, requestKey?: string): Promise<MedicalLog> {
  return createOnce(async () => expectData(await apiClient.createMedicalLog(log, requestKey)), id => updateMedicalLog(id, log));
}

export async function updateMedicalLog(id: number, changes: Partial<MedicalLog> & { base_values?: Record<string, unknown> }): Promise<MedicalLog> {
  return expectData(await apiClient.updateMedicalLog(id, changes));
}

export async function deleteMedicalLog(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteMedicalLog(id);
    if (response.error) {
      console.error('Error deleting medical log:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting medical log:', error);
    return false;
  }
} 