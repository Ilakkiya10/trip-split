// TanStack Query hooks: one place that knows the cache keys and what to
// invalidate after each mutation.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { ExpensePayload, Paginated } from "./types";

export const keys = {
  config: ["config"] as const,
  trips: ["trips"] as const,
  trip: (id: number) => ["trips", id] as const,
  expenses: (id: number) => ["trips", id, "expenses"] as const,
  settlement: (id: number) => ["trips", id, "settlement"] as const,
  payments: (id: number) => ["trips", id, "payments"] as const,
  activity: (id: number) => ["trips", id, "activity"] as const,
};

/** Next page number from a DRF paginated response, or undefined at the end. */
function nextPage<T>(last: Paginated<T>, all: Paginated<T>[]) {
  return last.next ? all.length + 1 : undefined;
}

export const useConfig = () => useQuery({ queryKey: keys.config, queryFn: api.config, staleTime: Infinity });
export const useTrips = () => useQuery({ queryKey: keys.trips, queryFn: api.trips });
export const useTrip = (id: number) => useQuery({ queryKey: keys.trip(id), queryFn: () => api.trip(id) });
export const useSettlement = (id: number) =>
  useQuery({ queryKey: keys.settlement(id), queryFn: () => api.settlement(id) });
export const usePayments = (id: number) => useQuery({ queryKey: keys.payments(id), queryFn: () => api.payments(id) });

export const useExpenses = (id: number) =>
  useInfiniteQuery({
    queryKey: keys.expenses(id),
    queryFn: ({ pageParam }) => api.expenses(id, pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

export const useActivity = (id: number) =>
  useInfiniteQuery({
    queryKey: keys.activity(id),
    queryFn: ({ pageParam }) => api.activity(id, pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
  });

/** Anything that changes money invalidates the whole trip subtree. */
function useInvalidateTrip(tripId: number) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: keys.trip(tripId) });
}

export function useCreateTrip() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.createTrip,
    onSuccess: () => client.invalidateQueries({ queryKey: keys.trips }),
  });
}

export function useAddMember(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({
    mutationFn: (body: { email?: string; name?: string }) => api.addMember(tripId, body),
    onSuccess: invalidate,
  });
}

export function useRemoveMember(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({ mutationFn: (memberId: number) => api.removeMember(tripId, memberId), onSuccess: invalidate });
}

export function useCreateExpense(tripId: number) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ExpensePayload) => api.createExpense(tripId, body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.trip(tripId) });
      void client.invalidateQueries({ queryKey: keys.trips });
    },
  });
}

export function useDeleteExpense(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({ mutationFn: (expenseId: number) => api.deleteExpense(tripId, expenseId), onSuccess: invalidate });
}

export function useRecordPayment(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({
    mutationFn: (body: { from_member: number; to_member: number; amount_paise: number }) =>
      api.recordPayment(tripId, body),
    onSuccess: invalidate,
  });
}

export function useDeletePayment(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({ mutationFn: (paymentId: number) => api.deletePayment(tripId, paymentId), onSuccess: invalidate });
}

export function useScanReceipt(tripId: number) {
  const invalidate = useInvalidateTrip(tripId);
  return useMutation({ mutationFn: (file: File) => api.scanReceipt(tripId, file), onSuccess: invalidate });
}
