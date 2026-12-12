"use client";

import type { ResumeVersionRecord } from "@/domain/schemas";
import { formatDateTime } from "@/lib/client/api";
import { GroundingDot } from "../StatusBadge";
import { cx } from "../ui";

export function VersionPicker({
  versions,
  selectedId,
  onSelect,
}: {
  versions: ResumeVersionRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (versions.length === 0) return null;
  return (
    <div role="radiogroup" aria-label="Resume versions" className="flex flex-wrap gap-1.5">
      {versions.map((version) => {
        const active = version.id === selectedId;
        return (
          <button
            key={version.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(version.id)}
            title={`Created ${formatDateTime(version.createdAt)}`}
            className={cx(
              "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors",
              active
                ? "border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-500 dark:bg-indigo-950/60 dark:text-indigo-100"
                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800",
            )}
          >
            <GroundingDot passed={version.groundingReport.passed} />
            <span className="font-mono font-semibold">v{version.versionNumber}</span>
            <span className="hidden text-zinc-500 sm:inline dark:text-zinc-400">
              {formatDateTime(version.createdAt)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
