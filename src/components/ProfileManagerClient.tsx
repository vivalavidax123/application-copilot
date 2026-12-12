"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { Braces, FileJson, LayoutList, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import {
  MasterProfileSchema,
  type BulletItem,
  type EducationEntry,
  type ExperienceEntry,
  type MasterProfile,
  type ProjectEntry,
} from "@/domain/schemas";
import {
  ProfileResponseSchema,
  apiJson,
  errorDetails,
  errorMessage,
  isAbortError,
  type ValidationDetail,
} from "@/lib/client/api";
import { ConfirmDialog } from "./ConfirmDialog";
import { Pill } from "./StatusBadge";
import {
  Banner,
  PageSkeleton,
  Spinner,
  buttonStyles,
  cardStyles,
  cx,
  inputStyles,
  labelStyles,
} from "./ui";

/* -------------------------------------------------------------------------- */
/*                                 Form model                                 */
/* -------------------------------------------------------------------------- */

interface AliasRow {
  canonical: string;
  aliases: string[];
}

type ProfileForm = Omit<MasterProfile, "skillAliases"> & { skillAliases: AliasRow[] };

function toForm(profile: MasterProfile): ProfileForm {
  const clone = structuredClone(profile);
  return {
    ...clone,
    skillAliases: Object.entries(clone.skillAliases).map(([canonical, aliases]) => ({
      canonical,
      aliases,
    })),
  };
}

function optional(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

function withoutUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

/** Converts the editable form back into the profile shape sent to the API. */
function fromForm(form: ProfileForm): unknown {
  const skillAliases: Record<string, string[]> = {};
  for (const row of form.skillAliases) {
    const key = row.canonical.trim();
    if (key !== "") skillAliases[key] = row.aliases;
  }
  return {
    id: form.id,
    fullName: form.fullName,
    headline: form.headline,
    email: form.email,
    phone: form.phone,
    location: form.location,
    workRights: form.workRights,
    links: form.links,
    summary: form.summary,
    education: form.education.map((entry) =>
      withoutUndefined({ ...entry, gpa: optional(entry.gpa) }),
    ),
    skills: form.skills,
    skillAliases,
    experience: form.experience,
    projects: form.projects.map((entry) =>
      withoutUndefined({
        ...entry,
        subtitle: optional(entry.subtitle),
        url: optional(entry.url),
        startDate: optional(entry.startDate),
        endDate: optional(entry.endDate),
      }),
    ),
  };
}

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
      );
    }
    return item;
  });
}

function uniqueId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let index = 1;
  while (used.has(`${prefix}${index}`)) index += 1;
  return `${prefix}${index}`;
}

function allBulletIds(form: ProfileForm): string[] {
  return [...form.experience, ...form.projects].flatMap((entry) =>
    entry.bullets.map((bullet) => bullet.id),
  );
}

function replaceAt<T>(items: readonly T[], index: number, next: T): T[] {
  return items.map((item, i) => (i === index ? next : item));
}

function removeAt<T>(items: readonly T[], index: number): T[] {
  return items.filter((_, i) => i !== index);
}

/* -------------------------------------------------------------------------- */
/*                                   Inputs                                   */
/* -------------------------------------------------------------------------- */

