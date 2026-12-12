/**
 * Fully synthetic sample job posting used by the "Load Sample JD" shortcut and
 * tests. The company, URL and role are fictional.
 *
 * It deliberately mixes skills present in the demo profile with genuine gaps
 * (Kubernetes, GraphQL) and includes a citizenship/PR clause plus a graduation
 * year, so the gap analysis shows matched skills, missing skills and the
 * work-rights warning out of the box.
 */
export interface SampleApplicationJd {
  company: string;
  roleTitle: string;
  jobUrl: string;
  jdText: string;
}

export const SAMPLE_APPLICATION_JD: Readonly<SampleApplicationJd> = Object.freeze({
  company: "Harbourline Cloud Systems",
  roleTitle: "Software Engineering Intern (Full-Stack & AI)",
  jobUrl: "https://careers.harbourline-example.com/jobs/swe-intern-2026",
  jdText: [
    "Software Engineering Intern (Full-Stack & AI)",
    "Location: Sydney, NSW (Hybrid) - 12-week paid summer internship",
    "",
    "About the role",
    "Harbourline Cloud Systems builds workflow software for Australian logistics and healthcare teams. As an intern you will join a product squad shipping customer-facing features end to end, with weekly mentoring from senior engineers.",
    "",
    "What you'll do",
    "- Build and ship user-facing features across our web app and internal services.",
    "- Design and document REST APIs consumed by web and mobile clients.",
    "- Write automated tests and take part in code reviews.",
    "- Help prototype assistant features that summarise shipment exceptions for operators.",
    "",
    "Requirements",
    "- Strong fundamentals in TypeScript and modern React.",
    "- Experience building web apps with Next.js and Node.js.",
    "- Working knowledge of PostgreSQL and designing REST APIs.",
    "- Comfortable with Git workflows and writing tests with Vitest.",
    "- Familiarity with Docker and deploying services to Kubernetes.",
    "- Exposure to GraphQL schema design.",
    "",
    "Nice to have",
    "- Python for scripting or data tooling.",
    "- Redis caching or pub/sub patterns.",
    "- Experience integrating LLM APIs into product features.",
    "- Infrastructure as code with Terraform on AWS.",
    "",
    "Work rights",
    "Applicants must be Australian citizens or permanent residents (PR) and graduating in 2026.",
    "",
    "How to apply",
    "Submit your resume and a short note about a project you are proud of.",
  ].join("\n"),
});
