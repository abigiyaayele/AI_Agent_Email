"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3,
  Bell,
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
  Lightbulb,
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
  Users,
  X,
} from "lucide-react";
import { cn } from "@/components/ui";

type NavItem = { href: string; label: string; icon: typeof LayoutDashboard };
type NavGroup = { group: string; label: string; icon: typeof LayoutDashboard; items: NavItem[] };
type NavEntry = NavItem | NavGroup;

export const PLANNING_GROUP: NavGroup = {
  group: "planning",
  label: "Goals & Planning",
  icon: Route,
  items: [
    { href: "/goals", label: "Goal Hierarchy", icon: Network },
    { href: "/plan/day", label: "Daily Planning", icon: Sun },
    { href: "/plan/week", label: "Weekly Planning", icon: CalendarRange },
    { href: "/plan/month", label: "Monthly Planning", icon: CalendarRange },
    { href: "/plan/quarter", label: "Quarterly Planning", icon: CalendarRange },
    { href: "/plan/half", label: "Six-Month Planning", icon: CalendarRange },
    { href: "/plan/year", label: "Yearly Planning", icon: Target },
  ],
};

export const TRACKING_GROUP: NavGroup = {
  group: "tracking",
  label: "Progress & Habits",
  icon: TrendingUp,
  items: [
    { href: "/progress", label: "Progress", icon: CircleCheckBig },
    { href: "/habits", label: "Habits", icon: Flame },
    { href: "/analytics", label: "Analytics", icon: BarChart3 },
  ],
};

export const TOGETHER_GROUP: NavGroup = {
  group: "together",
  label: "Together",
  icon: Users,
  items: [
    { href: "/together", label: "Shared Goals", icon: HeartHandshake },
    { href: "/together/couple", label: "Us", icon: Heart },
    { href: "/together/new", label: "New Goal", icon: Plus },
    { href: "/together/invitations", label: "Invitations", icon: Mail },
    { href: "/together/history", label: "History", icon: History },
  ],
};

export const NAV_TREE: NavEntry[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/today", label: "My Day", icon: Sun },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/tasks", label: "All Tasks", icon: ListTodo },
  PLANNING_GROUP,
  TOGETHER_GROUP,
  { href: "/notes", label: "Notes & Journal", icon: BookOpen },
  TRACKING_GROUP,
  { href: "/time", label: "Timesheet", icon: Clock },
  { href: "/assistant", label: "AI Assistant", icon: Sparkles },
  { href: "/chat", label: "Chat", icon: MessageCircle },
  { href: "/suggestions", label: "Suggestions", icon: Lightbulb },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Flat list of every destination, in menu order. */
export const NAV: NavItem[] = NAV_TREE.flatMap((e) => ("group" in e ? e.items : [e]));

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

function NavLink({ item, path, unread, onNavigate, nested }: { item: NavItem; path: string; unread: number; onNavigate?: () => void; nested?: boolean }) {
  const { href, label, icon: Icon } = item;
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
      <Icon size={nested ? 14 : 16} aria-hidden />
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
  const Icon = group.icon;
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
        <Icon size={16} aria-hidden />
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
      <Link href="/dashboard" className="mb-4 px-2.5 text-lg font-semibold tracking-tight">
        GoalFlow
      </Link>
      <div className="flex-1 overflow-y-auto">
        <NavLinks path={path} unread={unread} />
      </div>
      {footer}
    </nav>
  );
}

export function MobileNav({ unread, footer }: { unread: number; footer?: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  return (
    <>
      <div className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-border bg-surface/95 px-3 backdrop-blur lg:hidden">
        <button type="button" className="rounded-lg p-2 hover:bg-surface-2" onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu size={20} />
        </button>
        <Link href="/dashboard" className="font-semibold">
          GoalFlow
        </Link>
        <Link href="/notifications" className="relative rounded-lg p-2 hover:bg-surface-2" aria-label={`Notifications, ${unread} unread`}>
          <Bell size={20} />
          {unread > 0 ? <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-accent" /> : null}
        </Link>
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
