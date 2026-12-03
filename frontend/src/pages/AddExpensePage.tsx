import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { ItemAssigner } from "../components/ItemAssigner";
import { Button, Card, ErrorMessage, Field, Input, Select, Spinner } from "../components/ui";
import { formatINR, formatSignedINR, rupeesToPaise } from "../lib/money";
import { useCreateExpense, useTrip } from "../lib/queries";
import { exactDifference, splitEqual, splitShares, SplitError, type Owed } from "../lib/splits";
import type { ExpensePayload, Member, SplitMode, Trip } from "../lib/types";
import { useTripId } from "../lib/useTripId";
import type { DraftItem } from "../stores/receiptDraft";

// Per-member inputs are keyed "m<id>" so react-hook-form treats them as object keys.
const k = (id: number) => `m${id}`;

interface FormValues {
  description: string;
  amount: string;
  date: string;
  paidBy: string;
  mode: SplitMode;
  included: Record<string, boolean>;
  exact: Record<string, string>;
  shares: Record<string, string>;
}

const modes: { value: SplitMode; label: string; help: string }[] = [
  { value: "equal", label: "Equally", help: "Everyone selected pays the same." },
  { value: "exact", label: "Exact amounts", help: "Type what each person owes." },
  { value: "shares", label: "Shares", help: "e.g. a couple = 2 shares." },
  { value: "itemised", label: "Itemised", help: "Assign each item to people." },
];

/** Live split preview. Returns either per-member amounts or a reason it can't be computed. */
function preview(values: FormValues, members: Member[]): { owed?: Owed; problem?: string } {
  const amount = rupeesToPaise(values.amount ?? "");
  if (!amount) return { problem: "Enter an amount to see the split." };
  try {
    if (values.mode === "equal") {
      const ids = members.filter((m) => values.included?.[k(m.id)]).map((m) => m.id);
      if (ids.length === 0) return { problem: "Select at least one person." };
      return { owed: splitEqual(amount, ids) };
    }
    if (values.mode === "shares") {
      const shares = new Map(
        members
          .map((m) => [m.id, Number(values.shares?.[k(m.id)] || 0)] as const)
          .filter(([, s]) => s > 0),
      );
      if (shares.size === 0) return { problem: "Give at least one person a share." };
      return { owed: splitShares(amount, shares) };
    }
    const exact = new Map(
      members.map((m) => [m.id, rupeesToPaise(values.exact?.[k(m.id)] || "0") ?? NaN] as const).filter(([, v]) => v !== 0),
    );
    if ([...exact.values()].some(Number.isNaN)) return { problem: "Fix the invalid amounts." };
    const diff = exactDifference(amount, exact);
    if (diff !== 0) return { owed: exact, problem: `${formatSignedINR(diff)} left to assign.` };
    return { owed: exact };
  } catch (e) {
    return { problem: e instanceof SplitError ? e.message : "Invalid split" };
  }
}

