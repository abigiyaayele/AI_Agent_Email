import Link from "next/link";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { Card, Field, Input } from "@/components/ui";
import { forgotPasswordAction } from "@/server/actions/auth";

export const metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <Card>
      <h1 className="mb-1 text-lg font-semibold">Reset your password</h1>
      <p className="mb-4 text-sm text-muted">Enter your account email and we&apos;ll send you a link to set a new password.</p>
      <ActionForm action={forgotPasswordAction} className="space-y-3">
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
          <FieldError name="email" />
        </Field>
        <SubmitButton className="w-full" pendingText="Sending…">
          Send reset link
        </SubmitButton>
      </ActionForm>
      <p className="mt-4 text-center text-sm text-muted">
        <Link className="text-accent underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}
