import { redirect } from "next/navigation";
import { Badge, Card, buttonClass } from "@/components/ui";
import { rateLimit } from "@/server/auth/rate-limit";
import { getAuth } from "@/server/auth/session";
import { redirectLabel } from "@/server/oauth/clients";
import {
  AUTHORIZE_PARAMS,
  checkAuthorizeRequest,
  type AuthorizeParams,
} from "@/server/oauth/service";

export const metadata = { title: "Connect an app", robots: { index: false } };
export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

function flatten(sp: Search): AuthorizeParams {
  const out: AuthorizeParams = {};
  for (const k of AUTHORIZE_PARAMS) {
    const v = sp[k];
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center text-2xl font-semibold tracking-tight">
          GoalFlow
        </p>
        {children}
      </div>
    </main>
  );
}

/**
 * The approval page an outside app sends the person to. It says which app is asking, where the
 * person will be sent back, and what the app will be able to do, then posts the decision.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const params = flatten(await searchParams);
  const auth = await getAuth();
  if (!auth) {
    const back = `/oauth/authorize?${new URLSearchParams(params as Record<string, string>).toString()}`;
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }

  // Looking up an app can mean fetching its metadata from the web; keep that bounded per person.
  if (!(await rateLimit(`oauth:authorize:${auth.user.id}`, 60, 3600))) {
    return (
      <Shell>
        <Card>
          <h1 className="mb-2 text-lg font-semibold">
            Too many connection attempts
          </h1>
          <p className="text-sm">
            Please wait a while and try connecting the app again.
          </p>
        </Card>
      </Shell>
    );
  }
  const check = await checkAuthorizeRequest(params);
  if (check.kind === "error") redirect(check.redirectTo);
  if (check.kind === "fatal") {
    return (
      <Shell>
        <Card>
          <h1 className="mb-2 text-lg font-semibold">This app can't connect</h1>
          <p className="text-sm">{check.message}</p>
          <p className="mt-3 text-sm text-muted">
            Nothing was shared. You can close this page.
          </p>
        </Card>
      </Shell>
    );
  }

  const r = check.request;
  const asksPropose = r.scopes.includes("goalflow.propose");
  const host = redirectLabel(r.redirectUri);
  const verifiedFrom =
    r.client.kind === "cimd" ? new URL(r.client.clientId).hostname : null;

  return (
    <Shell>
      <Card>
        <h1 className="text-lg font-semibold">
          Connect <span className="break-words">{r.client.clientName}</span> to
          your GoalFlow?
        </h1>
        <p className="mt-1 text-sm text-muted">
          Signed in as {auth.user.email}
        </p>

        <dl className="mt-4 space-y-2 rounded-lg border border-border p-3 text-sm">
          <div>
            <dt className="text-muted">App identity</dt>
            <dd>
              {verifiedFrom ? (
                <>
                  Published by <strong>{verifiedFrom}</strong>
                </>
              ) : (
                <>
                  Self-registered <Badge tone="warn">not verified</Badge>
                  <span className="mt-1 block text-muted">
                    GoalFlow can't confirm who made this app. Only continue if
                    you just started connecting it yourself.
                  </span>
                </>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-muted">After you approve, you go back to</dt>
            <dd>
              <strong className="break-all">{host}</strong>
            </dd>
          </div>
        </dl>

        {r.loopbackOnly ? (
          <p
            role="note"
            className="mt-3 rounded-lg border border-warn bg-warn-soft p-3 text-sm"
          >
            This app runs on your own computer (it sends you back to {host}).
            Approve only if you started it yourself just now. A program on this
            computer could otherwise pretend to be it.
          </p>
        ) : null}

        <form
          method="post"
          action="/oauth/authorize/decision"
          className="mt-4 space-y-3"
        >
          {Object.entries(params).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 font-medium">
              The app will be able to
            </legend>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked
                disabled
                className="mt-1"
                aria-describedby="read-hint"
              />
              <span>
                Read your tasks, goals, habits, calendar and reviews
                <span id="read-hint" className="block text-muted">
                  Private task notes are never shared. Journal text is shared
                  only if you allowed it in Settings.
                </span>
              </span>
            </label>
            {asksPropose ? (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  name="propose"
                  value="1"
                  defaultChecked
                  className="mt-1"
                />
                <span>
                  Suggest changes: new tasks, day plans, reschedules and habit
                  check-ins
                  <span className="block text-muted">
                    Suggestions wait on your Suggestions page. Nothing changes
                    until you accept it.
                  </span>
                </span>
              </label>
            ) : null}
          </fieldset>
          <p className="text-sm text-muted">
            The app can never change or delete your data directly. You can
            remove it any time in Settings, under Connected apps.
          </p>
          <div className="flex gap-2 pt-1">
            <button
              type="submit"
              name="decision"
              value="approve"
              className={buttonClass("primary", "md", "flex-1")}
            >
              Approve
            </button>
            <button
              type="submit"
              name="decision"
              value="deny"
              className={buttonClass("secondary", "md", "flex-1")}
            >
              Deny
            </button>
          </div>
        </form>
      </Card>
    </Shell>
  );
}
