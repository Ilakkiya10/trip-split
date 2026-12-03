import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { Balance, SettlementPlan, Transfer } from "../lib/types";
import { SavingsCallout } from "../pages/SettleUpPage";
import { SettlementGraph } from "./SettlementGraph";

const balance = (member: number, name: string, net: number): Balance => ({
  member,
  name,
  paid_paise: 0,
  owed_paise: 0,
  payments_sent_paise: 0,
  payments_received_paise: 0,
  net_paise: net,
});

const balances = [balance(1, "Asha", 52450), balance(2, "Kavya", -57375), balance(3, "Ravi", 4925)];
const transfers: Transfer[] = [
  { from_member: 2, from_name: "Kavya", to_member: 1, to_name: "Asha", amount_paise: 52450 },
  { from_member: 2, from_name: "Kavya", to_member: 3, to_name: "Ravi", amount_paise: 4925 },
];

describe("SettlementGraph", () => {
  it("draws one node per person and one arrow per transfer", () => {
    render(<SettlementGraph balances={balances} transfers={transfers} />);
    expect(screen.getAllByTestId("person-node")).toHaveLength(3);
    expect(screen.getAllByTestId("transfer-edge")).toHaveLength(2);
    expect(screen.getByText("₹524.50")).toBeInTheDocument();
  });

  it("describes the graph for screen readers", () => {
    render(<SettlementGraph balances={balances} transfers={transfers} />);
    expect(screen.getByRole("img")).toHaveAccessibleName(/Kavya pays Asha ₹524.50/);
  });
});

describe("SavingsCallout", () => {
  const plan = (n: number, m: number): SettlementPlan => ({
    balances,
    transfers,
    optimized_transfer_count: n,
    naive_transfer_count: m,
    is_settled: n === 0,
  });

  it("shows 'N transfers instead of M' when the algorithm saves payments", () => {
    render(<SavingsCallout plan={plan(2, 3)} />, { wrapper: MemoryRouter });
    expect(screen.getByText("2 transfers instead of 3")).toBeInTheDocument();
  });

  it("does not over-claim when there is no saving", () => {
    render(<SavingsCallout plan={plan(1, 1)} />, { wrapper: MemoryRouter });
    expect(screen.getByText("Settle in 1 transfer")).toBeInTheDocument();
  });
});
