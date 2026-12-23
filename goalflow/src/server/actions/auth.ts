"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/safe-next";
import { fieldErrors, formToObject, type ActionResult } from "@/lib/validation/common";
import { ForgotPasswordSchema, LoginSchema, RegisterSchema, ResetPasswordSchema } from "@/lib/validation/account";
import { env } from "@/lib/env";
import { emailProvider } from "@/server/notifications/email";
import { rateLimit } from "@/server/auth/rate-limit";
import { createSession, destroySession } from "@/server/auth/session";
import { AccountError, authenticate, registerUser, requestPasswordReset, resetPassword } from "@/server/services/account";

async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

export async function registerAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const parsed = RegisterSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  if (!(await rateLimit(`register:${await clientIp()}`, 10, 3600))) {
    return { ok: false, error: "Too many sign-up attempts. Try again later." };
  }
  try {
    const user = await registerUser(parsed.data);
    await createSession(user.id);
  } catch (err) {
    if (err instanceof AccountError) return { ok: false, error: err.message };
    throw err;
  }
  // People who arrive from an invitation link go straight back to it.
  const next = String(fd.get("next") ?? "");
  redirect(next ? safeNext(next) : "/settings?welcome=1");
}

export async function loginAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const parsed = LoginSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const ip = await clientIp();
  const allowed =
    (await rateLimit(`login:ip:${ip}`, 30, 900)) && (await rateLimit(`login:email:${parsed.data.email}`, 10, 900));
  if (!allowed) return { ok: false, error: "Too many sign-in attempts. Wait 15 minutes and try again." };
  const user = await authenticate(parsed.data.email, parsed.data.password);
  if (!user) return { ok: false, error: "Email or password is incorrect." };
  await createSession(user.id);
  const next = String(fd.get("next") ?? "");
  redirect(safeNext(next));
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

const RESET_SENT = "If an account exists for that email, a reset link is on its way. It works for one hour.";

export async function forgotPasswordAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const parsed = ForgotPasswordSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const allowed =
    (await rateLimit(`reset:ip:${await clientIp()}`, 10, 3600)) && (await rateLimit(`reset:email:${parsed.data.email}`, 3, 3600));
  if (!allowed) return { ok: false, error: "Too many reset requests. Try again in an hour." };
  const mailer = emailProvider();
  if (!mailer) return { ok: false, error: "Password reset emails aren't set up on this server yet. Ask the site owner to configure email." };
  const reset = await requestPasswordReset(parsed.data.email);
  if (reset) {
    const link = `${env().APP_URL.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(reset.token)}`;
    try {
      await mailer.send({
        to: reset.user.email,
        subject: "Reset your GoalFlow password",
        text: `Hi ${reset.user.name},\n\nSomeone asked to reset the password for your GoalFlow account. If it was you, open this link within ${reset.expiresInMinutes} minutes:\n\n${link}\n\nIf it wasn't you, ignore this email. Your password stays the same.`,
      });
    } catch (err) {
      console.error("[auth] reset email failed", err);
    }
  }
  return { ok: true, message: RESET_SENT };
}

export async function resetPasswordAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const parsed = ResetPasswordSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  if (!(await rateLimit(`reset-confirm:${await clientIp()}`, 20, 3600))) {
    return { ok: false, error: "Too many attempts. Try again later." };
  }
  try {
    await resetPassword(parsed.data.token, parsed.data.password);
  } catch (err) {
    if (err instanceof AccountError) return { ok: false, error: err.message };
    throw err;
  }
  redirect("/login?reset=1");
}
