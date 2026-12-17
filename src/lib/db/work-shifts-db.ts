import { apiClient } from '../api-client';
import { expectData } from '../api-error';
import { WorkShift } from './schema-interface';

export async function createWorkShift(data: Omit<WorkShift, 'id' | 'created_at' | 'updated_at'>) {
  const response = await apiClient.createWorkShift(data);
  return expectData(response);
}

export async function getWorkShiftById(id: number) {
  const response = await apiClient.getWorkShift(id);
  return expectData(response);
}

export async function getActiveWorkShiftByUserId(userId: number) {
  const response = await apiClient.getActiveWorkShift(userId);
  return expectData(response);
}

export async function getWorkShiftsByUserId(userId: number) {
  const response = await apiClient.getWorkShifts(userId);
  return expectData(response);
}

export async function getWorkShiftsByUserAndMonth(userId: number, year: number, month: number) {
  const response = await apiClient.getWorkShiftsByUserAndMonth(userId, year, month);
  return expectData(response);
}

export async function getWorkShiftsByUserAndDate(userId: number, date: string) {
  const response = await apiClient.getWorkShiftsByUserAndDate(userId, date);
  return expectData(response);
}

/** Sends only the fields it is given. */
export async function updateWorkShift({ id, ...changes }: Partial<WorkShift> & { id: number }) {
  const response = await apiClient.updateWorkShift(id, changes);
  return expectData(response);
}

export async function deleteWorkShift(id: number) {
  const response = await apiClient.deleteWorkShift(id);
  return expectData(response);
}

export async function getWorkShiftStats(userId: number, year: number, month: number) {
  const response = await apiClient.getWorkShiftStats(userId, year, month);
  return expectData(response);
} 
