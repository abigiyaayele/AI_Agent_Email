"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  CircleCheckBig,
  Clock,
  Flame,
  Heart,
  History,
  HeartHandshake,
  LayoutDashboard,
  Leaf,
  ListTodo,
  Mail,
  Menu,
  MessageCircle,
  Network,
  Plus,
  Route,
  Settings,
  Sparkles,
  Sun,
  Target,
  TrendingUp,
  House,
  Plane,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/components/ui";

/** Bright colour for the item's icon chip (a `pop-*` class from globals.css). */
type Tone = "sun" | "orange" | "coral" | "pink" | "violet" | "indigo" | "sky" | "teal" | "green" | "slate";
type NavItem = { href: string; label: string; icon: typeof LayoutDashboard; tone?: Tone };
type NavGroup = { group: string; label: string; icon: typeof LayoutDashboard; tone?: Tone; items: NavItem[] };
type NavEntry = NavItem | NavGroup;

export const PLANNING_GROUP: NavGroup = {
  group: "planning",
  label: "Goals & Planning",
  icon: Route,
  tone: "violet",
  items: [
    { href: "/goals", label: "Goal Hierarchy", icon: Network, tone: "violet" },
    { href: "/plan/day", label: "Daily Planning", icon: Sun, tone: "sun" },
    { href: "/plan/week", label: "Weekly Planning", icon: CalendarRange, tone: "sky" },
    { href: "/plan/month", label: "Monthly Planning", icon: CalendarRange, tone: "indigo" },
    { href: "/plan/quarter", label: "Quarterly Planning", icon: CalendarRange, tone: "teal" },
    { href: "/plan/half", label: "Six-Month Planning", icon: CalendarRange, tone: "pink" },
    { href: "/plan/year", label: "Yearly Planning", icon: Target, tone: "coral" },
  ],
};

export const TRACKING_GROUP: NavGroup = {
  group: "tracking",
  label: "Progress & Habits",
  icon: TrendingUp,
  tone: "orange",
  items: [
    { href: "/progress", label: "Progress", icon: CircleCheckBig, tone: "green" },
    { href: "/habits", label: "Habits", icon: Flame, tone: "orange" },
    { href: "/analytics", label: "Analytics", icon: BarChart3, tone: "sky" },
  ],
};

export const TOGETHER_GROUP: NavGroup = {
  group: "together",
  label: "Together",
  icon: Users,
  tone: "pink",
  items: [
    { href: "/together", label: "Shared Goals", icon: HeartHandshake, tone: "pink" },
    { href: "/together/couple", label: "Us", icon: Heart, tone: "coral" },
    { href: "/together/new", label: "New Goal", icon: Plus, tone: "green" },
    { href: "/together/invitations", label: "Invitations", icon: Mail, tone: "sky" },
    { href: "/together/history", label: "History", icon: History, tone: "slate" },
  ],
};

export const LIFESTYLE_GROUP: NavGroup = {
  group: "lifestyle",
  label: "Lifestyle",
  icon: Leaf,
  tone: "teal",
  items: [
    { href: "/lifestyle/money", label: "Money & Budgeting", icon: Wallet, tone: "green" },
    { href: "/lifestyle/household", label: "Household", icon: House, tone: "sky" },
    { href: "/lifestyle/travel", label: "Travel", icon: Plane, tone: "indigo" },
  ],
};

export const NAV_TREE: NavEntry[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, tone: "indigo" },
  { href: "/today", label: "My Day", icon: Sun, tone: "sun" },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, tone: "sky" },
  { href: "/tasks", label: "All Tasks", icon: ListTodo, tone: "teal" },
  PLANNING_GROUP,
  TOGETHER_GROUP,
  { href: "/notes", label: "Notes & Journal", icon: BookOpen, tone: "pink" },
  TRACKING_GROUP,
  LIFESTYLE_GROUP,
  { href: "/time", label: "Timesheet", icon: Clock, tone: "violet" },
  { href: "/chat", label: "Chat", icon: MessageCircle, tone: "sky" },
  { href: "/settings", label: "Settings", icon: Settings, tone: "slate" },
];

/** Flat list of every destination, in menu order. */
export const NAV: NavItem[] = NAV_TREE.flatMap((e) => ("group" in e ? e.items : [e]));

/** Pages reached from the top bar rather than the menu. */
const BAR_PAGES: Record<string, string> = { "/assistant": "AI Assistant", "/suggestions": "Suggestions", "/notifications": "Notifications" };

/** Name of the page at `path`, for the top bar: the most specific menu entry that contains it. */
export function pageTitle(path: string) {
  const bar = Object.entries(BAR_PAGES).find(([href]) => matches(path, href));
  if (bar) return bar[1];
  const hit = NAV.filter((i) => matches(path, i.href)).sort((a, b) => b.href.length - a.href.length)[0];
  return hit?.label ?? "GoalFlow";
}

const MOBILE = ["/dashboard", "/today", "/calendar", "/tasks", "/goals"];

function matches(path: string, href: string) {
  return path === href || path.startsWith(`${href}/`);
}

/** The most specific menu entry wins, so /together/new highlights "New Goal" and not "Shared Goals" too. */
function isActive(path: string, href: string) {
  if (!matches(path, href)) return false;
  return !NAV.some((i) => i.href.length > href.length && matches(path, i.href));
}

const GROUP_KEY = "goalflow:nav-open";

/**
 * Spinner on the link that was just clicked, shown until the next page arrives, so a tap gets
 * feedback straight away even when the page takes a moment to load.
 */
function LinkPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span className={cn("inline-flex", className)} aria-hidden>
      <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-pulse" />
    </span>
  );
}

