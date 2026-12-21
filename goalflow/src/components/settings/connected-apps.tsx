"use client";

import { useState } from "react";
import { ConfirmButton } from "@/components/ui/dialog";
import { disconnectAppAction } from "@/server/actions/settings";

export function DisconnectAppButton({
  grantId,
  name,
}: {
  grantId: string;
  name: string;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <ConfirmButton
        title={`Remove ${name}?`}
        description="The app is signed out right away and can't read your GoalFlow again unless you connect it again. Suggestions it already made stay on the Suggestions page."
        confirmLabel="Remove"
        onConfirm={async () => {
          const res = await disconnectAppAction(grantId);
          setError(res.ok ? null : res.error);
        }}
      >
        Remove
      </ConfirmButton>
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
