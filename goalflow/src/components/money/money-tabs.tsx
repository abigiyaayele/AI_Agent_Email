"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui";

const TABS = [
  { href: "/lifestyle/money", label: "Overview" },
  { href: "/lifestyle/money/transactions", label: "Transactions" },
  { href: "/lifestyle/money/budget", label: "Budget" },
  { href: "/lifestyle/money/goals", label: "Savings goals" },
  { href: "/lifestyle/money/bills", label: "Bills" },
  { href: "/lifestyle/money/settings", label: "Settings" },
];

/** Section tabs shared by every Money & Budgeting page. */
export function MoneyTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Money sections" className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-border px-1">
      {TABS.map((t) => {
        const active = t.href === "/lifestyle/money" ? path === t.href : path.startsWith(t.href);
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
  );
}

/** Page title, actions and the section tabs, the same on every Money page. */
export function MoneyHeader({ title, subtitle, actions }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <>
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="pop-green goal-tint goal-ink hidden size-11 shrink-0 items-center justify-center rounded-2xl text-xl sm:inline-flex" aria-hidden>
            💰
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold sm:text-2xl">{title}</h1>
            {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <MoneyTabs />
    </>
  );
}
