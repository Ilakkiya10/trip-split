import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Receipt } from "../lib/types";

export interface DraftItem {
  /** Local id so React keys stay stable while items are edited/added/removed. */
  key: string;
  name: string;
  quantity: string;
  unitPricePaise: number;
  totalPaise: number;
  assignedTo: number[];
}

export interface ReceiptDraft {
  tripId: number;
  receiptId: number;
  imageUrl: string | null;
  description: string;
  date: string;
  paidBy: number | null;
  items: DraftItem[];
  taxPaise: number;
  servicePaise: number;
  statedTotalPaise: number;
  warnings: string[];
}

interface DraftState {
  draft: ReceiptDraft | null;
  startFromReceipt: (tripId: number, receipt: Receipt, paidBy: number | null) => void;
  update: (patch: Partial<Omit<ReceiptDraft, "items">>) => void;
  setItems: (items: DraftItem[]) => void;
  clear: () => void;
}

let counter = 0;
export const newItemKey = () => `item-${Date.now().toString(36)}-${counter++}`;

const today = () => new Date().toISOString().slice(0, 10);

/**
 * The receipt review screen's working copy. Kept in a store (persisted to
 * sessionStorage) so the user can leave the page — e.g. to add a missing
 * member — and come back without losing their item assignments.
 */
export const useReceiptDraft = create<DraftState>()(
  persist(
    (set) => ({
      draft: null,
      startFromReceipt: (tripId, receipt, paidBy) => {
        const parsed = receipt.parsed_data;
        set({
          draft: {
            tripId,
            receiptId: receipt.id,
            imageUrl: receipt.image_url,
            description: parsed.merchant,
            date: parsed.date ?? today(),
            paidBy,
            items: parsed.items.map((item) => ({
              key: newItemKey(),
              name: item.name,
              quantity: item.quantity,
              unitPricePaise: item.unit_price_paise,
              totalPaise: item.total_paise,
              assignedTo: [],
            })),
            taxPaise: parsed.tax_paise,
            servicePaise: parsed.service_charge_paise,
            statedTotalPaise: parsed.total_paise,
            warnings: parsed.reconciliation.warnings,
          },
        });
      },
      update: (patch) => set((s) => (s.draft ? { draft: { ...s.draft, ...patch } } : s)),
      setItems: (items) => set((s) => (s.draft ? { draft: { ...s.draft, items } } : s)),
      clear: () => set({ draft: null }),
    }),
    { name: "tripsplit-receipt-draft", storage: createJSONStorage(() => sessionStorage) },
  ),
);
