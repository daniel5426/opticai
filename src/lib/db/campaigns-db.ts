import { apiClient } from '../api-client';
import { expectData } from '../api-error';
import { Campaign } from './schema-interface';

export async function createCampaign(data: Omit<Campaign, 'id'>) {
  const response = await apiClient.createCampaign(data);
  return expectData(response);
}

export async function getCampaignById(id: number) {
  const response = await apiClient.getCampaignById(id);
  return expectData(response);
}

export async function getAllCampaigns(clinicId?: number) {
  const response = await apiClient.getCampaigns(clinicId);
  return expectData(response);
}

export async function updateCampaign(campaign: Campaign) {
  if (!campaign.id) {
    throw new Error('Campaign ID is required for update');
  }
  const response = await apiClient.updateCampaign(campaign.id, campaign);
  return expectData(response);
}

export async function deleteCampaign(id: number) {
  const response = await apiClient.deleteCampaign(id);
  return expectData(response);
}

export async function getCampaignClientExecution(campaignId: number, clientId: number) {
  const response = await apiClient.getCampaignClientExecution(campaignId, clientId);
  return Boolean((expectData(response) as {executed?: boolean} | undefined)?.executed);
}

export async function addCampaignClientExecution(campaignId: number, clientId: number) {
  const response = await apiClient.addCampaignClientExecution(campaignId, clientId);
  return expectData(response);
}

export async function deleteCampaignClientExecutionsForCampaign(campaignId: number) {
  const response = await apiClient.deleteCampaignClientExecutions(campaignId);
  return expectData(response);
} 