import {
  ExtractedJdSchema,
  TailoredSelectionSchema,
  type BulletItem,
  type ExtractedJd,
  type GapAnalysis,
  type MasterProfile,
  type RoleFocus,
  type SkillGroup,
  type TailoredSelection,
  type WorkRightsRequirement,
} from "@/domain/schemas";
import { buildSkillIndex, detectTechnologiesInText, type SkillIndex } from "@/domain/skill-aliases";
import { LlmProviderError } from "./errors";
import type { JdExtractionHints, LlmProvider } from "./provider";
import { sanitizeJdText, sanitizeSingleLineHint } from "./sanitize";

const MAX_RESPONSIBILITIES = 6;
const MAX_KEYWORDS = 15;
const MAX_LINE_LENGTH = 200;

function singleLine(value: string, maxLength = MAX_LINE_LENGTH): string {
  const flattened = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flattened.length > maxLength
    ? `${flattened.slice(0, maxLength - 1).trimEnd()}…`
    : flattened;
}

const BULLET_MARKER = /^\s*(?:[-*•·▪◦‣–]|\d+[.)])\s+/;

function stripBulletMarker(line: string): string {
  return line.replace(BULLET_MARKER, "").trim();
}

/* -------------------------------------------------------------------------- */
/*                               JD sectioning                                */
/* -------------------------------------------------------------------------- */

type SectionMode = "required" | "nice" | "other";

