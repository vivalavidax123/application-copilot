# Application Copilot

A local-first, human-in-the-loop job application copilot focused on structured JD gap analysis, grounded resume tailoring with deterministic anti-fabrication checks, 1-page A4 PDF export verification, and versioned application tracking.

## Core Principles

- **Human-in-the-loop**: Automates JD analysis, tailoring review, and layout verification without scraping authenticated job boards, bypassing anti-bot checks, or auto-submitting forms.
- **Grounded tailoring**: Locked identity fields (education, companies, dates) are injected directly from the Master Profile, and deterministic grounding checks flag unverified skills, numbers, or missing provenance IDs before export.
- **1-page PDF guarantee**: Renders an ATS-friendly single-column A4 HTML/CSS template through headless Chromium and verifies `pageCount === 1` before export.
- **Privacy by default**: Synthetic demo fixtures live in `fixtures/`; personal profile data, SQLite databases (`data/`), and exported resumes remain local and gitignored.

## Status

Stage 1 MVP under active development.
