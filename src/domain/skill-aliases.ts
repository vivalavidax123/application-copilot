import type { MasterProfile } from "./schemas";

/* -------------------------------------------------------------------------- */
/*                          Default alias dictionary                          */
/* -------------------------------------------------------------------------- */

/**
 * Canonical technology name -> accepted aliases. Used both for resolving
 * standalone skill tokens (case-insensitive) and for scanning free text.
 */
export const DEFAULT_SKILL_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // Languages
  TypeScript: ["TS"],
  JavaScript: ["JS", "ES6", "ES6+", "ECMAScript"],
  Python: ["Py"],
  Java: [],
  Kotlin: [],
  Swift: [],
  Go: ["Golang"],
  Rust: [],
  "C++": ["CPP"],
  "C#": ["CSharp"],
  Ruby: ["Ruby on Rails", "Rails"],
  PHP: [],
  Scala: [],
  Elixir: [],
  SQL: [],

  // Frontend
  React: ["React.js", "ReactJS"],
  "Next.js": ["NextJS", "Next"],
  "Vue.js": ["Vue", "VueJS"],
  Angular: ["AngularJS"],
  Svelte: ["SvelteKit"],
  "Tailwind CSS": ["Tailwind", "TailwindCSS"],
  HTML: ["HTML5"],
  CSS: ["CSS3"],

  // Backend, APIs & frameworks
  "Node.js": ["Node", "NodeJS", "Node.JS"],
  "Express.js": ["Express", "ExpressJS"],
  ".NET": ["DotNet", "ASP.NET"],
  "Spring Boot": ["Spring"],
  FastAPI: [],
  Django: [],
  Flask: [],
  "REST APIs": ["REST", "RESTful", "RESTful APIs", "REST API"],
  GraphQL: ["GQL"],
  gRPC: [],
  WebSockets: ["WebSocket"],
  Prisma: [],
  Drizzle: ["Drizzle ORM"],

  // Databases & messaging
  PostgreSQL: ["Postgres", "PSQL", "PG"],
  MySQL: [],
  SQLite: [],
  MongoDB: ["Mongo"],
  Redis: [],
  Elasticsearch: [],
  pgvector: [],
  Kafka: ["Apache Kafka"],
  RabbitMQ: [],

  // Cloud & DevOps
  "Amazon Web Services": ["AWS"],
  "Google Cloud Platform": ["GCP", "Google Cloud"],
  "Microsoft Azure": ["Azure"],
  Docker: ["Containers", "Docker Compose"],
  Kubernetes: ["K8s", "Kube"],
  Terraform: [],
  "Continuous Integration": ["CI", "CI/CD"],
  "GitHub Actions": ["GH Actions"],
  Git: [],
  Linux: [],

  // Data
  Snowflake: [],
  Databricks: [],
  Spark: ["Apache Spark"],
  Airflow: ["Apache Airflow"],
  Pandas: [],
  NumPy: [],

  // AI / ML
  "Retrieval-Augmented Generation": ["RAG"],
  "LLM APIs": ["LLM", "LLMs", "Large Language Models"],
  PyTorch: [],
  TensorFlow: [],
  "scikit-learn": ["sklearn"],

  // Testing
  Vitest: [],
  Jest: [],
  Playwright: [],
  Cypress: [],
});

/* -------------------------------------------------------------------------- */
/*                       Free-text detection metadata                         */
/* -------------------------------------------------------------------------- */

/**
 * How a term may be matched when scanning prose:
 * - `insensitive`: distinctive term, matched case-insensitively.
 * - `sensitive`: collides with an English word or is a short acronym, so only
 *   the exact casing counts ("REST" but not "the rest of").
 * - `skip`: too ambiguous for prose ("Next", "Containers"); only resolved as a
 *   standalone skill token.
 */
export type TermMatchMode = "insensitive" | "sensitive" | "skip";

/**
 * Terms that are not matched case-insensitively in prose. Every other
 * canonical name or alias defaults to `insensitive`.
 */
