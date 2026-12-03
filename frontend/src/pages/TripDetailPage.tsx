import { useState } from "react";
import { Link } from "react-router";
import { ActivityFeed } from "../components/ActivityFeed";
import { BalancesPanel } from "../components/BalancesPanel";
import { ExpenseList } from "../components/ExpenseList";
import { MembersPanel } from "../components/MembersPanel";
import { Card, ErrorMessage, Spinner } from "../components/ui";
import { formatINR } from "../lib/money";
import { useSettlement, useTrip } from "../lib/queries";
import { useTripId } from "../lib/useTripId";

const tabs = ["Expenses", "Balances", "Activity"] as const;
type Tab = (typeof tabs)[number];

const actionClass =
  "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ring-1 transition-colors";

export function TripDetailPage() {
  const tripId = useTripId();
  const [tab, setTab] = useState<Tab>("Expenses");
  const { data: trip, isPending, error } = useTrip(tripId);
  const settlement = useSettlement(tripId);

  if (isPending) return <Spinner label="Loading trip" />;
  if (error) return <ErrorMessage error={error} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link to="/" className="text-sm text-slate-500 hover:underline">
            ← All trips
          </Link>
          <h1 className="text-2xl font-bold">{trip.name}</h1>
          <p className="text-slate-600">
            Total spent <strong className="tabular-nums">{formatINR(trip.total_spent_paise ?? 0)}</strong>
          </p>
        </div>
        <nav aria-label="Trip actions" className="flex flex-wrap gap-2">
          <Link to="expenses/new" className={`${actionClass} bg-brand-700 text-white ring-brand-700 hover:bg-brand-900`}>
            + Add expense
          </Link>
          <Link to="scan" className={`${actionClass} bg-white ring-slate-300 hover:bg-slate-50`}>
            📷 Scan receipt
          </Link>
          <Link to="settle" className={`${actionClass} bg-white ring-slate-300 hover:bg-slate-50`}>
            💸 Settle up
            {settlement.data && !settlement.data.is_settled && (
              <span className="rounded-full bg-brand-100 px-2 text-xs text-brand-900">
                {settlement.data.optimized_transfer_count}
              </span>
            )}
          </Link>
        </nav>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <div role="tablist" aria-label="Trip sections" className="mb-4 flex gap-1 border-b border-slate-200">
            {tabs.map((t) => (
              <button
                key={t}
                role="tab"
                id={`tab-${t}`}
                aria-selected={tab === t}
                aria-controls={`panel-${t}`}
                onClick={() => setTab(t)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                  tab === t ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {tab === "Expenses" && <ExpenseList tripId={tripId} />}
            {tab === "Balances" &&
              (settlement.data ? <BalancesPanel balances={settlement.data.balances} /> : <Spinner />)}
            {tab === "Activity" && <ActivityFeed tripId={tripId} />}
          </div>
        </Card>
        <Card className="h-fit">
          <MembersPanel trip={trip} />
        </Card>
      </div>
    </div>
  );
}
