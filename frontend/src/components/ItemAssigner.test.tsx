import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { Member } from "../lib/types";
import type { DraftItem } from "../stores/receiptDraft";
import { ItemAssigner } from "./ItemAssigner";

const member = (id: number, name: string): Member => ({
  id,
  display_name: name,
  is_guest: true,
  user: null,
  email: null,
  joined_at: "2026-01-01T00:00:00Z",
});

const members = [member(1, "Asha"), member(2, "Kavya")];

function Harness({ stated }: { stated?: number }) {
  const [items, setItems] = useState<DraftItem[]>([
    { key: "a", name: "Masala Dosa", quantity: "2", unitPricePaise: 12000, totalPaise: 24000, assignedTo: [] },
    { key: "b", name: "Filter Coffee", quantity: "2", unitPricePaise: 4000, totalPaise: 8000, assignedTo: [] },
  ]);
  const [charges, setCharges] = useState({ taxPaise: 3200, servicePaise: 0 });
  return (
    <ItemAssigner
      members={members}
      items={items}
      onItemsChange={setItems}
      taxPaise={charges.taxPaise}
      servicePaise={charges.servicePaise}
      onChargesChange={setCharges}
      statedTotalPaise={stated}
    />
  );
}

const personTotal = (name: string) => {
  const row = within(screen.getByTestId("per-person")).getByText(name).closest("li")!;
  return row.lastElementChild!.textContent; // the amount column
};

describe("ItemAssigner", () => {
  it("updates per-person totals live as items are tapped", async () => {
    const user = userEvent.setup();
    render(<Harness stated={35200} />);

    expect(screen.getAllByText("Not assigned yet")).toHaveLength(2);

    const dosa = within(screen.getByRole("group", { name: "Who shared Masala Dosa" }));
    await user.click(dosa.getByRole("button", { name: "Asha" }));
    expect(dosa.getByRole("button", { name: "Asha" })).toHaveAttribute("aria-pressed", "true");
    // Asha has the only assigned item so she carries all the tax for now: 240 + 32.
    expect(personTotal("Asha")).toBe("₹272.00");

    const coffee = within(screen.getByRole("group", { name: "Who shared Filter Coffee" }));
    await user.click(coffee.getByRole("button", { name: "Everyone" }));
    // Subtotals: Asha 240 + 40 = 280, Kavya 40 -> tax 32 split 7:1 = 28 / 4.
    expect(personTotal("Asha")).toBe("₹308.00");
    expect(personTotal("Kavya")).toBe("₹44.00");
    expect(screen.queryByText("Not assigned yet")).not.toBeInTheDocument();
  });

  it("supports the pick-a-person-then-tap-items flow", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("radio", { name: /Kavya/ }));
    await user.click(screen.getAllByRole("button", { name: "Add Kavya" })[0]!);
    expect(personTotal("Kavya")).toBe("₹272.00");
  });

  it("flags totals that do not match the receipt", () => {
    render(<Harness stated={50000} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Doesn't match the receipt total");
  });
});
