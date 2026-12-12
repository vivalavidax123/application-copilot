import {
  GapAnalysisSchema,
  type ExtractedJd,
  type GapAnalysis,
  type MasterProfile,
  type RoleFocus,
} from "./schemas";
import { buildSkillIndex, type SkillIndex } from "./skill-aliases";

const MAX_LISTED_SKILLS = 5;
const MAX_CONTEXT_LENGTH = 160;

/** Collapses any whitespace/control characters into single spaces and caps the length. */
function toSingleLine(value: string, maxLength = MAX_CONTEXT_LENGTH): string {
  const flattened = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flattened.length > maxLength
    ? `${flattened.slice(0, maxLength - 1).trimEnd()}…`
    : flattened;
}

function formatList(items: readonly string[], max = MAX_LISTED_SKILLS): string {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

/**
 * Deduplicates JD skills by canonical alias key, keeping the first readable
 * label. Skills whose key is in `exclude` are dropped.
 */
function dedupeSkills(
  skills: readonly string[],
  index: SkillIndex,
  exclude: ReadonlySet<string> = new Set(),
): { labels: string[]; keys: Set<string> } {
  const keys = new Set<string>();
  const labels: string[] = [];
  for (const raw of skills) {
    const label = toSingleLine(raw, 200);
    if (label === "") continue;
    const key = index.canonicalKey(label);
    if (keys.has(key) || exclude.has(key)) continue;
    keys.add(key);
    labels.push(label);
  }
  return { labels, keys };
}

function ratio(matched: number, total: number): number {
  return total === 0 ? 0 : matched / total;
}

export function computeCoverageScore(
  matchedRequired: number,
  totalRequired: number,
  matchedNice: number,
  totalNice: number,
): number {
  let raw: number;
  if (totalRequired > 0 && totalNice > 0) {
    raw =
      0.8 * ratio(matchedRequired, totalRequired) * 100 + 0.2 * ratio(matchedNice, totalNice) * 100;
  } else if (totalRequired > 0) {
    raw = ratio(matchedRequired, totalRequired) * 100;
  } else if (totalNice > 0) {
    raw = ratio(matchedNice, totalNice) * 100;
  } else {
    raw = 100;
  }
  const rounded = Math.round(raw * 10) / 10;
  return Number.isFinite(rounded) ? Math.min(100, Math.max(0, rounded)) : 0;
}

/* -------------------------------------------------------------------------- */
/*                                 Work rights                                */
/* -------------------------------------------------------------------------- */

/** Clauses stating that sponsorship is NOT needed; removed before any visa checks. */
const NEGATED_SPONSORSHIP_PATTERN =
  /\b(?:no\s+(?:visa\s+)?sponsorship(?:\s+(?:is\s+)?(?:required|needed))?|(?:do(?:es)?\s+not|don'?t|doesn'?t)\s+(?:need|require)\s+(?:visa\s+)?sponsorship|not\s+(?:requiring|needing)\s+(?:visa\s+)?sponsorship|without\s+(?:visa\s+)?sponsorship)\b/gi;
/** Temporary/student visa signals, or a positive need for sponsorship. */
const TEMPORARY_VISA_PATTERN =
  /\b(?:student|temporary|bridging|working\s+holiday|(?:requires?|requiring|needs?|needing)\s+(?:visa\s+)?sponsorship)\b/i;
/** Visa subclasses that confer permanent residency. */
const PERMANENT_SUBCLASSES: ReadonlySet<string> = new Set([
  "100",
  "186",
  "189",
  "190",
  "191",
  "801",
]);
const SUBCLASS_PATTERN = /\bsubclass\s*(\d+)\b/gi;
/** Any visa wording left once negated sponsorship clauses are removed. */
const VISA_WORDING_PATTERN = /\b(?:visa|subclass|sponsor(?:ship|ed)?)\b/i;
const NEGATED_CITIZEN_PATTERN = /\b(?:non[\s-]?citizen|not\s+an?\s+(?:\w+\s+)?citizen)\b/i;
const CITIZEN_PATTERN = /\bcitizen(?:ship)?\b/i;
const NEGATED_PR_PATTERN =
  /\b(?:non[\s-]?(?:pr|permanent\s+residen(?:t|ce|cy))|not\s+(?:an?\s+)?(?:\w+\s+)?(?:pr|permanent\s+residen(?:t|ce|cy)))\b/i;
const PERMANENT_RESIDENT_PATTERN = /\b(?:permanent\s+residen(?:t|ce|cy)|pr)\b/i;

function stripNegatedSponsorship(workRights: string): string {
  return workRights.replace(NEGATED_SPONSORSHIP_PATTERN, " ");
}

function subclasses(text: string): string[] {
  return [...text.matchAll(SUBCLASS_PATTERN)].map((match) => match[1] ?? "");
}

/** True for temporary/student visas, positive sponsorship needs, or non-permanent subclasses. */
function hasTemporaryVisa(text: string): boolean {
  if (TEMPORARY_VISA_PATTERN.test(text)) return true;
  return subclasses(text).some((subclass) => !PERMANENT_SUBCLASSES.has(subclass));
}

function holdsPermanentResidency(text: string): boolean {
  if (NEGATED_PR_PATTERN.test(text)) return false;
  return (
    PERMANENT_RESIDENT_PATTERN.test(text) ||
    subclasses(text).some((subclass) => PERMANENT_SUBCLASSES.has(subclass))
  );
}

function profileIsCitizen(workRights: string): boolean {
  const text = stripNegatedSponsorship(workRights);
  return (
    CITIZEN_PATTERN.test(text) &&
    !NEGATED_CITIZEN_PATTERN.test(text) &&
    !hasTemporaryVisa(text) &&
    // A citizen needs no visa; any remaining visa wording makes the claim unclear.
    !VISA_WORDING_PATTERN.test(text)
  );
}

function profileIsCitizenOrPr(workRights: string): boolean {
  const text = stripNegatedSponsorship(workRights);
  if (hasTemporaryVisa(text)) return false;
  if (profileIsCitizen(workRights)) return true;
  return holdsPermanentResidency(text);
}

export function computeWorkRightsWarning(
  profile: MasterProfile,
  extractedJd: ExtractedJd,
): string | null {
  const { status, summary } = extractedJd.workRights;
  const jdContext = toSingleLine(summary);
  const profileContext = toSingleLine(profile.workRights);

  if (status === "citizen_only" && !profileIsCitizen(profile.workRights)) {
    return `This role requires citizenship ("${jdContext}"), but your profile lists: ${profileContext}.`;
  }
  if (status === "citizen_or_pr" && !profileIsCitizenOrPr(profile.workRights)) {
    return `This role requires citizenship or permanent residency ("${jdContext}"), but your profile lists: ${profileContext}.`;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*                              Recommendations                               */
/* -------------------------------------------------------------------------- */

const ROLE_FOCUS_LABELS: Readonly<Record<RoleFocus, string>> = {
  frontend: "frontend",
  backend: "backend",
  fullstack: "full-stack",
  ai_ml: "AI/ML",
  general: "general software engineering",
};

interface EntryRelevance {
  label: string;
  skills: string[];
}

/** Profile experience/projects ranked by how many matched skills they demonstrate. */
function rankRelevantEntries(
  profile: MasterProfile,
  index: SkillIndex,
  matchedKeys: ReadonlySet<string>,
): EntryRelevance[] {
  const ranked: Array<EntryRelevance & { order: number }> = [];
  const consider = (label: string, skills: readonly string[], order: number) => {
    const hits = new Map<string, string>();
    for (const skill of skills) {
      const key = index.canonicalKey(skill);
      if (matchedKeys.has(key) && !hits.has(key)) {
        hits.set(key, index.resolveCanonical(skill) ?? skill);
      }
    }
    if (hits.size > 0) ranked.push({ label, skills: [...hits.values()], order });
  };

  let order = 0;
  for (const entry of profile.experience) {
    consider(
      `your ${entry.role} role at ${entry.company}`,
      entry.bullets.flatMap((bullet) => bullet.tags),
      order++,
    );
  }
  for (const project of profile.projects) {
    consider(
      `the ${project.name} project`,
      [...project.techStack, ...project.bullets.flatMap((bullet) => bullet.tags)],
      order++,
    );
  }
  return ranked
    .sort((a, b) => b.skills.length - a.skills.length || a.order - b.order)
    .map(({ label, skills }) => ({ label, skills }));
}

function buildRecommendations(
  profile: MasterProfile,
  extractedJd: ExtractedJd,
  index: SkillIndex,
  result: {
    matchedRequired: string[];
    missingRequired: string[];
    matchedNiceToHave: string[];
    missingNiceToHave: string[];
    workRightsWarning: string | null;
  },
): string[] {
  const recommendations: string[] = [];
  const focus = ROLE_FOCUS_LABELS[extractedJd.roleFocus];

  const matchedProfileNames = result.matchedRequired.map(
    (skill) => index.resolveCanonical(skill) ?? skill,
  );
  if (matchedProfileNames.length > 0) {
    recommendations.push(
      `Lead with the required skills your profile already demonstrates: ${formatList(matchedProfileNames)}.`,
    );
  }

  const matchedKeys = new Set(
    [...result.matchedRequired, ...result.matchedNiceToHave].map((skill) =>
      index.canonicalKey(skill),
    ),
  );
  for (const entry of rankRelevantEntries(profile, index, matchedKeys).slice(0, 2)) {
    recommendations.push(
      toSingleLine(
        `Feature ${entry.label}, which shows ${formatList(entry.skills, 4)} relevant to this ${focus} role.`,
        300,
      ),
    );
  }

  if (extractedJd.roleFocus !== "general") {
    recommendations.push(
      `Order bullets so ${focus} work appears first, keeping every metric exactly as written in your profile.`,
    );
  }

  if (result.missingRequired.length > 0) {
    recommendations.push(
      toSingleLine(
        `Treat ${formatList(result.missingRequired)} as genuine gaps: do not list them as skills; address them honestly in a cover letter or interview prep and point to adjacent experience you can verify.`,
        300,
      ),
    );
  }

  if (result.missingNiceToHave.length > 0) {
    recommendations.push(
      toSingleLine(
        `Nice-to-have skills missing from your profile (${formatList(result.missingNiceToHave)}) should not be added to the resume; mention them only as learning interests if that is true.`,
        300,
      ),
    );
  }

  if (result.workRightsWarning !== null) {
    recommendations.push(
      "Verify your work-rights eligibility with the employer before investing time in this application.",
    );
  }

  const graduationHint = extractedJd.workRights.graduationYearHint;
  if (graduationHint) {
    const endDates = profile.education.map((entry) => entry.endDate).join(", ");
    recommendations.push(
      toSingleLine(
        endDates
          ? `The posting mentions graduation timing (${graduationHint}); confirm it aligns with your education end date (${endDates}).`
          : `The posting mentions graduation timing (${graduationHint}); confirm your graduation date aligns before applying.`,
        300,
      ),
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(
      "Keep the resume focused on verified achievements from your profile that relate to this role.",
    );
  }
  return recommendations;
}

/* -------------------------------------------------------------------------- */
/*                                 Entry point                                */
/* -------------------------------------------------------------------------- */

/** Deterministic comparison of the JD's skill requirements against the profile. */
export function analyzeGap(profile: MasterProfile, extractedJd: ExtractedJd): GapAnalysis {
  const index = buildSkillIndex(profile);

  const required = dedupeSkills(extractedJd.requiredSkills, index);
  const niceToHave = dedupeSkills(extractedJd.niceToHaveSkills, index, required.keys);

  const matchedRequired = required.labels.filter((skill) => index.hasSkill(skill));
  const missingRequired = required.labels.filter((skill) => !index.hasSkill(skill));
  const matchedNiceToHave = niceToHave.labels.filter((skill) => index.hasSkill(skill));
  const missingNiceToHave = niceToHave.labels.filter((skill) => !index.hasSkill(skill));

  const coverageScore = computeCoverageScore(
    matchedRequired.length,
    required.labels.length,
    matchedNiceToHave.length,
    niceToHave.labels.length,
  );

  const workRightsWarning = computeWorkRightsWarning(profile, extractedJd);

  const tailoringRecommendations = buildRecommendations(profile, extractedJd, index, {
    matchedRequired,
    missingRequired,
    matchedNiceToHave,
    missingNiceToHave,
    workRightsWarning,
  });

  return GapAnalysisSchema.parse({
    matchedRequired,
    missingRequired,
    matchedNiceToHave,
    missingNiceToHave,
    coverageScore,
    workRightsWarning,
    tailoringRecommendations,
  });
}