const TERM_MATCH_OVERRIDES: Readonly<Record<string, TermMatchMode>> = {
  // Short acronyms
  TS: "sensitive",
  JS: "sensitive",
  Py: "sensitive",
  PG: "sensitive",
  CI: "sensitive",
  GQL: "sensitive",
  RAG: "sensitive",
  REST: "sensitive",
  ".NET": "sensitive",
  // English-word collisions
  Go: "sensitive",
  Swift: "sensitive",
  Rust: "sensitive",
  Ruby: "sensitive",
  Rails: "sensitive",
  Elixir: "sensitive",
  React: "sensitive",
  Angular: "sensitive",
  Svelte: "sensitive",
  Tailwind: "sensitive",
  Node: "sensitive",
  Express: "sensitive",
  Spring: "sensitive",
  Flask: "sensitive",
  Prisma: "sensitive",
  Drizzle: "sensitive",
  Azure: "sensitive",
  Kube: "sensitive",
  Snowflake: "sensitive",
  Spark: "sensitive",
  Airflow: "sensitive",
  Pandas: "sensitive",
  Jest: "sensitive",
  Playwright: "sensitive",
  Cypress: "sensitive",
  // Too ambiguous in prose
  Next: "skip",
  Containers: "skip",
};

/**
 * Extra guards for sensitive terms whose capitalised form still appears in
 * ordinary prose. Returns true when the match should be rejected.
 */
type MatchGuard = (text: string, start: number, end: number) => boolean;

function isSentenceStart(text: string, start: number): boolean {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const before = text.slice(lineStart, start).trimEnd();
  return before.length === 0 || /[.!?:]["')\]]?$/.test(before);
}

const GO_ENGLISH_FOLLOWERS =
  /^\s+(?:to|beyond|ahead|live|back|through|over|forward|further|above|out|into|up|down|off)\b/i;

const MATCH_GUARDS: Readonly<Record<string, MatchGuard>> = {
  Go: (text, start, end) => {
    const after = text.slice(end);
    if (/^[-'’]/.test(after)) return true;
    if (GO_ENGLISH_FOLLOWERS.test(after)) return true;
    // "Go beyond..." at the start of a sentence is English unless it is clearly a list item.
    return isSentenceStart(text, start) && !/^\s*(?:[,/;)]|$)/.test(after);
  },
  Express: (text, start, end) => {
    const after = text.slice(end);
    if (/^\s+(?:interest|consent|delivery|shipping|written|permission|train|lane)\b/i.test(after)) {
      return true;
    }
    return isSentenceStart(text, start) && !/^\s*(?:[,/;)]|$)/.test(after);
  },
  Spring: (text, _start, end) =>
    /^\s+(?:\d|semester|term|session|break|intake|internship|cohort|of\b)/i.test(text.slice(end)),
  Swift: (text, start, end) =>
    isSentenceStart(text, start) && !/^\s*(?:[,/;)]|$)/.test(text.slice(end)),
};

export interface KnownTechTerm {
  /** Alias or canonical spelling as it appears in the dictionary. */
  readonly text: string;
  readonly mode: TermMatchMode;
}

export interface KnownTechEntry {
  readonly canonical: string;
  readonly aliases: readonly string[];
  /** Canonical name plus aliases with their prose-matching rules. */
  readonly terms: readonly KnownTechTerm[];
}

/** Catalog derived from {@link DEFAULT_SKILL_ALIASES} with detection metadata. */
export const KNOWN_TECH_CATALOG: readonly KnownTechEntry[] = Object.freeze(
  Object.entries(DEFAULT_SKILL_ALIASES).map(([canonical, aliases]) =>
    Object.freeze({
      canonical,
      aliases: Object.freeze([...aliases]),
      terms: Object.freeze(
        [canonical, ...aliases].map((text) =>
          Object.freeze({ text, mode: TERM_MATCH_OVERRIDES[text] ?? "insensitive" }),
        ),
      ),
    }),
  ),
);

/* -------------------------------------------------------------------------- */
/*                          Standalone token handling                         */
/* -------------------------------------------------------------------------- */