function TextField({
  label,
  value,
  onChange,
  placeholder,
  mono,
  type = "text",
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  type?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className={labelStyles}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        className={cx(inputStyles, mono && "font-mono text-xs")}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className={labelStyles}>
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        className={cx(inputStyles, "leading-relaxed")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function splitList(text: string, separator: "comma" | "line"): string[] {
  return text
    .split(separator === "comma" ? "," : /\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/**
 * Edits a string array as comma- or newline-separated text. The text is kept
 * locally while typing and committed on blur, so separators can be typed freely.
 */
function ListField(props: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  separator?: "comma" | "line";
  placeholder?: string;
  className?: string;
}) {
  return <ListFieldInner key={props.value.join("\u0001")} {...props} />;
}

function ListFieldInner({
  label,
  value,
  onChange,
  separator = "comma",
  placeholder,
  className,
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  separator?: "comma" | "line";
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  const joined = value.join(separator === "comma" ? ", " : "\n");
  const [text, setText] = useState(joined);
  const commit = () => {
    const next = splitList(text, separator);
    if (next.join("\u0001") !== value.join("\u0001")) onChange(next);
    else setText(joined);
  };
  const common = {
    id,
    className: cx(inputStyles, separator === "line" && "leading-relaxed"),
    value: text,
    placeholder,
    onBlur: commit,
  };
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className={labelStyles}>
        {label}{" "}
        <span className="font-normal text-zinc-400">
          ({separator === "comma" ? "comma-separated" : "one per line"})
        </span>
      </label>
      {separator === "line" ? (
        <textarea
          {...common}
          rows={Math.max(2, value.length)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setText(joined);
          }}
        />
      ) : (
        <input
          {...common}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape") {
              setText(joined);
            }
          }}
        />
      )}
    </div>
  );
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={cx(cardStyles, "flex flex-col gap-4 p-4 sm:p-5")}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={cx(buttonStyles.small, "self-start")} onClick={onClick}>
      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cx(buttonStyles.dangerGhost, "px-2 py-1 text-xs")}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">Remove</span>
    </button>
  );
}

function SubCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-3 sm:p-4 dark:border-zinc-800">
      {children}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Bullets                                  */
/* -------------------------------------------------------------------------- */

