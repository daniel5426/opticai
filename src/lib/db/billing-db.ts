/// <reference path="../../types/electron.d.ts" />
import { Billing, BillingPayment, OrderLineItem } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

// `null` only when there is no invoice yet: a failed read must not open an empty invoice over a stored one.
export async function getBillingByOrderId(orderId: number): Promise<Billing | null> {
  return expectRecord(await apiClient.getBillingByOrder(orderId)) || null;
}

export async function getBillingById(billingId: number): Promise<Billing | null> {
  return expectRecord(await apiClient.getBilling(billingId)) || null;
}

export async function getOrderLineItemsByBillingId(billingId: number): Promise<OrderLineItem[]> {
  return expectData(await apiClient.getOrderLineItems(billingId)) as OrderLineItem[] || [];
}

export async function getBillingByContactLensId(contactLensId: number): Promise<Billing | null> {
  return expectRecord(await apiClient.getBillingByContactLens(contactLensId)) as Billing || null;
}

export async function createBilling(billing: Omit<Billing, 'id'>): Promise<Billing | null> {
  try {
    const response = await apiClient.createBilling(billing);
    if (response.error) {
      console.error('Error creating billing:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error creating billing:', error);
    return null;
  }
}

export async function updateBilling(billing: Billing): Promise<Billing | null> {
  try {
    if (!billing.id) {
      console.error('Error updating billing: No billing ID provided');
      return null;
    }
    const response = await apiClient.updateBilling(billing.id, billing);
    if (response.error) {
      console.error('Error updating billing:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating billing:', error);
    return null;
  }
}

export async function getBillingPayments(billingId: number): Promise<BillingPayment[]> {
  return expectData(await apiClient.getBillingPayments(billingId)) as BillingPayment[] || [];
}

/** Throws an ApiError, so the caller can tell a refused payment from one whose answer was lost. */
export async function createBillingPayment(
  billingId: number,
  payment: Omit<BillingPayment, 'id' | 'billing_id' | 'created_at'>,
  requestKey?: string,
): Promise<BillingPayment> {
  return expectData(await apiClient.createBillingPayment(billingId, payment, requestKey)) as BillingPayment;
}

export async function deleteBillingPayment(billingId: number, paymentId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteBillingPayment(billingId, paymentId);
    if ((response as any).error) {
      console.error('Error deleting billing payment:', (response as any).error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting billing payment:', error);
    return false;
  }
}

export async function createOrderLineItem(orderLineItem: Omit<OrderLineItem, 'id'>): Promise<OrderLineItem | null> {
  try {
    const response = await apiClient.createOrderLineItem(orderLineItem);
    if ((response as any).error) {
      console.error('Error creating order line item:', (response as any).error);
      return null;
    }
    return (response as any).data || null;
  } catch (error) {
    console.error('Error creating order line item:', error);
    return null;
  }
}

export async function updateOrderLineItem(orderLineItem: OrderLineItem): Promise<OrderLineItem | null> {
  try {
    if (!orderLineItem.id) return null;
    const response = await apiClient.updateOrderLineItem(orderLineItem.id, orderLineItem);
    if ((response as any).error) {
      console.error('Error updating order line item:', (response as any).error);
      return null;
    }
    return (response as any).data || null;
  } catch (error) {
    console.error('Error updating order line item:', error);
    return null;
  }
}

export async function deleteOrderLineItem(orderLineItemId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteOrderLineItem(orderLineItemId);
    if ((response as any).error) {
      console.error('Error deleting order line item:', (response as any).error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting order line item:', error);
    return false;
  }
}
