import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ApplicationStatus, GroundingReport } from "@/domain/schemas";
import { cx } from "./ui";

export const APPLICATION_STATUSES: readonly ApplicationStatus[] = [
  "Saved",
  "Applied",
  "OA",
  "Interview",
  "Offer",
  "Rejected",
];

const STATUS_STYLES: Record<ApplicationStatus, string> = {
  Saved:
    "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700",
  Applied:
    "bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-900",
  OA: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-900",
  Interview:
    "bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:ring-violet-900",
  Offer:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900",
  Rejected:
    "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-900",
};

const TONES = {
  neutral:
    "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700",
  indigo:
    "bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-900",
  success:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900",
  warning:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900",
  danger:
    "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-900",
} as const;

export type PillTone = keyof typeof TONES;

export function Pill({
  tone = "neutral",
  children,
  title,
  className,
  mono,
}: {
  tone?: PillTone;
  children: ReactNode;
  title?: string;
  className?: string;
  mono?: boolean;
}) {
  return (
    <span
      title={title}
      className={cx(
        "inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        mono && "font-mono",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        STATUS_STYLES[status],
      )}
    >
      {status}
    </span>
  );
}

export function coverageTone(score: number): PillTone {
  if (score >= 75) return "success";
  if (score >= 50) return "warning";
  return "danger";
}

export function CoverageBadge({ score }: { score: number | null }) {
  if (score === null) return <Pill tone="neutral">Pending analysis</Pill>;
  return (
    <Pill tone={coverageTone(score)} mono>
      {Math.round(score)}% match
    </Pill>
  );
}

export function WorkRightsPill({ warning }: { warning: string }) {
  return (
    <Pill tone="warning" title={warning} className="max-w-[16rem]">
      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">Work rights warning</span>
    </Pill>
  );
}

export function GroundingBadge({ report }: { report: GroundingReport }) {
  if (report.passed) {
    return (
      <Pill tone="success">
        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
        Grounding passed
        {report.warningCount > 0 ? ` · ${report.warningCount} warn` : ""}
      </Pill>
    );
  }
  return (
    <Pill tone="danger">
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      {report.errorCount} grounding error{report.errorCount === 1 ? "" : "s"}
    </Pill>
  );
}

export function GroundingDot({ passed }: { passed: boolean }) {
  return (
    <span
      className={cx(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        passed ? "bg-emerald-500" : "bg-rose-500",
      )}
      aria-label={passed ? "Grounding passed" : "Grounding failed"}
      role="img"
    />
  );
}

export function MatchChip({ label, matched }: { label: string; matched: boolean }) {
  return (
    <Pill tone={matched ? "success" : "danger"}>
      {matched ? (
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span className="break-all">{label}</span>
    </Pill>
  );
}
