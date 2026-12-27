"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { ArrowRight, Bell, Lightbulb, Search, SendHorizontal, Sparkles, X } from "lucide-react";
import { Button, buttonClass, cn } from "@/components/ui";
import { Dialog } from "@/components/ui/dialog";
import { ASSISTANT_PROMPTS } from "@/lib/assistant-prompts";
import { markNotificationsAction } from "@/server/actions/reminders";
import { dismissSuggestionAction } from "@/server/actions/suggestions";
import {
  askAction,
  barNotificationsAction,
  barSuggestionsAction,
  searchAction,
  type AskMessage,
  type BarNotification,
  type BarSuggestion,
  type SearchHit,
} from "@/server/actions/top-bar";
import { pageTitle } from "@/components/app-nav";

/**
 * The bar at the top of every page: Ask (the assistant in a side panel, Ctrl/⌘ K), Search,
 * Suggestions and Notifications. The Ask panel and Search are shared by the desktop bar and the
 * phone bar, so they live in one provider; the drop-downs belong to the button that opened them.
 */

type Bar = {
  openAsk: () => void;
  openSearch: () => void;
  unread: number;
  suggestions: number;
};
const BarContext = createContext<Bar | null>(null);

function useBar() {
  const ctx = useContext(BarContext);
  if (!ctx) throw new Error("TopBar parts must be inside <TopBarProvider>");
  return ctx;
}

export function TopBarProvider({ unread, suggestions, children }: { unread: number; suggestions: number; children: ReactNode }) {
  const [ask, setAsk] = useState(false);
  const [search, setSearch] = useState(false);
  const openAsk = useCallback(() => setAsk(true), []);
  const openSearch = useCallback(() => setSearch(true), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch(false);
        setAsk((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <BarContext.Provider value={{ openAsk, openSearch, unread, suggestions }}>
      {children}
      <AskPanel open={ask} onClose={() => setAsk(false)} />
      <SearchDialog open={search} onClose={() => setSearch(false)} />
    </BarContext.Provider>
  );
}

const iconButton = "relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface hover:bg-surface-2";

function CountBadge({ n, tone }: { n: number; tone: "sun" | "coral" }) {
  if (n <= 0) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-1.5 -right-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-surface px-1 text-[10px] leading-none font-semibold text-white",
        tone === "sun" ? "bg-[var(--pop-orange)]" : "bg-[var(--pop-coral)]",
      )}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

function useHotkeyLabel() {
  const [label, setLabel] = useState("Ctrl K");
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setLabel("⌘ K");
  }, []);
  return label;
}

export function AskButton({ compact }: { compact?: boolean }) {
  const { openAsk } = useBar();
  const hotkey = useHotkeyLabel();
  return (
    <button
      type="button"
      onClick={openAsk}
      className={cn("inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium hover:bg-surface-2")}
      aria-keyshortcuts="Control+K Meta+K"
    >
      <Sparkles size={16} className="text-[var(--pop-violet)]" aria-hidden />
      Ask
      {compact ? null : (
        <kbd className="rounded border border-border bg-surface-2 px-1.5 py-px font-sans text-[10px] tracking-wider text-muted uppercase">{hotkey}</kbd>
      )}
    </button>
  );
}

export function SearchButton() {
  const { openSearch } = useBar();
  return (
    <button type="button" onClick={openSearch} className={iconButton} aria-label="Search goals, tasks and notes">
      <Search size={16} aria-hidden />
    </button>
  );
}

/** Full-width Search entry for the phone menu, where the bar has no room for it. */
export function SearchMenuButton() {
  const { openSearch } = useBar();
  return (
    <button
      type="button"
      onClick={openSearch}
      className="flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 text-sm text-muted"
    >
      <Search size={15} aria-hidden /> Search goals, tasks and notes
    </button>
  );
}

/** Open/close state for a drop-down: closes on Escape, on a click outside and when the page changes. */
function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const panel =
  "absolute top-full right-0 z-40 mt-2 w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-border bg-surface text-left shadow-xl";