/**
 * Normalises a standalone skill token for lookup: trims, collapses whitespace
 * and lowercases while keeping significant punctuation (`c++`, `c#`, `.net`,
 * `node.js`, `ci/cd`, `es6+`).
 */
export function normalizeSkillToken(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

/** normalized token -> default canonical display name */
const DEFAULT_CANONICAL_BY_TOKEN: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const entry of KNOWN_TECH_CATALOG) {
    for (const term of entry.terms) {
      const key = normalizeSkillToken(term.text);
      if (!map.has(key)) map.set(key, entry.canonical);
    }
  }
  return map;
})();

/**
 * Canonical name for a token using only the default dictionary. Unknown tokens
 * are returned trimmed with collapsed whitespace.
 */
export function canonicalizeSkill(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  return DEFAULT_CANONICAL_BY_TOKEN.get(normalizeSkillToken(cleaned)) ?? cleaned;
}

/* -------------------------------------------------------------------------- */
/*                            Free-text detection                             */
/* -------------------------------------------------------------------------- */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTermPattern(term: string, caseSensitive: boolean): RegExp {
  // Spaces and hyphens between words are interchangeable ("retrieval augmented generation").
  const body = term
    .split(/[\s-]+/)
    .map((part) => escapeRegExp(part))
    .join("[\\s-]+");
  // Word characters and dots never directly precede a match (".NET" inside "ASP.NET",
  // "net" inside "example.net"), and symbol-suffixed names must not run into more symbols.
  const endsWithSymbol = /[+#]$/.test(term);
  const lookbehind = "(?<![A-Za-z0-9_.])";
  const lookahead = endsWithSymbol ? "(?![A-Za-z0-9_+#])" : "(?![A-Za-z0-9_+#]|\\.[A-Za-z0-9])";
  return new RegExp(`${lookbehind}${body}${lookahead}`, caseSensitive ? "g" : "gi");
}

interface CompiledTerm {
  readonly canonical: string;
  readonly term: string;
  readonly pattern: RegExp;
  readonly guard?: MatchGuard;
}

const COMPILED_TERMS: readonly CompiledTerm[] = KNOWN_TECH_CATALOG.flatMap((entry) =>
  entry.terms
    .filter((term) => term.mode !== "skip")
    .map((term) => ({
      canonical: entry.canonical,
      term: term.text,
      pattern: buildTermPattern(term.text, term.mode === "sensitive"),
      guard: MATCH_GUARDS[term.text],
    })),
);

export interface DetectedTechnology {
  canonical: string;
  matchedText: string;
}

/**
 * Scans prose for known technologies using boundary rules that work with
 * punctuation-heavy names (`C++`, `.NET`, `CI/CD`) and case rules that avoid
 * English collisions ("go beyond", "next week", "the rest of"). Overlapping
 * matches resolve to the longest span; results are unique per canonical name
 * and ordered by first appearance.
 */
export function detectTechnologiesInText(text: string): DetectedTechnology[] {
  const candidates: Array<{ start: number; end: number; canonical: string }> = [];
  for (const compiled of COMPILED_TERMS) {
    compiled.pattern.lastIndex = 0;
    for (const match of text.matchAll(compiled.pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (compiled.guard?.(text, start, end)) continue;
      candidates.push({ start, end, canonical: compiled.canonical });
    }
  }

  candidates.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

  const accepted: typeof candidates = [];
  for (const candidate of candidates) {
    const overlaps = accepted.some(
      (taken) => candidate.start < taken.end && taken.start < candidate.end,
    );
    if (!overlaps) accepted.push(candidate);
  }

  const seen = new Set<string>();
  const results: DetectedTechnology[] = [];
  for (const match of accepted.sort((a, b) => a.start - b.start)) {
    if (seen.has(match.canonical)) continue;
    seen.add(match.canonical);
    results.push({ canonical: match.canonical, matchedText: text.slice(match.start, match.end) });
  }
  return results;
}

/* -------------------------------------------------------------------------- */
/*                                 Skill index                                */
/* -------------------------------------------------------------------------- */

export interface SkillIndex {
  /** Display names of every skill the profile demonstrates, in discovery order. */
  readonly skills: readonly string[];
  /** True when the profile has this skill (directly or via an alias). */
  hasSkill(skill: string): boolean;
  /** The profile's display name for the skill, or `null` if the profile lacks it. */
  resolveCanonical(skill: string): string | null;
  /** Canonical display name from the alias groups, regardless of profile coverage. */
  canonicalizeTerm(skill: string): string;
  /** Stable lookup key shared by every alias of the same skill. */
  canonicalKey(skill: string): string;
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  find(key: string): string {
    let root = key;
    while (true) {
      const next = this.parent.get(root);
      if (next === undefined || next === root) break;
      root = next;
    }
    let current = key;
    while (current !== root) {
      const next = this.parent.get(current) ?? root;
      this.parent.set(current, root);
      current = next;
    }
    if (!this.parent.has(root)) this.parent.set(root, root);
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent.set(rootB, rootA);
  }
}

/** Every skill-like token the profile itself declares, in discovery order. */
function collectProfileSkills(profile: MasterProfile): string[] {
  const skills: string[] = [];
  for (const group of profile.skills) skills.push(...group.items);
  for (const project of profile.projects) skills.push(...project.techStack);
  for (const entry of profile.experience) {
    for (const bullet of entry.bullets) skills.push(...bullet.tags);
  }
  for (const project of profile.projects) {
    for (const bullet of project.bullets) skills.push(...bullet.tags);
  }
  return skills.map((skill) => skill.trim().replace(/\s+/g, " ")).filter((skill) => skill !== "");
}

/**
 * Builds the profile's skill index. Default and profile alias groups are
 * merged, so any alias in a group resolves to the same canonical key.
 */
export function buildSkillIndex(profile: MasterProfile): SkillIndex {
  const groups = new UnionFind();
  /** group member -> preferred display name candidates (dictionary canonical first) */
  const groupCanonical = new Map<string, string>();

  const addGroup = (canonical: string, aliases: readonly string[]) => {
    const canonicalKey = normalizeSkillToken(canonical);
    if (canonicalKey === "") return;
    groups.find(canonicalKey);
    if (!groupCanonical.has(canonicalKey)) groupCanonical.set(canonicalKey, canonical.trim());
    for (const alias of aliases) {
      const aliasKey = normalizeSkillToken(alias);
      if (aliasKey !== "") groups.union(canonicalKey, aliasKey);
    }
  };

  for (const entry of KNOWN_TECH_CATALOG) addGroup(entry.canonical, entry.aliases);
  for (const [canonical, aliases] of Object.entries(profile.skillAliases)) {
    addGroup(canonical, aliases);
  }

  // Display name per root: prefer the first dictionary canonical seen in the group.
  const rootDisplay = new Map<string, string>();
  for (const [key, display] of groupCanonical) {
    const root = groups.find(key);
    if (!rootDisplay.has(root)) rootDisplay.set(root, display);
  }

  const keyOf = (skill: string): string => groups.find(normalizeSkillToken(skill));

  // Profile display names per root (the profile's own spelling wins).
  const profileDisplay = new Map<string, string>();
  for (const skill of collectProfileSkills(profile)) {
    const root = keyOf(skill);
    if (!profileDisplay.has(root)) profileDisplay.set(root, skill);
  }

  const skills = Object.freeze([...profileDisplay.values()]);

  return {
    skills,
    hasSkill(skill: string): boolean {
      if (normalizeSkillToken(skill) === "") return false;
      return profileDisplay.has(keyOf(skill));
    },
    resolveCanonical(skill: string): string | null {
      if (normalizeSkillToken(skill) === "") return null;
      return profileDisplay.get(keyOf(skill)) ?? null;
    },
    canonicalizeTerm(skill: string): string {
      const cleaned = skill.trim().replace(/\s+/g, " ");
      if (cleaned === "") return cleaned;
      return rootDisplay.get(keyOf(cleaned)) ?? cleaned;
    },
    canonicalKey(skill: string): string {
      return keyOf(skill);
    },
  };
}
