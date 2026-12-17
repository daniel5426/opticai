export interface ApiResult<T> {
  data?: T;
  error?: string;
  errorDetail?: unknown;
  status?: number;
  aborted?: boolean;
  /** The request left this device but no answer arrived. A write may or may not have been stored. */
  outcomeUnknown?: boolean;
}

export class ApiError extends Error {
  status?: number;
  /** Stable server code, e.g. `field_conflict`, `request_key_reused`, `client_merged`. */
  code?: string;
  detail?: unknown;
  aborted: boolean;
  outcomeUnknown: boolean;

  constructor(result: ApiResult<unknown>) {
    super(result.error || 'request_failed');
    this.name = 'ApiError';
    this.status = result.status;
    this.detail = result.errorDetail;
    this.code = (result.errorDetail as { code?: string } | undefined)?.code
      ?? (typeof result.errorDetail === 'string' ? result.errorDetail : undefined);
    this.aborted = Boolean(result.aborted);
    this.outcomeUnknown = Boolean(result.outcomeUnknown);
  }
}

/** Returns the answer, or throws. A failed request must never look like "no records" or "saved". */
export function expectData<T>(result: ApiResult<T>): T {
  if (result.error) throw new ApiError(result);
  return result.data as T;
}

/** Like `expectData`, but a record that does not exist (404) is `undefined`. */
export function expectRecord<T>(result: ApiResult<T>): T | undefined {
  return result.status === 404 ? undefined : expectData(result);
}