export function SuggestionsMenu() {
  const { suggestions } = useBar();
  const { open, setOpen, ref } = useDropdown();
  const router = useRouter();
  const [items, setItems] = useState<BarSuggestion[] | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  useEffect(() => {
    if (open) barSuggestionsAction().then(setItems);
  }, [open, suggestions]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Suggestions, ${suggestions} waiting`}
        className={cn(iconButton, open && "border-accent/40 bg-accent-soft")}
      >
        <Lightbulb size={16} className="text-[var(--pop-sun)]" strokeWidth={2.25} aria-hidden />
        <CountBadge n={suggestions} tone="sun" />
      </button>
      {open ? (
        <div id={id} className={panel} role="region" aria-label="Suggestions">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-sm font-semibold">Suggestions</h2>
            <Link href="/suggestions" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
              See all <ArrowRight size={13} aria-hidden />
            </Link>
          </div>
          {items === null ? (
            <p className="border-t border-border px-4 py-4 text-sm text-muted">Loading…</p>
          ) : items.length ? (
            <ul className="max-h-[60dvh] overflow-y-auto">
              {items.map((s) => (
                <li key={s.id} className="flex gap-3 border-t border-border px-4 py-3">
                  <Lightbulb size={16} className="mt-0.5 shrink-0 text-[var(--pop-sun)]" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{s.title}</p>
                    <p className="text-xs text-muted">
                      {s.kind} · {s.when}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Link href={s.href} className={buttonClass("primary", "sm")}>
                        Review
                      </Link>
                      <Button
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            const r = await dismissSuggestionAction(s.id);
                            if (r.ok) {
                              setItems((x) => x?.filter((y) => y.id !== s.id) ?? null);
                              router.refresh();
                            }
                          })
                        }
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="border-t border-border px-4 py-4 text-sm text-muted">
              Nothing waiting. Ask the assistant to plan your day, and its ideas will show up here.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function NotificationsMenu() {
  const { unread } = useBar();
  const { open, setOpen, ref } = useDropdown();
  const router = useRouter();
  const [items, setItems] = useState<BarNotification[] | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  useEffect(() => {
    if (open) barNotificationsAction().then(setItems);
  }, [open, unread]);
  const markRead = (ids: string[] | "all") =>
    start(async () => {
      await markNotificationsAction(ids, "read");
      setItems((x) => x?.map((n) => (ids === "all" || ids.includes(n.id) ? { ...n, read: true } : n)) ?? null);
      router.refresh();
    });
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Notifications, ${unread} unread`}
        className={cn(iconButton, open && "border-accent/40 bg-accent-soft")}
      >
        <Bell size={16} className="text-[var(--pop-coral)]" strokeWidth={2.25} aria-hidden />
        <CountBadge n={unread} tone="coral" />
      </button>
      {open ? (
        <div id={id} className={panel} role="region" aria-label="Notifications">
          <div className="flex items-center justify-between px-4 py-3">
            <h2 className="text-sm font-semibold">Notifications</h2>
            {unread > 0 ? (
              <button type="button" className="text-sm text-accent hover:underline disabled:opacity-60" disabled={pending} onClick={() => markRead("all")}>
                Mark all read
              </button>
            ) : null}
          </div>
          {items === null ? (
            <p className="border-t border-border px-4 py-4 text-sm text-muted">Loading…</p>
          ) : items.length ? (
            <ul className="max-h-[60dvh] overflow-y-auto">
              {items.map((n) => {
                const inner = (
                  <>
                    <span
                      className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-accent")}
                      {...(n.read ? { "aria-hidden": true } : { role: "img", "aria-label": "Unread" })}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-sm", !n.read && "font-medium")}>{n.title}</span>
                      {n.body ? <span className="block truncate text-xs text-muted">{n.body}</span> : null}
                      <span className="block text-xs text-muted">{n.when}</span>
                    </span>
                  </>
                );
                return (
                  <li key={n.id} className="border-t border-border">
                    {n.url ? (
                      <Link href={n.url} className="flex gap-3 px-4 py-3 hover:bg-surface-2" onClick={() => !n.read && markRead([n.id])}>
                        {inner}
                      </Link>
                    ) : (
                      <div className="flex gap-3 px-4 py-3">{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="border-t border-border px-4 py-4 text-sm text-muted">You&apos;re all caught up.</p>
          )}
          <Link
            href="/notifications"
            className="flex items-center justify-center gap-1 border-t border-border px-4 py-3 text-sm text-accent hover:bg-surface-2"
          >
            See all notifications <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function initialsOf(name: string) {
  const parts = name
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** Desktop bar: page name on the left, the four controls and the account on the right. */
export function TopBar({ name }: { name: string }) {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 hidden h-14 items-center gap-2 border-b border-border bg-surface/95 px-6 backdrop-blur lg:flex">
      <p className="min-w-0 flex-1 truncate font-semibold">{pageTitle(path)}</p>
      <AskButton />
      <SearchButton />
      <SuggestionsMenu />
      <NotificationsMenu />
      <span className="mx-1 h-6 w-px bg-border" aria-hidden />
      <Link
        href="/settings"
        className="inline-flex size-8 items-center justify-center rounded-full bg-info-soft text-xs font-semibold text-info"
        aria-label={`Account settings for ${name}`}
        title={name}
      >
        {initialsOf(name)}
      </Link>
    </header>
  );
}

const EXAMPLES = ["What's on my plate today?", "Which goals are behind?", "What should I do next?", "I did my reading habit"];

function AskPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const path = usePathname();
  const router = useRouter();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AskMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  const send = (value: string) => {
    const msg = value.trim();
    if (!msg || pending) return;
    setError(null);
    setText("");
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", content: msg, suggestions: 0 }]);
    start(async () => {
      const res = await askAction(conversationId, msg);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setConversationId(res.data!.conversationId);
      setMessages((m) => [...m, res.data!.reply]);
      if (res.data!.reply.suggestions) router.refresh();
    });
  };

  if (!open) return null;
  const chatHref = conversationId ? `/chat?c=${conversationId}` : "/chat";
  return (
    <div className="fixed inset-0 z-50">
      <button type="button" className="absolute inset-0 bg-black/30" aria-label="Close assistant" tabIndex={-1} onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-title"
        className="absolute inset-y-0 right-0 flex w-full flex-col bg-surface shadow-2xl sm:w-[26rem] sm:border-l sm:border-border"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 id="ask-title" className="flex items-center gap-2 font-semibold">
            <Sparkles size={16} className="text-[var(--pop-violet)]" aria-hidden /> Ask GoalFlow
          </h2>
          <div className="flex items-center gap-1">
            {messages.length ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setMessages([]);
                  setConversationId(null);
                  setError(null);
                }}
              >
                New chat
              </Button>
            ) : null}
            <button type="button" onClick={onClose} className={buttonClass("ghost", "sm")} aria-label="Close assistant">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {!messages.length ? (
            <div className="space-y-3">
              <p className="text-sm text-muted">You&apos;re on {pageTitle(path)}. Try one of these:</p>
              <div className="flex flex-wrap gap-2" aria-label="Quick requests">
                {Object.values(ASSISTANT_PROMPTS).map((p) => (
                  <Button key={p.title} size="sm" disabled={pending} title={p.text} onClick={() => send(p.text)}>
                    {p.title}
                  </Button>
                ))}
              </div>
              <ul className="flex flex-wrap gap-2">
                {EXAMPLES.map((e) => (
                  <li key={e}>
                    <button
                      type="button"
                      className="rounded-full border border-border bg-surface-2 px-3 py-1 text-left text-xs hover:bg-surface"
                      onClick={() => {
                        setText(e);
                        input.current?.focus();
                      }}
                    >
                      {e}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ol ref={list} className="space-y-3" aria-label="Messages" aria-live="polite">
            {messages.map((m) => (
              <li key={m.id} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[90%] rounded-xl px-3 py-2 text-sm", m.role === "user" ? "bg-accent text-accent-fg" : "bg-surface-2")}>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.suggestions ? (
                    <Link href={chatHref} onClick={onClose} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent underline">
                      Review {m.suggestions === 1 ? "the suggestion" : `${m.suggestions} suggestions`} <ArrowRight size={12} aria-hidden />
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
            {pending ? (
              <li className="flex justify-start">
                <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">Thinking…</p>
              </li>
            ) : null}
          </ol>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <form
          className="flex items-end gap-2 border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <label htmlFor="ask-input" className="sr-only">
            Message
          </label>
          <textarea
            id="ask-input"
            ref={input}
            rows={2}
            maxLength={4000}
            value={text}
            placeholder="Ask anything, or tell me what you did…"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            className="min-h-10 flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <Button type="submit" variant="primary" disabled={pending || !text.trim()} aria-label="Send">
            <SendHorizontal size={16} />
          </Button>
        </form>
        <p className="flex flex-wrap gap-x-3 px-4 pb-3 text-xs text-muted">
          <Link href={chatHref} onClick={onClose} className="hover:underline">
            Open full chat →
          </Link>
          <Link href="/assistant" onClick={onClose} className="hover:underline">
            Assistant overview →
          </Link>
          <span className="ml-auto">Esc to close</span>
        </p>
      </div>
    </div>
  );
}

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const path = usePathname();
  useEffect(() => onClose(), [path]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) {
      setQ("");
      setHits(null);
      return;
    }
    const term = q.trim();
    if (term.length < 2) {
      setHits(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => searchAction(term).then((r) => live && setHits(r)), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, open]);
  const enc = encodeURIComponent(q.trim());
  return (
    <Dialog open={open} onClose={onClose} title="Search">
      <label htmlFor="bar-search" className="sr-only">
        Search goals, tasks and notes
      </label>
      <input
        id="bar-search"
        autoFocus
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search goals, tasks and notes…"
        className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
      />
      <div className="mt-3 min-h-16" aria-live="polite">
        {hits === null ? (
          <p className="text-sm text-muted">Type at least two letters.</p>
        ) : hits.length ? (
          <ul className="divide-y divide-border">
            {hits.map((h) => (
              <li key={`${h.type}-${h.id}`}>
                <Link href={h.href} className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-surface-2">
                  <span className="w-10 shrink-0 text-xs text-muted">{h.type}</span>
                  <span className="truncate">{h.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nothing matches “{q.trim()}”.</p>
        )}
      </div>
      {enc ? (
        <p className="mt-3 flex flex-wrap gap-x-4 border-t border-border pt-3 text-sm">
          <Link href={`/tasks?q=${enc}`} className="text-accent hover:underline">
            All matching tasks →
          </Link>
          <Link href={`/notes?q=${enc}`} className="text-accent hover:underline">
            All matching notes →
          </Link>
        </p>
      ) : null}
    </Dialog>
  );
}
