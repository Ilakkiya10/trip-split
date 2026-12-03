import { useState } from "react";
import { formatINR } from "../lib/money";
import { useDeleteExpense, useExpenses } from "../lib/queries";
import type { Expense } from "../lib/types";
import { Button, EmptyState, ErrorMessage, Spinner } from "./ui";

const modeLabel: Record<Expense["split_mode"], string> = {
  equal: "Split equally",
  exact: "Exact amounts",
  shares: "By shares",
  itemised: "Itemised",
};

function ExpenseRow({ expense, tripId }: { expense: Expense; tripId: number }) {
  const [open, setOpen] = useState(false);
  const remove = useDeleteExpense(tripId);
  const date = new Date(expense.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <li className="py-3">
      <button
        type="button"
        className="flex w-full items-center gap-3 text-left"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="w-12 shrink-0 text-xs text-slate-500">{date}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{expense.description}</span>
          <span className="block text-xs text-slate-500">
            {expense.paid_by_name} paid · {modeLabel[expense.split_mode]}
            {expense.receipt && " · 🧾 receipt"}
          </span>
        </span>
        <span className="font-semibold tabular-nums">{formatINR(expense.amount_paise)}</span>
      </button>
      {open && (
        <div className="mt-3 ml-15 space-y-3 rounded-lg bg-slate-50 p-3 text-sm">
          {expense.items.length > 0 && (
            <ul className="space-y-1 text-slate-600">
              {expense.items.map((item) => (
                <li key={item.id} className="flex justify-between gap-2">
                  <span>
                    {item.name} × {Number(item.quantity)}
                  </span>
                  <span className="tabular-nums">{formatINR(item.total_paise)}</span>
                </li>
              ))}
              {expense.tax_paise + expense.service_charge_paise > 0 && (
                <li className="flex justify-between gap-2 italic">
                  <span>Tax + service charge</span>
                  <span className="tabular-nums">{formatINR(expense.tax_paise + expense.service_charge_paise)}</span>
                </li>
              )}
            </ul>
          )}
          <ul className="space-y-1">
            {expense.splits.map((s) => (
              <li key={s.member} className="flex justify-between">
                <span>{s.member_name} owes</span>
                <span className="tabular-nums">{formatINR(s.owed_paise)}</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2">
            {expense.receipt_image ? (
              <a className="text-brand-700 underline" href={expense.receipt_image} target="_blank" rel="noreferrer">
                View receipt
              </a>
            ) : (
              <span />
            )}
            <Button
              variant="danger"
              className="px-3 py-1 text-xs"
              loading={remove.isPending}
              onClick={() => {
                if (confirm(`Delete "${expense.description}"?`)) remove.mutate(expense.id);
              }}
            >
              Delete
            </Button>
          </div>
          <ErrorMessage error={remove.error} />
        </div>
      )}
    </li>
  );
}

export function ExpenseList({ tripId }: { tripId: number }) {
  const { data, isPending, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useExpenses(tripId);
  if (isPending) return <Spinner label="Loading expenses" />;
  if (error) return <ErrorMessage error={error} />;
  const expenses = data.pages.flatMap((p) => p.results);
  if (expenses.length === 0) {
    return <EmptyState title="No expenses yet">Add one manually or scan a receipt.</EmptyState>;
  }
  return (
    <>
      <ul className="divide-y divide-slate-100">
        {expenses.map((e) => (
          <ExpenseRow key={e.id} expense={e} tripId={tripId} />
        ))}
      </ul>
      {hasNextPage && (
        <Button variant="secondary" className="mt-3 w-full" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
          Load more
        </Button>
      )}
    </>
  );
}
