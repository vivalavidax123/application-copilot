import {
  AssembledResumeSchema,
  LayoutDensitySchema,
  SafeHttpUrlSchema,
  type AssembledBullet,
  type AssembledExperience,
  type AssembledProject,
  type AssembledResume,
  type EducationEntry,
  type LayoutDensity,
  type ProfileLink,
  type SkillGroup,
} from "@/domain/schemas";

/* -------------------------------------------------------------------------- */
/*                                  Escaping                                  */
/* -------------------------------------------------------------------------- */

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes a value for safe use in HTML text nodes and quoted attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/* -------------------------------------------------------------------------- */
/*                                   Styles                                   */
/* -------------------------------------------------------------------------- */

interface DensityTokens {
  pageMargin: string;
  bodySize: string;
  lineHeight: string;
  nameSize: string;
  headlineSize: string;
  metaSize: string;
  sectionGap: string;
  headingSize: string;
  headingGap: string;
  entryGap: string;
  bulletGap: string;
  listIndent: string;
}

const DENSITY_TOKENS: Readonly<Record<LayoutDensity, DensityTokens>> = {
  normal: {
    pageMargin: "11.5mm 12mm",
    bodySize: "9.5pt",
    lineHeight: "1.35",
    nameSize: "19pt",
    headlineSize: "10.5pt",
    metaSize: "8.8pt",
    sectionGap: "3.6mm",
    headingSize: "10pt",
    headingGap: "1.6mm",
    entryGap: "2.2mm",
    bulletGap: "0.6mm",
    listIndent: "4.6mm",
  },
  compact: {
    pageMargin: "8.5mm 9mm",
    bodySize: "8.6pt",
    lineHeight: "1.26",
    nameSize: "16.5pt",
    headlineSize: "9.4pt",
    metaSize: "8pt",
    sectionGap: "2.2mm",
    headingSize: "9.2pt",
    headingGap: "1mm",
    entryGap: "1.3mm",
    bulletGap: "0.2mm",
    listIndent: "4mm",
  },
};

const FONT_STACK =
  '"Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';

function renderStyles(density: LayoutDensity): string {
  const t = DENSITY_TOKENS[density];
  return `
@page { size: A4; margin: ${t.pageMargin}; }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0;
  padding: 0;
  font-family: ${FONT_STACK};
  font-size: ${t.bodySize};
  line-height: ${t.lineHeight};
  color: #1f2328;
  background: #ffffff;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
@media screen { body { padding: ${t.pageMargin}; } }
a { color: inherit; text-decoration: none; }
p { margin: 0; }
ul { margin: 0; padding: 0 0 0 ${t.listIndent}; }
li { margin: ${t.bulletGap} 0 0; padding: 0; }
li::marker { color: #57606a; }
.resume { width: 100%; }
.header { text-align: center; margin: 0 0 ${t.sectionGap}; break-inside: avoid; page-break-inside: avoid; }
.name { margin: 0; font-size: ${t.nameSize}; font-weight: 700; letter-spacing: 0.01em; line-height: 1.15; color: #111418; }
.headline { margin: 0.6mm 0 0; font-size: ${t.headlineSize}; font-weight: 500; color: #3b4148; }
.contact { margin: 0.9mm 0 0; font-size: ${t.metaSize}; color: #3b4148; }
.contact .sep { color: #8c959f; padding: 0 1.4mm; }
.contact a { color: #0b4f8a; }
.section { margin: 0 0 ${t.sectionGap}; }
.section:last-child { margin-bottom: 0; }
.section-title {
  margin: 0 0 ${t.headingGap};
  padding: 0 0 0.5mm;
  font-size: ${t.headingSize};
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #111418;
  border-bottom: 0.6pt solid #c9d1d9;
  break-after: avoid;
  page-break-after: avoid;
}
.summary p + p { margin-top: 0.8mm; }
.entry { margin: 0 0 ${t.entryGap}; break-inside: avoid; page-break-inside: avoid; }
.entry:last-child { margin-bottom: 0; }
.entry-row { display: flex; justify-content: space-between; align-items: baseline; gap: 3mm; }
.entry-title { font-weight: 700; color: #111418; }
.entry-sub { color: #3b4148; }
.entry-sub .sep, .entry-title .sep { color: #8c959f; padding: 0 1mm; font-weight: 400; }
.entry-meta { flex-shrink: 0; text-align: right; color: #57606a; white-space: nowrap; }
.entry-meta a { color: #0b4f8a; }
.tech { color: #3b4148; }
.tech-label { font-weight: 600; }
.skills { margin: 0; padding: 0; list-style: none; }
.skills li { margin: 0 0 ${t.bulletGap}; break-inside: avoid; page-break-inside: avoid; }
.skill-category { font-weight: 700; color: #111418; }
`.trim();
}

/* -------------------------------------------------------------------------- */
/*                                  Rendering                                 */
/* -------------------------------------------------------------------------- */

const SEPARATOR = '<span class="sep" aria-hidden="true">|</span>';
const DATE_DASH = " – ";

