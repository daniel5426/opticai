import * as React from "react";
import { registerPrintPreview } from "@/lib/pdf-exporter";
import { PrintPreviewDialog } from "./PrintPreviewDialog";

/** Shows the print preview whenever anything in the app prints. */
export function PrintPreviewHost() {
  const [html, setHtml] = React.useState<string | null>(null);

  React.useEffect(() => registerPrintPreview(setHtml), []);

  return html === null ? null : <PrintPreviewDialog html={html} onClose={() => setHtml(null)} />;
}
