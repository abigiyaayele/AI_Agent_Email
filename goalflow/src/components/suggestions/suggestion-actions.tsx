"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, LinkButton } from "@/components/ui";
import { acceptSuggestionAction, dismissSuggestionAction } from "@/server/actions/suggestions";

/** Review, accept as proposed, or dismiss one pending suggestion. Nothing is applied without a click here. */
export function SuggestionActions({ id, reviewHref, label, stay = false }: { id: string; reviewHref?: string; label: string; stay?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {reviewHref ? (
          <LinkButton href={reviewHref} size="sm">
            Review and edit
          </LinkButton>
        ) : null}
        <Button
          size="sm"
          variant="primary"
          disabled={pending}
          aria-label={`Accept ${label}`}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await acceptSuggestionAction(id);
              if (!res.ok) return setError(res.error);
              if (stay) router.refresh();
              else router.push(res.data!.href);
            })
          }
        >
          Accept
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={pending}
          aria-label={`Dismiss ${label}`}
          onClick={() =>
            start(async () => {
              setError(null);
              const res = await dismissSuggestionAction(id);
              if (!res.ok) setError(res.error);
              else if (stay) router.refresh();
            })
          }
        >
          Dismiss
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
