import * as React from "react";
import { registerPrintPreview, type PrintKind } from "@/lib/pdf-exporter";
import { PrintPreviewDialog } from "./PrintPreviewDialog";

/** Shows the print preview whenever anything in the app prints. */
export function PrintPreviewHost() {
  const [job, setJob] = React.useState<{ html: string; kind: PrintKind } | null>(null);

  React.useEffect(() => registerPrintPreview((html, kind) => setJob({ html, kind })), []);

  return job === null ? null : <PrintPreviewDialog html={job.html} kind={job.kind} onClose={() => setJob(null)} />;
}
