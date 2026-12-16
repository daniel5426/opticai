import type { SizeMm, StandardPaper } from "./print-layout";

export interface SystemPrinter {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface PrintDocumentPayload {
  html: string;
  printerName?: string;
  /** A standard paper name, or an envelope's portrait size in microns. */
  pageSize: StandardPaper | SizeMm;
  landscape: boolean;
  copies: number;
  color: boolean;
  systemDialog?: boolean;
}

export interface PrintDocumentResult {
  success: boolean;
  canceled?: boolean;
  error?: string;
}
