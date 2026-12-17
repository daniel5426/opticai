/// <reference path="../../types/electron.d.ts" />
import { Order, ContactLensOrderEntity, ClientOrdersContext } from './schema-interface';
import { apiClient } from '../api-client';
import { expectData, expectRecord } from '../api-error';

export async function getClientOrdersContext(clientId: number): Promise<ClientOrdersContext> {
  return expectData(await apiClient.getClientOrdersContext(clientId));
}

export async function getOrdersByClientId(clientId: number): Promise<Order[]> {
  const [oRes, clRes] = await Promise.all([
    apiClient.getOrdersByClient(clientId),
    apiClient.getContactLensOrdersByClient(clientId)
  ]);
  const orders: Order[] = (expectData(oRes) || []) as Order[];
  const normalizedOrders: Order[] = orders.map((o: any) => ({
    ...o,
    order_status: o?.order_status || o?.order_data?.details?.order_status || "",
    billing_id: o?.billing_id,
    billing_total_after_discount: o?.billing_total_after_discount,
    billing_prepayment_amount: o?.billing_prepayment_amount,
  }));
  const contactLensOrders = (expectData(clRes) || []) as ContactLensOrderEntity[];
  const normalizedContactOrders: Order[] = contactLensOrders.map((cl: any) => ({
    id: cl.id,
    client_id: cl.client_id,
    clinic_id: cl.clinic_id,
    order_date: cl.order_date,
    type: cl.type || 'עדשות מגע',
    user_id: cl.user_id,
    order_status: cl.order_status,
    billing_id: cl.billing_id,
    billing_total_after_discount: cl.billing_total_after_discount,
    billing_prepayment_amount: cl.billing_prepayment_amount,
    order_data: cl.order_data,
    comb_va: undefined,
    comb_high: undefined,
    comb_pd: undefined,
    __contact: true,
  } as any));
  return [...normalizedOrders, ...normalizedContactOrders];
}

export async function getLatestOrderByClientId(clientId: number): Promise<Order | undefined> {
  const orders = await getOrdersByClientId(clientId);
  if (orders.length === 0) return undefined;

  // Sort by date descending
  return orders.sort((a, b) => {
    const dateA = a.order_date ? new Date(a.order_date).getTime() : 0;
    const dateB = b.order_date ? new Date(b.order_date).getTime() : 0;
    return dateB - dateA;
  })[0];
}

// Computed on the server across regular and contact lens orders. A failed read suggests nothing: an invented number
// would repeat another order's, and the server numbers an order that is saved without one.
export async function getNextBagNumber(clinicId?: number): Promise<string | undefined> {
  const response = await apiClient.getNextBagNumber(clinicId);
  return response.error ? undefined : response.data?.next_bag_number;
}

export async function getAllOrders(clinicId?: number): Promise<Order[]> {
  const [oRes, clRes] = await Promise.all([
    apiClient.getOrders(clinicId),
    apiClient.getContactLensOrders(clinicId)
  ]);
  const orders: Order[] = (expectData(oRes) || []) as Order[];
  const normalizedOrders: Order[] = orders.map((o: any) => ({
    ...o,
    order_status: o?.order_status || o?.order_data?.details?.order_status || "",
    billing_id: o?.billing_id,
    billing_total_after_discount: o?.billing_total_after_discount,
    billing_prepayment_amount: o?.billing_prepayment_amount,
  }));
  const contactLensOrders = (expectData(clRes) || []) as ContactLensOrderEntity[];
  const normalizedContactOrders: Order[] = contactLensOrders.map((cl: any) => ({
    id: cl.id,
    client_id: cl.client_id,
    clinic_id: cl.clinic_id,
    order_date: cl.order_date,
    type: cl.type || 'עדשות מגע',
    user_id: cl.user_id,
    order_status: cl.order_status,
    billing_id: cl.billing_id,
    billing_total_after_discount: cl.billing_total_after_discount,
    billing_prepayment_amount: cl.billing_prepayment_amount,
    order_data: cl.order_data,
    comb_va: undefined,
    comb_high: undefined,
    comb_pd: undefined,
    __contact: true,
  } as any));
  return [...normalizedOrders, ...normalizedContactOrders];
}

