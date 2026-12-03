import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { api } from "../lib/api";
import { useAuthStore } from "../stores/auth";
import { Button, Card, ErrorMessage, Field, Input } from "../components/ui";

interface FormValues {
  name: string;
  email: string;
  password: string;
}

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const isRegister = mode === "register";
  const navigate = useNavigate();
  const location = useLocation();
  const { access, login } = useAuthStore();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>();

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      if (isRegister) return api.register(values);
      const tokens = await api.login({ email: values.email, password: values.password });
      const user = await api.me(tokens.access);
      return { ...tokens, user };
    },
    onSuccess: (data) => {
      login(data);
      const from = (location.state as { from?: string } | null)?.from ?? "/";
      navigate(from, { replace: true });
    },
  });

  if (access) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto mt-8 max-w-md">
      <h1 className="mb-1 text-2xl font-bold">{isRegister ? "Create your account" : "Welcome back"}</h1>
      <p className="mb-6 text-slate-600">Split trip expenses fairly and settle up in the fewest payments.</p>
      <Card>
        <form className="space-y-4" onSubmit={handleSubmit((v) => mutation.mutate(v))} noValidate>
          {isRegister && (
            <Field label="Your name" error={errors.name?.message}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  aria-invalid={!!errors.name}
                  autoComplete="name"
                  {...register("name", { required: "Name is required" })}
                />
              )}
            </Field>
          )}
          <Field label="Email" error={errors.email?.message}>
            {(id, d) => (
              <Input
                id={id}
                type="email"
                aria-describedby={d}
                aria-invalid={!!errors.email}
                autoComplete="email"
                {...register("email", { required: "Email is required" })}
              />
            )}
          </Field>
          <Field
            label="Password"
            error={errors.password?.message}
            hint={isRegister ? "At least 8 characters." : undefined}
          >
            {(id, d) => (
              <Input
                id={id}
                type="password"
                aria-describedby={d}
                aria-invalid={!!errors.password}
                autoComplete={isRegister ? "new-password" : "current-password"}
                {...register("password", {
                  required: "Password is required",
                  minLength: isRegister ? { value: 8, message: "Use at least 8 characters" } : undefined,
                })}
              />
            )}
          </Field>
          <ErrorMessage error={mutation.error} />
          <Button type="submit" className="w-full" loading={mutation.isPending}>
            {isRegister ? "Sign up" : "Log in"}
          </Button>
        </form>
      </Card>
      <p className="mt-4 text-center text-sm text-slate-600">
        {isRegister ? "Already have an account? " : "New to TripSplit? "}
        <Link className="font-medium text-brand-700 underline" to={isRegister ? "/login" : "/register"}>
          {isRegister ? "Log in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}
