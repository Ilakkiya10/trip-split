import { Link } from "react-router";
import { Avatar } from "../components/Avatar";
import { BalancesPanel } from "../components/BalancesPanel";
import { SettlementGraph } from "../components/SettlementGraph";
import { Button, Card, EmptyState, ErrorMessage, Spinner } from "../components/ui";
import { formatINR } from "../lib/money";
import { useDeletePayment, usePayments, useRecordPayment, useSettlement } from "../lib/queries";
import type { SettlementPlan } from "../lib/types";
import { useTripId } from "../lib/useTripId";

export function SavingsCallout({ plan }: { plan: SettlementPlan }) {
  const { optimized_transfer_count: n, naive_transfer_count: m } = plan;
  if (plan.is_settled) return null;
  const plural = (x: number) => `${x} ${x === 1 ? "transfer" : "transfers"}`;
  return (
    <div className="rounded-2xl bg-brand-700 p-5 text-white">
      <p className="text-2xl font-bold">
        {n < m ? `${plural(n)} instead of ${m}` : `Settle in ${plural(n)}`}
      </p>
      <p className="mt-1 text-sm text-brand-100">
        {n < m
          ? `Paying each person back directly would take ${m} payments. The minimum cash-flow algorithm nets everyone's balance first.`
          : "Balances are netted so nobody pays more than once per suggested transfer."}
      </p>
    </div>
  );
}

function RecordedPayments({ tripId }: { tripId: number }) {
  const { data } = usePayments(tripId);
  const remove = useDeletePayment(tripId);
  if (!data || data.results.length === 0) return null;
  return (
    <Card>
      <h2 className="mb-3 font-semibold">Recorded payments</h2>
      <ul className="divide-y divide-slate-100 text-sm">
        {data.results.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 py-2">
            <span>
              {p.from_name} paid {p.to_name}
            </span>
            <span className="flex items-center gap-3">
              <span className="tabular-nums">{formatINR(p.amount_paise)}</span>
              <button
                type="button"
                className="text-xs text-slate-500 underline hover:text-red-600"
                onClick={() => remove.mutate(p.id)}
              >
                Undo
              </button>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function SettleUpPage() {
  const tripId = useTripId();
  const { data: plan, isPending, error } = useSettlement(tripId);
  const record = useRecordPayment(tripId);

  if (isPending) return <Spinner label="Working out who pays whom" />;
  if (error) return <ErrorMessage error={error} />;

  return (
    <div className="space-y-6">
      <div>
        <Link to={`/trips/${tripId}`} className="text-sm text-slate-500 hover:underline">
          ← Back to trip
        </Link>
        <h1 className="text-2xl font-bold">Settle up</h1>
      </div>

      <SavingsCallout plan={plan} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Who pays whom</h2>
          {plan.is_settled ? (
            <EmptyState title="All settled up 🎉">Nobody owes anything right now.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {plan.transfers.map((t) => (
                <li key={`${t.from_member}-${t.to_member}`} className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3">
                  <Avatar id={t.from_member} name={t.from_name} />
                  <p className="min-w-0 flex-1 text-sm">
                    <strong>{t.from_name}</strong> pays <strong>{t.to_name}</strong>
                    <span className="block text-lg font-semibold tabular-nums">{formatINR(t.amount_paise)}</span>
                  </p>
                  <Button
                    variant="secondary"
                    loading={record.isPending && record.variables?.from_member === t.from_member && record.variables.to_member === t.to_member}
                    onClick={() =>
                      record.mutate({ from_member: t.from_member, to_member: t.to_member, amount_paise: t.amount_paise })
                    }
                  >
                    Mark as paid
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <ErrorMessage error={record.error} />
          </div>
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">Payment graph</h2>
          <SettlementGraph balances={plan.balances} transfers={plan.transfers} />
        </Card>
      </div>

      <Card>
        <h2 className="mb-4 font-semibold">Balances</h2>
        <BalancesPanel balances={plan.balances} />
      </Card>

      <RecordedPayments tripId={tripId} />
    </div>
  );
}
