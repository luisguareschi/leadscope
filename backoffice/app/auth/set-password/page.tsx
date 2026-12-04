"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AuthCard } from "@/components/auth-card";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { PasswordInput } from "@/components/ui/password-input";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/lib/auth";

function validatePassword(password: string, confirmPassword: string) {
  return {
    password: password.length < 8 ? "Debe tener al menos 8 caracteres." : null,
    confirm:
      password !== confirmPassword ? "Las contraseñas no coinciden." : null,
  };
}

/** Where Supabase invitation and password-reset emails land. The link itself signs the operator in. */
export default function SetPasswordPage() {
  const { status, updatePassword } = useAuth();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmTouched, setConfirmTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const errors = validatePassword(password, confirmPassword);
  const passwordError = submitted ? errors.password : null;
  const confirmError =
    submitted || (confirmTouched && confirmPassword.length > 0)
      ? errors.confirm
      : null;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (errors.password || errors.confirm) return;
    setPending(true);
    setSubmitError(null);
    try {
      await updatePassword(password);
      toast.success("Contraseña guardada.");
      router.replace("/threads");
    } catch (cause) {
      setSubmitError(
        cause instanceof Error
          ? cause.message
          : "No se pudo guardar la contraseña.",
      );
    } finally {
      setPending(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }

  if (status === "signed_out") {
    return (
      <AuthCard
        title="El enlace expiró"
        description="Solicita uno nuevo desde el inicio de sesión."
      >
        <Button
          size="lg"
          className="h-12 w-full"
          onClick={() => router.replace("/login")}
        >
          Ir al inicio de sesión
        </Button>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Crea tu contraseña"
      description="La usarás para iniciar sesión en LeadScope."
    >
      <form onSubmit={onSubmit}>
        <FieldGroup>
          <Field data-invalid={passwordError ? "true" : undefined}>
            <FieldLabel htmlFor="password">Nueva contraseña</FieldLabel>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              required
              aria-invalid={passwordError ? true : undefined}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setSubmitError(null);
              }}
            />
            {passwordError ? (
              <FieldError>{passwordError}</FieldError>
            ) : (
              <FieldDescription>Mínimo 8 caracteres.</FieldDescription>
            )}
          </Field>
          <Field data-invalid={confirmError ? "true" : undefined}>
            <FieldLabel htmlFor="confirm-password">
              Confirmar contraseña
            </FieldLabel>
            <PasswordInput
              id="confirm-password"
              autoComplete="new-password"
              required
              aria-invalid={confirmError ? true : undefined}
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setSubmitError(null);
              }}
              onBlur={() => setConfirmTouched(true)}
            />
            {confirmError ? <FieldError>{confirmError}</FieldError> : null}
          </Field>
          {submitError ? (
            <p className="text-sm text-destructive">{submitError}</p>
          ) : null}
          <Button
            type="submit"
            size="lg"
            className="h-12 w-full"
            disabled={pending}
          >
            {pending ? <Spinner /> : null}
            Guardar y continuar
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
