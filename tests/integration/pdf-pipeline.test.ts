import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { AssembledExperience, AssembledResume, LayoutDensity } from "@/domain/schemas";
import {
  PlaywrightPdfRenderer,
  countPdfPages,
  renderResumePdf,
  type PdfRenderResult,
  type PdfRenderer,
} from "@/lib/pdf/playwright-pdf";
import { buildAssembledResume, loadDemoProfile } from "../fixtures";

const PDF_TIMEOUT_MS = 60_000;

function pdfHeader(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 5));
}

/** The full demo profile: all skill groups and the complete summary. */
function buildFullDemoResume(): AssembledResume {
  const profile = loadDemoProfile();
  const resume = buildAssembledResume(profile);
  resume.skills = profile.skills;
  resume.summary = profile.summary;
  return resume;
}

function extraExperience(index: number): AssembledExperience {
  return {
    sourceEntryId: `exp-extra-${index}`,
    company: `Example Company ${index}`,
    role: "Software Engineer",
    location: "Sydney, NSW",
    startDate: "Jan 2024",
    endDate: "Jun 2024",
    bullets: [1, 2, 3].map((n) => {
      const text =
        "Delivered a TypeScript and PostgreSQL feature end to end, coordinating with design and product to ship on schedule with strong test coverage.";
      return { sourceBulletId: `exp-extra-${index}-b${n}`, originalText: text, tailoredText: text };
    }),
  };
}

/**
 * A realistic resume that is slightly too long for the normal preset (about
 * 15% over one page) but comfortably fits the compact preset.
 */
function buildBorderlineResume(): AssembledResume {
  const resume = buildFullDemoResume();
  resume.experience.push(extraExperience(1), extraExperience(2));
  return resume;
}

function buildOversizedResume(): AssembledResume {
  const resume = buildFullDemoResume();
  resume.projects = Array.from({ length: 10 }, (_, p) => ({
    sourceEntryId: `proj-big-${p}`,
    name: `Oversized Project ${p}`,
    subtitle: "A deliberately verbose project entry",
    url: `https://example.com/projects/${p}`,
    techStack: ["TypeScript", "React", "Node.js", "PostgreSQL", "Docker"],
    startDate: "Jan 2025",
    endDate: "Jun 2025",
    bullets: Array.from({ length: 5 }, (_, b) => {
      const text = `Bullet ${b} of project ${p}: implemented, tested, documented and shipped a substantial feature across the frontend, backend and data layers with careful attention to reliability.`;
      return { sourceBulletId: `proj-big-${p}-b${b}`, originalText: text, tailoredText: text };
    }),
  }));
  return resume;
}

describe("countPdfPages", () => {
  it("rejects an empty byte array", async () => {
    await expect(countPdfPages(new Uint8Array())).rejects.toThrow(/PDF byte array is empty/);
  });

  it("rejects bytes that are not a PDF", async () => {
    const bytes = new TextEncoder().encode("this is definitely not a PDF document");
    await expect(countPdfPages(bytes)).rejects.toThrow(/failed to parse PDF/);
  });

  it("rejects a truncated PDF", async () => {
    await expect(countPdfPages(new TextEncoder().encode("%PDF-1.7\n%"))).rejects.toThrow(
      /failed to parse PDF/,
    );
  });

  it("preserves the parser error as the cause", async () => {
    const error = await countPdfPages(new Uint8Array([1, 2, 3, 4])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).cause).toBeDefined();
  });

  it("counts pages of a valid PDF", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    expect(await countPdfPages(await doc.save())).toBe(2);
  });

  it("rejects a PDF with zero pages", async () => {
    const doc = await PDFDocument.create();
    const bytes = await doc.save({ addDefaultPage: false });
    await expect(countPdfPages(bytes)).rejects.toThrow(/at least 1 page/);
  });
});

