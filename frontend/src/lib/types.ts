// API types. Money is always an integer number of paise (₹1 = 100 paise).

export type Paise = number;

export interface User {
  id: number;
  email: string;
  name: string;
}

export interface AuthResponse {
  user: User;
  access: string;
  refresh: string;
}

export interface AppConfig {
  demo_mode: boolean;
  receipt_parser: string;
  default_currency: string;
  storage: "local" | "s3";
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface Member {
  id: number;
  display_name: string;
  is_guest: boolean;
  user: number | null;
  email: string | null;
  joined_at: string;
}

export interface Trip {
  id: number;
  name: string;
  description: string;
  currency: string;
  created_by: number;
  created_at: string;
  members: Member[];
  total_spent_paise: Paise | null;
  my_member_id: number | null;
}

export type SplitMode = "equal" | "exact" | "shares" | "itemised";

export interface ExpenseSplit {
  member: number;
  member_name: string;
  owed_paise: Paise;
  input_value: number | null;
}

export interface ExpenseItem {
  id: number;
  name: string;
  quantity: string;
  unit_price_paise: Paise;
  total_paise: Paise;
  assigned_to: number[];
}

export interface Expense {
  id: number;
  description: string;
  date: string;
  amount_paise: Paise;
  paid_by: number;
  paid_by_name: string;
  split_mode: SplitMode;
  splits: ExpenseSplit[];
  items: ExpenseItem[];
  tax_paise: Paise;
  service_charge_paise: Paise;
  receipt: number | null;
  receipt_image: string | null;
  created_by_name: string | null;
  created_at: string;
}

/** Write payload for POST /trips/:id/expenses/ */
export interface ExpensePayload {
  description: string;
  date: string;
  paid_by: number;
  split_mode: SplitMode;
  amount_paise?: Paise;
  split_inputs?: { member: number; value?: number }[];
  item_inputs?: {
    name: string;
    quantity: string;
    unit_price_paise: Paise;
    total_paise: Paise;
    assigned_to: number[];
  }[];
  tax_paise?: Paise;
  service_charge_paise?: Paise;
  receipt?: number;
}

export interface Balance {
  member: number;
  name: string;
  paid_paise: Paise;
  owed_paise: Paise;
  payments_sent_paise: Paise;
  payments_received_paise: Paise;
  /** Positive: the group owes this member. Negative: they owe the group. */
  net_paise: Paise;
}

export interface Transfer {
  from_member: number;
  from_name: string;
  to_member: number;
  to_name: string;
  amount_paise: Paise;
}

export interface SettlementPlan {
  balances: Balance[];
  transfers: Transfer[];
  optimized_transfer_count: number;
  naive_transfer_count: number;
  is_settled: boolean;
}

export interface Payment {
  id: number;
  from_member: number;
  from_name: string;
  to_member: number;
  to_name: string;
  amount_paise: Paise;
  note: string;
  created_at: string;
}

export interface Activity {
  id: number;
  verb: string;
  message: string;
  actor_name: string | null;
  data: Record<string, unknown>;
  created_at: string;
}

export interface ParsedItem {
  name: string;
  quantity: string;
  unit_price_paise: Paise;
  total_paise: Paise;
}

export interface Reconciliation {
  items_subtotal_paise: Paise;
  charges_paise: Paise;
  computed_total_paise: Paise;
  stated_total_paise: Paise;
  difference_paise: Paise;
  ok: boolean;
  warnings: string[];
}

export interface ParsedReceipt {
  merchant: string;
  date: string | null;
  currency: string;
  items: ParsedItem[];
  tax_paise: Paise;
  service_charge_paise: Paise;
  total_paise: Paise;
  reconciliation: Reconciliation;
}

export interface Receipt {
  id: number;
  status: "parsed" | "failed";
  parser: string;
  parsed_data: ParsedReceipt;
  error: string;
  image_url: string | null;
  expense: number | null;
  created_at: string;
}
