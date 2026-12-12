"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Briefcase,
  FileStack,
  FlaskConical,
  Gauge,
  Plus,
  Sparkles,
  Trophy,
  X,
} from "lucide-react";
import type { ApplicationStatus, ApplicationSummary } from "@/domain/schemas";
import {
  ApplicationListResponseSchema,
  ApplicationResponseSchema,
  apiJson,
  errorDetails,
  errorMessage,
  formatDate,
  isAbortError,
  type ValidationDetail,
} from "@/lib/client/api";
import { SAMPLE_APPLICATION_JD } from "@/lib/sample-jd";
import {
  APPLICATION_STATUSES,
  CoverageBadge,
  Pill,
  StatusBadge,
  WorkRightsPill,
} from "./StatusBadge";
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

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; applications: ApplicationSummary[] };

type Filter = "All" | ApplicationStatus;

interface FormState {
  company: string;
  roleTitle: string;
  jobUrl: string;
  jdText: string;
}

const EMPTY_FORM: FormState = { company: "", roleTitle: "", jobUrl: "", jdText: "" };

interface CreatedNotice {
  id: string;
  label: string;
  analysisError?: string;
  truncatedJd: boolean;
}

/* -------------------------------------------------------------------------- */
/*                                  KPI cards                                 */
/* -------------------------------------------------------------------------- */

function KpiCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: ReactNode;
}) {
  return (
    <div className={cx(cardStyles, "flex min-w-0 flex-col gap-1 p-4")}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-medium text-zinc-500 dark:text-zinc-400">
          {label}
        </span>
        <span className="text-zinc-400 dark:text-zinc-500">{icon}</span>
      </div>
      <span className="font-mono text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
        {value}
      </span>
      <span className="truncate text-xs text-zinc-500 dark:text-zinc-500">{hint}</span>
    </div>
  );
}

