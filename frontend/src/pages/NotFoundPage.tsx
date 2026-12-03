import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="mt-16 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <Link to="/" className="mt-4 inline-block text-brand-700 underline">
        Back to your trips
      </Link>
    </div>
  );
}
