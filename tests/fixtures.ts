import demoProfileJson from "../fixtures/demo-profile.json";
import {
  MasterProfileSchema,
  type AssembledResume,
  type GroundingReport,
  type MasterProfile,
} from "@/domain/schemas";

/** Fresh deep copy of the demo profile, safe to mutate in tests. */
export function loadDemoProfile(): MasterProfile {
  return MasterProfileSchema.parse(structuredClone(demoProfileJson));
}

export function buildAssembledResume(profile: MasterProfile = loadDemoProfile()): AssembledResume {
  return {
    fullName: profile.fullName,
    headline: profile.headline,
    email: profile.email,
    phone: profile.phone,
    location: profile.location,
    links: profile.links,
    education: profile.education,
    summary: "Full-stack engineer focused on reliable TypeScript services.",
    skills: profile.skills.slice(0, 2),
    experience: profile.experience.map((entry) => ({
      sourceEntryId: entry.id,
      company: entry.company,
      role: entry.role,
      location: entry.location,
      startDate: entry.startDate,
      endDate: entry.endDate,
      bullets: entry.bullets.map((bullet) => ({
        sourceBulletId: bullet.id,
        originalText: bullet.text,
        tailoredText: bullet.text,
      })),
    })),
    projects: profile.projects.map((entry) => ({
      sourceEntryId: entry.id,
      name: entry.name,
      subtitle: entry.subtitle,
      url: entry.url,
      techStack: entry.techStack,
      startDate: entry.startDate,
      endDate: entry.endDate,
      bullets: entry.bullets.map((bullet) => ({
        sourceBulletId: bullet.id,
        originalText: bullet.text,
        tailoredText: bullet.text,
      })),
    })),
  };
}

export function buildGroundingReport(): GroundingReport {
  return {
    passed: true,
    errorCount: 0,
    warningCount: 1,
    issues: [
      {
        severity: "warning",
        code: "UNKNOWN_SKILL",
        field: "skills[0].items[2]",
        message: "Skill is not present in the master profile",
        token: "Kubernetes",
      },
    ],
  };
}
