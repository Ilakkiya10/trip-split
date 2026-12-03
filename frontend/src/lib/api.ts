// Typed fetch wrapper for the Django API.
// - Adds the JWT access token to every request.
// - On a 401, refreshes the access token once (shared between concurrent
//   requests) and retries; if refreshing fails the user is logged out.

import { useAuthStore } from "../stores/auth";
import type {
  Activity,
  AppConfig,
  AuthResponse,
  Expense,
  ExpensePayload,
  Member,
  Paginated,
  Payment,
  Receipt,
  SettlementPlan,
  Trip,
  User,
} from "./types";

export const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8000/api").replace(/\/$/, "");

export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(status: number, data: unknown) {
    super(extractMessage(data) ?? `Request failed (${status})`);
    this.status = status;
    this.data = data;
  }
}

/** Flatten DRF error shapes ({detail}, {field: [msg]}, [msg]) into one sentence. */
function extractMessage(data: unknown): string | null {
  if (!data) return null;
  if (typeof data === "string") return data;
  if (Array.isArray(data)) return data.map(extractMessage).filter(Boolean).join(" ") || null;
  if (typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.detail === "string") return record.detail;
    const messages = Object.entries(record).map(([key, value]) => {
      const text = extractMessage(value);
      if (!text) return null;
      return key === "non_field_errors" || key === "split_inputs" ? text : `${humanize(key)}: ${text}`;
    });
    return messages.filter(Boolean).join(" ") || null;
  }
  return null;
}

function humanize(key: string) {
  return key.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean;
  /** Use this access token instead of the stored one (used right after login). */
  token?: string;
}

let refreshInFlight: Promise<string | null> | null = null;

/** Exchange the refresh token for a new access token (deduplicated). */
function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= (async () => {
    const { refresh, setAccess, logout } = useAuthStore.getState();
    if (!refresh) return null;
    try {
      const res = await fetch(`${API_URL}/auth/token/refresh/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh }),
      });
      if (!res.ok) throw new Error("refresh failed");
      const { access } = (await res.json()) as { access: string };
      setAccess(access);
      return access;
    } catch {
      logout();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function request<T>(path: string, { method = "GET", body, auth = true, token }: RequestOptions = {}): Promise<T> {
  const isForm = body instanceof FormData;
  const send = (token: string | null) =>
    fetch(path.startsWith("http") ? path : `${API_URL}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(body !== undefined && !isForm ? { "Content-Type": "application/json" } : {}),
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });

  let res = await send(token ?? useAuthStore.getState().access);
  if (res.status === 401 && auth) {
    const fresh = await refreshAccessToken();
    if (fresh) res = await send(fresh);
  }

  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

// --- Endpoints ---------------------------------------------------------------------

export const api = {
  config: () => request<AppConfig>("/config/", { auth: false }),

  register: (body: { email: string; name: string; password: string }) =>
    request<AuthResponse>("/auth/register/", { method: "POST", body, auth: false }),
  login: (body: { email: string; password: string }) =>
    request<{ access: string; refresh: string }>("/auth/token/", { method: "POST", body, auth: false }),
  me: (token?: string) => request<User>("/auth/me/", { token }),

  trips: () => request<Paginated<Trip>>("/trips/"),
  trip: (id: number) => request<Trip>(`/trips/${id}/`),
  createTrip: (body: { name: string; description?: string }) => request<Trip>("/trips/", { method: "POST", body }),
  deleteTrip: (id: number) => request<void>(`/trips/${id}/`, { method: "DELETE" }),

  addMember: (tripId: number, body: { email?: string; name?: string }) =>
    request<Member>(`/trips/${tripId}/members/`, { method: "POST", body }),
  removeMember: (tripId: number, memberId: number) =>
    request<void>(`/trips/${tripId}/members/${memberId}/`, { method: "DELETE" }),

  expenses: (tripId: number, page = 1) => request<Paginated<Expense>>(`/trips/${tripId}/expenses/?page=${page}`),
  createExpense: (tripId: number, body: ExpensePayload) =>
    request<Expense>(`/trips/${tripId}/expenses/`, { method: "POST", body }),
  deleteExpense: (tripId: number, expenseId: number) =>
    request<void>(`/trips/${tripId}/expenses/${expenseId}/`, { method: "DELETE" }),

  settlement: (tripId: number) => request<SettlementPlan>(`/trips/${tripId}/settlement/`),
  payments: (tripId: number) => request<Paginated<Payment>>(`/trips/${tripId}/payments/`),
  recordPayment: (tripId: number, body: { from_member: number; to_member: number; amount_paise: number }) =>
    request<Payment>(`/trips/${tripId}/payments/`, { method: "POST", body }),
  deletePayment: (tripId: number, paymentId: number) =>
    request<void>(`/trips/${tripId}/payments/${paymentId}/`, { method: "DELETE" }),

  activity: (tripId: number, page = 1) => request<Paginated<Activity>>(`/trips/${tripId}/activity/?page=${page}`),

  scanReceipt: (tripId: number, file: File) => {
    const form = new FormData();
    form.append("image", file);
    return request<Receipt>(`/trips/${tripId}/receipts/`, { method: "POST", body: form });
  },
};
