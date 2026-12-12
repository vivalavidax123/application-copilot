"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cpu, LayoutList, Sparkles, UserRound } from "lucide-react";
import { ApplicationListResponseSchema, apiJson } from "@/lib/client/api";
import { ThemeToggle } from "./ThemeProvider";
import { Pill } from "./StatusBadge";
import { cx } from "./ui";

const NAV_LINKS = [
  { href: "/", label: "Tracker", icon: LayoutList },
  { href: "/profile", label: "Master Profile", icon: UserRound },
] as const;

interface ProviderState {
  name: string;
  configured: boolean;
}

function providerLabel(name: string): string {
  if (name === "mock") return "Mock Provider";
  if (name === "gemini") return "Gemini Provider";
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} Provider`;
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/" || pathname.startsWith("/applications");
  return pathname === href || pathname.startsWith(`${href}/`);
}

function ProviderPill({ provider }: { provider: ProviderState | null }) {
  if (!provider) return null;
  const label = providerLabel(provider.name);
  return (
    <Pill
      tone={provider.configured ? "indigo" : "warning"}
      title={
        provider.configured
          ? `JD analysis and tailoring use the ${label.toLowerCase()}.`
          : `${label} is not configured. Check .env.example for the required variables.`
      }
    >
      <Cpu className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
      <span className="sm:hidden">{provider.name === "gemini" ? "Gemini" : "Mock"}</span>
      {provider.configured ? null : <span className="hidden sm:inline">· not configured</span>}
    </Pill>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [provider, setProvider] = useState<ProviderState | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await apiJson("/api/applications", ApplicationListResponseSchema, {
          signal: controller.signal,
        });
        setProvider({ name: data.llmProvider, configured: data.providerConfigured ?? true });
      } catch {
        // The indicator is informational only; pages surface their own load errors.
      }
    })();
    return () => controller.abort();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-zinc-200 bg-white/80 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 rounded-md font-semibold tracking-tight text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-zinc-50"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white shadow-sm">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="truncate">Application Copilot</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 sm:flex">
            {NAV_LINKS.map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50"
                      : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100",
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <ProviderPill provider={provider} />
            <ThemeToggle />
          </div>
        </div>

        <nav
          aria-label="Primary mobile"
          className="mx-auto grid max-w-6xl grid-cols-2 gap-1 px-4 pb-2 sm:hidden"
        >
          {NAV_LINKS.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium",
                  active
                    ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-600 dark:text-zinc-400",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>

      <footer className="border-t border-zinc-200 py-4 text-center text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-500">
        Local-first · Your data stays in this workspace
      </footer>
    </div>
  );
}