function BulletsEditor({
  bullets,
  onChange,
  newId,
}: {
  bullets: BulletItem[];
  onChange: (bullets: BulletItem[]) => void;
  newId: () => string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className={labelStyles}>Bullets</p>
      {bullets.map((bullet, index) => (
        <div
          key={index}
          className="flex flex-col gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-950/60"
        >
          <div className="flex items-end gap-2">
            <TextField
              label="Bullet id"
              value={bullet.id}
              mono
              className="w-40 max-w-full"
              onChange={(id) => onChange(replaceAt(bullets, index, { ...bullet, id }))}
            />
            <div className="flex-1" />
            <RemoveButton
              label={`Remove bullet ${bullet.id}`}
              onClick={() => onChange(removeAt(bullets, index))}
            />
          </div>
          <TextAreaField
            label="Text"
            rows={2}
            value={bullet.text}
            onChange={(text) =>
              onChange(
                replaceAt(bullets, index, { ...bullet, text: text.replace(/[\r\n]+/g, " ") }),
              )
            }
          />
          <ListField
            label="Tags"
            value={bullet.tags}
            onChange={(tags) => onChange(replaceAt(bullets, index, { ...bullet, tags }))}
          />
        </div>
      ))}
      <AddButton
        label="Add bullet"
        onClick={() => onChange([...bullets, { id: newId(), text: "", tags: [] }])}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Structured editor                             */
/* -------------------------------------------------------------------------- */

function StructuredEditor({
  form,
  setForm,
}: {
  form: ProfileForm;
  setForm: (update: (current: ProfileForm) => ProfileForm) => void;
}) {
  const set = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const newBulletId = (entryId: string) => () => uniqueId(`${entryId}-b`, allBulletIds(form));

  const updateExperience = (index: number, entry: ExperienceEntry) =>
    set("experience", replaceAt(form.experience, index, entry));
  const updateProject = (index: number, entry: ProjectEntry) =>
    set("projects", replaceAt(form.projects, index, entry));
  const updateEducation = (index: number, entry: EducationEntry) =>
    set("education", replaceAt(form.education, index, entry));

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Identity & work rights"
        description="Locked into every tailored resume exactly as written here."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Full name" value={form.fullName} onChange={(v) => set("fullName", v)} />
          <TextField label="Headline" value={form.headline} onChange={(v) => set("headline", v)} />
          <TextField
            label="Email"
            type="email"
            value={form.email}
            onChange={(v) => set("email", v)}
          />
          <TextField label="Phone" value={form.phone} onChange={(v) => set("phone", v)} />
          <TextField label="Location" value={form.location} onChange={(v) => set("location", v)} />
          <TextField
            label="Work rights"
            value={form.workRights}
            onChange={(v) => set("workRights", v)}
          />
        </div>
      </Section>

      <Section title="Summary">
        <TextAreaField
          label="Professional summary"
          rows={4}
          value={form.summary}
          onChange={(v) => set("summary", v)}
        />
      </Section>

      <Section title="Links">
        {form.links.map((link, index) => (
          <div key={index} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <TextField
              label="Label"
              value={link.label}
              className="sm:w-48"
              onChange={(label) => set("links", replaceAt(form.links, index, { ...link, label }))}
            />
            <TextField
              label="URL"
              type="url"
              value={link.url}
              className="flex-1"
              onChange={(url) => set("links", replaceAt(form.links, index, { ...link, url }))}
            />
            <RemoveButton
              label={`Remove link ${link.label}`}
              onClick={() => set("links", removeAt(form.links, index))}
            />
          </div>
        ))}
        <AddButton
          label="Add link"
          onClick={() => set("links", [...form.links, { label: "", url: "https://" }])}
        />
      </Section>

      <Section title="Education">
        {form.education.map((entry, index) => (
          <SubCard key={index}>
            <div className="flex items-center justify-between gap-2">
              <code className="font-mono text-xs text-zinc-500">{entry.id}</code>
              <RemoveButton
                label={`Remove education ${entry.institution}`}
                onClick={() => set("education", removeAt(form.education, index))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="Institution"
                value={entry.institution}
                onChange={(v) => updateEducation(index, { ...entry, institution: v })}
              />
              <TextField
                label="Degree"
                value={entry.degree}
                onChange={(v) => updateEducation(index, { ...entry, degree: v })}
              />
              <TextField
                label="Field"
                value={entry.field}
                onChange={(v) => updateEducation(index, { ...entry, field: v })}
              />
              <TextField
                label="Location"
                value={entry.location}
                onChange={(v) => updateEducation(index, { ...entry, location: v })}
              />
              <TextField
                label="Start date"
                value={entry.startDate}
                onChange={(v) => updateEducation(index, { ...entry, startDate: v })}
              />
              <TextField
                label="End date"
                value={entry.endDate}
                onChange={(v) => updateEducation(index, { ...entry, endDate: v })}
              />
              <TextField
                label="GPA (optional)"
                value={entry.gpa ?? ""}
                onChange={(v) => updateEducation(index, { ...entry, gpa: v })}
              />
            </div>
            <ListField
              label="Highlights"
              separator="line"
              value={entry.highlights}
              onChange={(highlights) => updateEducation(index, { ...entry, highlights })}
            />
          </SubCard>
        ))}
        <AddButton
          label="Add education"
          onClick={() =>
            set("education", [
              ...form.education,
              {
                id: uniqueId(
                  "edu-",
                  form.education.map((entry) => entry.id),
                ),
                institution: "",
                degree: "",
                field: "",
                location: "",
                startDate: "",
                endDate: "",
                highlights: [],
              },
            ])
          }
        />
      </Section>

      <Section
        title="Skills"
        description="Only skills listed here (or their aliases) may appear in tailored resumes."
      >
        {form.skills.map((group, index) => (
          <div key={index} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <TextField
              label="Category"
              value={group.category}
              className="sm:w-48"
              onChange={(category) =>
                set("skills", replaceAt(form.skills, index, { ...group, category }))
              }
            />
            <ListField
              label="Items"
              value={group.items}
              className="flex-1"
              onChange={(items) =>
                set("skills", replaceAt(form.skills, index, { ...group, items }))
              }
            />
            <RemoveButton
              label={`Remove skill group ${group.category}`}
              onClick={() => set("skills", removeAt(form.skills, index))}
            />
          </div>
        ))}
        <AddButton
          label="Add skill group"
          onClick={() => set("skills", [...form.skills, { category: "", items: [] }])}
        />
      </Section>

      <Section
        title="Skill aliases"
        description="Alternative spellings that should count as the canonical skill (e.g. Postgres → PostgreSQL)."
      >
        {form.skillAliases.map((row, index) => (
          <div key={index} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <TextField
              label="Canonical skill"
              value={row.canonical}
              className="sm:w-48"
              onChange={(canonical) =>
                set("skillAliases", replaceAt(form.skillAliases, index, { ...row, canonical }))
              }
            />
            <ListField
              label="Aliases"
              value={row.aliases}
              className="flex-1"
              onChange={(aliases) =>
                set("skillAliases", replaceAt(form.skillAliases, index, { ...row, aliases }))
              }
            />
            <RemoveButton
              label={`Remove aliases for ${row.canonical}`}
              onClick={() => set("skillAliases", removeAt(form.skillAliases, index))}
            />
          </div>
        ))}
        <AddButton
          label="Add alias pair"
          onClick={() =>
            set("skillAliases", [...form.skillAliases, { canonical: "", aliases: [] }])
          }
        />
      </Section>

      <Section title="Experience">
        {form.experience.map((entry, index) => (
          <SubCard key={index}>
            <div className="flex items-center justify-between gap-2">
              <code className="font-mono text-xs text-zinc-500">{entry.id}</code>
              <RemoveButton
                label={`Remove experience ${entry.company}`}
                onClick={() => set("experience", removeAt(form.experience, index))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="Company"
                value={entry.company}
                onChange={(v) => updateExperience(index, { ...entry, company: v })}
              />
              <TextField
                label="Role"
                value={entry.role}
                onChange={(v) => updateExperience(index, { ...entry, role: v })}
              />
              <TextField
                label="Location"
                value={entry.location}
                onChange={(v) => updateExperience(index, { ...entry, location: v })}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label="Start date"
                  value={entry.startDate}
                  onChange={(v) => updateExperience(index, { ...entry, startDate: v })}
                />
                <TextField
                  label="End date"
                  value={entry.endDate}
                  onChange={(v) => updateExperience(index, { ...entry, endDate: v })}
                />
              </div>
            </div>
            <BulletsEditor
              bullets={entry.bullets}
              newId={newBulletId(entry.id)}
              onChange={(bullets) => updateExperience(index, { ...entry, bullets })}
            />
          </SubCard>
        ))}
        <AddButton
          label="Add experience"
          onClick={() => {
            const id = uniqueId(
              "exp-",
              form.experience.map((entry) => entry.id),
            );
            set("experience", [
              ...form.experience,
              {
                id,
                company: "",
                role: "",
                location: "",
                startDate: "",
                endDate: "",
                bullets: [{ id: uniqueId(`${id}-b`, allBulletIds(form)), text: "", tags: [] }],
              },
            ]);
          }}
        />
      </Section>

      <Section title="Projects">
        {form.projects.map((entry, index) => (
          <SubCard key={index}>
            <div className="flex items-center justify-between gap-2">
              <code className="font-mono text-xs text-zinc-500">{entry.id}</code>
              <RemoveButton
                label={`Remove project ${entry.name}`}
                onClick={() => set("projects", removeAt(form.projects, index))}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="Name"
                value={entry.name}
                onChange={(v) => updateProject(index, { ...entry, name: v })}
              />
              <TextField
                label="Subtitle (optional)"
                value={entry.subtitle ?? ""}
                onChange={(v) => updateProject(index, { ...entry, subtitle: v })}
              />
              <TextField
                label="URL (optional)"
                type="url"
                value={entry.url ?? ""}
                onChange={(v) => updateProject(index, { ...entry, url: v })}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label="Start date"
                  value={entry.startDate ?? ""}
                  onChange={(v) => updateProject(index, { ...entry, startDate: v })}
                />
                <TextField
                  label="End date"
                  value={entry.endDate ?? ""}
                  onChange={(v) => updateProject(index, { ...entry, endDate: v })}
                />
              </div>
            </div>
            <ListField
              label="Tech stack"
              value={entry.techStack}
              onChange={(techStack) => updateProject(index, { ...entry, techStack })}
            />
            <BulletsEditor
              bullets={entry.bullets}
              newId={newBulletId(entry.id)}
              onChange={(bullets) => updateProject(index, { ...entry, bullets })}
            />
          </SubCard>
        ))}
        <AddButton
          label="Add project"
          onClick={() => {
            const id = uniqueId(
              "proj-",
              form.projects.map((entry) => entry.id),
            );
            set("projects", [
              ...form.projects,
              {
                id,
                name: "",
                techStack: [],
                bullets: [{ id: uniqueId(`${id}-b`, allBulletIds(form)), text: "", tags: [] }],
              },
            ]);
          }}
        />
      </Section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Manager                                  */
/* -------------------------------------------------------------------------- */

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; saved: MasterProfile };

type Mode = "structured" | "json";

type Feedback =
  | { tone: "success"; title: string }
  | { tone: "error"; title: string; message: string; details: ValidationDetail[] }
  | null;

export function ProfileManagerClient() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [form, setFormState] = useState<ProfileForm | null>(null);
  const [mode, setMode] = useState<Mode>("structured");
  const [jsonText, setJsonText] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [saving, setSaving] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const applyProfile = useCallback((profile: MasterProfile) => {
    setState({ status: "ready", saved: profile });
    setFormState(toForm(profile));
    setJsonText(JSON.stringify(profile, null, 2));
  }, []);

  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await apiJson("/api/profile", ProfileResponseSchema, {
          signal: controller.signal,
        });
        setState({ status: "ready", saved: data.profile });
        setFormState(toForm(data.profile));
        setJsonText(JSON.stringify(data.profile, null, 2));
      } catch (caught) {
        if (isAbortError(caught)) return;
        setState({ status: "error", message: errorMessage(caught) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey]);

  const setForm = useCallback((update: (current: ProfileForm) => ProfileForm) => {
    setFormState((current) => (current ? update(current) : current));
  }, []);

  const closeReset = useCallback(() => {
    setResetOpen(false);
    setResetError(null);
  }, []);

  if (state.status === "loading" || (state.status === "ready" && !form)) {
    return <PageSkeleton label="Loading master profile" />;
  }
  if (state.status === "error") {
    return (
      <Banner
        tone="error"
        title="Could not load your master profile"
        onRetry={() => {
          setState({ status: "loading" });
          setReloadKey((key) => key + 1);
        }}
      >
        {state.message}
      </Banner>
    );
  }
  if (!form) return null;

  const savedJson = JSON.stringify(state.saved, null, 2);
  const dirty =
    mode === "structured"
      ? stableStringify(fromForm(form)) !== stableStringify(state.saved)
      : jsonText !== savedJson;

  const parseJsonText = (): { ok: true; value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(jsonText) as unknown };
    } catch (caught) {
      setFeedback({
        tone: "error",
        title: "Invalid JSON",
        message: errorMessage(caught),
        details: [],
      });
      return { ok: false };
    }
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    if (next === "json") {
      setJsonText(JSON.stringify(fromForm(form), null, 2));
      setFeedback(null);
      setMode("json");
      return;
    }
    const parsed = parseJsonText();
    if (!parsed.ok) return;
    const validated = MasterProfileSchema.safeParse(parsed.value);
    if (!validated.success) {
      setFeedback({
        tone: "error",
        title: "Fix validation errors before switching to the structured editor",
        message: "The JSON does not match the master profile schema.",
        details: validated.error.issues.map((issue) => ({
          path: issue.path.length > 0 ? issue.path.map(String).join(".") : "(root)",
          message: issue.message,
        })),
      });
      return;
    }
    setFormState(toForm(validated.data));
    setFeedback(null);
    setMode("structured");
  };

  const save = async () => {
    let body: unknown;
    if (mode === "json") {
      const parsed = parseJsonText();
      if (!parsed.ok) return;
      body = parsed.value;
    } else {
      body = fromForm(form);
    }
    setSaving(true);
    setFeedback(null);
    try {
      const data = await apiJson("/api/profile", ProfileResponseSchema, { method: "PUT", body });
      applyProfile(data.profile);
      setFeedback({ tone: "success", title: "Master profile saved" });
    } catch (caught) {
      setFeedback({
        tone: "error",
        title: "Profile not saved",
        message: errorMessage(caught),
        details: errorDetails(caught),
      });
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setFormState(toForm(state.saved));
    setJsonText(savedJson);
    setFeedback(null);
  };

  const confirmReset = async () => {
    setResetting(true);
    setResetError(null);
    try {
      const data = await apiJson("/api/profile/reset", ProfileResponseSchema, { method: "POST" });
      applyProfile(data.profile);
      setResetOpen(false);
      setFeedback({ tone: "success", title: "Master profile reset to the demo profile" });
    } catch (caught) {
      setResetError(errorMessage(caught));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              Master Profile
            </h1>
            {dirty ? (
              <Pill tone="warning">Unsaved changes</Pill>
            ) : (
              <Pill tone="success">Saved</Pill>
            )}
          </div>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            The single source of truth for every tailored resume. Nothing outside it can be
            exported.
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Editor mode"
          className="inline-flex w-fit rounded-md border border-zinc-200 bg-white p-0.5 dark:border-zinc-700 dark:bg-zinc-900"
        >
          {(
            [
              { id: "structured", label: "Structured Editor", icon: LayoutList },
              { id: "json", label: "Raw JSON Editor", icon: Braces },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              onClick={() => switchMode(id)}
              className={cx(
                "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors",
                mode === id
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback?.tone === "success" ? (
        <Banner tone="success" title={feedback.title} onDismiss={() => setFeedback(null)} />
      ) : null}
      {feedback?.tone === "error" ? (
        <Banner tone="error" title={feedback.title} onDismiss={() => setFeedback(null)}>
          <p>{feedback.message}</p>
          {feedback.details.length > 0 ? (
            <ul className="mt-2 flex max-h-60 flex-col gap-1 overflow-auto">
              {feedback.details.map((detail, index) => (
                <li key={`${detail.path}-${index}`} className="flex flex-wrap gap-x-2">
                  <code className="font-mono text-xs break-all">{detail.path}</code>
                  <span>{detail.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Banner>
      ) : null}

      {mode === "structured" ? (
        <StructuredEditor form={form} setForm={setForm} />
      ) : (
        <section className={cx(cardStyles, "flex flex-col gap-2 p-4")}>
          <label
            htmlFor="profile-json"
            className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900 dark:text-zinc-50"
          >
            <FileJson className="h-4 w-4" aria-hidden="true" />
            Profile JSON
          </label>
          <textarea
            id="profile-json"
            spellCheck={false}
            className={cx(inputStyles, "min-h-[60vh] font-mono text-xs leading-relaxed")}
            value={jsonText}
            onChange={(event) => setJsonText(event.target.value)}
          />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Validated against the master profile schema on save. Switching back to the structured
            editor requires valid JSON.
          </p>
        </section>
      )}

      <div className="sticky bottom-3 z-20">
        <div className="flex flex-col gap-2 rounded-xl border border-zinc-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900/95">
          <button
            type="button"
            className={cx(buttonStyles.dangerGhost, "justify-start")}
            onClick={() => setResetOpen(true)}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Reset to Demo Profile
          </button>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonStyles.secondary}
              onClick={discard}
              disabled={!dirty || saving}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Discard
            </button>
            <button
              type="button"
              className={buttonStyles.primary}
              onClick={() => void save()}
              disabled={saving}
            >
              {saving ? <Spinner /> : <Save className="h-4 w-4" aria-hidden="true" />}
              Save Profile
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={resetOpen}
        title="Reset to the demo profile?"
        description="This replaces your master profile with the synthetic demo profile. Existing resume versions are not changed."
        confirmLabel="Reset Profile"
        busy={resetting}
        error={resetError}
        onConfirm={() => void confirmReset()}
        onCancel={closeReset}
      />
    </div>
  );
}
