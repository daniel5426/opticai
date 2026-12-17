import type { ClientSearchFields } from "@/lib/client-search-fields";
/// <reference path="../../types/electron.d.ts" />
import { Referral, ReferralEye } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';
import { createOnce } from '../create-once';

export async function getReferralsByClientId(clientId: number): Promise<Referral[]> {
  return expectData(await apiClient.getReferralsByClient(clientId)) || [];
}

export async function getAllReferrals(clinicId?: number): Promise<Referral[]> {
  return expectData(await apiClient.getReferrals(clinicId)) || [];
}

export async function getPaginatedReferrals(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; urgencyLevel?: string; referralType?: string; columnFilters?: string; includeTotal?: boolean; countOnly?: boolean; clientFields?: ClientSearchFields }
): Promise<{ items: Referral[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'date_desc' as const };
  const payload = expectData(await apiClient.getReferralsPaginated(clinicId, effectiveOptions));
  return { items: payload?.items || [], total: payload?.total ?? null, hasMore: payload?.has_more ?? false };
}

/** Null when the referral does not exist. A failed request throws. */
export async function getReferralById(referralId: number): Promise<Referral | null> {
  return expectRecord(await apiClient.getReferral(referralId)) || null;
}

export async function createReferral(referral: Omit<Referral, 'id'>, requestKey?: string): Promise<Referral> {
  return createOnce(async () => expectData(await apiClient.createReferral(referral, requestKey)), id => updateReferral(id, referral));
}

export async function updateReferral(id: number, changes: Partial<Referral> & { base_values?: Record<string, unknown> }): Promise<Referral> {
  return expectData(await apiClient.updateReferral(id, changes));
}

export async function deleteReferral(referralId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteReferral(referralId);
    if (response.error) {
      console.error('Error deleting referral:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting referral:', error);
    return false;
  }
}

export async function getReferralEyesByReferralId(referralId: number): Promise<ReferralEye[]> {
  return expectData(await apiClient.getReferralEyes(referralId)) || [];
}

export async function createReferralEye(referralEyeData: Omit<ReferralEye, 'id'>): Promise<ReferralEye | null> {
  try {
    const response = await apiClient.createReferralEye(referralEyeData);
    if (response.error) {
      console.error('Error creating referral eye:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error creating referral eye:', error);
    return null;
  }
}

export async function updateReferralEye(referralEyeData: ReferralEye): Promise<ReferralEye | null> {
  try {
    if (!referralEyeData.id) {
      console.error('Error updating referral eye: No ID provided');
      return null;
    }
    const response = await apiClient.updateReferralEye(referralEyeData.id, referralEyeData);
    if (response.error) {
      console.error('Error updating referral eye:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating referral eye:', error);
    return null;
  }
}