const NICE_HEADING =
  /^(?:nice[\s-]to[\s-]haves?|bonus(?:\s+points)?|preferred(?:\s+(?:skills|qualifications))?|desirable(?:\s+skills)?|(?:a\s+|it'?s\s+a\s+)?plus|good\s+to\s+have|extra\s+credit)\b/i;
const REQUIRED_HEADING =
  /^(?:requirements|required(?:\s+skills)?|must[\s-]haves?|minimum\s+qualifications|qualifications|what\s+you(?:'ll|\s+will)?\s+(?:need|bring)|about\s+you|skills|key\s+skills|tech(?:nology)?\s+stack|you\s+have)\b/i;
const OTHER_HEADING =
  /^(?:responsibilities|what\s+you(?:'ll|\s+will)\s+do|the\s+role|about\s+(?:the\s+role|us|the\s+team)|benefits|perks|why\s+join|work\s+rights|eligibility|how\s+to\s+apply)\b/i;
const NICE_INLINE = /\b(?:nice[\s-]to[\s-]have|a\s+plus|bonus|preferred|desirable|advantageous)\b/i;

function isHeading(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.length > 60 || BULLET_MARKER.test(line)) return false;
  return /:$/.test(trimmed) || !/[.!?]$/.test(trimmed);
}

interface SkillBuckets {
  required: string[];
  nice: string[];
}

function bucketSkills(lines: readonly string[]): SkillBuckets {
  const required: string[] = [];
  const nice: string[] = [];
  let mode: SectionMode = "required";

  for (const line of lines) {
    const content = stripBulletMarker(line).replace(/:$/, "").trim();
    if (content === "") continue;
    if (isHeading(line)) {
      if (NICE_HEADING.test(content)) mode = "nice";
      else if (REQUIRED_HEADING.test(content)) mode = "required";
      else if (OTHER_HEADING.test(content)) mode = "other";
    }
    const lineMode: SectionMode = NICE_INLINE.test(content) ? "nice" : mode;
    for (const tech of detectTechnologiesInText(content)) {
      (lineMode === "nice" ? nice : required).push(tech.canonical);
    }
  }

  const requiredUnique = [...new Set(required)];
  const requiredSet = new Set(requiredUnique);
  const niceUnique = [...new Set(nice)].filter((skill) => !requiredSet.has(skill));
  return { required: requiredUnique, nice: niceUnique };
}

/* -------------------------------------------------------------------------- */
/*                                Work rights                                 */
/* -------------------------------------------------------------------------- */

const CLEARANCE_PATTERNS = [
  /\b(?:NV1|NV2|baseline\s+(?:security\s+)?clearance|security\s+clearance|TS\/SCI)\b/i,
];
const CITIZEN_OR_PR_PATTERNS = [
  /\bcitizens?\s*(?:or|\/|and)\s*(?:an?\s+)?(?:australian\s+)?(?:permanent\s+residents?|PR)\b/i,
  /\bcitizenship\s+or\s+(?:permanent\s+residen\w*|PR)\b/i,
  /\bpermanent\s+residen(?:t|ts|cy|ce)\b/i,
];
const CITIZEN_ONLY_PATTERNS = [
  /\bcitizen(?:s|ship)?\s+only\b/i,
  /\bonly\s+(?:open\s+to\s+)?(?:australian\s+)?citizens\b/i,
  /\bmust\s+(?:be|hold)\s+an?\s+(?:australian\s+)?citizen(?:ship)?\b/i,
  /\bcitizenship\s+(?:is\s+)?(?:required|mandatory|essential)\b/i,
  /\baustralian\s+citizen(?:ship)?\b/i,
];
const OPEN_PATTERNS = [
  /\bfull\s+(?:working|work)\s+rights\b/i,
  /\bvalid\s+(?:work(?:ing)?\s+)?visa\b/i,
  /\b(?:visa\s+)?sponsorship\s+(?:is\s+)?(?:available|provided|offered)\b/i,
  /\binternational\s+students\s+(?:are\s+)?welcome\b/i,
  /\ball\s+work(?:ing)?\s+rights\b/i,
];

const GRADUATION_PATTERNS = [
  /\bgraduat(?:ing|e|es|ion)\s+(?:in|by|from|date\s+(?:of|in)?)?\s*(?:(?:late|early|mid|end\s+of)\s+)?(?:[A-Z][a-z]+\s+)?20\d{2}(?:\s*[/-]\s*20\d{2})?/i,
  /\bclass\s+of\s+20\d{2}\b/i,
  /\b20\d{2}(?:\s*[/-]\s*20\d{2})?\s+graduates?\b/i,
];

function findLine(lines: readonly string[], patterns: readonly RegExp[]): string | null {
  for (const line of lines) {
    if (patterns.some((pattern) => pattern.test(line))) return line;
  }
  return null;
}

export function detectWorkRights(lines: readonly string[], text: string): WorkRightsRequirement {
  let status: WorkRightsRequirement["status"] = "unspecified";
  let line: string | null = null;

  if ((line = findLine(lines, CLEARANCE_PATTERNS))) status = "citizen_only";
  else if ((line = findLine(lines, CITIZEN_OR_PR_PATTERNS))) status = "citizen_or_pr";
  else if ((line = findLine(lines, CITIZEN_ONLY_PATTERNS))) status = "citizen_only";
  else if ((line = findLine(lines, OPEN_PATTERNS))) status = "open";

  const summary =
    line !== null
      ? singleLine(stripBulletMarker(line))
      : "No work-rights requirement stated in the job description.";

  const requirement: WorkRightsRequirement = {
    status,
    summary: summary || "No work-rights requirement stated in the job description.",
  };

  for (const pattern of GRADUATION_PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      const hint = singleLine(match[0], 80);
      if (hint) requirement.graduationYearHint = hint;
      break;
    }
  }
  return requirement;
}

/* -------------------------------------------------------------------------- */
/*                                Role focus                                  */
/* -------------------------------------------------------------------------- */

const FRONTEND_SKILLS = new Set([
  "React",
  "Next.js",
  "Vue.js",
  "Angular",
  "Svelte",
  "Tailwind CSS",
  "HTML",
  "CSS",
]);
const BACKEND_SKILLS = new Set([
  "Node.js",
  "Express.js",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Kafka",
  "RabbitMQ",
  "Go",
  "Java",
  "Spring Boot",
  "Django",
  "Flask",
  "FastAPI",
  ".NET",
  "REST APIs",
  "GraphQL",
  "gRPC",
]);
const AI_SKILLS = new Set([
  "Retrieval-Augmented Generation",
  "LLM APIs",
  "PyTorch",
  "TensorFlow",
  "scikit-learn",
  "pgvector",
]);

export function detectRoleFocus(
  roleTitle: string,
  text: string,
  skills: readonly string[],
): RoleFocus {
  if (/\bfull[\s-]?stack\b/i.test(roleTitle)) return "fullstack";
  if (/\b(?:machine\s+learning|ML|AI|data\s+scien\w*)\b/.test(roleTitle)) return "ai_ml";
  if (/\bfront[\s-]?end\b/i.test(roleTitle)) return "frontend";
  if (/\bback[\s-]?end\b/i.test(roleTitle)) return "backend";

  let frontend = skills.filter((skill) => FRONTEND_SKILLS.has(skill)).length;
  let backend = skills.filter((skill) => BACKEND_SKILLS.has(skill)).length;
  let ai = skills.filter((skill) => AI_SKILLS.has(skill)).length;
  if (/\bfront[\s-]?end\b/i.test(text)) frontend += 1;
  if (/\bback[\s-]?end\b|\bmicroservices?\b|\bdistributed\s+systems?\b/i.test(text)) backend += 1;
  if (
    /\bmachine\s+learning\b|\bdeep\s+learning\b|\bNLP\b|\bLLMs?\b|\bgenerative\s+AI\b/.test(text)
  ) {
    ai += 1;
  }

  if (/\bfull[\s-]?stack\b/i.test(text) || (frontend >= 2 && backend >= 2)) return "fullstack";
  const best = Math.max(frontend, backend, ai);
  if (best < 2) return "general";
  if (ai === best) return "ai_ml";
  if (backend === best) return "backend";
  return "frontend";
}

/* -------------------------------------------------------------------------- */
/*                         Company / title / keywords                         */
/* -------------------------------------------------------------------------- */

const TITLE_WORDS =
  /\b(?:engineer|developer|intern(?:ship)?|graduate|scientist|analyst|programmer|architect)\b/i;

function extractLabelled(lines: readonly string[], labels: RegExp): string | undefined {
  for (const line of lines) {
    const match = labels.exec(line);
    if (match?.[1]) {
      const value = singleLine(match[1], 120);
      if (value) return value;
    }
  }
  return undefined;
}

function guessCompany(lines: readonly string[]): string | undefined {
  const labelled = extractLabelled(lines, /^\s*(?:company|employer|organi[sz]ation)\s*:\s*(.+)$/i);
  if (labelled) return labelled;
  for (const line of lines) {
    const hiring =
      /^\s*([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s+is\s+(?:hiring|looking|seeking)\b/.exec(
        line,
      );
    if (hiring?.[1]) return singleLine(hiring[1], 120);
    const about = /^\s*About\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s*:?\s*$/.exec(line);
    if (about?.[1] && !/^(?:the|us|you)\b/i.test(about[1])) return singleLine(about[1], 120);
  }
  return undefined;
}

function guessRoleTitle(lines: readonly string[]): string | undefined {
  const labelled = extractLabelled(lines, /^\s*(?:role|title|position|job\s+title)\s*:\s*(.+)$/i);
  if (labelled) return labelled;
  const first = lines.find((line) => line.trim() !== "");
  if (first && first.trim().length <= 80 && TITLE_WORDS.test(first)) {
    return singleLine(stripBulletMarker(first).replace(/:$/, ""), 120) || undefined;
  }
  return undefined;
}

const DOMAIN_TERMS: ReadonlyArray<[string, RegExp]> = [
  ["full-stack", /\bfull[\s-]?stack\b/i],
  ["frontend", /\bfront[\s-]?end\b/i],
  ["backend", /\bback[\s-]?end\b/i],
  ["APIs", /\bAPIs?\b/],
  ["microservices", /\bmicroservices?\b/i],
  ["distributed systems", /\bdistributed\s+systems?\b/i],
  ["performance", /\bperformance\b/i],
  ["scalability", /\bscal(?:ability|able|ing)\b/i],
  ["testing", /\btest(?:ing|s)?\b/i],
  ["accessibility", /\baccessib(?:ility|le)\b/i],
  ["observability", /\bobservability|monitoring\b/i],
  ["security", /\bsecurity\b/i],
  ["real-time", /\breal[\s-]?time\b/i],
  ["data pipelines", /\bdata\s+pipelines?\b/i],
  ["machine learning", /\bmachine\s+learning\b/i],
  ["evaluation", /\bevaluation|evals?\b/i],
  ["cloud", /\bcloud\b/i],
  ["code review", /\bcode\s+reviews?\b/i],
  ["agile", /\bagile|scrum\b/i],
  ["user experience", /\buser\s+experience|\bUX\b/i],
];

function extractResponsibilities(lines: readonly string[]): string[] {
  const results: string[] = [];
  for (const line of lines) {
    if (!BULLET_MARKER.test(line)) continue;
    const content = singleLine(stripBulletMarker(line));
    if (content.length < 12) continue;
    if (/\bcitizen|resident|visa|work(?:ing)?\s+rights|clearance\b/i.test(content)) continue;
    if (!results.includes(content)) results.push(content);
    if (results.length >= MAX_RESPONSIBILITIES) break;
  }
  return results;
}

/* -------------------------------------------------------------------------- */
/*                                 Tailoring                                  */
/* -------------------------------------------------------------------------- */

const FOCUS_SKILLS: Readonly<Record<RoleFocus, ReadonlySet<string>>> = {
  frontend: FRONTEND_SKILLS,
  backend: BACKEND_SKILLS,
  fullstack: new Set([...FRONTEND_SKILLS, ...BACKEND_SKILLS]),
  ai_ml: AI_SKILLS,
  general: new Set<string>(),
};

class RelevanceScorer {
  private readonly weights = new Map<string, number>();
  private readonly keywords: string[];

  constructor(
    private readonly index: SkillIndex,
    extractedJd: ExtractedJd,
  ) {
    const add = (skill: string, weight: number) => {
      const key = index.canonicalKey(skill);
      this.weights.set(key, Math.max(this.weights.get(key) ?? 0, weight));
    };
    for (const skill of FOCUS_SKILLS[extractedJd.roleFocus]) add(skill, 1);
    for (const keyword of extractedJd.keywords) add(keyword, 1);
    for (const skill of extractedJd.niceToHaveSkills) add(skill, 2);
    for (const skill of extractedJd.requiredSkills) add(skill, 3);
    this.keywords = extractedJd.keywords.map((keyword) => keyword.toLowerCase());
  }

  skillScore(skills: readonly string[]): number {
    const seen = new Set<string>();
    let score = 0;
    for (const skill of skills) {
      const key = this.index.canonicalKey(skill);
      if (seen.has(key)) continue;
      seen.add(key);
      score += this.weights.get(key) ?? 0;
    }
    return score;
  }

  isRelevant(skill: string): boolean {
    return (this.weights.get(this.index.canonicalKey(skill)) ?? 0) > 1;
  }

  bulletScore(bullet: BulletItem): number {
    const detected = detectTechnologiesInText(bullet.text).map((tech) => tech.canonical);
    const text = bullet.text.toLowerCase();
    const keywordHits = this.keywords.filter((keyword) => text.includes(keyword)).length;
    return this.skillScore([...bullet.tags, ...detected]) + keywordHits * 0.5;
  }
}

function sortByScore<T>(items: readonly T[], score: (item: T) => number): T[] {
  return items
    .map((item, order) => ({ item, order, score: score(item) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ item }) => item);
}

function selectSkillGroups(profile: MasterProfile, scorer: RelevanceScorer): SkillGroup[] {
  const groups = profile.skills.map((group) => {
    const items = sortByScore(group.items, (item) => (scorer.isRelevant(item) ? 1 : 0));
    const matched = group.items.filter((item) => scorer.isRelevant(item)).length;
    return { group: { category: group.category, items }, matched };
  });
  return sortByScore(groups, (entry) => entry.matched).map((entry) => entry.group);
}

/**
 * Tailored bullet text stays identical to the verified source text, which
 * guarantees no new technologies or metrics are introduced.
 */
function tailorBullets(bullets: readonly BulletItem[], scorer: RelevanceScorer) {
  return sortByScore(bullets, (bullet) => scorer.bulletScore(bullet)).map((bullet) => ({
    sourceBulletId: bullet.id,
    tailoredText: bullet.text,
  }));
}

function buildSummary(profile: MasterProfile, index: SkillIndex, gapAnalysis: GapAnalysis): string {
  const strengths: string[] = [];
  for (const skill of gapAnalysis.matchedRequired) {
    const display = index.resolveCanonical(skill);
    if (display && !strengths.includes(display)) strengths.push(display);
    if (strengths.length >= 5) break;
  }
  const base = profile.summary.trim();
  return strengths.length > 0
    ? `${base} Strengths most relevant to this role: ${strengths.join(", ")}.`
    : base;
}

/* -------------------------------------------------------------------------- */
/*                                 Provider                                   */
/* -------------------------------------------------------------------------- */

/** Deterministic, offline provider: no network calls and no API keys. */
export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";

  async extractJd(jdText: string, hints?: JdExtractionHints): Promise<ExtractedJd> {
    const { text } = sanitizeJdText(jdText);
    if (text === "") throw new LlmProviderError("Job description text must not be empty.");
    const lines = text.split("\n");

    const company =
      sanitizeSingleLineHint(hints?.company) ?? guessCompany(lines) ?? "Unknown Company";
    const roleTitle =
      sanitizeSingleLineHint(hints?.roleTitle) ?? guessRoleTitle(lines) ?? "Software Engineer";

    const { required, nice } = bucketSkills(lines);
    const roleFocus = detectRoleFocus(roleTitle, text, [...required, ...nice]);

    const responsibilities = extractResponsibilities(lines);
    if (responsibilities.length === 0) {
      responsibilities.push(singleLine(`Contribute to ${roleTitle} work at ${company}`));
    }

    const keywords: string[] = [];
    for (const term of [...required, ...nice]) {
      if (!keywords.includes(term)) keywords.push(term);
    }
    for (const [term, pattern] of DOMAIN_TERMS) {
      if (pattern.test(text) && !keywords.includes(term)) keywords.push(term);
    }

    return ExtractedJdSchema.parse({
      company: singleLine(company, 120),
      roleTitle: singleLine(roleTitle, 120),
      roleFocus,
      requiredSkills: required,
      niceToHaveSkills: nice,
      responsibilities,
      workRights: detectWorkRights(lines, text),
      keywords: keywords.slice(0, MAX_KEYWORDS),
    });
  }

  async tailorResume(
    profile: MasterProfile,
    extractedJd: ExtractedJd,
    gapAnalysis: GapAnalysis,
  ): Promise<TailoredSelection> {
    const index = buildSkillIndex(profile);
    const scorer = new RelevanceScorer(index, extractedJd);

    const selectedExperience = profile.experience.map((entry) => ({
      sourceEntryId: entry.id,
      bullets: tailorBullets(entry.bullets, scorer),
    }));

    const rankedProjects = sortByScore(profile.projects, (project) =>
      project.bullets.reduce(
        (total, bullet) => total + scorer.bulletScore(bullet),
        scorer.skillScore(project.techStack),
      ),
    );
    const selectedProjects = rankedProjects.map((project) => ({
      sourceEntryId: project.id,
      bullets: tailorBullets(project.bullets, scorer),
    }));

    return TailoredSelectionSchema.parse({
      summary: buildSummary(profile, index, gapAnalysis),
      selectedSkillGroups: selectSkillGroups(profile, scorer),
      selectedExperience,
      selectedProjects,
    });
  }
}
