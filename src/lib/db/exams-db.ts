import type { ClientSearchFields } from "@/lib/client-search-fields";
/// <reference path="../../types/electron.d.ts" />
import { OpticalExam } from "./schema-interface";
import { apiClient } from '../api-client';
import { optitechExamKind } from '@/lib/optitech-exam-tabs';

// Optical Exam functions
export async function getExamsByClientId(clientId: number, type?: string): Promise<OpticalExam[]> {
  try {
    const response = await apiClient.getExamsByClient(clientId);
    if (response.error) {
      console.error('Error getting exams by client:', response.error);
      return [];
    }
    // Imported contact-lens entries also appear in the exam history, OptiTech's contact-lens exams included.
    if (type && response.data) {
      return response.data.filter(exam => exam.type === type || (type === "exam" && (
        ["contact_fit", "softoptic_contact_check", "softoptic_contact_order"].includes(exam.type || "") ||
        optitechExamKind(exam) === "contact"
      )));
    }
    return response.data || [];
  } catch (error) {
    console.error('Error getting exams by client:', error);
    return [];
  }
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
  try {
    const response = await apiClient.getExams(type, clinicId);
    if (response.error) {
      console.error('Error getting all exams:', response.error);
      return [];
    }
    let exams = response.data || [];
    
    // Filter by type if specified
    if (type) {
      exams = exams.filter(exam => exam.type === type);
    }
    
    // Filter by clinic if specified (API should handle this automatically)
    if (clinicId) {
      exams = exams.filter(exam => exam.clinic_id === clinicId);
    }
    
    return exams;
  } catch (error) {
    console.error('Error getting all exams:', error);
    return [];
  }
}

export async function getAllEnrichedExams(type?: string, clinicId?: number, options?: { limit?: number; offset?: number; order?: string }): Promise<any[]> {
  try {
    const effectiveOptions = options ?? { limit: 100, offset: 0, order: 'exam_date_desc' as const };
    const response = await apiClient.getEnrichedExams(type, clinicId, effectiveOptions);
    if (response.error) {
      console.error('Error getting enriched exams:', response.error);
      return [];
    }
    const payload = response.data as { items: any[]; total: number } | undefined;
    return payload?.items || [];
  } catch (error) {
    console.error('Error getting enriched exams:', error);
    return [];
  }
}

export async function getPaginatedEnrichedExams(
  type?: string,
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; testName?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: any[]; total: number | null; hasMore: boolean }> {
  try {
    const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'exam_date_desc' as const };
    const response = await apiClient.getEnrichedExams(type, clinicId, effectiveOptions);
    if (response.error) {
      console.error('Error getting enriched exams (paginated):', response.error);
      return { items: [], total: null, hasMore: false };
    }
    const payload = response.data as { items: any[]; total: number | null; has_more: boolean } | undefined;
    return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
  } catch (error) {
    console.error('Error getting enriched exams (paginated):', error);
    return { items: [], total: null, hasMore: false };
  }
}

export async function getExamById(examId: number): Promise<OpticalExam | undefined> {
  try {
    const response = await apiClient.getExam(examId);
    if (response.error) {
      console.error('Error getting exam:', response.error);
      return undefined;
    }
    return response.data || undefined;
  } catch (error) {
    console.error('Error getting exam:', error);
    return undefined;
  }
}

export async function getExamWithLayouts(examId: number): Promise<any> {
  try {
    const response = await apiClient.getExamWithLayouts(examId);
    if (response.error) {
      console.error('Error getting exam with layouts:', response.error);
      return undefined;
    }
    return response.data || undefined;
  } catch (error) {
    console.error('Error getting exam with layouts:', error);
    return undefined;
  }
}

/** Page data prefetched for an exam the user is likely to open next (e.g. a sibling OptiTech tab). */
export const examPageDataQueryKey = (examId: number) => ["exam-page-data", examId] as const

export async function getExamPageData(examId: number): Promise<any> {
  try {
    const response = await apiClient.getExamPageData(examId);
    if (response.error) {
      console.error('Error getting exam page data:', response.error);
      return undefined;
    }
    return response.data || undefined;
  } catch (error) {
    console.error('Error getting exam page data:', error);
    return undefined;
  }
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
