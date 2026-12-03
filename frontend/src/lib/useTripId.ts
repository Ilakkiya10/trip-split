import { useParams } from "react-router";

/** Numeric trip id from the `/trips/:tripId/...` route. */
export function useTripId(): number {
  const { tripId } = useParams();
  return Number(tripId);
}