function KpiGrid({ applications }: { applications: ApplicationSummary[] }) {
  const active = applications.filter((app) =>
    ["Applied", "OA", "Interview"].includes(app.status),
  ).length;
  const offers = applications.filter((app) => app.status === "Offer").length;
  const scores = applications
    .map((app) => app.coverageScore)
    .filter((score): score is number => score !== null);
  const average =
    scores.length === 0 ? null : scores.reduce((sum, score) => sum + score, 0) / scores.length;

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard
        label="Total Applications"
        value={String(applications.length)}
        hint="Tracked locally"
        icon={<Briefcase className="h-4 w-4" aria-hidden="true" />}
      />
      <KpiCard
        label="Active Pipeline"
        value={String(active)}
        hint="Applied · OA · Interview"
        icon={<FileStack className="h-4 w-4" aria-hidden="true" />}
      />
      <KpiCard
        label="Offers"
        value={String(offers)}
        hint={offers === 1 ? "1 offer received" : `${offers} offers received`}
        icon={<Trophy className="h-4 w-4" aria-hidden="true" />}
      />
      <KpiCard
        label="Avg Coverage"
        value={average === null ? "—" : `${Math.round(average)}%`}
        hint={`${scores.length} analyzed`}
        icon={<Gauge className="h-4 w-4" aria-hidden="true" />}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              New application                               */
/* -------------------------------------------------------------------------- */

function fieldErrorsFrom(details: ValidationDetail[]): Partial<Record<keyof FormState, string>> {
  const errors: Partial<Record<keyof FormState, string>> = {};
  for (const detail of details) {
    const key = detail.path.split(".")[0] as keyof FormState;
    if (key in EMPTY_FORM && !errors[key]) errors[key] = detail.message;
  }
  return errors;
}

function NewApplicationPanel({
  initial,
  onClose,
  onCreated,
}: {
  initial: FormState;
  onClose: () => void;
  onCreated: (notice: CreatedNotice) => void;
}) {
  const formId = useId();
  const [form, setForm] = useState<FormState>(initial);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof FormState, string>>>({});

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const update = (key: keyof FormState, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: undefined }));
  };

  const loadSample = () => {
    setForm({
      company: SAMPLE_APPLICATION_JD.company,
      roleTitle: SAMPLE_APPLICATION_JD.roleTitle,
      jobUrl: SAMPLE_APPLICATION_JD.jobUrl,
      jdText: SAMPLE_APPLICATION_JD.jdText,
    });
    setFieldErrors({});
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const localErrors: Partial<Record<keyof FormState, string>> = {};
    if (form.company.trim() === "") localErrors.company = "Company is required";
    if (form.roleTitle.trim() === "") localErrors.roleTitle = "Role title is required";
    if (form.jdText.trim() === "") localErrors.jdText = "Paste the job description";
    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const data = await apiJson("/api/applications", ApplicationResponseSchema, {
        method: "POST",
        body: {
          company: form.company,
          roleTitle: form.roleTitle,
          jobUrl: form.jobUrl.trim() === "" ? null : form.jobUrl,
          jdText: form.jdText,
        },
      });
      onCreated({
        id: data.application.id,
        label: `${data.application.company} · ${data.application.roleTitle}`,
        analysisError: data.analysisError,
        truncatedJd: data.truncatedJd ?? false,
      });
    } catch (caught) {
      setError(errorMessage(caught));
      setFieldErrors(fieldErrorsFrom(errorDetails(caught)));
    } finally {
      setSubmitting(false);
    }
  };

  const fieldClass = (key: keyof FormState) =>
    cx(inputStyles, fieldErrors[key] && "border-rose-400 dark:border-rose-700");

  const fieldError = (key: keyof FormState) =>
    fieldErrors[key] ? (
      <p id={`${formId}-${key}-error`} className="mt-1 text-xs text-rose-600 dark:text-rose-400">
        {fieldErrors[key]}
      </p>
    ) : null;

  return (
    <section className={cx(cardStyles, "p-4 sm:p-5")} aria-labelledby={`${formId}-title`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2
            id={`${formId}-title`}
            className="text-base font-semibold text-zinc-900 dark:text-zinc-50"
          >
            New application
          </h2>
          <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            Paste a job description. It is analyzed against your master profile on creation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonStyles.secondary} onClick={loadSample}>
            <FlaskConical className="h-4 w-4" aria-hidden="true" />
            Load Sample JD
          </button>
          <button
            type="button"
            className={buttonStyles.ghost}
            onClick={onClose}
            aria-label="Close new application form"
            disabled={submitting}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
        <div>
          <label htmlFor={`${formId}-company`} className={labelStyles}>
            Company <span className="text-rose-500">*</span>
          </label>
          <input
            id={`${formId}-company`}
            className={fieldClass("company")}
            value={form.company}
            onChange={(event) => update("company", event.target.value)}
            placeholder="e.g. Northwind Labs"
            aria-invalid={Boolean(fieldErrors.company)}
            autoFocus
          />
          {fieldError("company")}
        </div>
        <div>
          <label htmlFor={`${formId}-role`} className={labelStyles}>
            Role title <span className="text-rose-500">*</span>
          </label>
          <input
            id={`${formId}-role`}
            className={fieldClass("roleTitle")}
            value={form.roleTitle}
            onChange={(event) => update("roleTitle", event.target.value)}
            placeholder="e.g. Graduate Software Engineer"
            aria-invalid={Boolean(fieldErrors.roleTitle)}
          />
          {fieldError("roleTitle")}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${formId}-url`} className={labelStyles}>
            Job URL <span className="font-normal text-zinc-400">(optional)</span>
          </label>
          <input
            id={`${formId}-url`}
            type="url"
            inputMode="url"
            className={fieldClass("jobUrl")}
            value={form.jobUrl}
            onChange={(event) => update("jobUrl", event.target.value)}
            placeholder="https://careers.example.com/jobs/123"
            aria-invalid={Boolean(fieldErrors.jobUrl)}
          />
          {fieldError("jobUrl")}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${formId}-jd`} className={labelStyles}>
            Job description <span className="text-rose-500">*</span>
          </label>
          <textarea
            id={`${formId}-jd`}
            className={cx(fieldClass("jdText"), "min-h-48 font-mono text-xs leading-relaxed")}
            value={form.jdText}
            onChange={(event) => update("jdText", event.target.value)}
            placeholder="Paste the full job description text here…"
            aria-invalid={Boolean(fieldErrors.jdText)}
          />
          <div className="mt-1 flex justify-between gap-2">
            {fieldError("jdText") ?? <span />}
            <span className="font-mono text-xs text-zinc-400">
              {form.jdText.length.toLocaleString()} chars
            </span>
          </div>
        </div>

        {error ? (
          <div className="sm:col-span-2">
            <Banner tone="error" title="Could not create the application">
              {error}
            </Banner>
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className={buttonStyles.secondary}
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button type="submit" className={buttonStyles.primary} disabled={submitting}>
            {submitting ? <Spinner /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {submitting ? "Analyzing…" : "Create & Analyze JD"}
          </button>
        </div>
      </form>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Application row                              */
/* -------------------------------------------------------------------------- */

function ApplicationRow({
  app,
  highlighted,
  pending,
  onStatusChange,
}: {
  app: ApplicationSummary;
  highlighted: boolean;
  pending: boolean;
  onStatusChange: (status: ApplicationStatus) => void;
}) {
  const href = `/applications/${encodeURIComponent(app.id)}`;
  return (
    <li
      className={cx(
        cardStyles,
        "flex flex-col gap-3 p-4 transition-shadow sm:flex-row sm:items-center sm:justify-between",
        highlighted && "ring-2 ring-indigo-500/60",
      )}
    >
      <div className="min-w-0 flex-1">
        <Link
          href={href}
          className="group block min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <p className="truncate text-sm font-semibold text-zinc-900 group-hover:text-indigo-600 dark:text-zinc-50 dark:group-hover:text-indigo-400">
            {app.company}
          </p>
          <p className="truncate text-sm text-zinc-600 dark:text-zinc-400">{app.roleTitle}</p>
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={app.status} />
          <CoverageBadge score={app.coverageScore} />
          {app.workRightsWarning ? <WorkRightsPill warning={app.workRightsWarning} /> : null}
          <Pill tone={app.versionCount > 0 ? "indigo" : "neutral"} mono={app.versionCount > 0}>
            {app.versionCount > 0 ? `v${app.versionCount}` : "No versions"}
          </Pill>
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            Updated {formatDate(app.updatedAt)}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <label className="sr-only" htmlFor={`status-${app.id}`}>
          Status for {app.company}
        </label>
        <div className="relative min-w-0 flex-1 sm:flex-none">
          <select
            id={`status-${app.id}`}
            className={cx(inputStyles, "py-1.5 pr-8 sm:w-36")}
            value={app.status}
            disabled={pending}
            onChange={(event) => onStatusChange(event.target.value as ApplicationStatus)}
          >
            {APPLICATION_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
        <Link href={href} className={cx(buttonStyles.secondary, "shrink-0 py-1.5")}>
          Open Workbench
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Tracker                                  */
/* -------------------------------------------------------------------------- */

export function TrackerClient() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [filter, setFilter] = useState<Filter>("All");
  const [formInitial, setFormInitial] = useState<FormState | null>(null);
  const [notice, setNotice] = useState<CreatedNotice | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await apiJson("/api/applications", ApplicationListResponseSchema, {
          signal: controller.signal,
        });
        setState({ status: "ready", applications: data.applications });
      } catch (caught) {
        if (isAbortError(caught)) return;
        setState({ status: "error", message: errorMessage(caught) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey]);

  const retry = () => {
    setState({ status: "loading" });
    setReloadKey((key) => key + 1);
  };

  const closeForm = useCallback(() => setFormInitial(null), []);

  const onCreated = (created: CreatedNotice) => {
    setFormInitial(null);
    setNotice(created);
    setFilter("All");
    setReloadKey((key) => key + 1);
  };

  const changeStatus = async (app: ApplicationSummary, status: ApplicationStatus) => {
    if (state.status !== "ready" || app.status === status) return;
    const previous = app.status;
    const patchLocal = (next: ApplicationStatus) =>
      setState((current) =>
        current.status === "ready"
          ? {
              ...current,
              applications: current.applications.map((item) =>
                item.id === app.id ? { ...item, status: next } : item,
              ),
            }
          : current,
      );

    patchLocal(status);
    setRowError(null);
    setPendingIds((current) => new Set(current).add(app.id));
    try {
      await apiJson(`/api/applications/${encodeURIComponent(app.id)}`, ApplicationResponseSchema, {
        method: "PATCH",
        body: { status },
      });
    } catch (caught) {
      patchLocal(previous);
      setRowError(`Could not update ${app.company} to ${status}: ${errorMessage(caught)}`);
    } finally {
      setPendingIds((current) => {
        const next = new Set(current);
        next.delete(app.id);
        return next;
      });
    }
  };

  const openForm = (initial: FormState = EMPTY_FORM) => {
    setNotice(null);
    setFormInitial(initial);
  };

  const openSample = () =>
    openForm({
      company: SAMPLE_APPLICATION_JD.company,
      roleTitle: SAMPLE_APPLICATION_JD.roleTitle,
      jobUrl: SAMPLE_APPLICATION_JD.jobUrl,
      jdText: SAMPLE_APPLICATION_JD.jdText,
    });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Application Tracker
          </h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Analyze job descriptions, tailor grounded resumes and track every application.
          </p>
        </div>
        {formInitial === null ? (
          <button type="button" className={buttonStyles.primary} onClick={() => openForm()}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Application
          </button>
        ) : null}
      </div>

      {notice ? (
        <Banner
          tone={notice.analysisError ? "warning" : "success"}
          title={
            notice.analysisError
              ? `Saved ${notice.label}, but JD analysis failed`
              : `Created and analyzed ${notice.label}`
          }
          onDismiss={() => setNotice(null)}
          actions={
            <Link
              href={`/applications/${encodeURIComponent(notice.id)}`}
              className={buttonStyles.small}
            >
              Open Workbench
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          }
        >
          {notice.analysisError ? (
            <>
              Your pasted job description is stored. {notice.analysisError} You can re-run analysis
              from the workbench.
            </>
          ) : notice.truncatedJd ? (
            "The job description was longer than 15,000 characters; only the first 15,000 were analyzed."
          ) : (
            "Gap analysis is ready in the workbench."
          )}
        </Banner>
      ) : null}

      {formInitial !== null ? (
        <NewApplicationPanel initial={formInitial} onClose={closeForm} onCreated={onCreated} />
      ) : null}

      {state.status === "loading" ? <PageSkeleton label="Loading applications" /> : null}

      {state.status === "error" ? (
        <Banner tone="error" title="Could not load applications" onRetry={retry}>
          {state.message}
        </Banner>
      ) : null}

      {state.status === "ready" ? (
        <TrackerBody
          applications={state.applications}
          filter={filter}
          onFilter={setFilter}
          highlightedId={notice?.id ?? null}
          pendingIds={pendingIds}
          rowError={rowError}
          onDismissRowError={() => setRowError(null)}
          onStatusChange={changeStatus}
          onNew={() => openForm()}
          onSample={openSample}
          formOpen={formInitial !== null}
        />
      ) : null}
    </div>
  );
}

function TrackerBody({
  applications,
  filter,
  onFilter,
  highlightedId,
  pendingIds,
  rowError,
  onDismissRowError,
  onStatusChange,
  onNew,
  onSample,
  formOpen,
}: {
  applications: ApplicationSummary[];
  filter: Filter;
  onFilter: (filter: Filter) => void;
  highlightedId: string | null;
  pendingIds: ReadonlySet<string>;
  rowError: string | null;
  onDismissRowError: () => void;
  onStatusChange: (app: ApplicationSummary, status: ApplicationStatus) => void;
  onNew: () => void;
  onSample: () => void;
  formOpen: boolean;
}) {
  const counts = new Map<Filter, number>([["All", applications.length]]);
  for (const status of APPLICATION_STATUSES) {
    counts.set(status, applications.filter((app) => app.status === status).length);
  }
  const visible =
    filter === "All" ? applications : applications.filter((app) => app.status === filter);

  return (
    <>
      <KpiGrid applications={applications} />

      {applications.length === 0 ? (
        formOpen ? null : (
          <EmptyState
            icon={<Briefcase className="h-6 w-6" aria-hidden="true" />}
            title="No applications yet"
            description="Create your first application by pasting a job description, or try the synthetic sample posting to see gap analysis, grounded tailoring and PDF export end to end."
            actions={
              <>
                <button type="button" className={buttonStyles.primary} onClick={onNew}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New Application
                </button>
                <button type="button" className={buttonStyles.secondary} onClick={onSample}>
                  <FlaskConical className="h-4 w-4" aria-hidden="true" />
                  Try the Sample JD
                </button>
              </>
            }
          />
        )
      ) : (
        <section className="flex flex-col gap-3" aria-label="Applications">
          <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
            {(["All", ...APPLICATION_STATUSES] as Filter[]).map((option) => {
              const active = option === filter;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFilter(option)}
                  className={cx(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500"
                      : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800",
                  )}
                >
                  {option}
                  <span
                    className={cx(
                      "rounded-full px-1.5 font-mono text-[10px]",
                      active
                        ? "bg-white/20"
                        : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
                    )}
                  >
                    {counts.get(option) ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {rowError ? (
            <Banner tone="error" title="Status update failed" onDismiss={onDismissRowError}>
              {rowError}
            </Banner>
          ) : null}

          {visible.length === 0 ? (
            <p
              className={cx(
                cardStyles,
                "border-dashed px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400",
              )}
            >
              No applications with status “{filter}”.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {visible.map((app) => (
                <ApplicationRow
                  key={app.id}
                  app={app}
                  highlighted={app.id === highlightedId}
                  pending={pendingIds.has(app.id)}
                  onStatusChange={(status) => onStatusChange(app, status)}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
