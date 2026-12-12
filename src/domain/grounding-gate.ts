import {
  GroundingReportSchema,
  type AssembledBullet,
  type AssembledResume,
  type BulletItem,
  type GroundingIssue,
  type GroundingReport,
  type MasterProfile,
} from "./schemas";
import { buildSkillIndex, detectTechnologiesInText, type SkillIndex } from "./skill-aliases";

/* -------------------------------------------------------------------------- */
/*                                  Helpers                                   */
/* -------------------------------------------------------------------------- */

const MAX_TOKEN_LENGTH = 200;

/** Flattens to one clean line (control characters become spaces). */
function cleanLine(value: string, maxLength = 500): string {
  const flattened = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flattened.length > maxLength
    ? `${flattened.slice(0, maxLength - 1).trimEnd()}…`
    : flattened;
}

function cleanOptional(value: unknown, maxLength = MAX_TOKEN_LENGTH): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = cleanLine(value, maxLength);
  return cleaned === "" ? undefined : cleaned;
}

function tokenFor(value: unknown): string | undefined {
  if (typeof value === "string") return cleanOptional(value);
  if (value === undefined || value === null) return undefined;
  return cleanOptional(JSON.stringify(value));
}

/** Structural equality that treats missing and `undefined` properties as equal. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    const recordA = a as Record<string, unknown>;
    const recordB = b as Record<string, unknown>;
    const keys = new Set(
      [...Object.keys(recordA), ...Object.keys(recordB)].filter(
        (key) => recordA[key] !== undefined || recordB[key] !== undefined,
      ),
    );
    for (const key of keys) {
      if (!deepEqual(recordA[key], recordB[key])) return false;
    }
    return true;
  }
  return false;
}

class IssueCollector {
  readonly issues: GroundingIssue[] = [];
  private readonly keys = new Set<string>();

  add(issue: GroundingIssue): void {
    const normalized = normalizeIssue(issue);
    const key = JSON.stringify([
      normalized.severity,
      normalized.code,
      normalized.field,
      normalized.message,
      normalized.token ?? null,
      normalized.sourceBulletId ?? null,
    ]);
    if (this.keys.has(key)) return;
    this.keys.add(key);
    this.issues.push(normalized);
  }
}

function normalizeIssue(issue: GroundingIssue): GroundingIssue {
  const normalized: GroundingIssue = {
    severity: issue.severity,
    code: issue.code,
    field: cleanOptional(issue.field) ?? "unknown",
    message: cleanOptional(issue.message, 500) ?? "Grounding issue",
  };
  const token = cleanOptional(issue.token);
  if (token !== undefined) normalized.token = token;
  const sourceBulletId = cleanOptional(issue.sourceBulletId);
  if (sourceBulletId !== undefined) normalized.sourceBulletId = sourceBulletId;
  return normalized;
}

/* -------------------------------------------------------------------------- */
/*                              Numeric extraction                            */
/* -------------------------------------------------------------------------- */

export type NumericKind = "count" | "percent" | "multiplier" | "time_ms" | "identifier";

