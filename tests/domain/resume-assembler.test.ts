import { describe, expect, it } from "vitest";
import { assembleResume } from "@/domain/resume-assembler";
import type { MasterProfile, TailoredSelection } from "@/domain/schemas";
import { loadDemoProfile } from "../fixtures";

function fullSelection(profile: MasterProfile): TailoredSelection {
  return {
    summary: "Full-stack engineer focused on reliable TypeScript services.",
    selectedSkillGroups: profile.skills.slice(0, 2),
    selectedExperience: profile.experience.map((entry) => ({
      sourceEntryId: entry.id,
      bullets: entry.bullets.map((bullet) => ({
        sourceBulletId: bullet.id,
        tailoredText: `Tailored: ${bullet.text}`,
      })),
    })),
    selectedProjects: profile.projects.map((entry) => ({
      sourceEntryId: entry.id,
      bullets: entry.bullets.map((bullet) => ({
        sourceBulletId: bullet.id,
        tailoredText: bullet.text,
      })),
    })),
  };
}

describe("assembleResume", () => {
  it("injects every locked field verbatim from the profile", () => {
    const profile = loadDemoProfile();
    const { resume, issues } = assembleResume(profile, fullSelection(profile));

    expect(issues).toEqual([]);
    expect(resume.fullName).toBe(profile.fullName);
    expect(resume.headline).toBe(profile.headline);
    expect(resume.email).toBe(profile.email);
    expect(resume.phone).toBe(profile.phone);
    expect(resume.location).toBe(profile.location);
    expect(resume.links).toEqual(profile.links);
    expect(resume.education).toEqual(profile.education);

    const [experience] = resume.experience;
    const [sourceExperience] = profile.experience;
    expect(experience).toMatchObject({
      sourceEntryId: sourceExperience?.id,
      company: sourceExperience?.company,
      role: sourceExperience?.role,
      location: sourceExperience?.location,
      startDate: sourceExperience?.startDate,
      endDate: sourceExperience?.endDate,
    });

    resume.projects.forEach((project, index) => {
      const source = profile.projects[index];
      expect(project).toMatchObject({
        sourceEntryId: source?.id,
        name: source?.name,
        subtitle: source?.subtitle,
        url: source?.url,
        techStack: source?.techStack,
        startDate: source?.startDate,
        endDate: source?.endDate,
      });
    });
  });

  it("returns fresh copies that do not alias the profile", () => {
    const profile = loadDemoProfile();
    const { resume } = assembleResume(profile, fullSelection(profile));
    resume.links[0]!.label = "Changed";
    resume.education[0]!.highlights.push("Invented award");
    resume.projects[0]!.techStack.push("Kubernetes");
    expect(profile.links[0]?.label).toBe("GitHub");
    expect(profile.education[0]?.highlights).toHaveLength(2);
    expect(profile.projects[0]?.techStack).not.toContain("Kubernetes");
  });

  it("attaches the exact original text to every bullet", () => {
    const profile = loadDemoProfile();
    const { resume } = assembleResume(profile, fullSelection(profile));
    const sourceText = new Map(
      [...profile.experience, ...profile.projects].flatMap((entry) =>
        entry.bullets.map((bullet) => [bullet.id, bullet.text] as const),
      ),
    );
    const bullets = [...resume.experience, ...resume.projects].flatMap((entry) => entry.bullets);
    expect(bullets).toHaveLength(9);
    for (const bullet of bullets) {
      expect(bullet.originalText).toBe(sourceText.get(bullet.sourceBulletId));
    }
    expect(resume.experience[0]?.bullets[0]?.tailoredText).toMatch(/^Tailored: /);
  });

  it("copies the summary and skill groups", () => {
    const profile = loadDemoProfile();
    const { resume } = assembleResume(profile, fullSelection(profile));
    expect(resume.summary).toBe("Full-stack engineer focused on reliable TypeScript services.");
    expect(resume.skills).toEqual(profile.skills.slice(0, 2));
  });

  it("reports and skips unknown and swapped entry ids", () => {
    const profile = loadDemoProfile();
    const selection = fullSelection(profile);
    selection.selectedExperience.push(
      { sourceEntryId: "exp-missing", bullets: [] },
      { sourceEntryId: "proj-1", bullets: [] },
    );
    selection.selectedProjects.push({ sourceEntryId: "exp-1", bullets: [] });

    const { resume, issues } = assembleResume(profile, selection);
    expect(resume.experience.map((entry) => entry.sourceEntryId)).toEqual(["exp-1"]);
    expect(resume.projects.map((entry) => entry.sourceEntryId)).toEqual(["proj-1", "proj-2"]);
    expect(issues).toHaveLength(3);
    expect(issues.map((issue) => issue.token)).toEqual(["exp-missing", "proj-1", "exp-1"]);
    for (const issue of issues) {
      expect(issue).toMatchObject({ severity: "error", code: "INVALID_SOURCE_ID" });
    }
    expect(issues[1]?.field).toBe("selectedExperience[2].sourceEntryId");
  });

  it("reports and skips duplicate entry ids", () => {
    const profile = loadDemoProfile();
    const selection = fullSelection(profile);
    selection.selectedProjects.push({ sourceEntryId: "proj-2", bullets: [] });
    selection.selectedExperience.push({ sourceEntryId: "exp-1", bullets: [] });

    const { resume, issues } = assembleResume(profile, selection);
    expect(resume.projects).toHaveLength(2);
    expect(resume.experience).toHaveLength(1);
    expect(issues.map((issue) => [issue.code, issue.token])).toEqual([
      ["INVALID_SOURCE_ID", "exp-1"],
      ["INVALID_SOURCE_ID", "proj-2"],
    ]);
  });

  it("reports and skips unknown, foreign and duplicate bullet ids", () => {
    const profile = loadDemoProfile();
    const selection = fullSelection(profile);
    selection.selectedExperience[0]!.bullets.push(
      { sourceBulletId: "exp-1-b99", tailoredText: "Invented bullet" },
      { sourceBulletId: "proj-1-b1", tailoredText: "Bullet from another entry" },
      { sourceBulletId: "exp-1-b1", tailoredText: "Duplicate bullet" },
    );

    const { resume, issues } = assembleResume(profile, selection);
    expect(resume.experience[0]?.bullets.map((bullet) => bullet.sourceBulletId)).toEqual([
      "exp-1-b1",
      "exp-1-b2",
      "exp-1-b3",
    ]);
    // proj-1-b1 still appears once, under its own project.
    expect(resume.projects[0]?.bullets.map((bullet) => bullet.sourceBulletId)).toContain(
      "proj-1-b1",
    );
    expect(issues).toHaveLength(3);
    expect(issues.map((issue) => issue.sourceBulletId)).toEqual([
      "exp-1-b99",
      "proj-1-b1",
      "exp-1-b1",
    ]);
    expect(issues.map((issue) => issue.message)).toEqual([
      expect.stringMatching(/Unknown source bullet id/),
      expect.stringMatching(/belongs to entry "proj-1"/),
      expect.stringMatching(/Duplicate source bullet id/),
    ]);
    for (const issue of issues) {
      expect(issue).toMatchObject({ severity: "error", code: "INVALID_SOURCE_ID" });
      expect(issue.token).toBe(issue.sourceBulletId);
    }
  });

  it("rejects a bullet moved to a different project without consuming its id", () => {
    const profile = loadDemoProfile();
    const selection = fullSelection(profile);
    // The foreign bullet is rejected before it is counted as used, so its real entry keeps it.
    selection.selectedProjects[1]!.bullets.unshift({
      sourceBulletId: "proj-1-b2",
      tailoredText: "Moved bullet",
    });
    const { issues } = assembleResume(profile, selection);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.message).toMatch(/belongs to entry "proj-1"/);
  });
});
