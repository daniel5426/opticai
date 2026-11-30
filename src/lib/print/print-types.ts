import type { PaperSize } from "./print-layout";

export interface SystemPrinter {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface PrintDocumentPayload {
  html: string;
  printerName?: string;
  pageSize: PaperSize;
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
