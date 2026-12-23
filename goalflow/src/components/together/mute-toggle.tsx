"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Bell, BellOff } from "lucide-react";
import { muteGoalAction } from "@/server/actions/together";

/** A switch to stop (or restart) notifications about one goal, for yourself only. */
export function MuteGoalToggle({ goalId, muted }: { goalId: string; muted: boolean }) {
  const [pending, start] = useTransition();
  const [shown, setShown] = useOptimistic(muted);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div>
      <label className="flex cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          role="switch"
          className="h-4 w-4 accent-[var(--accent)]"
          checked={shown}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            start(async () => {
              setShown(next);
              const r = await muteGoalAction(goalId, next);
              setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error });
            });
          }}
        />
        {shown ? <BellOff size={16} className="text-muted" aria-hidden /> : <Bell size={16} className="text-muted" aria-hidden />}
        <span>Mute this goal</span>
      </label>
      {msg ? (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "mt-2 text-sm text-ok" : "mt-2 text-sm text-danger"}>
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}