/** Renders a link only when its URL passes the http(s) allow-list; otherwise plain text. */
function renderSafeLink(label: string, url: string | undefined): string {
  const safe = url === undefined ? undefined : SafeHttpUrlSchema.safeParse(url);
  if (safe === undefined || !safe.success) return escapeHtml(label);
  return `<a href="${escapeHtml(safe.data)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function renderDateRange(startDate: string | undefined, endDate: string | undefined): string {
  if (startDate !== undefined && endDate !== undefined) {
    return `${escapeHtml(startDate)}${DATE_DASH}${escapeHtml(endDate)}`;
  }
  return escapeHtml(startDate ?? endDate ?? "");
}

function renderBullets(bullets: readonly AssembledBullet[]): string {
  if (bullets.length === 0) return "";
  const items = bullets.map((bullet) => `<li>${escapeHtml(bullet.tailoredText)}</li>`).join("");
  return `<ul class="bullets">${items}</ul>`;
}

function renderSection(className: string, title: string, body: string): string {
  return `<section class="section ${className}"><h2 class="section-title">${escapeHtml(title)}</h2>${body}</section>`;
}

function renderHeader(resume: AssembledResume): string {
  const contactParts = [
    escapeHtml(resume.email),
    escapeHtml(resume.phone),
    escapeHtml(resume.location),
    ...resume.links.map((link: ProfileLink) => renderSafeLink(link.label, link.url)),
  ];
  return [
    '<header class="header">',
    `<h1 class="name">${escapeHtml(resume.fullName)}</h1>`,
    `<p class="headline">${escapeHtml(resume.headline)}</p>`,
    `<p class="contact">${contactParts.join(SEPARATOR)}</p>`,
    "</header>",
  ].join("");
}

function renderSummary(summary: string): string {
  const paragraphs = summary
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => `<p>${escapeHtml(line)}</p>`);
  if (paragraphs.length === 0) return "";
  return renderSection("summary", "Summary", paragraphs.join(""));
}

function renderEducationEntry(entry: EducationEntry): string {
  const degree = `${escapeHtml(entry.degree)}, ${escapeHtml(entry.field)}`;
  const gpa = entry.gpa === undefined ? "" : `${SEPARATOR}GPA: ${escapeHtml(entry.gpa)}`;
  const highlights =
    entry.highlights.length === 0
      ? ""
      : `<ul class="bullets">${entry.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul>`;
  return [
    '<div class="entry">',
    `<div class="entry-row"><span class="entry-title">${escapeHtml(entry.institution)}</span><span class="entry-meta">${escapeHtml(entry.location)}</span></div>`,
    `<div class="entry-row"><span class="entry-sub">${degree}${gpa}</span><span class="entry-meta">${renderDateRange(entry.startDate, entry.endDate)}</span></div>`,
    highlights,
    "</div>",
  ].join("");
}

function renderSkillGroup(group: SkillGroup): string {
  return `<li><span class="skill-category">${escapeHtml(group.category)}:</span> ${group.items.map(escapeHtml).join(", ")}</li>`;
}

function renderExperienceEntry(entry: AssembledExperience): string {
  return [
    '<div class="entry">',
    `<div class="entry-row"><span class="entry-title">${escapeHtml(entry.role)}</span><span class="entry-meta">${renderDateRange(entry.startDate, entry.endDate)}</span></div>`,
    `<div class="entry-row"><span class="entry-sub">${escapeHtml(entry.company)}</span><span class="entry-meta">${escapeHtml(entry.location)}</span></div>`,
    renderBullets(entry.bullets),
    "</div>",
  ].join("");
}

function renderProjectEntry(project: AssembledProject): string {
  const titleParts = [`<span class="entry-title">${escapeHtml(project.name)}</span>`];
  if (project.subtitle !== undefined) {
    titleParts.push(`<span class="entry-sub">${escapeHtml(project.subtitle)}</span>`);
  }

  const metaParts: string[] = [];
  if (project.url !== undefined) metaParts.push(renderSafeLink("Link", project.url));
  const dates = renderDateRange(project.startDate, project.endDate);
  if (dates.length > 0) metaParts.push(dates);
  const meta =
    metaParts.length === 0 ? "" : `<span class="entry-meta">${metaParts.join(SEPARATOR)}</span>`;

  const tech =
    project.techStack.length === 0
      ? ""
      : `<div class="tech"><span class="tech-label">Tech:</span> ${project.techStack.map(escapeHtml).join(", ")}</div>`;

  return [
    '<div class="entry">',
    `<div class="entry-row"><span>${titleParts.join(SEPARATOR)}</span>${meta}</div>`,
    tech,
    renderBullets(project.bullets),
    "</div>",
  ].join("");
}

export interface RenderResumeHtmlOptions {
  density?: LayoutDensity;
}

/**
 * Renders an assembled resume as a self-contained, single-column, print-first
 * A4 HTML document. Output is deterministic for a given input and density.
 */
export function renderResumeHtml(
  resume: AssembledResume,
  options?: RenderResumeHtmlOptions,
): string {
  const parsed = AssembledResumeSchema.parse(resume);
  const density = LayoutDensitySchema.parse(options?.density ?? "normal");

  const sections = [
    renderHeader(parsed),
    renderSummary(parsed.summary),
    parsed.education.length === 0
      ? ""
      : renderSection(
          "education",
          "Education",
          parsed.education.map(renderEducationEntry).join(""),
        ),
    parsed.skills.length === 0
      ? ""
      : renderSection(
          "skills-section",
          "Technical Skills",
          `<ul class="skills">${parsed.skills.map(renderSkillGroup).join("")}</ul>`,
        ),
    parsed.experience.length === 0
      ? ""
      : renderSection(
          "experience",
          "Experience",
          parsed.experience.map(renderExperienceEntry).join(""),
        ),
    parsed.projects.length === 0
      ? ""
      : renderSection("projects", "Projects", parsed.projects.map(renderProjectEntry).join("")),
  ].filter((section) => section.length > 0);

  return [
    "<!DOCTYPE html>",
    `<html lang="en" data-density="${escapeHtml(density)}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(`${parsed.fullName} - Resume`)}</title>`,
    `<style>${renderStyles(density)}</style>`,
    "</head>",
    `<body data-density="${escapeHtml(density)}">`,
    `<main class="resume">${sections.join("")}</main>`,
    "</body>",
    "</html>",
  ].join("\n");
}
