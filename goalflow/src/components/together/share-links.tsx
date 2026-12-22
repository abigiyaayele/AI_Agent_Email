"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui";

/** Invitation links with Copy and, where the device supports it, the system share sheet. */
export function ShareLinks({ title, links }: { title: string; links: { label: string; url: string; hint?: string }[] }) {
  const [canShare, setCanShare] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function"), []);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(url);
      setTimeout(() => setCopied((c) => (c === url ? null : c)), 2000);
    } catch {
      window.prompt("Copy this link", url);
    }
  }

  async function share(url: string) {
    try {
      await navigator.share({ title: `Join “${title}” on GoalFlow`, text: `Let's work on “${title}” together on GoalFlow.`, url });
    } catch {
      // Cancelled by the person, or not allowed: nothing to do.
    }
  }

  return (
    <ul className="space-y-2">
      {links.map((l) => (
        <li key={l.url} className="rounded-lg border border-border p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{l.label}</p>
              {l.hint ? <p className="text-xs text-muted">{l.hint}</p> : null}
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" onClick={() => copy(l.url)} aria-label={`Copy invitation link for ${l.label}`}>
                {copied === l.url ? <Check size={14} /> : <Copy size={14} />} {copied === l.url ? "Copied" : "Copy link"}
              </Button>
              {canShare ? (
                <Button size="sm" onClick={() => share(l.url)} aria-label={`Share invitation link for ${l.label}`}>
                  <Share2 size={14} /> Share
                </Button>
              ) : null}
            </div>
          </div>
          <input readOnly value={l.url} aria-label={`Invitation link for ${l.label}`} className="mt-2 w-full truncate rounded bg-surface-2 px-2 py-1 font-mono text-xs text-muted" onFocus={(e) => e.currentTarget.select()} />
        </li>
      ))}
    </ul>
  );
}
