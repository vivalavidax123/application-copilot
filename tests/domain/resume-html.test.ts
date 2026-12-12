import { describe, expect, it } from "vitest";
import { escapeHtml, renderResumeHtml } from "@/domain/resume-html";
import type { AssembledProject, AssembledResume } from "@/domain/schemas";
import { buildAssembledResume } from "../fixtures";

const XSS = "<script>alert(1)</script>";
const ESCAPED_XSS = "&lt;script&gt;alert(1)&lt;/script&gt;";

/** Strips the <style> block so assertions only inspect rendered markup. */
function markup(html: string): string {
  return html.replace(/<style>[\s\S]*?<\/style>/, "");
}

function sectionTitles(html: string): string[] {
  return [...html.matchAll(/<h2 class="section-title">([^<]*)<\/h2>/g)].map((m) => m[1] ?? "");
}

function project(overrides: Partial<AssembledProject>): AssembledProject {
  return {
    sourceEntryId: "proj-x",
    name: "Widget",
    techStack: [],
    bullets: [
      { sourceBulletId: "proj-x-b1", originalText: "Built it.", tailoredText: "Built it." },
    ],
    ...overrides,
  };
}

function projectEntryHtml(html: string): string {
  const start = html.indexOf('<section class="section projects">');
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf("</section>", start));
}

describe("escapeHtml", () => {
  it.each([
    ["&", "&amp;"],
    ["<", "&lt;"],
    [">", "&gt;"],
    ['"', "&quot;"],
    ["'", "&#39;"],
    ["C++", "C++"],
    ["C#", "C#"],
    ["R&D", "R&amp;D"],
    [XSS, ESCAPED_XSS],
    [`a "quoted" 'word' & <b>`, "a &quot;quoted&quot; &#39;word&#39; &amp; &lt;b&gt;"],
  ])("escapes %j", (input, expected) => {
    expect(escapeHtml(input)).toBe(expected);
  });

  it("escapes ampersands exactly once", () => {
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });
});

