"use client";

import {
  AlertTriangle,
  ChevronRight,
  GraduationCap,
  Lightbulb,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import type { ApplicationDetail, RoleFocus } from "@/domain/schemas";
import { MatchChip, Pill, coverageTone } from "../StatusBadge";
import { Banner, EmptyState, Spinner, buttonStyles, cardStyles, cx } from "../ui";

const ROLE_FOCUS_LABELS: Record<RoleFocus, string> = {
  fullstack: "Full-Stack",
  backend: "Backend",
  frontend: "Frontend",
  ai_ml: "AI/ML",
  general: "General",
};

const BAR_COLORS = {
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-rose-500",
  neutral: "bg-zinc-400",
  indigo: "bg-indigo-500",
} as const;

function SkillColumn({
  title,
  matched,
  missing,
}: {
  title: string;
  matched: string[];
  missing: string[];
}) {
  const total = matched.length + missing.length;
  return (
    <div className={cx(cardStyles, "flex min-w-0 flex-col gap-3 p-4")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">{title}</h3>
        <span className="font-mono text-xs text-zinc-500">
          {matched.length}/{total}
        </span>
      </div>
      {total === 0 ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">None detected in the JD.</p>
      ) : (
        <>
          <div>
            <p className="mb-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Matched ({matched.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {matched.length === 0 ? (
                <span className="text-xs text-zinc-400">—</span>
              ) : (
                matched.map((skill) => <MatchChip key={skill} label={skill} matched />)
              )}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
              Missing ({missing.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {missing.length === 0 ? (
                <span className="text-xs text-zinc-400">—</span>
              ) : (
                missing.map((skill) => <MatchChip key={skill} label={skill} matched={false} />)
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function GapAnalysisTab({
  app,
  analyzing,
  tailoring,
  onAnalyze,
  onGenerate,
}: {
  app: ApplicationDetail;
  analyzing: boolean;
  tailoring: boolean;
  onAnalyze: () => void;
  onGenerate: () => void;
}) {
  const { gapAnalysis: gap, extractedJd: jd } = app;

  const actions = (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={buttonStyles.secondary}
        onClick={onAnalyze}
        disabled={analyzing || tailoring}
      >
        {analyzing ? <Spinner /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
        {gap ? "Re-analyze JD" : "Analyze JD"}
      </button>
      <button
        type="button"
        className={buttonStyles.primary}
        onClick={onGenerate}
        disabled={analyzing || tailoring}
      >
        {tailoring ? <Spinner /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
        Generate Tailored Resume
      </button>
    </div>
  );

  const jdSnapshot = (
    <details className={cx(cardStyles, "group p-4")}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-zinc-700 select-none dark:text-zinc-300">
        <ChevronRight
          className="h-4 w-4 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        Original job description
        <span className="font-mono text-xs font-normal text-zinc-400">
          {app.jdText.length.toLocaleString()} chars
        </span>
      </summary>
      <pre className="mt-3 max-h-96 overflow-auto rounded-md bg-zinc-50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
        {app.jdText}
      </pre>
    </details>
  );

  if (!gap || !jd) {
    return (
      <div className="flex flex-col gap-4">
        <EmptyState
          icon={<Sparkles className="h-6 w-6" aria-hidden="true" />}
          title="Not analyzed yet"
          description="Run the JD analysis to extract required skills, work-rights requirements and a coverage score against your master profile."
          actions={actions}
        />
        {jdSnapshot}
      </div>
    );
  }

  const tone = coverageTone(gap.coverageScore);
  const graduationHint = jd.workRights.graduationYearHint;

  return (
    <div className="flex flex-col gap-4">
      {gap.workRightsWarning ? (
        <Banner tone="warning" title="Work rights warning">
          {gap.workRightsWarning}
        </Banner>
      ) : null}
      {graduationHint ? (
        <div className="flex gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-100">
          <GraduationCap
            className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400"
            aria-hidden="true"
          />
          <p className="min-w-0 break-words">
            <span className="font-medium">Graduation timing:</span> the posting mentions “
            {graduationHint}”. Confirm it lines up with your education end date.
          </p>
        </div>
      ) : null}

      <div className={cx(cardStyles, "flex flex-col gap-4 p-4 sm:p-5")}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              Coverage score
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-2">
              <span className="font-mono text-4xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                {Math.round(gap.coverageScore)}%
              </span>
              <Pill tone="indigo">{ROLE_FOCUS_LABELS[jd.roleFocus]}</Pill>
              <Pill tone={jd.workRights.status === "open" ? "success" : "neutral"}>
                Work rights: {jd.workRights.status.replace(/_/g, " ")}
              </Pill>
            </div>
          </div>
          {actions}
        </div>
        <div
          className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(gap.coverageScore)}
          aria-label="Coverage score"
        >
          <div
            className={cx("h-full rounded-full transition-all", BAR_COLORS[tone])}
            style={{ width: `${Math.min(100, Math.max(0, gap.coverageScore))}%` }}
          />
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Weighted 80% required skills and 20% nice-to-have skills, matched against your master
          profile skills and aliases.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <SkillColumn
          title="Required skills"
          matched={gap.matchedRequired}
          missing={gap.missingRequired}
        />
        <SkillColumn
          title="Nice-to-have skills"
          matched={gap.matchedNiceToHave}
          missing={gap.missingNiceToHave}
        />
      </div>

      <div className={cx(cardStyles, "p-4 sm:p-5")}>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
          <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden="true" />
          Truthful tailoring recommendations
        </h3>
        <ol className="mt-3 flex flex-col gap-2">
          {gap.tailoringRecommendations.map((recommendation, index) => (
            <li
              key={`${index}-${recommendation}`}
              className="flex gap-3 text-sm text-zinc-700 dark:text-zinc-300"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-100 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                {index + 1}
              </span>
              <span className="min-w-0 break-words">{recommendation}</span>
            </li>
          ))}
        </ol>
        {gap.missingRequired.length > 0 ? (
          <p className="mt-4 flex gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-hidden="true" />
            Missing skills are never added to tailored resumes: the grounding gate blocks export if
            they appear.
          </p>
        ) : null}
      </div>

      {jdSnapshot}
    </div>
  );
}