export interface NumericToken {
  raw: string;
  kind: NumericKind;
  /** Canonical value; identifiers use their lowercased text. */
  value: number | string;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

/**
 * Fixed identifiers that embed digits: N+1, p95, HTML5, CSS3, ES6+, HTTP/2,
 * S3, OAuth2, K8s, Web3, Q3. They are compared verbatim, never as numbers.
 */
const IDENTIFIER_PATTERN =
  /(?<![A-Za-z0-9_.])[A-Za-z][A-Za-z]*[+/.]?\d+[A-Za-z0-9+]*(?![A-Za-z0-9_])/g;

const NUMBER_PATTERN =
  /(?<![A-Za-z0-9_.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(%|percent\b|x\b|×|ms\b|msec\b|milliseconds?\b|s\b|secs?\b|seconds?\b|mins?\b|minutes?\b|h\b|hrs?\b|hours?\b|k\b|thousand\b|m\b|million\b|b\b|billion\b))?(?![A-Za-z0-9_]|[.,]\d)/gi;

const NUMBER_WORD_PATTERN = new RegExp(
  `(?<![A-Za-z0-9_])(${Object.keys(NUMBER_WORDS).join("|")})(?![A-Za-z0-9_])`,
  "gi",
);

function roundValue(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function classify(value: number, unit: string | undefined): { kind: NumericKind; value: number } {
  const u = unit?.toLowerCase();
  switch (u) {
    case "%":
    case "percent":
      return { kind: "percent", value };
    case "x":
    case "×":
      return { kind: "multiplier", value };
    case "ms":
    case "msec":
    case "millisecond":
    case "milliseconds":
      return { kind: "time_ms", value };
    case "s":
    case "sec":
    case "secs":
    case "second":
    case "seconds":
      return { kind: "time_ms", value: value * 1000 };
    case "min":
    case "mins":
    case "minute":
    case "minutes":
      return { kind: "time_ms", value: value * 60_000 };
    case "h":
    case "hr":
    case "hrs":
    case "hour":
    case "hours":
      return { kind: "time_ms", value: value * 3_600_000 };
    case "k":
    case "thousand":
      return { kind: "count", value: value * 1000 };
    case "m":
    case "million":
      return { kind: "count", value: value * 1_000_000 };
    case "b":
    case "billion":
      return { kind: "count", value: value * 1_000_000_000 };
    default:
      return { kind: "count", value };
  }
}

/** Extracts numeric/metric tokens with canonical values for comparison. */
export function extractNumericTokens(text: string): NumericToken[] {
  const tokens: NumericToken[] = [];

  // 1. Identifiers are captured first and blanked out so their digits are not reused.
  let remaining = text.replace(IDENTIFIER_PATTERN, (match) => {
    tokens.push({ raw: match, kind: "identifier", value: match.toLowerCase() });
    return " ".repeat(match.length);
  });

  // 2. Numbers with optional unit suffixes.
  remaining = remaining.replace(
    NUMBER_PATTERN,
    (match, integer: string, fraction?: string, unit?: string) => {
      const numeric = Number(`${integer.replace(/,/g, "")}${fraction ? `.${fraction}` : ""}`);
      if (Number.isFinite(numeric)) {
        const classified = classify(numeric, unit);
        tokens.push({
          raw: match.trim(),
          kind: classified.kind,
          value: roundValue(classified.value),
        });
      }
      return " ".repeat(match.length);
    },
  );

  // 3. Small number words ("two", "three", "one-command").
  for (const match of remaining.matchAll(NUMBER_WORD_PATTERN)) {
    const word = match[1]?.toLowerCase() ?? "";
    const value = NUMBER_WORDS[word];
    if (value !== undefined) tokens.push({ raw: match[0], kind: "count", value });
  }

  return tokens;
}

function numericKey(token: NumericToken): string {
  return `${token.kind}:${String(token.value)}`;
}

/* -------------------------------------------------------------------------- */
/*                                 The gate                                   */
/* -------------------------------------------------------------------------- */

interface ProfileBulletOwner {
  entryId: string;
  bullet: BulletItem;
}

function profileProseTechnologies(profile: MasterProfile, index: SkillIndex): Set<string> {
  const texts: string[] = [profile.summary, profile.headline];
  for (const entry of profile.education) texts.push(...entry.highlights);
  for (const entry of [...profile.experience, ...profile.projects]) {
    for (const bullet of entry.bullets) texts.push(bullet.text);
  }
  const keys = new Set<string>();
  for (const text of texts) {
    for (const tech of detectTechnologiesInText(text)) keys.add(index.canonicalKey(tech.canonical));
  }
  return keys;
}

/** Every numeric token stated anywhere in the profile's verifiable prose and education data. */
function profileNumericKeys(profile: MasterProfile): Set<string> {
  const texts: string[] = [profile.summary, profile.headline];
  for (const entry of profile.education) {
    texts.push(...entry.highlights, entry.startDate, entry.endDate);
    if (entry.gpa) texts.push(entry.gpa);
  }
  for (const entry of [...profile.experience, ...profile.projects]) {
    for (const bullet of entry.bullets) texts.push(bullet.text);
  }
  const keys = new Set<string>();
  for (const text of texts) {
    for (const token of extractNumericTokens(text)) keys.add(numericKey(token));
  }
  return keys;
}

/**
 * Deterministically verifies an assembled resume against the master profile:
 * locked fields, provenance, skill allowlist, numeric metrics and emptiness.
 */
export function runGroundingGate(
  profile: MasterProfile,
  resume: AssembledResume,
  priorIssues?: readonly GroundingIssue[],
): GroundingReport {
  const collector = new IssueCollector();
  for (const issue of priorIssues ?? []) collector.add(issue);

  const index = buildSkillIndex(profile);

  /* ---------------------------- Locked fields ---------------------------- */

  const lockedMismatch = (field: string, label: string, actual: unknown) => {
    const issue: GroundingIssue = {
      severity: "error",
      code: "LOCKED_FIELD_MISMATCH",
      field,
      message: `${label} does not match the master profile`,
    };
    const token = tokenFor(actual);
    if (token !== undefined) issue.token = token;
    collector.add(issue);
  };

  const topLevel = ["fullName", "headline", "email", "phone", "location"] as const;
  for (const key of topLevel) {
    if (resume[key] !== profile[key]) lockedMismatch(key, `Locked field "${key}"`, resume[key]);
  }
  if (!deepEqual(resume.links, profile.links)) {
    lockedMismatch("links", 'Locked field "links"', undefined);
  }
  if (!deepEqual(resume.education, profile.education)) {
    lockedMismatch("education", 'Locked field "education"', undefined);
  }

  /* ------------------------------ Provenance ----------------------------- */

  const bulletOwners = new Map<string, ProfileBulletOwner>();
  for (const entry of [...profile.experience, ...profile.projects]) {
    for (const bullet of entry.bullets) bulletOwners.set(bullet.id, { entryId: entry.id, bullet });
  }

  const invalidSource = (field: string, message: string, token: string, bulletId?: string) => {
    const issue: GroundingIssue = {
      severity: "error",
      code: "INVALID_SOURCE_ID",
      field,
      message,
      token,
    };
    if (bulletId !== undefined) issue.sourceBulletId = bulletId;
    collector.add(issue);
  };

  const seenBulletIds = new Set<string>();

  const checkBullets = (
    section: "experience" | "projects",
    entryIndex: number,
    entryId: string | null,
    bullets: readonly AssembledBullet[],
  ) => {
    bullets.forEach((bullet, bulletIndex) => {
      const base = `${section}[${entryIndex}].bullets[${bulletIndex}]`;
      const id = bullet.sourceBulletId;
      const owner = bulletOwners.get(id);

      if (seenBulletIds.has(id)) {
        invalidSource(`${base}.sourceBulletId`, `Duplicate source bullet id "${id}"`, id, id);
      }
      seenBulletIds.add(id);

      if (owner === undefined) {
        invalidSource(`${base}.sourceBulletId`, `Unknown source bullet id "${id}"`, id, id);
      } else if (entryId !== null && owner.entryId !== entryId) {
        invalidSource(
          `${base}.sourceBulletId`,
          `Bullet "${id}" belongs to entry "${owner.entryId}", not "${entryId}"`,
          id,
          id,
        );
      }
      if (owner !== undefined && bullet.originalText !== owner.bullet.text) {
        invalidSource(
          `${base}.originalText`,
          `originalText for bullet "${id}" does not match the master profile`,
          id,
          id,
        );
      }

      const verifiedOriginal = owner?.bullet.text ?? bullet.originalText;
      checkBulletSkills(`${base}.tailoredText`, bullet, verifiedOriginal);
      checkBulletNumbers(`${base}.tailoredText`, bullet, verifiedOriginal);
    });
  };

  /* ------------------------------- Skills -------------------------------- */

  const proseTechKeys = profileProseTechnologies(profile, index);
  const reportedSkills = new Set<string>();

  const unknownSkill = (
    field: string,
    canonical: string,
    token: string,
    message: string,
    bulletId?: string,
  ) => {
    const dedupeKey = `${field}\u0000${index.canonicalKey(canonical)}`;
    if (reportedSkills.has(dedupeKey)) return;
    reportedSkills.add(dedupeKey);
    const issue: GroundingIssue = {
      severity: "error",
      code: "UNKNOWN_SKILL",
      field,
      message,
      token,
    };
    if (bulletId !== undefined) issue.sourceBulletId = bulletId;
    collector.add(issue);
  };

  resume.skills.forEach((group, groupIndex) => {
    group.items.forEach((item, itemIndex) => {
      if (!index.hasSkill(item)) {
        unknownSkill(
          `skills[${groupIndex}].items[${itemIndex}]`,
          item,
          item,
          `Skill "${cleanLine(item, 100)}" is not present in the master profile`,
        );
      }
    });
  });

  for (const tech of detectTechnologiesInText(resume.summary)) {
    const key = index.canonicalKey(tech.canonical);
    if (!index.hasSkill(tech.canonical) && !proseTechKeys.has(key)) {
      unknownSkill(
        "summary",
        tech.canonical,
        tech.matchedText,
        `Summary mentions "${tech.matchedText}", which is not in the master profile`,
      );
    }
  }

  function checkBulletSkills(field: string, bullet: AssembledBullet, original: string) {
    const originalKeys = new Set(
      detectTechnologiesInText(original).map((tech) => index.canonicalKey(tech.canonical)),
    );
    for (const tech of detectTechnologiesInText(bullet.tailoredText)) {
      const key = index.canonicalKey(tech.canonical);
      if (!index.hasSkill(tech.canonical) && !originalKeys.has(key)) {
        unknownSkill(
          field,
          tech.canonical,
          tech.matchedText,
          `Bullet mentions "${tech.matchedText}", which is not in the master profile or the source bullet`,
          bullet.sourceBulletId,
        );
      }
    }
  }

  /* ------------------------------- Numbers ------------------------------- */

  const profileNumberKeys = profileNumericKeys(profile);
  const reportedSummaryNumbers = new Set<string>();
  for (const token of extractNumericTokens(resume.summary)) {
    if (profileNumberKeys.has(numericKey(token)) || reportedSummaryNumbers.has(token.raw)) continue;
    reportedSummaryNumbers.add(token.raw);
    collector.add({
      severity: "warning",
      code: "UNVERIFIED_NUMBER",
      field: "summary",
      message: `Summary metric "${token.raw}" cannot be traced to the master profile`,
      token: token.raw,
    });
  }

  function checkBulletNumbers(field: string, bullet: AssembledBullet, original: string) {
    const allowed = new Set(extractNumericTokens(original).map(numericKey));
    const reported = new Set<string>();
    for (const token of extractNumericTokens(bullet.tailoredText)) {
      if (allowed.has(numericKey(token)) || reported.has(token.raw)) continue;
      reported.add(token.raw);
      collector.add({
        severity: "warning",
        code: "UNVERIFIED_NUMBER",
        field,
        message: `Metric "${token.raw}" cannot be traced to the source bullet`,
        token: token.raw,
        sourceBulletId: bullet.sourceBulletId,
      });
    }
  }

  /* ------------------------------- Entries ------------------------------- */

  const experienceById = new Map(profile.experience.map((entry) => [entry.id, entry]));
  const projectById = new Map(profile.projects.map((entry) => [entry.id, entry]));

  const seenExperience = new Set<string>();
  resume.experience.forEach((entry, entryIndex) => {
    const field = `experience[${entryIndex}]`;
    const id = entry.sourceEntryId;
    const source = experienceById.get(id);
    if (seenExperience.has(id)) {
      invalidSource(`${field}.sourceEntryId`, `Duplicate experience entry id "${id}"`, id);
    }
    seenExperience.add(id);
    if (source === undefined) {
      invalidSource(`${field}.sourceEntryId`, `Unknown experience entry id "${id}"`, id);
    } else {
      for (const key of ["company", "role", "location", "startDate", "endDate"] as const) {
        if (entry[key] !== source[key]) {
          lockedMismatch(`${field}.${key}`, `Experience ${key}`, entry[key]);
        }
      }
    }
    if (entry.bullets.length === 0) {
      collector.add({
        severity: "error",
        code: "EMPTY_CONTENT",
        field: `${field}.bullets`,
        message: "Experience entry has no bullets",
        token: id,
      });
    }
    checkBullets("experience", entryIndex, source ? id : null, entry.bullets);
  });

  const seenProjects = new Set<string>();
  resume.projects.forEach((entry, entryIndex) => {
    const field = `projects[${entryIndex}]`;
    const id = entry.sourceEntryId;
    const source = projectById.get(id);
    if (seenProjects.has(id)) {
      invalidSource(`${field}.sourceEntryId`, `Duplicate project entry id "${id}"`, id);
    }
    seenProjects.add(id);
    if (source === undefined) {
      invalidSource(`${field}.sourceEntryId`, `Unknown project entry id "${id}"`, id);
    } else {
      for (const key of ["name", "subtitle", "url", "startDate", "endDate"] as const) {
        if (entry[key] !== source[key]) {
          lockedMismatch(`${field}.${key}`, `Project ${key}`, entry[key]);
        }
      }
      if (!deepEqual(entry.techStack, source.techStack)) {
        lockedMismatch(`${field}.techStack`, "Project techStack", entry.techStack.join(", "));
      }
    }
    if (entry.bullets.length === 0) {
      collector.add({
        severity: "error",
        code: "EMPTY_CONTENT",
        field: `${field}.bullets`,
        message: "Project entry has no bullets",
        token: id,
      });
    }
    checkBullets("projects", entryIndex, source ? id : null, entry.bullets);
  });

  /* ----------------------------- Empty resume ---------------------------- */

  if (resume.experience.length === 0 && resume.projects.length === 0) {
    collector.add({
      severity: "error",
      code: "EMPTY_CONTENT",
      field: "experience",
      message: "Resume has no experience or project entries",
    });
  }

  const errorCount = collector.issues.filter((issue) => issue.severity === "error").length;
  const warningCount = collector.issues.filter((issue) => issue.severity === "warning").length;

  return GroundingReportSchema.parse({
    passed: errorCount === 0,
    errorCount,
    warningCount,
    issues: collector.issues,
  });
}
