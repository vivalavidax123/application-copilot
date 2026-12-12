import {
  AssembledResumeSchema,
  type AssembledBullet,
  type AssembledExperience,
  type AssembledProject,
  type AssembledResume,
  type BulletItem,
  type GroundingIssue,
  type MasterProfile,
  type TailoredSelection,
} from "./schemas";

type Section = "selectedExperience" | "selectedProjects";

interface BulletOwner {
  section: "experience" | "projects";
  entryId: string;
  bullet: BulletItem;
}

function invalidSource(
  field: string,
  message: string,
  token: string,
  sourceBulletId?: string,
): GroundingIssue {
  const issue: GroundingIssue = {
    severity: "error",
    code: "INVALID_SOURCE_ID",
    field,
    message,
    token,
  };
  if (sourceBulletId !== undefined) issue.sourceBulletId = sourceBulletId;
  return issue;
}

/**
 * Builds a resume from a tailored selection. Every locked field is copied from
 * the profile; invalid or duplicate source ids are reported and skipped.
 */
export function assembleResume(
  profile: MasterProfile,
  selection: TailoredSelection,
): { resume: AssembledResume; issues: GroundingIssue[] } {
  const issues: GroundingIssue[] = [];

  const experienceById = new Map(profile.experience.map((entry) => [entry.id, entry]));
  const projectById = new Map(profile.projects.map((entry) => [entry.id, entry]));

  const bulletOwners = new Map<string, BulletOwner>();
  for (const entry of profile.experience) {
    for (const bullet of entry.bullets) {
      bulletOwners.set(bullet.id, { section: "experience", entryId: entry.id, bullet });
    }
  }
  for (const entry of profile.projects) {
    for (const bullet of entry.bullets) {
      bulletOwners.set(bullet.id, { section: "projects", entryId: entry.id, bullet });
    }
  }

  const usedBulletIds = new Set<string>();

  const assembleBullets = (
    section: Section,
    entryIndex: number,
    entryId: string,
    bullets: TailoredSelection["selectedExperience"][number]["bullets"],
  ): AssembledBullet[] => {
    const assembled: AssembledBullet[] = [];
    bullets.forEach((bullet, bulletIndex) => {
      const field = `${section}[${entryIndex}].bullets[${bulletIndex}].sourceBulletId`;
      const id = bullet.sourceBulletId;
      const owner = bulletOwners.get(id);
      if (owner === undefined) {
        issues.push(invalidSource(field, `Unknown source bullet id "${id}"`, id, id));
        return;
      }
      if (owner.entryId !== entryId) {
        issues.push(
          invalidSource(
            field,
            `Bullet "${id}" belongs to entry "${owner.entryId}", not "${entryId}"`,
            id,
            id,
          ),
        );
        return;
      }
      if (usedBulletIds.has(id)) {
        issues.push(invalidSource(field, `Duplicate source bullet id "${id}"`, id, id));
        return;
      }
      usedBulletIds.add(id);
      assembled.push({
        sourceBulletId: id,
        originalText: owner.bullet.text,
        tailoredText: bullet.tailoredText,
      });
    });
    return assembled;
  };

  const experience: AssembledExperience[] = [];
  const seenExperience = new Set<string>();
  selection.selectedExperience.forEach((selected, index) => {
    const field = `selectedExperience[${index}].sourceEntryId`;
    const id = selected.sourceEntryId;
    const entry = experienceById.get(id);
    if (entry === undefined) {
      const hint = projectById.has(id) ? " (it is a project id)" : "";
      issues.push(invalidSource(field, `Unknown experience entry id "${id}"${hint}`, id));
      return;
    }
    if (seenExperience.has(id)) {
      issues.push(invalidSource(field, `Duplicate experience entry id "${id}"`, id));
      return;
    }
    seenExperience.add(id);
    experience.push({
      sourceEntryId: entry.id,
      company: entry.company,
      role: entry.role,
      location: entry.location,
      startDate: entry.startDate,
      endDate: entry.endDate,
      bullets: assembleBullets("selectedExperience", index, entry.id, selected.bullets),
    });
  });

  const projects: AssembledProject[] = [];
  const seenProjects = new Set<string>();
  selection.selectedProjects.forEach((selected, index) => {
    const field = `selectedProjects[${index}].sourceEntryId`;
    const id = selected.sourceEntryId;
    const entry = projectById.get(id);
    if (entry === undefined) {
      const hint = experienceById.has(id) ? " (it is an experience id)" : "";
      issues.push(invalidSource(field, `Unknown project entry id "${id}"${hint}`, id));
      return;
    }
    if (seenProjects.has(id)) {
      issues.push(invalidSource(field, `Duplicate project entry id "${id}"`, id));
      return;
    }
    seenProjects.add(id);
    const project: AssembledProject = {
      sourceEntryId: entry.id,
      name: entry.name,
      techStack: [...entry.techStack],
      bullets: assembleBullets("selectedProjects", index, entry.id, selected.bullets),
    };
    if (entry.subtitle !== undefined) project.subtitle = entry.subtitle;
    if (entry.url !== undefined) project.url = entry.url;
    if (entry.startDate !== undefined) project.startDate = entry.startDate;
    if (entry.endDate !== undefined) project.endDate = entry.endDate;
    projects.push(project);
  });

  const assembled: AssembledResume = {
    fullName: profile.fullName,
    headline: profile.headline,
    email: profile.email,
    phone: profile.phone,
    location: profile.location,
    links: structuredClone(profile.links),
    education: structuredClone(profile.education),
    summary: selection.summary,
    skills: structuredClone(selection.selectedSkillGroups),
    experience,
    projects,
  };

  return { resume: AssembledResumeSchema.parse(assembled), issues };
}
