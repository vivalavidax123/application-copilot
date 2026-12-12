import { PDFDocument } from "pdf-lib";
import { chromium, type BrowserContext, type Page, type Route } from "playwright";
import { renderResumeHtml } from "@/domain/resume-html";
import {
  LayoutCheckResultSchema,
  LayoutDensitySchema,
  type AssembledResume,
  type LayoutCheckResult,
  type LayoutDensity,
} from "@/domain/schemas";

export interface PdfRenderResult {
  pdfBytes: Uint8Array;
  layout: LayoutCheckResult;
}

export interface PdfRenderer {
  renderHtmlToPdf(html: string, density?: LayoutDensity): Promise<PdfRenderResult>;
}

/** Counts the pages of a PDF document, rejecting empty or unreadable input. */
export async function countPdfPages(pdfBytes: Uint8Array): Promise<number> {
  if (pdfBytes.byteLength === 0) {
    throw new Error("Cannot count PDF pages: the PDF byte array is empty");
  }

  // pdf-lib parses lazily, so a malformed page tree can also fail while counting.
  let pageCount: number;
  try {
    const doc = await PDFDocument.load(pdfBytes);
    pageCount = doc.getPageCount();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot count PDF pages: failed to parse PDF (${reason})`, { cause: error });
  }

  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error(`Cannot count PDF pages: expected at least 1 page but found ${pageCount}`);
  }
  return pageCount;
}

const ALLOWED_REQUEST_PROTOCOLS: ReadonlySet<string> = new Set(["about:", "data:"]);

function isAllowedRequestUrl(rawUrl: string): boolean {
  try {
    return ALLOWED_REQUEST_PROTOCOLS.has(new URL(rawUrl).protocol);
  } catch {
    return false;
  }
}

async function handleRoute(route: Route): Promise<void> {
  if (isAllowedRequestUrl(route.request().url())) {
    await route.continue();
  } else {
    await route.abort("blockedbyclient");
  }
}

interface Closable {
  close(): Promise<void>;
}

interface CloseFailure {
  error: unknown;
}

/**
 * Closes every resource in order, continuing past failures so later resources
 * are still released. Returns the first failure instead of throwing.
 */
async function closeAll(
  resources: ReadonlyArray<Closable | undefined>,
): Promise<CloseFailure | undefined> {
  let firstFailure: CloseFailure | undefined;
  for (const resource of resources) {
    if (resource === undefined) continue;
    try {
      await resource.close();
    } catch (error) {
      firstFailure ??= { error };
    }
  }
  return firstFailure;
}

/**
 * Renders HTML to an A4 PDF with headless Chromium. Every network request other
 * than inline `about:` / `data:` resources is blocked, so rendering is fully offline.
 */
export class PlaywrightPdfRenderer implements PdfRenderer {
  async renderHtmlToPdf(html: string, density: LayoutDensity = "normal"): Promise<PdfRenderResult> {
    const validatedDensity = LayoutDensitySchema.parse(density);

    const browser = await chromium.launch({ headless: true });
    let context: BrowserContext | undefined;
    let page: Page | undefined;
    let pdfBuffer: Buffer;
    let closeFailure: CloseFailure | undefined;
    try {
      context = await browser.newContext({ offline: true, javaScriptEnabled: false });
      page = await context.newPage();
      // Install the request filter before any content loads.
      await page.route("**/*", handleRoute);
      await page.setContent(html, { waitUntil: "load" });
      pdfBuffer = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
    } finally {
      // Never throws, so a rendering error above is never masked by a close error.
      closeFailure = await closeAll([page, context, browser]);
    }
    if (closeFailure !== undefined) {
      throw new Error("Failed to release headless Chromium resources after rendering", {
        cause: closeFailure.error,
      });
    }

    const pdfBytes = new Uint8Array(pdfBuffer);
    const pageCount = await countPdfPages(pdfBytes);
    const layout = LayoutCheckResultSchema.parse({
      pageCount,
      fitsOnePage: pageCount === 1,
      density: validatedDensity,
    });
    return { pdfBytes, layout };
  }
}

export interface RenderResumePdfOptions {
  density?: LayoutDensity;
  renderer?: PdfRenderer;
}

/** Renders an assembled resume to PDF and reports whether it fits on one A4 page. */
export async function renderResumePdf(
  resume: AssembledResume,
  options?: RenderResumePdfOptions,
): Promise<PdfRenderResult> {
  const density = LayoutDensitySchema.parse(options?.density ?? "normal");
  const html = renderResumeHtml(resume, { density });
  const renderer = options?.renderer ?? new PlaywrightPdfRenderer();
  return renderer.renderHtmlToPdf(html, density);
}
