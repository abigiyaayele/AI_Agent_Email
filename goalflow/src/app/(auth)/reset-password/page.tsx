import Link from "next/link";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { Card, Field, Input } from "@/components/ui";
import { resetPasswordAction } from "@/server/actions/auth";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  if (!token) {
    return (
      <Card>
        <h1 className="mb-2 text-lg font-semibold">Reset link missing</h1>
        <p className="text-sm text-muted">
          Open the link from your email again, or{" "}
          <Link className="text-accent underline" href="/forgot-password">
            request a new one
          </Link>
          .
        </p>
      </Card>
    );
  }
  return (
    <Card>
      <h1 className="mb-4 text-lg font-semibold">Choose a new password</h1>
      <ActionForm action={resetPasswordAction} className="space-y-3">
        <input type="hidden" name="token" value={token} />
        <Field label="New password" htmlFor="password" hint="At least 10 characters.">
          <Input id="password" name="password" type="password" autoComplete="new-password" required />
          <FieldError name="password" />
        </Field>
        <Field label="Repeat new password" htmlFor="confirm">
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
          <FieldError name="confirm" />
        </Field>
        <SubmitButton className="w-full" pendingText="Saving…">
          Set new password
        </SubmitButton>
      </ActionForm>
      <p className="mt-4 text-center text-sm text-muted">Setting a new password signs you out on every device.</p>
    </Card>
  );
}
