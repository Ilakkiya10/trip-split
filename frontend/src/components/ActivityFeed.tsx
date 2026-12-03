import { useActivity } from "../lib/queries";
import { Button, EmptyState, ErrorMessage, Spinner } from "./ui";

const icons: Record<string, string> = {
  trip_created: "✨",
  member_added: "👋",
  member_removed: "🚪",
  expense_added: "🧾",
  expense_updated: "✏️",
  expense_deleted: "🗑️",
  receipt_scanned: "📷",
  payment_recorded: "💸",
  payment_deleted: "↩️",
};

const timeFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

export function ActivityFeed({ tripId }: { tripId: number }) {
  const { data, isPending, error, hasNextPage, fetchNextPage, isFetchingNextPage } = useActivity(tripId);
  if (isPending) return <Spinner label="Loading activity" />;
  if (error) return <ErrorMessage error={error} />;
  const items = data.pages.flatMap((p) => p.results);
  if (items.length === 0) return <EmptyState title="Nothing has happened yet" />;

  return (
    <>
      <ol className="space-y-3">
        {items.map((a) => (
          <li key={a.id} className="flex gap-3 text-sm">
            <span aria-hidden className="text-lg leading-5">
              {icons[a.verb] ?? "•"}
            </span>
            <div>
              <p>{a.message}</p>
              <time className="text-xs text-slate-500" dateTime={a.created_at}>
                {timeFormat.format(new Date(a.created_at))}
              </time>
            </div>
          </li>
        ))}
      </ol>
      {hasNextPage && (
        <Button variant="secondary" className="mt-3 w-full" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
          Load older activity
        </Button>
      )}
    </>
  );
}
