import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { Avatar } from "../components/Avatar";
import { Button, Card, EmptyState, ErrorMessage, Field, Input, Spinner } from "../components/ui";
import { formatINR } from "../lib/money";
import { useCreateTrip, useTrips } from "../lib/queries";

function NewTripForm() {
  const navigate = useNavigate();
  const createTrip = useCreateTrip();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ name: string }>();

  return (
    <Card>
      <h2 className="mb-3 font-semibold">Start a new trip</h2>
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-start"
        onSubmit={handleSubmit((values) =>
          createTrip.mutate(values, { onSuccess: (trip) => navigate(`/trips/${trip.id}`) }),
        )}
      >
        <div className="flex-1">
          <Field label="Trip name" error={errors.name?.message}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                placeholder="e.g. Goa with college friends"
                {...register("name", { required: "Give your trip a name" })}
              />
            )}
          </Field>
        </div>
        <Button type="submit" className="sm:mt-6" loading={createTrip.isPending}>
          Create trip
        </Button>
      </form>
      <div className="mt-3">
        <ErrorMessage error={createTrip.error} />
      </div>
    </Card>
  );
}

export function TripsPage() {
  const { data, isPending, error } = useTrips();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Your trips</h1>
      <NewTripForm />
      {isPending && <Spinner label="Loading trips" />}
      <ErrorMessage error={error} />
      {data && data.results.length === 0 && (
        <EmptyState title="No trips yet">Create one above, then add friends and expenses.</EmptyState>
      )}
      <ul className="grid gap-4 sm:grid-cols-2">
        {data?.results.map((trip) => (
          <li key={trip.id}>
            <Link
              to={`/trips/${trip.id}`}
              className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 transition hover:ring-brand-500"
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-semibold">{trip.name}</h2>
                <span className="text-sm font-medium text-slate-700">{formatINR(trip.total_spent_paise ?? 0)}</span>
              </div>
              <div className="mt-3 flex -space-x-2" aria-label={`${trip.members.length} members`}>
                {trip.members.slice(0, 6).map((m) => (
                  <span key={m.id} className="rounded-full ring-2 ring-white">
                    <Avatar id={m.id} name={m.display_name} size="sm" />
                  </span>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {trip.members.length} {trip.members.length === 1 ? "member" : "members"}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
