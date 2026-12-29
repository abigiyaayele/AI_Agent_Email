import { Card, LinkButton } from "@/components/ui";
import { JoinTripButton } from "@/components/travel/travel-client";
import { tripDates } from "@/components/travel/travel-bits";
import { requireAuth } from "@/server/auth/session";
import { tripInvitePreview } from "@/server/services/travel";

export const metadata = { title: "Join a trip" };

export default async function JoinTripPage({ params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw);
  await requireAuth();
  const preview = token.length >= 20 && token.length <= 200 ? await tripInvitePreview(token) : null;

  if (!preview) {
    return (
      <Card className="mx-auto mt-8 max-w-md text-center">
        <h1 className="text-lg font-semibold">This invitation doesn&apos;t work</h1>
        <p className="mt-1 text-sm text-muted">It may have expired, been used up or been stopped, or the trip was cancelled. Ask the person who sent it for a new link.</p>
        <LinkButton href="/lifestyle/travel" className="mt-4">
          Go to Travel
        </LinkButton>
      </Card>
    );
  }

  return (
    <Card className="mx-auto mt-8 max-w-md text-center">
      <p className="text-4xl" aria-hidden>
        {preview.emoji}
      </p>
      <p className="mt-3 text-sm text-muted">You&apos;re invited on a trip</p>
      <h1 className="text-xl font-semibold">{preview.title}</h1>
      <p className="mt-1 text-sm text-muted">
        {tripDates(preview)}
        {preview.destination ? ` · ${preview.destination}` : ""}
      </p>
      <p className="mt-1 text-sm text-muted">With {preview.people.join(", ")}</p>
      <p className="mx-auto mt-3 max-w-sm text-sm">You&apos;ll plan the itinerary, packing and documents together, and add your own trip expenses. Your household, money and goals stay private.</p>
      <div className="mt-5 flex justify-center">
        <JoinTripButton token={token} />
      </div>
    </Card>
  );
}
