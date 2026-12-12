import { Briefcase, FileCheck2, ShieldCheck } from "lucide-react";

const features = [
  {
    icon: Briefcase,
    title: "Structured JD analysis",
    description: "Extract requirements and work-rights signals, then measure skill coverage.",
  },
  {
    icon: ShieldCheck,
    title: "Grounded tailoring",
    description: "Every tailored bullet traces back to your master profile. No fabrication.",
  },
  {
    icon: FileCheck2,
    title: "One-page PDF export",
    description: "ATS-friendly A4 layout verified to fit on a single page before export.",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-10 px-6 py-16">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">Application Copilot</h1>
        <p className="max-w-2xl text-lg text-slate-600">
          A local-first, human-in-the-loop copilot for tailoring resumes and tracking job
          applications.
        </p>
      </header>
      <section className="grid gap-4 sm:grid-cols-3">
        {features.map(({ icon: Icon, title, description }) => (
          <article
            key={title}
            className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
          >
            <Icon className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <h2 className="font-medium">{title}</h2>
            <p className="text-sm text-slate-600">{description}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