/** The item's icon on a soft tile of its own colour, so each part of the app is easy to spot. */
function IconChip({ icon: Icon, tone = "slate", small }: { icon: typeof LayoutDashboard; tone?: Tone; small?: boolean }) {
  return (
    <span className={cn("goal-tint goal-ink inline-flex shrink-0 items-center justify-center rounded-md", `pop-${tone}`, small ? "size-5" : "size-6")} aria-hidden>
      <Icon size={small ? 12 : 14} strokeWidth={2.25} />
    </span>
  );
}

function NavLink({ item, path, unread, onNavigate, nested }: { item: NavItem; path: string; unread: number; onNavigate?: () => void; nested?: boolean }) {
  const { href, label, icon, tone } = item;
  const active = isActive(path, href);
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm",
        nested && "pl-3",
        active ? "bg-accent-soft font-medium text-accent" : "text-fg/80 hover:bg-surface-2",
      )}
    >
      <IconChip icon={icon} tone={tone} small={nested} />
      <span className="flex-1">{label}</span>
      <LinkPending />
      {href === "/notifications" && unread > 0 ? (
        <span className="rounded-full bg-accent px-1.5 text-xs text-accent-fg">
          {unread}
          <span className="sr-only"> unread</span>
        </span>
      ) : null}
    </Link>
  );
}

function NavGroupItem({ group, path, unread, onNavigate }: { group: NavGroup; path: string; unread: number; onNavigate?: () => void }) {
  const containsActive = group.items.some((i) => isActive(path, i.href));
  const [open, setOpen] = useState(containsActive);
  // Restore the user's last choice, but always open the group when one of its pages is showing.
  useEffect(() => {
    if (containsActive) {
      setOpen(true);
      return;
    }
    try {
      setOpen(localStorage.getItem(`${GROUP_KEY}:${group.group}`) === "1");
    } catch {}
  }, [containsActive, group.group]);
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(`${GROUP_KEY}:${group.group}`, o ? "0" : "1");
      } catch {}
      return !o;
    });
  };
  const id = `nav-group-${group.group}`;
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={id}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-surface-2",
          containsActive && !open ? "bg-accent-soft font-medium text-accent" : containsActive ? "font-medium text-fg" : "text-fg/80",
        )}
      >
        <IconChip icon={group.icon} tone={group.tone} />
        <span className="flex-1">{group.label}</span>
        <ChevronDown size={14} aria-hidden className={cn("transition-transform", open ? "rotate-180" : "")} />
      </button>
      {open ? (
        <ul id={id} className="mt-0.5 ml-4 space-y-0.5 border-l border-border pl-1.5">
          {group.items.map((item) => (
            <li key={item.href}>
              <NavLink item={item} path={path} unread={unread} onNavigate={onNavigate} nested />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function NavLinks({ path, unread, onNavigate }: { path: string; unread: number; onNavigate?: () => void }) {
  return (
    <ul className="space-y-0.5">
      {NAV_TREE.map((entry) => (
        <li key={"group" in entry ? entry.group : entry.href}>
          {"group" in entry ? (
            <NavGroupItem group={entry} path={path} unread={unread} onNavigate={onNavigate} />
          ) : (
            <NavLink item={entry} path={path} unread={unread} onNavigate={onNavigate} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function Sidebar({ unread, footer }: { unread: number; footer?: React.ReactNode }) {
  const path = usePathname();
  return (
    <nav aria-label="Primary" className="flex h-full flex-col">
      <Link href="/dashboard" className="mb-4 flex items-center gap-2 px-2.5 text-lg font-semibold tracking-tight">
        <span className="inline-flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--pop-orange)] via-[var(--pop-pink)] to-[var(--pop-violet)] text-white shadow-sm" aria-hidden>
          <Sparkles size={15} strokeWidth={2.5} />
        </span>
        GoalFlow
      </Link>
      <div className="flex-1 overflow-y-auto">
        <NavLinks path={path} unread={unread} />
      </div>
      {footer}
    </nav>
  );
}

export function MobileNav({ unread, footer, actions, menuTop }: { unread: number; footer?: React.ReactNode; actions?: React.ReactNode; menuTop?: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  return (
    <>
      <div className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-border bg-surface/95 px-3 backdrop-blur lg:hidden">
        <button type="button" className="rounded-lg p-2 hover:bg-surface-2" onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu size={20} />
        </button>
        <Link href="/dashboard" className="flex-1 px-1 font-semibold">
          GoalFlow
        </Link>
        <div className="flex items-center gap-1.5">{actions}</div>
      </div>
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-surface p-3 shadow-xl">
            <div className="mb-2 flex justify-end">
              <button type="button" className="rounded-lg p-2 hover:bg-surface-2" onClick={() => setOpen(false)} aria-label="Close menu">
                <X size={18} />
              </button>
            </div>
            {menuTop ? (
              <div className="mb-2" onClickCapture={() => setOpen(false)}>
                {menuTop}
              </div>
            ) : null}
            <div className="flex-1 overflow-y-auto">
              <NavLinks path={path} unread={unread} onNavigate={() => setOpen(false)} />
            </div>
            {footer}
          </div>
        </div>
      ) : null}
      <nav
        aria-label="Quick"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {NAV.filter((n) => MOBILE.includes(n.href)).map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(path, href) ? "page" : undefined}
            className={cn("relative flex flex-col items-center gap-0.5 py-2 text-[11px]", isActive(path, href) ? "text-accent" : "text-muted")}
          >
            <LinkPending className="absolute top-1.5 right-1/4" />
            <Icon size={20} aria-hidden />
            {label.replace("Goal Hierarchy", "Goals").replace("All Tasks", "Tasks")}
          </Link>
        ))}
      </nav>
    </>
  );
}