function ExpenseForm({ trip }: { trip: Trip }) {
  const navigate = useNavigate();
  const createExpense = useCreateExpense(trip.id);
  const members = trip.members;
  const [items, setItems] = useState<DraftItem[]>([]);
  const [charges, setCharges] = useState({ taxPaise: 0, servicePaise: 0 });

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<FormValues>({
    defaultValues: {
      description: "",
      amount: "",
      date: new Date().toISOString().slice(0, 10),
      paidBy: String(trip.my_member_id ?? members[0]?.id ?? ""),
      mode: "equal",
      included: Object.fromEntries(members.map((m) => [k(m.id), true])),
      exact: {},
      shares: Object.fromEntries(members.map((m) => [k(m.id), "1"])),
    },
  });
  const values = useWatch({ control }) as FormValues;
  const mode = values.mode;
  const itemised = mode === "itemised";
  const { owed, problem } = itemised ? {} : preview(values, members);

  const onSubmit = handleSubmit((v) => {
    const base = { description: v.description.trim(), date: v.date, paid_by: Number(v.paidBy), split_mode: v.mode };
    let payload: ExpensePayload;
    if (v.mode === "itemised") {
      payload = {
        ...base,
        tax_paise: charges.taxPaise,
        service_charge_paise: charges.servicePaise,
        item_inputs: items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          unit_price_paise: i.unitPricePaise,
          total_paise: i.totalPaise,
          assigned_to: i.assignedTo,
        })),
      };
    } else {
      if (!owed || problem) return;
      payload = {
        ...base,
        amount_paise: rupeesToPaise(v.amount)!,
        split_inputs: [...owed.keys()].map((member) => ({
          member,
          value:
            v.mode === "shares"
              ? Number(v.shares[k(member)])
              : v.mode === "exact"
                ? rupeesToPaise(v.exact[k(member)] ?? "0")!
                : 1,
        })),
      };
    }
    createExpense.mutate(payload, { onSuccess: () => navigate(`/trips/${trip.id}`) });
  });

  const itemsReady = items.length > 0 && items.every((i) => i.assignedTo.length > 0);

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Description" error={errors.description?.message}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!errors.description}
                placeholder="Dinner at the beach shack"
                {...register("description", { required: "What was this for?" })}
              />
            )}
          </Field>
          {!itemised && (
            <Field label="Amount (₹)" error={errors.amount?.message}>
              {(id, d) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-describedby={d}
                  aria-invalid={!!errors.amount}
                  {...register("amount", {
                    validate: (v) => (rupeesToPaise(v) ?? 0) > 0 || "Enter an amount like 1250 or 1250.50",
                  })}
                />
              )}
            </Field>
          )}
          <Field label="Paid by">
            {(id) => (
              <Select id={id} {...register("paidBy", { required: true })}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Date">{(id) => <Input id={id} type="date" {...register("date", { required: true })} />}</Field>
        </div>
      </Card>

      <Card>
        <fieldset>
          <legend className="mb-3 font-semibold">How should it be split?</legend>
          <div className="grid gap-2 sm:grid-cols-4">
            {modes.map((m) => (
              <label
                key={m.value}
                className={`cursor-pointer rounded-xl p-3 text-sm ring-1 has-focus-visible:ring-2 ${
                  mode === m.value ? "bg-brand-50 ring-brand-600" : "ring-slate-200 hover:ring-slate-400"
                }`}
              >
                <input type="radio" value={m.value} className="sr-only" {...register("mode")} />
                <span className="block font-medium">{m.label}</span>
                <span className="block text-xs text-slate-500">{m.help}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {itemised ? (
          <div className="mt-6">
            <ItemAssigner
              members={members}
              items={items}
              onItemsChange={setItems}
              taxPaise={charges.taxPaise}
              servicePaise={charges.servicePaise}
              onChargesChange={setCharges}
            />
          </div>
        ) : (
          <ul className="mt-6 divide-y divide-slate-100">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 py-2">
                <Avatar id={m.id} name={m.display_name} size="sm" />
                <span className="flex-1 text-sm">{m.display_name}</span>
                {mode === "equal" && (
                  <input
                    type="checkbox"
                    aria-label={`Include ${m.display_name}`}
                    className="size-4 accent-brand-700"
                    {...register(`included.${k(m.id)}`)}
                  />
                )}
                {mode === "exact" && (
                  <Input
                    aria-label={`${m.display_name} owes (₹)`}
                    inputMode="decimal"
                    placeholder="0.00"
                    className="w-28 text-right"
                    {...register(`exact.${k(m.id)}`)}
                  />
                )}
                {mode === "shares" && (
                  <Input
                    aria-label={`${m.display_name} shares`}
                    type="number"
                    min={0}
                    step={1}
                    className="w-20 text-right"
                    {...register(`shares.${k(m.id)}`)}
                  />
                )}
                <span className="w-24 text-right text-sm tabular-nums text-slate-600">
                  {owed?.has(m.id) ? formatINR(owed.get(m.id)!) : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!itemised && problem && <p className="mt-3 text-sm text-amber-700">{problem}</p>}
      </Card>

      <div className="flex flex-col items-end gap-2">
        <ErrorMessage error={createExpense.error} />
        <Button
          type="submit"
          loading={createExpense.isPending}
          disabled={itemised ? !itemsReady : Boolean(problem)}
        >
          Save expense
        </Button>
      </div>
    </form>
  );
}

export function AddExpensePage() {
  const tripId = useTripId();
  const { data: trip, isPending, error } = useTrip(tripId);
  if (isPending) return <Spinner label="Loading trip" />;
  if (error) return <ErrorMessage error={error} />;
  return (
    <div className="space-y-4">
      <Link to={`/trips/${tripId}`} className="text-sm text-slate-500 hover:underline">
        ← Back to {trip.name}
      </Link>
      <h1 className="text-2xl font-bold">Add an expense</h1>
      <ExpenseForm trip={trip} />
    </div>
  );
}