describe("renderResumeHtml document structure", () => {
  it("renders the synthetic resume deterministically", () => {
    const resume = buildAssembledResume();
    expect(renderResumeHtml(resume)).toBe(renderResumeHtml(buildAssembledResume()));
    expect(renderResumeHtml(resume, { density: "compact" })).toBe(
      renderResumeHtml(buildAssembledResume(), { density: "compact" }),
    );
  });

  it("defaults to normal density and produces distinct density styling", () => {
    const resume = buildAssembledResume();
    const defaultHtml = renderResumeHtml(resume);
    const normal = renderResumeHtml(resume, { density: "normal" });
    const compact = renderResumeHtml(resume, { density: "compact" });

    expect(defaultHtml).toBe(normal);
    expect(normal).not.toBe(compact);
    expect(normal).toContain('<html lang="en" data-density="normal">');
    expect(normal).toContain('<body data-density="normal">');
    expect(compact).toContain('<html lang="en" data-density="compact">');
    expect(compact).toContain('<body data-density="compact">');
    expect(normal).toContain("font-size: 9.5pt");
    expect(compact).toContain("font-size: 8.6pt");
    expect(normal).toMatch(/@page \{ size: A4; margin: 11\.5mm 12mm; \}/);
    expect(compact).toMatch(/@page \{ size: A4; margin: 8\.5mm 9mm; \}/);
  });

  it("emits a print-first A4 HTML5 document", () => {
    const html = renderResumeHtml(buildAssembledResume());
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en"')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("body {\n  margin: 0;\n  padding: 0;");
    expect(html).toContain("print-color-adjust: exact;");
    expect(html).toContain("-webkit-print-color-adjust: exact;");
    expect(html).toContain("break-inside: avoid; page-break-inside: avoid;");
    expect(html).toContain("break-after: avoid;");
    expect(html).toContain(
      '"Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
    );
  });

  it("renders every section of the synthetic resume in order", () => {
    const resume = buildAssembledResume();
    const html = renderResumeHtml(resume);
    expect(sectionTitles(html)).toEqual([
      "Summary",
      "Education",
      "Technical Skills",
      "Experience",
      "Projects",
    ]);
    expect(html).toContain('<h1 class="name">Alex Chen</h1>');
    expect(html).toContain("alex.chen@example.com");
    expect(html).toContain("+61 400 000 000");
    expect(html).toContain(
      '<a href="https://github.com/alex-chen-demo" target="_blank" rel="noopener noreferrer">GitHub</a>',
    );
    expect(html).toContain("Bachelor of Science, Computer Science");
    expect(html).toContain("GPA: 3.8 / 4.0");
    expect(html).toContain("Feb 2023 – Nov 2026 (Expected)");
    expect(html).toContain(
      '<span class="skill-category">Languages:</span> TypeScript, JavaScript, Python, SQL, Java',
    );
    expect(html).toContain("Software Engineering Intern");
    expect(html).toContain("Dec 2024 – Feb 2025");
    expect(html).toContain('<span class="tech-label">Tech:</span> Python, FastAPI, PostgreSQL');
    expect(html).toContain(
      '<a href="https://github.com/alex-chen-demo/studymate" target="_blank" rel="noopener noreferrer">Link</a>',
    );
    for (const bullet of resume.experience.flatMap((entry) => entry.bullets)) {
      expect(html).toContain(`<li>${escapeHtml(bullet.tailoredText)}</li>`);
    }
  });

  it("splits a multiline summary into escaped paragraphs and drops blank lines", () => {
    const resume = buildAssembledResume();
    resume.summary = "First line & more\r\n\n   \nSecond <line>\nThird";
    const html = renderResumeHtml(resume);
    expect(html).toContain(
      '<h2 class="section-title">Summary</h2><p>First line &amp; more</p><p>Second &lt;line&gt;</p><p>Third</p></section>',
    );
  });

  it("validates its inputs", () => {
    const resume = buildAssembledResume();
    expect(() => renderResumeHtml({ ...resume, fullName: "" })).toThrow();
    expect(() => renderResumeHtml(resume, { density: "tiny" as unknown as "normal" })).toThrow();
  });
});

describe("renderResumeHtml escaping", () => {
  function hostileResume(): AssembledResume {
    const payload = `${XSS} C++ C# R&D "double" 'single'`;
    const resume = buildAssembledResume();
    resume.fullName = payload;
    resume.headline = payload;
    resume.phone = payload;
    resume.location = payload;
    resume.summary = `${payload}\n${payload}`;
    resume.links = [{ label: payload, url: 'https://example.com/?a=1&b="2"\'' }];
    resume.education = [
      {
        id: "edu-x",
        institution: payload,
        degree: payload,
        field: payload,
        location: payload,
        startDate: payload,
        endDate: payload,
        gpa: payload,
        highlights: [payload],
      },
    ];
    resume.skills = [{ category: payload, items: [payload, "C++", "C#"] }];
    resume.experience = [
      {
        sourceEntryId: "exp-x",
        company: payload,
        role: payload,
        location: payload,
        startDate: payload,
        endDate: payload,
        bullets: [{ sourceBulletId: "exp-x-b1", originalText: payload, tailoredText: payload }],
      },
    ];
    resume.projects = [
      project({
        name: payload,
        subtitle: payload,
        url: "https://example.com/p?x=<y>",
        techStack: [payload],
        startDate: payload,
        endDate: payload,
        bullets: [{ sourceBulletId: "proj-x-b1", originalText: payload, tailoredText: payload }],
      }),
    ];
    return resume;
  }

  it("never emits raw markup from any resume field", () => {
    const html = markup(renderResumeHtml(hostileResume()));
    expect(html).not.toContain("<script");
    expect(html).not.toContain("</script>");
    expect(html).not.toMatch(/R&D/);
    expect(html).not.toMatch(/"double"/);
    expect(html).not.toMatch(/'single'/);
    expect(html).toContain(ESCAPED_XSS);
    expect(html).toContain("C++ C# R&amp;D &quot;double&quot; &#39;single&#39;");
  });

  it("escapes every field location", () => {
    const html = renderResumeHtml(hostileResume());
    const escaped = escapeHtml(`${XSS} C++ C# R&D "double" 'single'`);
    const expectedFragments = [
      `<title>${escaped} - Resume</title>`,
      `<h1 class="name">${escaped}</h1>`,
      `<p class="headline">${escaped}</p>`,
      `<p>${escaped}</p><p>${escaped}</p>`,
      `rel="noopener noreferrer">${escaped}</a>`,
      `<span class="entry-title">${escaped}</span>`,
      `${escaped}, ${escaped}<span class="sep" aria-hidden="true">|</span>GPA: ${escaped}`,
      `<span class="skill-category">${escaped}:</span> ${escaped}, C++, C#`,
      `<span class="entry-sub">${escaped}</span>`,
      `<li>${escaped}</li>`,
      `<span class="tech-label">Tech:</span> ${escaped}`,
    ];
    for (const fragment of expectedFragments) {
      expect(html).toContain(fragment);
    }
  });

  it("escapes characters inside href attributes", () => {
    const html = renderResumeHtml(hostileResume());
    expect(html).toContain('href="https://example.com/?a=1&amp;b=&quot;2&quot;&#39;"');
    expect(html).toContain('href="https://example.com/p?x=&lt;y&gt;"');
  });
});

describe("renderResumeHtml URL safety", () => {
  const unsafeUrls = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
  ];

  it.each(unsafeUrls)("rejects unsafe profile link %j", (url) => {
    const resume = buildAssembledResume();
    resume.links = [{ label: "Evil", url }];
    expect(() => renderResumeHtml(resume)).toThrow();
  });

  it.each(unsafeUrls)("rejects unsafe project url %j", (url) => {
    const resume = buildAssembledResume();
    resume.projects[0]!.url = url;
    expect(() => renderResumeHtml(resume)).toThrow();
  });

  it("only emits http(s) hrefs", () => {
    const html = renderResumeHtml(buildAssembledResume());
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(href).toMatch(/^https?:\/\//);
    }
    expect(html.toLowerCase()).not.toContain("javascript:");
    expect(html.toLowerCase()).not.toContain("data:");
  });
});

