import type { ClientSearchFields } from "@/lib/client-search-fields";
/// <reference path="../../types/electron.d.ts" />
import { OpticalExam } from "./schema-interface";
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';
import { optitechExamKind } from '@/lib/optitech-exam-tabs';

// Optical Exam functions
export async function getExamsByClientId(clientId: number, type?: string): Promise<OpticalExam[]> {
  const exams = expectData(await apiClient.getExamsByClient(clientId)) || [];
  // Imported contact-lens entries also appear in the exam history, OptiTech's contact-lens exams included.
  return type ? exams.filter(exam => exam.type === type || (type === "exam" && (
    ["contact_fit", "softoptic_contact_check", "softoptic_contact_order"].includes(exam.type || "") ||
    optitechExamKind(exam) === "contact"
  ))) : exams;
}

export async function getLatestExamByClientId(clientId: number): Promise<OpticalExam | undefined> {
  const exams = await getExamsByClientId(clientId);
  if (exams.length === 0) return undefined;
  
  // Sort by date descending
  return exams.sort((a, b) => {
    const dateA = a.exam_date ? new Date(a.exam_date).getTime() : 0;
    const dateB = b.exam_date ? new Date(b.exam_date).getTime() : 0;
    return dateB - dateA;
  })[0];
}

export async function getAllExams(type?: string, clinicId?: number): Promise<OpticalExam[]> {
  const exams = expectData(await apiClient.getExams(type, clinicId)) || [];
  // Filter by clinic if specified (API should handle this automatically)
  return exams.filter(exam => (!type || exam.type === type) && (!clinicId || exam.clinic_id === clinicId));
}

export async function getAllEnrichedExams(type?: string, clinicId?: number, options?: { limit?: number; offset?: number; order?: string }): Promise<any[]> {
  const payload = expectData(await apiClient.getEnrichedExams(type, clinicId, options ?? { limit: 100, offset: 0, order: 'exam_date_desc' }));
  return (payload as { items?: any[] } | undefined)?.items || [];
}

export async function getPaginatedEnrichedExams(
  type?: string,
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; testName?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: any[]; total: number | null; hasMore: boolean }> {
  const payload = expectData(await apiClient.getEnrichedExams(type, clinicId, options ?? { limit: 25, offset: 0, order: 'exam_date_desc' })) as
    { items: any[]; total: number | null; has_more: boolean } | undefined;
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

export async function getExamById(examId: number): Promise<OpticalExam | undefined> {
  return expectRecord(await apiClient.getExam(examId));
}

export async function getExamWithLayouts(examId: number): Promise<any> {
  return expectRecord<any>(await apiClient.getExamWithLayouts(examId));
}

/** Page data prefetched for an exam the user is likely to open next (e.g. a sibling OptiTech tab). */
export const examPageDataQueryKey = (examId: number) => ["exam-page-data", examId] as const

/** Undefined only when the exam does not exist. A failed request throws, so it is never mistaken for an empty exam. */
export async function getExamPageData(examId: number): Promise<any> {
  return expectRecord<any>(await apiClient.getExamPageData(examId));
}

export async function createExam(exam: Omit<OpticalExam, 'id'>): Promise<OpticalExam | null> {
  try {
    const response = await apiClient.createExam(exam);
    if (response.error) {
      console.error('Error creating exam:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error creating exam:', error);
    return null;
  }
}

export async function updateExam(exam: OpticalExam): Promise<OpticalExam | undefined> {
  try {
    if (!exam.id) {
      console.error('Error updating exam: No exam ID provided');
      return undefined;
    }
    const response = await apiClient.updateExam(exam.id, exam);
    if (response.error) {
      console.error('Error updating exam:', response.error);
      return undefined;
    }
    return response.data || undefined;
  } catch (error) {
    console.error('Error updating exam:', error);
    return undefined;
  }
}

export async function deleteExam(examId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteExam(examId);
    if (response.error) {
      console.error('Error deleting exam:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting exam:', error);
    return false;
  }
} 
