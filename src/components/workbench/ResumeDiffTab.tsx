"use client";

import { useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  FileText,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  AssembledBullet,
  AssembledResume,
  GroundingIssue,
  GroundingReport,
  ResumeVersionRecord,
} from "@/domain/schemas";
import { Pill } from "../StatusBadge";
import { EmptyState, Spinner, buttonStyles, cardStyles, cx, inputStyles } from "../ui";
import { VersionPicker } from "./VersionPicker";

/* -------------------------------------------------------------------------- */
/*                               Grounding report                             */
/* -------------------------------------------------------------------------- */

export function GroundingIssueList({ issues }: { issues: GroundingIssue[] }) {
  return (
    <ul className="flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
      {issues.map((issue, index) => (
        <li
          key={`${issue.code}-${issue.field}-${index}`}
          className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <Pill tone={issue.severity === "error" ? "danger" : "warning"}>
              {issue.severity === "error" ? "ERROR" : "WARNING"}
            </Pill>
            <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
              {issue.code}
            </code>
            <code className="font-mono text-[11px] break-all text-zinc-500 dark:text-zinc-400">
              {issue.field}
            </code>
            {issue.token ? (
              <span className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[11px] break-all text-zinc-800 dark:border-zinc-700 dark:text-zinc-200">
                {issue.token}
              </span>
            ) : null}
          </div>
          <p className="text-sm break-words text-zinc-700 dark:text-zinc-300">{issue.message}</p>
        </li>
      ))}
    </ul>
  );
}