export async function getPaginatedOrders(
  clinicId?: number,
  options?: { limit?: number; offset?: number; order?: string; q?: string; kind?: string; status?: string; includeTotal?: boolean; countOnly?: boolean }
): Promise<{ items: Order[]; total: number | null; hasMore: boolean }> {
  const effectiveOptions = options ?? { limit: 25, offset: 0, order: 'date_desc' as const };
  const page = expectData(await apiClient.getOrdersPaginated(clinicId, effectiveOptions));
  return {
    items: page?.items || [],
    total: page?.total ?? null,
    hasMore: page?.has_more ?? false,
  };
}

/** `null` only when the order does not exist. */
export async function getOrderById(orderId: number): Promise<Order | null> {
  return expectRecord(await apiClient.getOrder(orderId)) || null;
}

/** `null` only when the order does not exist. */
export async function getContactLensOrderById(orderId: number): Promise<ContactLensOrderEntity | null> {
  return expectRecord(await apiClient.getContactLensOrder(orderId)) as ContactLensOrderEntity || null;
}

export async function createOrder(order: Omit<Order, 'id'>): Promise<Order | null> {
  try {
    const response = await apiClient.createOrder(order);
    if (response.error) {
      console.error('Error creating order:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error creating order:', error);
    return null;
  }
}

export async function updateOrder(order: Order): Promise<Order | null> {
  try {
    if (!order.id) {
      console.error('Error updating order: No order ID provided');
      return null;
    }
    const response = await apiClient.updateOrder(order.id, order);
    if (response.error) {
      console.error('Error updating order:', response.error);
      return null;
    }
    return response.data || null;
  } catch (error) {
    console.error('Error updating order:', error);
    return null;
  }
}

export async function upsertOrderFull(payload: any): Promise<any | null> {
  try {
    const response = await apiClient.upsertOrderFull(payload);
    if ((response as any).error) {
      console.error('Error upserting order full:', (response as any).error);
      const detail = (response as any).error;
      throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    }
    return (response as any).data || null;
  } catch (error) {
    console.error('Error upserting order full:', error);
    throw error;
  }
}

export async function deleteOrder(orderId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteOrder(orderId);
    if (response.error) {
      console.error('Error deleting order:', response.error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting order:', error);
    return false;
  }
}

export async function deleteContactLensOrder(orderId: number): Promise<boolean> {
  try {
    const response = await apiClient.deleteContactLensOrder(orderId);
    if ((response as any).error) {
      console.error('Error deleting contact lens order:', (response as any).error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Error deleting contact lens order:', error);
    return false;
  }
}

export async function upsertContactLensOrderFull(payload: any): Promise<any | null> {
  try {
    const response = await apiClient.upsertContactLensOrderFull(payload);
    if ((response as any).error) {
      console.error('Error upserting contact lens order full:', (response as any).error);
      const detail = (response as any).error;
      throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
    }
    return (response as any).data || null;
  } catch (error) {
    console.error('Error upserting contact lens order full:', error);
    throw error;
  }
}

export async function updateContactLensOrder(order: any): Promise<any | null> {
  try {
    if (!order?.id) {
      console.error('Error updating contact lens order: No order ID provided');
      return null;
    }
    const response = await apiClient.updateContactLensOrder(order.id, order);
    if ((response as any).error) {
      console.error('Error updating contact lens order:', (response as any).error);
      return null;
    }
    return (response as any).data || null;
  } catch (error) {
    console.error('Error updating contact lens order:', error);
    return null;
  }
}

export async function saveOrderDetailsComponent(
  orderId: number,
  details: Record<string, any>,
): Promise<boolean> {
  try {
    const response = await apiClient.saveOrderComponentData(
      orderId,
      'details',
      details,
    );
    return !(response as any)?.error;
  } catch (error) {
    console.error('Error saving order details component:', error);
    return false;
  }
}

export async function saveOrderData(
  orderId: number,
  data: Record<string, any>,
): Promise<boolean> {
  try {
    const response = await apiClient.saveOrderData(orderId, data);
    return !(response as any)?.error;
  } catch (error) {
    console.error('Error saving order data:', error);
    return false;
  }
}

 
