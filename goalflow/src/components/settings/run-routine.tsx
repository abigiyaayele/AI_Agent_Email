"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { runRoutineNowAction } from "@/server/actions/settings";

/** "Run now" for one AI routine. Like a scheduled run, it only saves suggestions. */
export function RunRoutineButton({ routine, label, disabled }: { routine: string; label: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        disabled={disabled || pending}
        onClick={() =>
          start(async () => {
            const res = await runRoutineNowAction(routine);
            setMsg(res.ok ? { ok: true, text: res.message ?? "Done." } : { ok: false, text: res.error });
            router.refresh();
          })
        }
      >
        {pending ? "Running…" : `Run ${label.toLowerCase()} now`}
      </Button>
      {msg ? (
        <span role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-ok" : "text-sm text-danger"}>
          {msg.text}
        </span>
      ) : null}
    </span>
  );
}
