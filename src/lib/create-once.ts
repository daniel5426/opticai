import { ApiError } from './api-error';

/**
 * Creates a record. When an earlier try with the same request key was stored but its answer was lost, and the user has
 * edited the form since, that record is brought up to the current draft instead of creating a second one.
 */
export async function createOnce<T>(create: () => Promise<T>, update: (id: number) => Promise<T>): Promise<T> {
  try {
    return await create();
  } catch (reason) {
    const id = reason instanceof ApiError && reason.code === 'request_key_reused'
      ? (reason.detail as { record_id?: number | null }).record_id : null;
    if (!id) throw reason;
    return update(id);
  }
}
