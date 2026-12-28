import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetSession, forgetUser, recallAuth, rememberAuth, type CachedAuth } from "@/server/auth/auth-cache";

const auth = (id: string) => ({ user: { id, email: `${id}@x.test`, name: id }, prefs: { timezone: "UTC" } }) as unknown as CachedAuth;
const later = new Date(Date.now() + 86_400_000);

afterEach(() => {
  vi.useRealTimers();
  forgetUser("a");
  forgetUser("b");
});

describe("auth cache", () => {
  it("remembers a session for a few seconds, then forgets it", () => {
    vi.useFakeTimers();
    rememberAuth("h1", auth("a"), later);
    expect(recallAuth("h1")?.user.id).toBe("a");
    vi.advanceTimersByTime(21_000);
    expect(recallAuth("h1")).toBeNull();
  });

  it("never outlives the session itself", () => {
    vi.useFakeTimers();
    rememberAuth("h1", auth("a"), new Date(Date.now() + 5_000));
    vi.advanceTimersByTime(6_000);
    expect(recallAuth("h1")).toBeNull();
  });

  it("answers an age limit, as actions ask for", () => {
    vi.useFakeTimers();
    rememberAuth("h1", auth("a"), later);
    expect(recallAuth("h1", 1_000)).not.toBeNull();
    vi.advanceTimersByTime(1_500);
    expect(recallAuth("h1", 1_000)).toBeNull();
    expect(recallAuth("h1")).not.toBeNull();
  });

  it("forgets one session on sign-out and every session of a person on demand", () => {
    rememberAuth("h1", auth("a"), later);
    rememberAuth("h2", auth("a"), later);
    rememberAuth("h3", auth("b"), later);
    forgetSession("h1");
    expect(recallAuth("h1")).toBeNull();
    forgetUser("a");
    expect(recallAuth("h2")).toBeNull();
    expect(recallAuth("h3")?.user.id).toBe("b");
  });
});
