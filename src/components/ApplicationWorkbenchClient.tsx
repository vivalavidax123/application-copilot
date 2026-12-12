"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, FileSearch, Save, Trash2 } from "lucide-react";
import type {
  ApplicationDetail,
  ApplicationStatus,
  AssembledResume,
  UpdateApplicationInput,
} from "@/domain/schemas";
import {
  ApiError,
  ApplicationResponseSchema,
  DeleteResponseSchema,
  VersionResponseSchema,
  apiJson,
  errorMessage,
  isAbortError,
  formatDateTime,
  safeExternalUrl,
} from "@/lib/client/api";
import { ConfirmDialog } from "./ConfirmDialog";
import { APPLICATION_STATUSES, CoverageBadge, Pill, WorkRightsPill } from "./StatusBadge";
import {
  Banner,
  EmptyState,
  PageSkeleton,
  Spinner,
  buttonStyles,
  cardStyles,
  cx,
  inputStyles,
  labelStyles,
} from "./ui";
import { GapAnalysisTab } from "./workbench/GapAnalysisTab";
import { PreviewTab } from "./workbench/PreviewTab";
import { ResumeDiffTab } from "./workbench/ResumeDiffTab";

type Tab = "gap" | "diff" | "preview";

const TABS: ReadonlyArray<{ id: Tab; label: string; short: string }> = [
  { id: "gap", label: "Gap Analysis", short: "Gap" },
  { id: "diff", label: "Tailored Resume & Diff", short: "Resume & Diff" },
  { id: "preview", label: "A4 Preview & PDF", short: "Preview & PDF" },
];

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string; notFound: boolean }
  | { status: "ready"; app: ApplicationDetail };

type Flash = { tone: "success" | "error" | "warning"; title: string; body?: ReactNode } | null;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/* -------------------------------------------------------------------------- */
/*                                   Header                                   */
/* -------------------------------------------------------------------------- */