describe("renderResumePdf with headless Chromium", () => {
  it(
    "renders the synthetic demo resume onto a single A4 page",
    async () => {
      const { pdfBytes, layout } = await renderResumePdf(buildAssembledResume());
      expect(pdfHeader(pdfBytes)).toBe("%PDF-");
      expect(layout).toEqual({ pageCount: 1, fitsOnePage: true, density: "normal" });

      const doc = await PDFDocument.load(pdfBytes);
      const { width, height } = doc.getPage(0).getSize();
      // A4 is 595.28 x 841.89 points.
      expect(Math.round(width)).toBe(595);
      expect(Math.round(height)).toBe(842);
    },
    PDF_TIMEOUT_MS,
  );

  it(
    "renders the full demo profile onto a single A4 page in normal density",
    async () => {
      const resume = buildFullDemoResume();
      expect(resume.skills).toHaveLength(4);
      const { pdfBytes, layout } = await renderResumePdf(resume, { density: "normal" });
      expect(pdfHeader(pdfBytes)).toBe("%PDF-");
      expect(layout).toEqual({ pageCount: 1, fitsOnePage: true, density: "normal" });
    },
    PDF_TIMEOUT_MS,
  );

  it(
    "detects overflow for an oversized resume",
    async () => {
      const { pdfBytes, layout } = await renderResumePdf(buildOversizedResume());
      expect(pdfHeader(pdfBytes)).toBe("%PDF-");
      expect(layout.pageCount).toBeGreaterThan(1);
      expect(layout.fitsOnePage).toBe(false);
      expect(layout.density).toBe("normal");
    },
    PDF_TIMEOUT_MS,
  );

  it(
    "fits a borderline resume on one page only with compact density",
    async () => {
      const resume = buildBorderlineResume();

      const normal = await renderResumePdf(resume, { density: "normal" });
      expect(normal.layout).toEqual({ pageCount: 2, fitsOnePage: false, density: "normal" });

      const compact = await renderResumePdf(resume, { density: "compact" });
      expect(pdfHeader(compact.pdfBytes)).toBe("%PDF-");
      expect(compact.layout).toEqual({ pageCount: 1, fitsOnePage: true, density: "compact" });
    },
    PDF_TIMEOUT_MS,
  );
});

describe("PlaywrightPdfRenderer network isolation", () => {
  it(
    "blocks every outbound request while still producing a valid PDF",
    async () => {
      let requestCount = 0;
      const server = createServer((_req, res) => {
        requestCount += 1;
        res.writeHead(200, { "content-type": "image/png" });
        res.end();
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const html = [
          "<!DOCTYPE html>",
          '<html lang="en"><head>',
          '<link rel="stylesheet" href="https://example.invalid/x.css">',
          `<link rel="stylesheet" href="http://127.0.0.1:${port}/leak.css">`,
          "</head><body>",
          "<p>Offline render</p>",
          `<img src="http://127.0.0.1:${port}/leak.png" alt="">`,
          `<iframe src="http://127.0.0.1:${port}/frame"></iframe>`,
          "</body></html>",
        ].join("");

        const { pdfBytes, layout } = await new PlaywrightPdfRenderer().renderHtmlToPdf(html);
        expect(pdfHeader(pdfBytes)).toBe("%PDF-");
        expect(layout).toEqual({ pageCount: 1, fitsOnePage: true, density: "normal" });
        expect(requestCount).toBe(0);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    },
    PDF_TIMEOUT_MS,
  );

  it("rejects an invalid density before launching a browser", async () => {
    await expect(
      new PlaywrightPdfRenderer().renderHtmlToPdf("<p>x</p>", "tiny" as LayoutDensity),
    ).rejects.toThrow();
  });
});

describe("renderResumePdf dependency injection", () => {
  it("delegates rendered HTML and density to a custom renderer", async () => {
    const calls: Array<{ html: string; density: LayoutDensity | undefined }> = [];
    const fakeBytes = new TextEncoder().encode("%PDF-fake");
    const renderer: PdfRenderer = {
      async renderHtmlToPdf(html, density): Promise<PdfRenderResult> {
        calls.push({ html, density });
        return {
          pdfBytes: fakeBytes,
          layout: { pageCount: 1, fitsOnePage: true, density: "compact" },
        };
      },
    };

    const result = await renderResumePdf(buildAssembledResume(), { density: "compact", renderer });

    expect(result.pdfBytes).toBe(fakeBytes);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.density).toBe("compact");
    expect(calls[0]?.html).toContain('data-density="compact"');
    expect(calls[0]?.html).toContain('<h1 class="name">Alex Chen</h1>');
  });

  it("defaults to normal density", async () => {
    const densities: Array<LayoutDensity | undefined> = [];
    const renderer: PdfRenderer = {
      async renderHtmlToPdf(_html, density) {
        densities.push(density);
        return {
          pdfBytes: new Uint8Array([1]),
          layout: { pageCount: 1, fitsOnePage: true, density: "normal" },
        };
      },
    };
    await renderResumePdf(buildAssembledResume(), { renderer });
    expect(densities).toEqual(["normal"]);
  });

  it("validates the resume and density before calling the renderer", async () => {
    let called = false;
    const renderer: PdfRenderer = {
      async renderHtmlToPdf() {
        called = true;
        throw new Error("should not be called");
      },
    };
    const resume = buildAssembledResume();
    resume.links = [{ label: "Evil", url: "javascript:alert(1)" }];
    await expect(renderResumePdf(resume, { renderer })).rejects.toThrow();
    await expect(
      renderResumePdf(buildAssembledResume(), { renderer, density: "tiny" as LayoutDensity }),
    ).rejects.toThrow();
    expect(called).toBe(false);
  });
});
