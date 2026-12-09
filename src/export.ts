// Export a map as a PNG image, a one-page PDF, or a Markdown outline.

import type { MindMap } from "./model.js";
import { mapToMarkdown } from "./outline.js";
import { jpegToPdf } from "./pdf.js";
import { renderMapToCanvas, type SizeOf } from "./render-image.js";
import { downloadBlob, safeFileName } from "./download.js";
import { loadMap } from "./storage.js";

export type ExportFormat = "png" | "pdf" | "md";

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("image encoding failed"))), type, quality),
  );
}

export async function exportMap(map: MindMap, format: ExportFormat, sizeOf: SizeOf): Promise<void> {
  const base = safeFileName(map.title);
  if (format === "md") {
    const titleOf = (id: string) => loadMap(id)?.title;
    downloadBlob(new Blob([mapToMarkdown(map, titleOf)], { type: "text/markdown;charset=utf-8" }), `${base}.md`);
    return;
  }
  const canvas = await renderMapToCanvas(map, sizeOf);
  if (format === "png") {
    downloadBlob(await toBlob(canvas, "image/png"), `${base}.png`);
  } else {
    const jpeg = new Uint8Array(await (await toBlob(canvas, "image/jpeg", 0.92)).arrayBuffer());
    const pdf = jpegToPdf(jpeg, canvas.width, canvas.height);
    downloadBlob(new Blob([pdf as BlobPart], { type: "application/pdf" }), `${base}.pdf`);
  }
}