function WorkbenchHeader({
  app,
  onPatch,
  onDelete,
}: {
  app: ApplicationDetail;
  onPatch: (patch: UpdateApplicationInput, label: string) => Promise<boolean>;
  onDelete: () => void;
}) {
  const [notes, setNotes] = useState(app.notes);
  const [savingField, setSavingField] = useState<string | null>(null);
  const jobUrl = safeExternalUrl(app.jobUrl);
  const notesDirty = notes !== app.notes;
  const appliedDate =
    app.appliedAt && ISO_DATE.test(app.appliedAt) ? app.appliedAt.slice(0, 10) : "";

  const patch = async (field: string, value: UpdateApplicationInput, label: string) => {
    setSavingField(field);
    await onPatch(value, label);
    setSavingField(null);
  };

  return (
    <header className="flex flex-col gap-4">
      <Link
        href="/"
        className="inline-flex w-fit items-center gap-1.5 rounded text-sm text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Tracker
      </Link>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CoverageBadge score={app.gapAnalysis?.coverageScore ?? null} />
          {app.gapAnalysis?.workRightsWarning ? (
            <WorkRightsPill warning={app.gapAnalysis.workRightsWarning} />
          ) : null}
          <Pill tone={app.resumeVersions.length > 0 ? "indigo" : "neutral"}>
            {app.resumeVersions.length} version{app.resumeVersions.length === 1 ? "" : "s"}
          </Pill>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight break-words text-zinc-900 dark:text-zinc-50">
          {app.company}
        </h1>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
          <span className="break-words">{app.roleTitle}</span>
          {jobUrl ? (
            <a
              href={jobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Job posting
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
          <span className="text-xs text-zinc-400">Updated {formatDateTime(app.updatedAt)}</span>
        </div>
      </div>

      <div className={cx(cardStyles, "grid gap-4 p-4 md:grid-cols-[10rem_11rem_1fr_auto]")}>
        <div>
          <label htmlFor="workbench-status" className={labelStyles}>
            Status {savingField === "status" ? <Spinner className="inline h-3 w-3" /> : null}
          </label>
          <select
            id="workbench-status"
            className={inputStyles}
            value={app.status}
            disabled={savingField === "status"}
            onChange={(event) =>
              void patch(
                "status",
                { status: event.target.value as ApplicationStatus },
                "Status updated",
              )
            }
          >
            {APPLICATION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="workbench-applied" className={labelStyles}>
            Applied date{" "}
            {savingField === "appliedAt" ? <Spinner className="inline h-3 w-3" /> : null}
          </label>
          <input
            id="workbench-applied"
            type="date"
            className={inputStyles}
            value={appliedDate}
            disabled={savingField === "appliedAt"}
            onChange={(event) =>
              void patch(
                "appliedAt",
                { appliedAt: event.target.value === "" ? null : event.target.value },
                event.target.value === "" ? "Applied date cleared" : "Applied date saved",
              )
            }
          />
        </div>
        <div className="min-w-0">
          <label htmlFor="workbench-notes" className={labelStyles}>
            Notes{" "}
            {notesDirty ? (
              <span className="font-normal text-amber-600 dark:text-amber-400">
                · unsaved (Esc to revert)
              </span>
            ) : null}
          </label>
          <div className="flex gap-2">
            <textarea
              id="workbench-notes"
              className={cx(inputStyles, "min-h-10 resize-y py-1.5")}
              rows={1}
              value={notes}
              placeholder="Referral contacts, interview prep, follow-ups…"
              onChange={(event) => setNotes(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && notesDirty) {
                  event.preventDefault();
                  setNotes(app.notes);
                } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault();
                  if (notesDirty) void patch("notes", { notes }, "Notes saved");
                }
              }}
            />
            <button
              type="button"
              className={cx(buttonStyles.secondary, "h-fit shrink-0")}
              disabled={!notesDirty || savingField === "notes"}
              onClick={() => void patch("notes", { notes }, "Notes saved")}
            >
              {savingField === "notes" ? (
                <Spinner />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              Save
            </button>
          </div>
        </div>
        <div className="flex items-end">
          <button
            type="button"
            className={cx(buttonStyles.dangerGhost, "w-full md:w-auto")}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete
          </button>
        </div>
      </div>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Workbench                                 */
/* -------------------------------------------------------------------------- */

export function ApplicationWorkbenchClient({ applicationId }: { applicationId: string }) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [tab, setTab] = useState<Tab>("gap");
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"analyze" | "tailor" | "save" | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const appUrl = `/api/applications/${encodeURIComponent(applicationId)}`;

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await apiJson(appUrl, ApplicationResponseSchema, {
          signal: controller.signal,
        });
        setState({ status: "ready", app: data.application });
      } catch (caught) {
        if (isAbortError(caught)) return;
        setState({
          status: "error",
          message: errorMessage(caught),
          notFound: caught instanceof ApiError && caught.status === 404,
        });
      }
    })();
    return () => controller.abort();
  }, [appUrl, reloadKey]);

  const setApp = (app: ApplicationDetail) => setState({ status: "ready", app });

  /** Background refresh (e.g. after a PDF export stored a new page count); keeps the UI on failure. */
  const refreshSilently = async () => {
    try {
      const data = await apiJson(appUrl, ApplicationResponseSchema);
      setApp(data.application);
    } catch {
      // The export result is already shown; a stale page-count pill is harmless.
    }
  };

  const patchApplication = async (patch: UpdateApplicationInput, label: string) => {
    try {
      const data = await apiJson(appUrl, ApplicationResponseSchema, {
        method: "PATCH",
        body: patch,
      });
      setApp(data.application);
      setFlash({ tone: "success", title: label });
      return true;
    } catch (caught) {
      setFlash({ tone: "error", title: "Update failed", body: errorMessage(caught) });
      return false;
    }
  };

  const analyze = async () => {
    setBusy("analyze");
    setFlash(null);
    try {
      const data = await apiJson(`${appUrl}/analyze`, ApplicationResponseSchema, {
        method: "POST",
      });
      setApp(data.application);
      setFlash({
        tone: data.truncatedJd ? "warning" : "success",
        title: "Job description re-analyzed",
        body: data.truncatedJd
          ? "The JD exceeded 15,000 characters; only the first 15,000 were analyzed."
          : undefined,
      });
    } catch (caught) {
      setFlash({ tone: "error", title: "Analysis failed", body: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    setBusy("tailor");
    setFlash(null);
    try {
      const data = await apiJson(`${appUrl}/tailor`, VersionResponseSchema, {
        method: "POST",
        body: {},
      });
      setApp(data.application);
      setSelectedVersionId(data.version.id);
      setTab("diff");
      setFlash({
        tone: data.version.groundingReport.passed ? "success" : "warning",
        title: `Generated v${data.version.versionNumber}`,
        body: data.version.groundingReport.passed
          ? "Grounding gate passed. Review the diff, then preview and export."
          : "The grounding gate found errors. Review them below before exporting.",
      });
    } catch (caught) {
      setFlash({ tone: "error", title: "Tailoring failed", body: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  };

  const saveVersion = async (resume: AssembledResume, layoutDensity: "normal" | "compact") => {
    setBusy("save");
    setFlash(null);
    try {
      const data = await apiJson(`${appUrl}/versions`, VersionResponseSchema, {
        method: "POST",
        body: { tailoredResume: resume, layoutDensity },
      });
      setApp(data.application);
      setSelectedVersionId(data.version.id);
      const report = data.version.groundingReport;
      setFlash({
        tone: report.passed ? "success" : "error",
        title: `Saved v${data.version.versionNumber}: ${
          report.passed
            ? `grounding passed${report.warningCount > 0 ? ` with ${report.warningCount} warning${report.warningCount === 1 ? "" : "s"}` : ""}`
            : `grounding failed with ${report.errorCount} error${report.errorCount === 1 ? "" : "s"}`
        }`,
      });
    } catch (caught) {
      setFlash({ tone: "error", title: "Could not save the version", body: errorMessage(caught) });
    } finally {
      setBusy(null);
    }
  };

  const confirmDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiJson(appUrl, DeleteResponseSchema, { method: "DELETE" });
      router.push("/");
    } catch (caught) {
      setDeleteError(errorMessage(caught));
      setDeleting(false);
    }
  };

  const closeDelete = useCallback(() => {
    setDeleteOpen(false);
    setDeleteError(null);
  }, []);

  if (state.status === "loading") return <PageSkeleton label="Loading application" />;

  if (state.status === "error") {
    if (state.notFound) {
      return (
        <EmptyState
          icon={<FileSearch className="h-6 w-6" aria-hidden="true" />}
          title="Application not found"
          description="It may have been deleted. Head back to the tracker to pick another application."
          actions={
            <Link href="/" className={buttonStyles.primary}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Tracker
            </Link>
          }
        />
      );
    }
    return (
      <Banner
        tone="error"
        title="Could not load the application"
        onRetry={() => {
          setState({ status: "loading" });
          setReloadKey((key) => key + 1);
        }}
      >
        {state.message}
      </Banner>
    );
  }

  const { app } = state;
  const versions = app.resumeVersions;
  const selectedVersion =
    versions.find((version) => version.id === selectedVersionId) ?? versions[0] ?? null;

  return (
    <div className="flex flex-col gap-6">
      <WorkbenchHeader
        key={`${app.id}-${app.notes}`}
        app={app}
        onPatch={patchApplication}
        onDelete={() => setDeleteOpen(true)}
      />

      {flash ? (
        <Banner tone={flash.tone} title={flash.title} onDismiss={() => setFlash(null)}>
          {flash.body}
        </Banner>
      ) : null}

      <div
        role="tablist"
        aria-label="Workbench sections"
        className="grid grid-cols-3 gap-1 rounded-lg border border-zinc-200 bg-zinc-100/70 p-1 dark:border-zinc-800 dark:bg-zinc-900"
      >
        {TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              id={`tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`panel-${item.id}`}
              onClick={() => setTab(item.id)}
              className={cx(
                "min-w-0 rounded-md px-2 py-2 text-xs font-medium transition-colors sm:text-sm",
                active
                  ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-zinc-50"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
              )}
            >
              <span className="sm:hidden">{item.short}</span>
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "gap" ? (
          <GapAnalysisTab
            app={app}
            analyzing={busy === "analyze"}
            tailoring={busy === "tailor"}
            onAnalyze={() => void analyze()}
            onGenerate={() => void generate()}
          />
        ) : null}
        {tab === "diff" ? (
          <ResumeDiffTab
            versions={versions}
            selectedVersion={selectedVersion}
            tailoring={busy === "tailor"}
            saving={busy === "save"}
            onSelectVersion={setSelectedVersionId}
            onGenerate={() => void generate()}
            onSaveVersion={(resume) =>
              void saveVersion(resume, selectedVersion?.layoutDensity ?? "normal")
            }
          />
        ) : null}
        {tab === "preview" ? (
          <PreviewTab
            applicationId={app.id}
            versions={versions}
            version={selectedVersion}
            tailoring={busy === "tailor"}
            onSelectVersion={setSelectedVersionId}
            onGenerate={() => void generate()}
            onGoToDiff={() => setTab("diff")}
            onExported={() => void refreshSilently()}
          />
        ) : null}
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this application?"
        description={
          <>
            This permanently deletes <strong>{app.company}</strong> · {app.roleTitle} and all{" "}
            {versions.length} tailored version{versions.length === 1 ? "" : "s"}. This cannot be
            undone.
          </>
        }
        confirmLabel="Delete Application"
        busy={deleting}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={closeDelete}
      />
    </div>
  );
}
