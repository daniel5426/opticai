import { ExamLayout, ExamLayoutInstance } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

// A failed request throws, so it never looks like "no layouts" or "saved".

export async function getAllExamLayouts(clinicId?: number, activeOnly = false): Promise<ExamLayout[]> {
  return expectData(await apiClient.getExamLayouts(clinicId, activeOnly)) || [];
}

export async function getExamLayoutsByClinicId(clinicId?: number): Promise<ExamLayout[]> {
  return expectData(await apiClient.getExamLayouts(clinicId)) || [];
}



export async function getExamLayoutById(id: number): Promise<ExamLayout | null> {
  return expectRecord(await apiClient.getExamLayout(id)) ?? null;
}

export async function createExamLayout(layout: Omit<ExamLayout, 'id'>): Promise<ExamLayout> {
  return expectData(await apiClient.createExamLayout(layout));
}

/** Sends only the fields it is given. */
export async function updateExamLayout({ id, ...changes }: Partial<ExamLayout> & { id: number; base_values?: Record<string, unknown> }): Promise<ExamLayout> {
  return expectData(await apiClient.updateExamLayout(id, changes));
}

export async function deleteExamLayout(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteExamLayout(id);
    if (response.error) {
      console.error('Error deleting exam layout:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting exam layout:', error);
    return false;
  }
}

export async function reorderExamLayouts(data: { clinic_id?: number; items: Array<{ id: number; sort_index: number; parent_layout_id?: number | null }> }): Promise<ExamLayout[]> {
  return expectData(await apiClient.reorderExamLayouts(data)) || [];
}

export async function createExamLayoutGroup(data: { clinic_id?: number; name: string; layout_ids: number[] }): Promise<ExamLayout | null> {
  return expectData(await apiClient.createExamLayoutGroup(data)) || null;
}

export async function bulkDeleteExamLayouts(data: { clinic_id?: number; layout_ids: number[] }): Promise<ExamLayout[]> {
  return expectData(await apiClient.bulkDeleteExamLayouts(data)) || [];
}

export async function getDefaultExamLayout(clinicId?: number, type?: string): Promise<ExamLayout | null> {
  return (await getDefaultExamLayouts(clinicId, type)).find(layout => layout.is_default) || null;
}

export async function getDefaultExamLayouts(clinicId?: number, type?: string): Promise<ExamLayout[]> {
  return expectData(await apiClient.getDefaultExamLayouts(clinicId, type)) || [];
}



export async function setDefaultExamLayout(layoutId: number): Promise<boolean> {
  try {
    const allDefaultLayouts = await apiClient.getExamLayouts();
    if (allDefaultLayouts.error) {
      console.error('Error getting exam layouts for setting default:', allDefaultLayouts.error);
      return false;
    }

    // This would need a specific endpoint in the API to handle setting defaults
    console.warn('setDefaultExamLayout: API endpoint not yet implemented');
    return false;
  } catch (error) {
    console.error('Error setting default exam layout:', error);
    return false;
  }
}

export async function getLayoutsByExamId(examId: number): Promise<ExamLayoutInstance[]> {
  try {
    // This would need a specific endpoint in the API
    console.warn('getLayoutsByExamId: API endpoint not yet implemented');
    return [];
  } catch (error) {
    console.error('Error getting layouts by exam ID:', error);
    return [];
  }
}

export async function getExamLayoutInstanceById(id: number): Promise<ExamLayoutInstance | null> {
  try {
    // This would need a specific endpoint in the API
    console.warn('getExamLayoutInstanceById: API endpoint not yet implemented');
    return null;
  } catch (error) {
    console.error('Error getting exam layout instance:', error);
    return null;
  }
}

export async function getExamLayoutInstancesByExamId(examId: number): Promise<ExamLayoutInstance[]> {
  return expectData(await apiClient.getExamLayoutInstances(examId)) || [];
}

export async function getActiveExamLayoutInstanceByExamId(examId: number): Promise<ExamLayoutInstance | null> {
  return expectRecord(await apiClient.getActiveExamLayoutInstance(examId)) ?? null;
}

export async function createExamLayoutInstance(instance: Omit<ExamLayoutInstance, 'id'>): Promise<ExamLayoutInstance | null> {
  try {
    const response = await apiClient.createExamLayoutInstance(instance);
    if (response.error) {
      console.error('Error creating exam layout instance:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error creating exam layout instance:', error);
    return null;
  }
}

export async function updateExamLayoutInstance(instance: ExamLayoutInstance): Promise<ExamLayoutInstance | null> {
  try {
    if (!instance.id) {
      console.error('Error updating exam layout instance: No instance ID provided');
      return null;
    }
    const response = await apiClient.updateExamLayoutInstance(instance.id, instance);
    if (response.error) {
      console.error('Error updating exam layout instance:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating exam layout instance:', error);
    return null;
  }
}

export async function deleteExamLayoutInstance(id: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteExamLayoutInstance(id);
    if (response.error) {
      console.error('Error deleting exam layout instance:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting exam layout instance:', error);
    return false;
  }
}

export async function setActiveExamLayoutInstance(examId: number, layoutInstanceId: number): Promise<boolean> {
  try {
    const response = await apiClient.setActiveExamLayoutInstance(examId, layoutInstanceId);
    if (response.error) {
      console.error('Error setting active exam layout instance:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error setting active exam layout instance:', error);
    return false;
  }
}

export async function ensureExamHasLayout(examId: number): Promise<boolean> {
  try {
    // Check if exam already has any layout instances
    const instances = await getExamLayoutInstancesByExamId(examId);
    if (instances.length > 0) {
      return true; // Exam already has layouts
    }
    
    // Get default layouts for exam type
    const defaultLayouts = await getDefaultExamLayouts();
    if (defaultLayouts.length === 0) {
      console.error('No default layouts found');
      return false;
    }
    
    // Add the first default layout to the exam
    const defaultLayout = defaultLayouts[0];
    if (!defaultLayout.id) {
      console.error('Default layout has no ID');
      return false;
    }
    const newInstance = await addLayoutToExam(examId, defaultLayout.id, true, 0);
    
    return newInstance !== null;
  } catch (error) {
    console.error('Error ensuring exam has layout:', error);
    return false;
  }
}

export async function addLayoutToExam(examId: number, layoutId: number, isActive: boolean = false, order: number = 0): Promise<ExamLayoutInstance | null> {
  try {
    const instanceData = {
      exam_id: examId,
      layout_id: layoutId,
      is_active: isActive,
      order: order
    };
    
    const response = await apiClient.createExamLayoutInstance(instanceData);
    if (response.error) {
      console.error('Error adding layout to exam:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error adding layout to exam:', error);
    return null;
  }
} 

export async function reorderExamLayoutInstances(examId: number, items: Array<{ id: number; order: number }>): Promise<boolean> {
  try {
    const response = await apiClient.reorderExamLayoutInstances(examId, items);
    if (response.error) {
      console.error('Error reordering exam layout instances:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error reordering exam layout instances:', error);
    return false;
  }
}
