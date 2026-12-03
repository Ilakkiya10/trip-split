import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ItemAssigner } from "../components/ItemAssigner";
import { Button, Card, ErrorMessage, Field, Input, Select, Spinner } from "../components/ui";
import { ApiError } from "../lib/api";
import { useCreateExpense, useScanReceipt, useTrip } from "../lib/queries";
import type { Receipt, Trip } from "../lib/types";
import { useTripId } from "../lib/useTripId";
import { useReceiptDraft } from "../stores/receiptDraft";

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 8 * 1024 * 1024;

function UploadStep({ trip }: { trip: Trip }) {
  const scan = useScanReceipt(trip.id);
  const startFromReceipt = useReceiptDraft((s) => s.startFromReceipt);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const choose = (f: File | undefined) => {
    setLocalError(null);
    if (!f) return;
    if (!ACCEPTED.includes(f.type)) return setLocalError("Please choose a JPG, PNG or WebP photo.");
    if (f.size > MAX_BYTES) return setLocalError("That photo is over 8 MB. Try a smaller one.");
    if (preview) URL.revokeObjectURL(preview);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  // A 422 means the upload worked but the AI couldn't read it; show its reason.
  const scanError =
    scan.error instanceof ApiError && scan.error.status === 422
      ? (scan.error.data as Receipt).error
      : scan.error;

  return (
    <Card className="mx-auto max-w-xl">
      <h1 className="mb-1 text-xl font-bold">Scan a receipt</h1>
      <p className="mb-4 text-sm text-slate-600">
        Claude reads the items, tax and total. You review them and choose who had what.
      </p>
      <label
        className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 p-8 text-center hover:border-brand-500"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          choose(e.dataTransfer.files[0]);
        }}
      >
        {preview ? (
          <img src={preview} alt="Selected receipt" className="max-h-72 rounded-lg object-contain" />
        ) : (
          <>
            <span aria-hidden className="text-4xl">
              🧾
            </span>
            <span className="font-medium">Take a photo or choose an image</span>
            <span className="text-xs text-slate-500">JPG, PNG or WebP · up to 8 MB</span>
          </>
        )}
        <input
          type="file"
          accept={ACCEPTED.join(",")}
          capture="environment"
          className="sr-only"
          onChange={(e) => choose(e.target.files?.[0])}
        />
      </label>
      <div className="mt-4 space-y-3">
        <ErrorMessage error={localError ?? scanError} />
        <Button
          className="w-full"
          disabled={!file}
          loading={scan.isPending}
          onClick={() =>
            file &&
            scan.mutate(file, { onSuccess: (receipt) => startFromReceipt(trip.id, receipt, trip.my_member_id) })
          }
        >
          {scan.isPending ? "Reading receipt…" : "Scan receipt"}
        </Button>
      </div>
    </Card>
  );
}

function ReviewStep({ trip }: { trip: Trip }) {
  const navigate = useNavigate();
  const { draft, update, setItems, clear } = useReceiptDraft();
  const createExpense = useCreateExpense(trip.id);
  if (!draft) return null;

  const unassigned = draft.items.filter((i) => i.assignedTo.length === 0).length;
  const canSave = draft.items.length > 0 && unassigned === 0 && draft.paidBy !== null && draft.description.trim();

  const save = () => {
    if (!canSave || draft.paidBy === null) return;
    createExpense.mutate(
      {
        description: draft.description.trim(),
        date: draft.date,
        paid_by: draft.paidBy,
        split_mode: "itemised",
        receipt: draft.receiptId,
        tax_paise: draft.taxPaise,
        service_charge_paise: draft.servicePaise,
        item_inputs: draft.items.map((i) => ({
          name: i.name,
          quantity: i.quantity,
          unit_price_paise: i.unitPricePaise,
          total_paise: i.totalPaise,
          assigned_to: i.assignedTo,
        })),
      },
      {
        onSuccess: () => {
          clear();
          navigate(`/trips/${trip.id}`);
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Review receipt</h1>
        <Button variant="ghost" onClick={clear}>
          Discard &amp; scan another
        </Button>
      </div>

      {draft.warnings.length > 0 && (
        <div role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
          <p className="font-medium">Please double-check what the AI read:</p>
          <ul className="mt-1 list-disc pl-5">
            {draft.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <Card>
        <div className="grid gap-4 sm:grid-cols-[1fr_160px_200px]">
          <Field label="Description">
            {(id) => <Input id={id} value={draft.description} onChange={(e) => update({ description: e.target.value })} />}
          </Field>
          <Field label="Date">
            {(id) => <Input id={id} type="date" value={draft.date} onChange={(e) => update({ date: e.target.value })} />}
          </Field>
          <Field label="Paid by">
            {(id) => (
              <Select id={id} value={draft.paidBy ?? ""} onChange={(e) => update({ paidBy: Number(e.target.value) })}>
                <option value="" disabled>
                  Choose…
                </option>
                {trip.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {draft.imageUrl && (
          <a href={draft.imageUrl} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm text-brand-700 underline">
            View uploaded photo
          </a>
        )}
      </Card>

      <Card>
        <ItemAssigner
          members={trip.members}
          items={draft.items}
          onItemsChange={setItems}
          taxPaise={draft.taxPaise}
          servicePaise={draft.servicePaise}
          onChargesChange={({ taxPaise, servicePaise }) => update({ taxPaise, servicePaise })}
          statedTotalPaise={draft.statedTotalPaise}
        />
      </Card>

      <div className="flex flex-col items-end gap-2">
        <ErrorMessage error={createExpense.error} />
        {unassigned > 0 && (
          <p className="text-sm text-amber-700">
            Assign {unassigned} more {unassigned === 1 ? "item" : "items"} to save.
          </p>
        )}
        <Button onClick={save} disabled={!canSave} loading={createExpense.isPending}>
          Save itemised expense
        </Button>
      </div>
    </div>
  );
}

export function ScanReceiptPage() {
  const tripId = useTripId();
  const { data: trip, isPending, error } = useTrip(tripId);
  const draft = useReceiptDraft((s) => s.draft);

  if (isPending) return <Spinner label="Loading trip" />;
  if (error) return <ErrorMessage error={error} />;

  return (
    <div className="space-y-4">
      <Link to={`/trips/${tripId}`} className="text-sm text-slate-500 hover:underline">
        ← Back to {trip.name}
      </Link>
      {draft && draft.tripId === tripId ? <ReviewStep trip={trip} /> : <UploadStep trip={trip} />}
    </div>
  );
}
