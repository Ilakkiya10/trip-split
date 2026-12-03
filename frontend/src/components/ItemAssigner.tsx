import { useMemo, useState } from "react";
import { formatINR, formatSignedINR } from "../lib/money";
import { splitItemised } from "../lib/splits";
import type { Member } from "../lib/types";
import { newItemKey, type DraftItem } from "../stores/receiptDraft";
import { Avatar } from "./Avatar";
import { MoneyInput } from "./MoneyInput";
import { Button, Input } from "./ui";

interface Props {
  members: Member[];
  items: DraftItem[];
  onItemsChange: (items: DraftItem[]) => void;
  taxPaise: number;
  servicePaise: number;
  onChargesChange: (charges: { taxPaise: number; servicePaise: number }) => void;
  /** Grand total printed on the receipt, if any, to reconcile against. */
  statedTotalPaise?: number;
}

const DRAG_TYPE = "application/x-tripsplit-member";

/**
 * Assign receipt items to members. Three ways to assign, all accessible:
 *  1. Tap a member chip on an item to toggle them.
 *  2. Pick a member as the "brush", then tap items to toggle that member.
 *  3. Drag a member avatar onto an item (desktop).
 * Per-person totals (incl. proportional tax/service) update live.
 */
export function ItemAssigner({
  members,
  items,
  onItemsChange,
  taxPaise,
  servicePaise,
  onChargesChange,
  statedTotalPaise,
}: Props) {
  const [brush, setBrush] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.display_name])), [members]);

  const result = useMemo(
    () => splitItemised(items.map((i) => ({ totalPaise: i.totalPaise, assignedTo: i.assignedTo })), taxPaise, servicePaise),
    [items, taxPaise, servicePaise],
  );
  const computedTotal = items.reduce((sum, i) => sum + i.totalPaise, 0) + taxPaise + servicePaise;
  const mismatch = statedTotalPaise !== undefined ? statedTotalPaise - computedTotal : 0;

  const patchItem = (key: string, patch: Partial<DraftItem>) =>
    onItemsChange(items.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  const toggle = (item: DraftItem, memberId: number, force?: boolean) => {
    const has = item.assignedTo.includes(memberId);
    const add = force ?? !has;
    if (add === has) return;
    // Keep member order stable (same as the trip's member list).
    const next = add ? members.map((m) => m.id).filter((id) => id === memberId || item.assignedTo.includes(id)) : item.assignedTo.filter((id) => id !== memberId);
    patchItem(item.key, { assignedTo: next });
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="space-y-4">
        {/* Member palette: drag source + tap "brush" */}
        <div>
          <p id="brush-label" className="mb-2 text-sm text-slate-600">
            Pick a person, then tap items they shared — or drag them onto an item.
          </p>
          <div role="radiogroup" aria-labelledby="brush-label" className="flex flex-wrap gap-2">
            {members.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={brush === m.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, String(m.id));
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => setBrush((b) => (b === m.id ? null : m.id))}
                className={`flex cursor-grab items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm ring-1 transition ${
                  brush === m.id ? "bg-brand-700 text-white ring-brand-700" : "bg-white ring-slate-300 hover:ring-brand-500"
                }`}
              >
                <Avatar id={m.id} name={m.display_name} size="sm" />
                {m.display_name}
              </button>
            ))}
          </div>
        </div>

        <ul className="space-y-3">
          {items.map((item, index) => {
            const unassigned = item.assignedTo.length === 0;
            return (
              <li
                key={item.key}
                data-testid={`item-${index}`}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                    e.preventDefault();
                    setDropTarget(item.key);
                  }
                }}
                onDragLeave={() => setDropTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropTarget(null);
                  const id = Number(e.dataTransfer.getData(DRAG_TYPE));
                  if (id) toggle(item, id, true);
                }}
                className={`rounded-xl p-3 ring-1 transition ${
                  dropTarget === item.key ? "bg-brand-50 ring-brand-500" : unassigned ? "bg-amber-50 ring-amber-300" : "bg-white ring-slate-200"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {brush !== null && (
                    <button
                      type="button"
                      onClick={() => toggle(item, brush)}
                      className="rounded-md bg-brand-100 px-2 py-1 text-xs font-medium text-brand-900"
                    >
                      {item.assignedTo.includes(brush) ? "Remove" : "Add"} {names.get(brush)}
                    </button>
                  )}
                  <Input
                    aria-label={`Item ${index + 1} name`}
                    className="min-w-32 flex-1"
                    value={item.name}
                    onChange={(e) => patchItem(item.key, { name: e.target.value })}
                  />
                  <span className="text-xs text-slate-500">× {Number(item.quantity)}</span>
                  <MoneyInput
                    label={`Item ${index + 1} total`}
                    className="w-32"
                    valuePaise={item.totalPaise}
                    onChangePaise={(totalPaise) => patchItem(item.key, { totalPaise })}
                  />
                  <button
                    type="button"
                    aria-label={`Remove item ${item.name}`}
                    className="rounded p-1 text-slate-400 hover:text-red-600"
                    onClick={() => onItemsChange(items.filter((i) => i.key !== item.key))}
                  >
                    ✕
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={`Who shared ${item.name}`}>
                  {members.map((m) => {
                    const on = item.assignedTo.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(item, m.id)}
                        className={`rounded-full px-2.5 py-0.5 text-xs ring-1 ${
                          on ? "bg-brand-700 text-white ring-brand-700" : "bg-white text-slate-600 ring-slate-300"
                        }`}
                      >
                        {m.display_name}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className="ml-1 text-xs text-brand-700 underline"
                    onClick={() => patchItem(item.key, { assignedTo: members.map((m) => m.id) })}
                  >
                    Everyone
                  </button>
                  {unassigned && <span className="text-xs text-amber-700">Not assigned yet</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <Button
          type="button"
          variant="secondary"
          onClick={() =>
            onItemsChange([
              ...items,
              { key: newItemKey(), name: "New item", quantity: "1", unitPricePaise: 0, totalPaise: 0, assignedTo: [] },
            ])
          }
        >
          + Add item
        </Button>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Tax (GST)</span>
            <MoneyInput
              label="Tax"
              valuePaise={taxPaise}
              onChangePaise={(v) => onChargesChange({ taxPaise: v, servicePaise })}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Service charge</span>
            <MoneyInput
              label="Service charge"
              valuePaise={servicePaise}
              onChangePaise={(v) => onChargesChange({ taxPaise, servicePaise: v })}
            />
          </label>
        </div>
      </div>

      {/* Live per-person totals */}
      <aside aria-live="polite" className="h-fit space-y-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200 lg:sticky lg:top-4">
        <h3 className="font-semibold">Per person</h3>
        <ul className="space-y-2" data-testid="per-person">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <Avatar id={m.id} name={m.display_name} size="sm" />
                {m.display_name}
              </span>
              <span className="font-medium tabular-nums">{formatINR(result.owed.get(m.id) ?? 0)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-t border-slate-200 pt-3 text-sm">
          <div className="flex justify-between">
            <dt>Items + charges</dt>
            <dd className="tabular-nums">{formatINR(computedTotal)}</dd>
          </div>
          {statedTotalPaise !== undefined && (
            <div className="flex justify-between">
              <dt>Receipt total</dt>
              <dd className="tabular-nums">{formatINR(statedTotalPaise)}</dd>
            </div>
          )}
          {result.unassignedPaise > 0 && (
            <div className="flex justify-between text-amber-700">
              <dt>Unassigned</dt>
              <dd className="tabular-nums">{formatINR(result.unassignedPaise)}</dd>
            </div>
          )}
        </dl>
        {statedTotalPaise !== undefined && Math.abs(mismatch) > 100 && (
          <p role="alert" className="rounded-lg bg-amber-100 p-2 text-xs text-amber-900">
            Doesn't match the receipt total ({formatSignedINR(mismatch)}). Check the items, tax and service charge.
          </p>
        )}
      </aside>
    </div>
  );
}