export function GroundingReportCard({
  report,
  versionNumber,
}: {
  report: GroundingReport;
  versionNumber: number;
}) {
  return (
    <div
      className={cx(
        cardStyles,
        "overflow-hidden",
        report.passed
          ? "border-emerald-200 dark:border-emerald-900/60"
          : "border-rose-200 dark:border-rose-900/60",
      )}
    >
      <div
        className={cx(
          "flex flex-wrap items-center justify-between gap-2 px-4 py-3",
          report.passed ? "bg-emerald-50 dark:bg-emerald-950/40" : "bg-rose-50 dark:bg-rose-950/40",
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {report.passed ? (
            <ShieldCheck
              className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400"
              aria-hidden="true"
            />
          ) : (
            <ShieldAlert
              className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
          )}
          <h3
            className={cx(
              "text-sm font-semibold",
              report.passed
                ? "text-emerald-900 dark:text-emerald-100"
                : "text-rose-900 dark:text-rose-100",
            )}
          >
            {report.passed
              ? `Grounding Passed (${report.errorCount} errors)`
              : `Grounding Failed (${report.errorCount} error${report.errorCount === 1 ? "" : "s"})`}
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <Pill tone="neutral" mono>
            v{versionNumber}
          </Pill>
          <Pill tone={report.warningCount > 0 ? "warning" : "neutral"}>
            {report.warningCount} warning{report.warningCount === 1 ? "" : "s"}
          </Pill>
        </div>
      </div>
      <div className="px-4 py-3">
        {report.issues.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Every skill, metric and source id traces back to your master profile.
          </p>
        ) : (
          <GroundingIssueList issues={report.issues} />
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Editor                                   */
/* -------------------------------------------------------------------------- */

function LockedBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-zinc-500 uppercase dark:bg-zinc-800 dark:text-zinc-400"
      title="Locked to your master profile"
    >
      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
      Locked
    </span>
  );
}

function LockedField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
        <Lock className="h-3 w-3" aria-hidden="true" />
        {label}
      </dt>
      <dd className="truncate text-sm text-zinc-800 dark:text-zinc-200">{value}</dd>
    </div>
  );
}

function issuesByBullet(report: GroundingReport): Map<string, GroundingIssue[]> {
  const map = new Map<string, GroundingIssue[]>();
  for (const issue of report.issues) {
    if (!issue.sourceBulletId) continue;
    const list = map.get(issue.sourceBulletId) ?? [];
    list.push(issue);
    map.set(issue.sourceBulletId, list);
  }
  return map;
}

function BulletEditor({
  bullet,
  savedText,
  issues,
  onChange,
  onRemove,
}: {
  bullet: AssembledBullet;
  savedText: string;
  issues: GroundingIssue[];
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const unsaved = bullet.tailoredText !== savedText;
  const differsFromOriginal = bullet.tailoredText !== bullet.originalText;
  const empty = bullet.tailoredText.trim() === "";

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && unsaved) {
      event.preventDefault();
      onChange(savedText);
    }
  };

  return (
    <div
      className={cx(
        "rounded-lg border p-3",
        unsaved
          ? "border-indigo-300 bg-indigo-50/40 dark:border-indigo-800 dark:bg-indigo-950/20"
          : "border-zinc-200 dark:border-zinc-800",
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
            {bullet.sourceBulletId}
          </code>
          {differsFromOriginal ? <Pill tone="indigo">Reworded</Pill> : null}
          {unsaved ? <Pill tone="warning">Unsaved</Pill> : null}
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            className={buttonStyles.small}
            onClick={() => onChange(savedText)}
            disabled={!unsaved}
            title="Revert to the saved text (Esc)"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Revert
          </button>
          <button
            type="button"
            className={buttonStyles.small}
            onClick={() => onChange(bullet.originalText)}
            disabled={!differsFromOriginal}
            title="Use the master profile wording"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Original
          </button>
          <button
            type="button"
            className={cx(buttonStyles.small, "text-rose-600 dark:text-rose-400")}
            onClick={onRemove}
            title="Remove this bullet from the tailored resume"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Remove bullet</span>
          </button>
        </div>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="min-w-0">
          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Original (Master Profile)
          </p>
          <p className="rounded-md bg-zinc-50 p-2.5 text-sm leading-relaxed break-words text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400">
            {bullet.originalText}
          </p>
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            Tailored text
            <textarea
              className={cx(
                inputStyles,
                "mt-1 min-h-24 text-sm leading-relaxed",
                empty && "border-rose-400 dark:border-rose-700",
              )}
              value={bullet.tailoredText}
              onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
              onKeyDown={onKeyDown}
              aria-invalid={empty}
            />
          </label>
          {empty ? (
            <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
              Bullet text cannot be empty. Remove the bullet instead.
            </p>
          ) : null}
        </div>
      </div>
      {issues.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1">
          {issues.map((issue, index) => (
            <li
              key={`${issue.code}-${index}`}
              className={cx(
                "text-xs break-words",
                issue.severity === "error"
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-amber-700 dark:text-amber-400",
              )}
            >
              <span className="font-mono">{issue.code}</span> · {issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function BulletList({
  bullets,
  savedBullets,
  issues,
  onChange,
}: {
  bullets: AssembledBullet[];
  savedBullets: AssembledBullet[];
  issues: Map<string, GroundingIssue[]>;
  onChange: (bullets: AssembledBullet[]) => void;
}) {
  const savedById = new Map(savedBullets.map((bullet) => [bullet.sourceBulletId, bullet]));
  const presentIds = new Set(bullets.map((bullet) => bullet.sourceBulletId));
  const removed = savedBullets.filter((bullet) => !presentIds.has(bullet.sourceBulletId));

  return (
    <div className="flex flex-col gap-2">
      {bullets.length === 0 ? (
        <p className="rounded-md border border-dashed border-rose-300 p-3 text-xs text-rose-600 dark:border-rose-800 dark:text-rose-400">
          No bullets left: the grounding gate reports empty entries as errors.
        </p>
      ) : null}
      {bullets.map((bullet, index) => (
        <BulletEditor
          key={bullet.sourceBulletId}
          bullet={bullet}
          savedText={savedById.get(bullet.sourceBulletId)?.tailoredText ?? bullet.tailoredText}
          issues={issues.get(bullet.sourceBulletId) ?? []}
          onChange={(text) =>
            onChange(
              bullets.map((item, i) => (i === index ? { ...item, tailoredText: text } : item)),
            )
          }
          onRemove={() => onChange(bullets.filter((_, i) => i !== index))}
        />
      ))}
      {removed.length > 0 ? (
        <button
          type="button"
          className={cx(buttonStyles.small, "self-start")}
          onClick={() => {
            const order = new Map(savedBullets.map((bullet, i) => [bullet.sourceBulletId, i]));
            onChange(
              [...bullets, ...removed].sort(
                (a, b) => (order.get(a.sourceBulletId) ?? 0) - (order.get(b.sourceBulletId) ?? 0),
              ),
            );
          }}
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          Restore {removed.length} removed bullet{removed.length === 1 ? "" : "s"}
        </button>
      ) : null}
    </div>
  );
}

function SkillGroupEditor({
  category,
  items,
  savedItems,
  onChange,
}: {
  category: string;
  items: string[];
  savedItems: string[];
  onChange: (items: string[]) => void;
}) {
  const [input, setInput] = useState("");
  const saved = new Set(savedItems);

  const add = () => {
    const additions = input
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "" && !items.includes(item));
    if (additions.length > 0) onChange([...items, ...additions]);
    setInput("");
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{category}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.length === 0 ? (
          <span className="text-xs text-zinc-400">Empty groups are dropped on save.</span>
        ) : null}
        {items.map((item) => (
          <span
            key={item}
            className={cx(
              "inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2 text-xs ring-1 ring-inset",
              saved.has(item)
                ? "bg-zinc-50 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700"
                : "bg-indigo-50 text-indigo-700 ring-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800",
            )}
          >
            <span className="break-all">{item}</span>
            <button
              type="button"
              className="rounded-full p-0.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
              onClick={() => onChange(items.filter((value) => value !== item))}
              aria-label={`Remove ${item}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          className={cx(inputStyles, "py-1 text-xs")}
          value={input}
          placeholder="Add skill (Enter)"
          aria-label={`Add skill to ${category}`}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setInput("");
            }
          }}
        />
        <button
          type="button"
          className={buttonStyles.small}
          onClick={add}
          disabled={input.trim() === ""}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add
        </button>
      </div>
    </div>
  );
}

function prepareForSave(draft: AssembledResume): AssembledResume {
  return {
    ...draft,
    summary: draft.summary.trim(),
    skills: draft.skills
      .map((group) => ({
        ...group,
        items: group.items.map((item) => item.trim()).filter(Boolean),
      }))
      .filter((group) => group.items.length > 0),
    experience: draft.experience.map((entry) => ({
      ...entry,
      bullets: entry.bullets.map((bullet) => ({
        ...bullet,
        tailoredText: bullet.tailoredText.trim(),
      })),
    })),
    projects: draft.projects.map((entry) => ({
      ...entry,
      bullets: entry.bullets.map((bullet) => ({
        ...bullet,
        tailoredText: bullet.tailoredText.trim(),
      })),
    })),
  };
}

function hasEmptyText(draft: AssembledResume): boolean {
  if (draft.summary.trim() === "") return true;
  return [...draft.experience, ...draft.projects].some((entry) =>
    entry.bullets.some((bullet) => bullet.tailoredText.trim() === ""),
  );
}

function ResumeEditor({
  version,
  nextVersionNumber,
  saving,
  onSave,
}: {
  version: ResumeVersionRecord;
  nextVersionNumber: number;
  saving: boolean;
  onSave: (resume: AssembledResume) => void;
}) {
  const saved = version.tailoredResume;
  const [draft, setDraft] = useState<AssembledResume>(() => structuredClone(saved));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const invalid = hasEmptyText(draft);
  const bulletIssues = issuesByBullet(version.groundingReport);

  const primaryEducation = saved.education[0];

  return (
    <div className="flex flex-col gap-4">
      {/* Locked identity */}
      <section className={cx(cardStyles, "p-4")} aria-label="Locked identity and education">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            Identity & education
          </h3>
          <LockedBadge />
        </div>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <LockedField label="Full name" value={saved.fullName} />
          <LockedField label="Email" value={saved.email} />
          <LockedField label="Phone" value={saved.phone} />
          <LockedField label="Location" value={saved.location} />
          <LockedField label="Headline" value={saved.headline} />
          <LockedField
            label="Links"
            value={saved.links.map((link) => link.label).join(", ") || "—"}
          />
          <LockedField
            label="Education"
            value={
              primaryEducation ? `${primaryEducation.degree}, ${primaryEducation.institution}` : "—"
            }
          />
          <LockedField
            label="Graduation"
            value={primaryEducation ? primaryEducation.endDate : "—"}
          />
        </dl>
      </section>

      {/* Summary */}
      <section className={cx(cardStyles, "p-4")}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            Tailored summary
          </h3>
          <button
            type="button"
            className={buttonStyles.small}
            disabled={draft.summary === saved.summary}
            onClick={() => setDraft((current) => ({ ...current, summary: saved.summary }))}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
        <textarea
          className={cx(
            inputStyles,
            "min-h-28 leading-relaxed",
            draft.summary.trim() === "" && "border-rose-400 dark:border-rose-700",
          )}
          aria-label="Tailored summary"
          value={draft.summary}
          onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))}
          onKeyDown={(event) => {
            if (event.key === "Escape" && draft.summary !== saved.summary) {
              event.preventDefault();
              setDraft((current) => ({ ...current, summary: saved.summary }));
            }
          }}
        />
      </section>

      {/* Skills */}
      <section className={cx(cardStyles, "p-4")}>
        <h3 className="mb-1 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
          Selected skills
        </h3>
        <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">
          Highlighted chips are new in this draft. Skills that are not in your master profile fail
          the grounding gate.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          {draft.skills.map((group, groupIndex) => (
            <SkillGroupEditor
              key={`${group.category}-${groupIndex}`}
              category={group.category}
              items={group.items}
              savedItems={saved.skills[groupIndex]?.items ?? []}
              onChange={(items) =>
                setDraft((current) => ({
                  ...current,
                  skills: current.skills.map((item, i) =>
                    i === groupIndex ? { ...item, items } : item,
                  ),
                }))
              }
            />
          ))}
        </div>
      </section>

      {/* Experience */}
      {draft.experience.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">Experience</h3>
          {draft.experience.map((entry, entryIndex) => (
            <div key={entry.sourceEntryId} className={cx(cardStyles, "flex flex-col gap-3 p-4")}>
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words text-zinc-900 dark:text-zinc-50">
                    {entry.role} · {entry.company}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {entry.location} · {entry.startDate} – {entry.endDate}
                  </p>
                </div>
                <LockedBadge />
              </div>
              <BulletList
                bullets={entry.bullets}
                savedBullets={saved.experience[entryIndex]?.bullets ?? []}
                issues={bulletIssues}
                onChange={(bullets) =>
                  setDraft((current) => ({
                    ...current,
                    experience: current.experience.map((item, i) =>
                      i === entryIndex ? { ...item, bullets } : item,
                    ),
                  }))
                }
              />
            </div>
          ))}
        </section>
      ) : null}

      {/* Projects */}
      {draft.projects.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">Projects</h3>
          {draft.projects.map((entry, entryIndex) => (
            <div key={entry.sourceEntryId} className={cx(cardStyles, "flex flex-col gap-3 p-4")}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words text-zinc-900 dark:text-zinc-50">
                    {entry.name}
                    {entry.subtitle ? (
                      <span className="font-normal text-zinc-500 dark:text-zinc-400">
                        {" "}
                        · {entry.subtitle}
                      </span>
                    ) : null}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {entry.techStack.map((tech) => (
                      <Pill key={tech} tone="neutral">
                        {tech}
                      </Pill>
                    ))}
                  </div>
                </div>
                <LockedBadge />
              </div>
              <BulletList
                bullets={entry.bullets}
                savedBullets={saved.projects[entryIndex]?.bullets ?? []}
                issues={bulletIssues}
                onChange={(bullets) =>
                  setDraft((current) => ({
                    ...current,
                    projects: current.projects.map((item, i) =>
                      i === entryIndex ? { ...item, bullets } : item,
                    ),
                  }))
                }
              />
            </div>
          ))}
        </section>
      ) : null}

      {dirty ? (
        <div className="sticky bottom-3 z-20">
          <div className="flex flex-col gap-3 rounded-xl border border-indigo-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between dark:border-indigo-900 dark:bg-zinc-900/95">
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              <span className="font-medium">Unsaved edits.</span>{" "}
              {invalid
                ? "Fill or remove empty fields before saving."
                : `Saving creates v${nextVersionNumber} and re-runs the grounding gate.`}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonStyles.secondary}
                onClick={() => setDraft(structuredClone(saved))}
                disabled={saving}
              >
                Discard
              </button>
              <button
                type="button"
                className={buttonStyles.primary}
                onClick={() => onSave(prepareForSave(draft))}
                disabled={saving || invalid}
              >
                {saving ? <Spinner /> : <Save className="h-4 w-4" aria-hidden="true" />}
                Save New Verified Version
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                     Tab                                    */
/* -------------------------------------------------------------------------- */

export function ResumeDiffTab({
  versions,
  selectedVersion,
  tailoring,
  saving,
  onSelectVersion,
  onGenerate,
  onSaveVersion,
}: {
  versions: ResumeVersionRecord[];
  selectedVersion: ResumeVersionRecord | null;
  tailoring: boolean;
  saving: boolean;
  onSelectVersion: (id: string) => void;
  onGenerate: () => void;
  onSaveVersion: (resume: AssembledResume) => void;
}) {
  const generateButton = (
    <button
      type="button"
      className={buttonStyles.primary}
      onClick={onGenerate}
      disabled={tailoring || saving}
    >
      {tailoring ? <Spinner /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
      Generate Tailored Version
    </button>
  );

  if (!selectedVersion) {
    return (
      <EmptyState
        icon={<FileText className="h-6 w-6" aria-hidden="true" />}
        title="No tailored versions yet"
        description="Generate a tailored resume from your master profile. Every version is immutable and verified by the grounding gate."
        actions={generateButton}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <VersionPicker
          versions={versions}
          selectedId={selectedVersion.id}
          onSelect={onSelectVersion}
        />
        {generateButton}
      </div>
      <GroundingReportCard
        report={selectedVersion.groundingReport}
        versionNumber={selectedVersion.versionNumber}
      />
      <ResumeEditor
        key={selectedVersion.id}
        version={selectedVersion}
        nextVersionNumber={Math.max(0, ...versions.map((version) => version.versionNumber)) + 1}
        saving={saving}
        onSave={onSaveVersion}
      />
    </div>
  );
}
