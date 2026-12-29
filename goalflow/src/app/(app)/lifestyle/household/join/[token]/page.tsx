import { Card, LinkButton } from "@/components/ui";
import { JoinButton } from "@/components/household/household-client";
import { requireAuth } from "@/server/auth/session";
import { invitePreview, myHousehold } from "@/server/services/household";

export const metadata = { title: "Join a household" };

export default async function JoinHouseholdPage({ params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw);
  const { user } = await requireAuth();
  const [preview, mine] = await Promise.all([token.length >= 20 && token.length <= 200 ? invitePreview(token) : null, myHousehold(user.id)]);

  if (!preview) {
    return (
      <Card className="mx-auto mt-8 max-w-md text-center">
        <h1 className="text-lg font-semibold">This invitation doesn&apos;t work</h1>
        <p className="mt-1 text-sm text-muted">It may have expired, been used up or been stopped. Ask the person who sent it for a new link.</p>
        <LinkButton href="/lifestyle/household" className="mt-4">
          Go to Household
        </LinkButton>
      </Card>
    );
  }

  const already = mine?.household.name === preview.name && mine.members.length > 0;
  return (
    <Card className="mx-auto mt-8 max-w-md text-center">
      <p className="text-4xl" aria-hidden>
        🏡
      </p>
      <p className="mt-3 text-sm text-muted">You&apos;re invited to join</p>
      <h1 className="text-xl font-semibold">{preview.name}</h1>
      <p className="mt-1 text-sm text-muted">With {preview.people.join(", ")}</p>
      <p className="mx-auto mt-3 max-w-sm text-sm">You&apos;ll share chores, shopping lists, inventory and the household budget. Your own money, goals and habits stay private.</p>
      <div className="mt-5 flex justify-center">
        {mine && !already ? (
          <p className="text-sm text-danger">You&apos;re already in “{mine.household.name}”. Leave it on the People tab first to join this one.</p>
        ) : (
          <JoinButton token={token} />
        )}
      </div>
    </Card>
  );
}
