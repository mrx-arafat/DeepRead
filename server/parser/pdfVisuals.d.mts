import type { Evidence, OcrCounts, OcrStats } from "./diagnostics.ts";

export interface CompactOcrItem {
  s: string;
  x: number;
  y: number;
  w: number;
  size: number;
  confidence?: number;
}
export interface FigureRegion {
  bounds: number[];
  kind: "raster" | "vector";
}
export interface PdfFigure {
  scanned: boolean;
  type: "image";
  kind: "image";
  text: "";
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  labelEvidence?: Evidence;
  image: {
    src: string;
    width: number;
    height: number;
    alt: string;
    ocrText?: string;
  };
}
export interface OcrOptions {
  timeoutMs?: number;
  language?: string;
  executable?: string;
}
export interface VisualOptions {
  pageNumber?: number;
  textItems?: CompactOcrItem[];
  scanned?: boolean;
  timeoutMs?: number;
  ocrTimeoutMs?: number;
  maxFigures?: number;
  ocrLanguage?: string;
  ocr?: boolean;
  images?: boolean;
  forceOcr?: boolean;
  totalBudgetMs?: number;
  ocrRunner?: OcrRunner;
}
export function detectFigureRegions(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  OPS: Record<string, number>,
  view: number[],
  textItems?: CompactOcrItem[],
  onLimit?: () => void,
): FigureRegion[];
export function ocrTsvItems(
  tsv: string,
  viewport: { width?: number; rotation?: number; convertToPdfPoint(x: number, y: number): number[] },
  counts?: OcrCounts,
): CompactOcrItem[];
export function runLocalOcr(png: Buffer, options?: OcrOptions): Promise<string>;
type VisualResult = {
  figures: PdfFigure[];
  ocrItems: CompactOcrItem[];
  warnings: string[];
  ocrUsed: boolean;
  ocrStats?: OcrStats;
};
export function extractPageVisuals(
  page: import("pdfjs-dist").PDFPageProxy,
  options?: VisualOptions,
): Promise<VisualResult>;
export function drawPageVisuals(
  page: import("pdfjs-dist").PDFPageProxy,
  options?: VisualOptions,
): Promise<{
  candidates: number;
  pixels: number;
  labelOcr: boolean;
  ocrUsed: boolean;
  done: Promise<VisualResult>;
}>;
export type OcrRunner =((png: Buffer, options: OcrOptions) => Promise<string>) & { unavailable?: Error | null };
export function ocrRunnerForOneParse(
  runner?: (png: Buffer, options: OcrOptions) => Promise<string>,
): OcrRunner;
export interface PdfImageData {
  kind?: number;
  width: number;
  height: number;
  data?: Uint8Array | Uint8ClampedArray | null;
  bitmap?: unknown;
}
export function rgbImageAsRgba<T extends PdfImageData | null | undefined>(image: T): T;
export function paintRgbImagesAsRgba(objs: { resolve(id: string, data?: unknown): void } | null | undefined): void;
