"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileDown, FileText, Minimize2, PenLine, Sparkles } from "lucide-react";
import type {
  GroundingReport,
  LayoutCheckResult,
  LayoutDensity,
  ResumeVersionRecord,
} from "@/domain/schemas";
import {
  GroundingFailedBodySchema,
  LayoutOverflowBodySchema,
  errorMessage,
  readJsonSafe,
  sendRequest,
  toApiError,
} from "@/lib/client/api";
import { GroundingBadge, Pill } from "../StatusBadge";
import { Banner, EmptyState, Spinner, buttonStyles, cardStyles, cx } from "../ui";
import { GroundingIssueList } from "./ResumeDiffTab";
import { VersionPicker } from "./VersionPicker";

/** A4 at 96 CSS px per inch. */
const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

type ExportOutcome =
  | { kind: "grounding"; report: GroundingReport; message: string }
  | { kind: "overflow"; layout: LayoutCheckResult; message: string }
  | { kind: "error"; message: string }
  | { kind: "success"; filename: string; pageCount: number; density: LayoutDensity };

interface KnownLayout {
  pageCount: number;
  density: LayoutDensity;
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header ? /filename="([A-Za-z0-9._-]+)"/.exec(header) : null;
  return match?.[1] ?? fallback;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function PageCountPill({ layout }: { layout: KnownLayout | null }) {
  if (!layout) return <Pill tone="neutral">Not yet rendered</Pill>;
  const fits = layout.pageCount === 1;
  return (
    <Pill tone={fits ? "success" : "warning"}>
      {layout.pageCount} page{layout.pageCount === 1 ? "" : "s"} · {fits ? "Fits A4" : "Overflow"}
      <span className="opacity-70">({layout.density})</span>
    </Pill>
  );
}

function A4Frame({ src }: { src: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? A4_WIDTH_PX;
      setScale(Math.min(1, width / A4_WIDTH_PX));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="w-full max-w-[794px]">
      <div
        className="relative overflow-hidden bg-white shadow-sm ring-1 ring-slate-200 dark:ring-zinc-700"
        style={{ height: A4_HEIGHT_PX * scale }}
      >
        <iframe
          key={src}
          sandbox=""
          title="A4 Resume Preview"
          src={src}
          className="absolute top-0 left-0 origin-top-left border-0 bg-white"
          style={{
            width: A4_WIDTH_PX,
            height: A4_HEIGHT_PX,
            transform: `scale(${scale})`,
          }}
        />
      </div>
    </div>
  );
}

export function PreviewTab({
  applicationId,
  versions,
  version,
  tailoring,
  onSelectVersion,
  onGenerate,
  onGoToDiff,
  onExported,
}: {
  applicationId: string;
  versions: ResumeVersionRecord[];
  version: ResumeVersionRecord | null;
  tailoring: boolean;
  onSelectVersion: (id: string) => void;
  onGenerate: () => void;
  onGoToDiff: () => void;
  onExported: () => void;
}) {
  if (!version) {
    return (
      <EmptyState
        icon={<FileText className="h-6 w-6" aria-hidden="true" />}
        title="Nothing to preview yet"
        description="Generate your first tailored version to preview the A4 layout and export a verified one-page PDF."
        actions={
          <button
            type="button"
            className={buttonStyles.primary}
            onClick={onGenerate}
            disabled={tailoring}
          >
            {tailoring ? <Spinner /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            Generate Tailored Version
          </button>
        }
      />
    );
  }

  return (
    <VersionPreview
      key={version.id}
      applicationId={applicationId}
      versions={versions}
      version={version}
      onSelectVersion={onSelectVersion}
      onGoToDiff={onGoToDiff}
      onExported={onExported}
    />
  );
}

function VersionPreview({
  applicationId,
  versions,
  version,
  onSelectVersion,
  onGoToDiff,
  onExported,
}: {
  applicationId: string;
  versions: ResumeVersionRecord[];
  version: ResumeVersionRecord;
  onSelectVersion: (id: string) => void;
  onGoToDiff: () => void;
  onExported: () => void;
}) {
  const [density, setDensity] = useState<LayoutDensity>(version.layoutDensity);
  const [layout, setLayout] = useState<KnownLayout | null>(
    version.pageCount === null
      ? null
      : { pageCount: version.pageCount, density: version.layoutDensity },
  );
  const [exporting, setExporting] = useState<"default" | "overflow" | null>(null);
  const [outcome, setOutcome] = useState<ExportOutcome | null>(null);

  const base = `/api/applications/${encodeURIComponent(applicationId)}/versions/${encodeURIComponent(version.id)}`;
  const previewSrc = `${base}/preview?density=${density}`;

  const exportPdf = async (allowOverflow: boolean) => {
    setExporting(allowOverflow ? "overflow" : "default");
    setOutcome(null);
    try {
      const response = await sendRequest(`${base}/pdf`, {
        method: "POST",
        body: { density, allowOverflow },
      });
      if (response.ok) {
        const blob = await response.blob();
        const filename = filenameFromDisposition(
          response.headers.get("content-disposition"),
          `resume-v${version.versionNumber}.pdf`,
        );
        const pageCount = Number(response.headers.get("x-resume-page-count")) || 1;
        const renderedDensity: LayoutDensity =
          response.headers.get("x-resume-density") === "compact" ? "compact" : "normal";
        triggerDownload(blob, filename);
        setLayout({ pageCount, density: renderedDensity });
        setOutcome({ kind: "success", filename, pageCount, density: renderedDensity });
        onExported();
        return;
      }

      const body = await readJsonSafe(response);
      if (response.status === 422) {
        const grounding = GroundingFailedBodySchema.safeParse(body);
        if (grounding.success) {
          setOutcome({
            kind: "grounding",
            report: grounding.data.groundingReport,
            message: grounding.data.error,
          });
          return;
        }
        const overflow = LayoutOverflowBodySchema.safeParse(body);
        if (overflow.success) {
          setLayout({
            pageCount: overflow.data.layout.pageCount,
            density: overflow.data.layout.density,
          });
          setOutcome({
            kind: "overflow",
            layout: overflow.data.layout,
            message: overflow.data.error,
          });
          onExported();
          return;
        }
      }
      setOutcome({ kind: "error", message: toApiError(response.status, body).message });
    } catch (caught) {
      setOutcome({ kind: "error", message: errorMessage(caught) });
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className={cx(cardStyles, "flex flex-col gap-3 p-4")}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <VersionPicker versions={versions} selectedId={version.id} onSelect={onSelectVersion} />
            <GroundingBadge report={version.groundingReport} />
            <PageCountPill layout={layout} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="radiogroup"
              aria-label="Layout density"
              className="inline-flex rounded-md border border-zinc-200 p-0.5 dark:border-zinc-700"
            >
              {(["normal", "compact"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={density === option}
                  onClick={() => setDensity(option)}
                  className={cx(
                    "rounded px-3 py-1 text-xs font-medium capitalize transition-colors",
                    density === option
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={buttonStyles.primary}
              onClick={() => void exportPdf(false)}
              disabled={exporting !== null}
            >
              {exporting === "default" ? (
                <Spinner />
              ) : (
                <FileDown className="h-4 w-4" aria-hidden="true" />
              )}
              Verify & Export 1-Page PDF
            </button>
          </div>
        </div>
      </div>

      {outcome?.kind === "success" ? (
        <Banner tone="success" title="PDF exported" onDismiss={() => setOutcome(null)}>
          Downloaded <span className="font-mono">{outcome.filename}</span> · {outcome.pageCount}{" "}
          page{outcome.pageCount === 1 ? "" : "s"} ({outcome.density} density).
        </Banner>
      ) : null}

      {outcome?.kind === "error" ? (
        <Banner
          tone="error"
          title="Export failed"
          onRetry={() => void exportPdf(false)}
          onDismiss={() => setOutcome(null)}
        >
          {outcome.message}
        </Banner>
      ) : null}

      {outcome?.kind === "grounding" ? (
        <Banner
          tone="error"
          title={`Export blocked: ${outcome.report.errorCount} grounding error${outcome.report.errorCount === 1 ? "" : "s"}`}
          onDismiss={() => setOutcome(null)}
          actions={
            <button type="button" className={buttonStyles.small} onClick={onGoToDiff}>
              <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
              Fix in Diff Tab
            </button>
          }
        >
          <p className="mb-2">{outcome.message}</p>
          <div className="rounded-md bg-white/70 p-3 dark:bg-zinc-900/60">
            <GroundingIssueList
              issues={outcome.report.issues.filter((issue) => issue.severity === "error")}
            />
          </div>
        </Banner>
      ) : null}

      {outcome?.kind === "overflow" ? (
        <Banner
          tone="warning"
          title={`Layout overflow: ${outcome.layout.pageCount} pages at ${outcome.layout.density} density`}
          onDismiss={() => setOutcome(null)}
          actions={
            <>
              {density === "normal" ? (
                <button
                  type="button"
                  className={buttonStyles.small}
                  onClick={() => {
                    setDensity("compact");
                    setOutcome(null);
                  }}
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Switch to Compact & Preview
                </button>
              ) : null}
              <button type="button" className={buttonStyles.small} onClick={onGoToDiff}>
                <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                Trim bullets in Diff Tab
              </button>
              <button
                type="button"
                className={buttonStyles.small}
                onClick={() => void exportPdf(true)}
                disabled={exporting !== null}
              >
                {exporting === "overflow" ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Export Multi-Page PDF Anyway
              </button>
            </>
          }
        >
          {outcome.message}
        </Banner>
      ) : null}

      <div className="flex justify-center rounded-xl bg-zinc-100 p-3 sm:p-6 dark:bg-zinc-900/60">
        <A4Frame src={previewSrc} />
      </div>
      <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
        Preview is rendered from the stored version with scripts and network access disabled. The
        exported PDF is page-counted with headless Chromium.
      </p>
    </div>
  );
}