describe("renderResumeHtml is self-contained", () => {
  it.each(["normal", "compact"] as const)("contains no external resources (%s)", (density) => {
    const html = renderResumeHtml(buildAssembledResume(), { density });
    const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    expect(style.length).toBeGreaterThan(0);
    expect(style).not.toMatch(/https?:/);
    expect(style).not.toContain("url(");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("cdn.");
    expect(html).not.toContain('<img src="http');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<link");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("@import");
  });

  it.each(["normal", "compact"] as const)(
    "styles every separator globally with spacing and colour (%s)",
    (density) => {
      const html = renderResumeHtml(buildAssembledResume(), { density });
      const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
      const baseRule = style.match(/(?:^|\n)\.sep\s*\{([^}]*)\}/)?.[1] ?? "";
      expect(baseRule).toMatch(/padding:\s*0\s+[\d.]+mm/);
      expect(baseRule).toMatch(/color:\s*#[0-9a-f]{3,6}/i);
      expect(style).toMatch(/\.entry-row \.sep\s*\{[^}]*padding:\s*0\s+[\d.]+mm/);
      // Project headings and .entry-meta separators rely on the base rule.
      expect(html).toMatch(/<span><span class="entry-title">[^<]+<\/span><span class="sep"/);
      expect(html).toMatch(/<span class="entry-meta">[\s\S]*?<span class="sep"/);
    },
  );
});

describe("renderResumeHtml optional content", () => {
  it("omits empty optional sections and the links in the contact row", () => {
    const resume = buildAssembledResume();
    resume.education = [];
    resume.skills = [];
    resume.experience = [];
    resume.projects = [];
    resume.links = [];
    const html = renderResumeHtml(resume);

    expect(sectionTitles(html)).toEqual(["Summary"]);
    expect(html).not.toContain("<a ");
    expect(html).toContain(
      '<p class="contact">alex.chen@example.com<span class="sep" aria-hidden="true">|</span>+61 400 000 000<span class="sep" aria-hidden="true">|</span>Sydney, NSW, Australia</p>',
    );
  });

  it("omits empty education highlights, missing GPA and empty bullet lists", () => {
    const resume = buildAssembledResume();
    resume.education = [{ ...resume.education[0]!, highlights: [], gpa: undefined }];
    resume.experience = [{ ...resume.experience[0]!, bullets: [] }];
    resume.projects = [project({ bullets: [] })];
    const html = renderResumeHtml(resume);

    expect(html).not.toContain("GPA");
    expect(html).not.toContain('<ul class="bullets"');
    expect(html).not.toContain("<ul></ul>");
    // The only remaining list is the skills list.
    expect(html.match(/<ul/g)).toEqual(["<ul"]);
    expect(html).toContain('<ul class="skills">');
  });

  it("renders a project with no subtitle, url, dates or tech stack without separators", () => {
    const resume = buildAssembledResume();
    resume.projects = [project({})];
    const section = projectEntryHtml(renderResumeHtml(resume));

    expect(section).toContain(
      '<div class="entry-row"><span><span class="entry-title">Widget</span></span></div>',
    );
    expect(section).not.toContain('class="sep"');
    expect(section).not.toContain("entry-meta");
    expect(section).not.toContain("Tech:");
    expect(section).not.toContain("–");
    expect(section).not.toContain("<a ");
  });

  it.each([
    [{ startDate: "Mar 2025" }, "Mar 2025"],
    [{ endDate: "Jun 2025" }, "Jun 2025"],
    [{ startDate: "Mar 2025", endDate: "Jun 2025" }, "Mar 2025 – Jun 2025"],
  ])("renders partial project dates %j cleanly", (dates, expected) => {
    const resume = buildAssembledResume();
    resume.projects = [project(dates)];
    const section = projectEntryHtml(renderResumeHtml(resume));
    expect(section).toContain(`<span class="entry-meta">${expected}</span>`);
    expect(section).not.toMatch(/–\s*</);
    expect(section).not.toMatch(/>\s*–/);
  });

  it("renders subtitle, url and dates with separators only between present parts", () => {
    const resume = buildAssembledResume();
    resume.projects = [
      project({ subtitle: "Tooling", url: "https://example.com/w", endDate: "2025" }),
    ];
    const section = projectEntryHtml(renderResumeHtml(resume));
    expect(section).toContain(
      '<span class="entry-title">Widget</span><span class="sep" aria-hidden="true">|</span><span class="entry-sub">Tooling</span>',
    );
    expect(section).toContain(
      '<span class="entry-meta"><a href="https://example.com/w" target="_blank" rel="noopener noreferrer">Link</a><span class="sep" aria-hidden="true">|</span>2025</span>',
    );
  });
});
