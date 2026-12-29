"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui";

/** Title, actions and section tabs for a Lifestyle area (Household, Travel). */
export function SectionHeader({
  emoji,
  tone,
  title,
  subtitle,
  actions,
  tabs,
  root,
}: {
  emoji: string;
  tone: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  tabs: { href: string; label: string }[];
  root: string;
}) {
  const path = usePathname();
  return (
    <>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn("goal-tint hidden size-11 shrink-0 items-center justify-center rounded-2xl text-xl sm:inline-flex", `pop-${tone}`)} aria-hidden>
            {emoji}
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold sm:text-2xl">{title}</h1>
            {subtitle ? <div className="mt-0.5 text-sm text-muted">{subtitle}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <nav aria-label={`${typeof title === "string" ? title : "Section"} sections`} className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-border px-1">
        {tabs.map((t) => {
          const active = t.href === root ? path === t.href : path.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn("-mb-px shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors", active ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-fg")}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
