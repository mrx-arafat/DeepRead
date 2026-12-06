// STUB: replaced by o3-review-core
export type PageDiagnostic = { page: number; source: "native" | "ocr" | "mixed" | "blank"; coverage?: number; ocrMeanConfidence?: number; flags: string[] };
export type BlockDiagnostic = { boxes: { page: number; x0: number; y0: number; x1: number; y1: number }[]; flags: string[]; minConfidence?: number };
export type BookDiagnostics = { version: 1; pages: PageDiagnostic[]; blocks: Record<string, BlockDiagnostic> };
