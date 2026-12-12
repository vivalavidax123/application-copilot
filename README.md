# Application Copilot

A local-first, human-in-the-loop job application copilot. Paste a job description, see an honest gap analysis against your master profile, generate a tailored resume that can only contain facts you have already verified, review every change side by side, and export an ATS-friendly A4 PDF that is checked to fit on one page.

## Core Principles

- **Grounded tailoring**: identity, education, companies, roles, dates and project metadata are copied verbatim from the Master Profile. Tailoring can only select, reorder and reword existing bullets.
- **Anti-fabrication gate**: a deterministic grounding gate verifies every version before export. Unknown skills, untraceable metrics, invalid source ids and edited locked fields are reported, and versions with errors cannot be exported.
- **1-page A4 PDF guarantee**: resumes are rendered through headless Chromium with network access blocked, and the page count is verified before download. Overflow is reported with concrete fixes (compact density, trimming bullets) and multi-page export requires an explicit opt-in.
- **Local-first privacy**: profiles, applications and resume versions live in a local SQLite database under the gitignored `data/` directory. Only synthetic demo data is committed.

## Key Features

- **Master Profile Manager**: structured editor (identity, links, education, skills, aliases, experience, projects and bullets) plus a raw JSON editor, schema validation with field-level errors, and one-click reset to the synthetic demo profile.
- **Application Tracker & JD Gap Analysis**: KPI summary, status pipeline (`Saved`, `Applied`, `OA`, `Interview`, `Offer`, `Rejected`) with filters and inline updates, coverage scoring, matched and missing required and nice-to-have skills, work-rights warnings, graduation-year hints and truthful tailoring recommendations. A synthetic sample JD can be loaded in one click.
- **Tailoring & Diff Verification Workbench**: immutable, numbered resume versions; the original master-profile bullet next to each tailored bullet; editable summary, skills and bullets; and "Save New Verified Version", which re-runs the grounding gate on every human edit.
- **A4 Preview & 1-Page PDF Export**: sandboxed live preview with a strict Content Security Policy, normal and compact densities, page-count status, and gated export with actionable `GROUNDING_FAILED` and `LAYOUT_OVERFLOW` responses.
- **Light and dark themes**, responsive from 390px mobile to desktop, keyboard friendly (`Escape` closes dialogs and reverts inline edits).

## Architecture

```mermaid
flowchart LR
  UI["Web UI<br/>Next.js App Router + React"] --> API["API Route Handlers<br/>src/app/api/**"]
  API --> Services["API services<br/>src/lib/api/services.ts"]
  Services --> Domain
  subgraph Domain["Domain core (src/domain)"]
    Schemas["Zod schemas"]
    Gap["Gap analysis"]
    Assembler["Resume assembler"]
    Gate["Grounding gate"]
    Html["A4 HTML renderer"]
  end
  Services --> DB[("SQLite<br/>data/app.db")]
  Services --> LLM["LLM provider<br/>mock (offline) or Gemini"]
  Services --> PDF["Headless Chromium<br/>Playwright PDF + page count"]
```

Route handlers are thin wrappers around dependency-injectable service functions, so integration tests run every endpoint against an isolated temporary SQLite database, the offline mock provider and a fake PDF renderer.

### API Overview

| Method                  | Route                                                 | Purpose                                                   |
| ----------------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| `GET` / `PUT`           | `/api/profile`                                        | Read (auto-seeds the demo profile) or replace the profile |
| `POST`                  | `/api/profile/reset`                                  | Restore the synthetic demo profile                        |
| `GET` / `POST`          | `/api/applications`                                   | List (optional `?status=`) or create and auto-analyze     |
| `GET` / `PATCH` / `DEL` | `/api/applications/[id]`                              | Read details, update status/notes/dates, delete           |
| `POST`                  | `/api/applications/[id]/analyze`                      | Re-run JD extraction and gap analysis                     |
| `POST`                  | `/api/applications/[id]/tailor`                       | Generate a new grounded resume version                    |
| `POST`                  | `/api/applications/[id]/versions`                     | Save a human-edited version and re-run the grounding gate |
| `GET`                   | `/api/applications/[id]/versions/[versionId]/preview` | Sandboxed HTML preview (`?density=normal\|compact`)       |
| `POST`                  | `/api/applications/[id]/versions/[versionId]/pdf`     | Verify grounding and layout, then download the PDF        |

Every API response is sent with `Cache-Control: private, no-store`, and version routes verify that the version belongs to the requested application.

## Quick Start

Requirements: Node.js 20.9 or newer (CI runs Node.js 24).

```bash
npm install
npx playwright install chromium
npm run dev
```

Open <http://localhost:3000>. The app works fully offline with the default mock provider. To change settings, copy `.env.example` to `.env` and edit the values.

## Environment Variables

All variables are optional; defaults are listed in `.env.example`.

| Variable         | Default              | Description                                                |
| ---------------- | -------------------- | ---------------------------------------------------------- |
| `LLM_PROVIDER`   | `mock`               | `mock` (deterministic, offline) or `gemini`                |
| `GEMINI_API_KEY` | _(empty)_            | Required only when `LLM_PROVIDER=gemini`                   |
| `GEMINI_MODEL`   | `gemini-2.5-flash`   | Model used by the Gemini provider                          |
| `DATABASE_URL`   | `file:./data/app.db` | SQLite database location (relative paths resolve from cwd) |

If `LLM_PROVIDER=gemini` is set without a key, the tracker still loads, new applications are saved with their pasted JD, and analysis endpoints return `503` with a configuration message.

## Verification & Testing

```bash
npm run format:check   # Prettier
npm run lint           # ESLint
npm run typecheck      # TypeScript
npm test               # Vitest unit and integration tests
npm run build          # Production build
```

The PDF pipeline integration test launches headless Chromium, so run `npx playwright install chromium` first.

## Privacy & Non-Goals

- No scraping of authenticated job portals and no bypassing of anti-bot or CAPTCHA checks.
- No automatic form filling or application submission: you stay in control of every application.
- All personal data (profile, applications, resume versions, exports) stays on your machine in the gitignored `data/` and `exports/` directories.
- The committed demo profile and sample job description are entirely synthetic.
