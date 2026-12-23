import Link from "next/link";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { Card, Field, Input } from "@/components/ui";
import { loginAction } from "@/server/actions/auth";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const { next, reset } = await searchParams;
  return (
    <Card>
      <h1 className="mb-4 text-lg font-semibold">Sign in</h1>
      {reset ? (
        <p role="status" className="mb-4 rounded-lg bg-ok-soft p-3 text-sm">
          Your password was changed. Sign in with your new password.
        </p>
      ) : null}
      <ActionForm action={loginAction} className="space-y-3">
        <input type="hidden" name="next" value={next ?? ""} />
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required />
          <FieldError name="email" />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
          <FieldError name="password" />
        </Field>
        <p className="-mt-1 text-right text-sm">
          <Link className="text-accent underline" href="/forgot-password">
            Forgot password?
          </Link>
        </p>
        <SubmitButton className="w-full" pendingText="Signing in…">
          Sign in
        </SubmitButton>
      </ActionForm>
      <p className="mt-4 text-center text-sm text-muted">
        New here?{" "}
        <Link className="text-accent underline" href={next ? `/register?next=${encodeURIComponent(next)}` : "/register"}>
          Create an account
        </Link>
      </p>
    </Card>
  );
}
