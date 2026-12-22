"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  useAdminBillingSettings,
  useUpdateAdminBillingSettings,
} from "@/lib/queries";
import type { PlatformBillingSettingsDto } from "@/lib/types";

function BillingIssuerForm({
  settings,
  onOpenChange,
}: {
  settings: PlatformBillingSettingsDto;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateAdminBillingSettings();

  const [issuerName, setIssuerName] = useState(settings.issuerName);
  const [invoicePrefix, setInvoicePrefix] = useState(settings.invoicePrefix);
  const [issuerEmail, setIssuerEmail] = useState(settings.issuerEmail ?? "");
  const [issuerPhone, setIssuerPhone] = useState(settings.issuerPhone ?? "");
  const [issuerAddress, setIssuerAddress] = useState(
    settings.issuerAddress ?? "",
  );
  const [paymentDetails, setPaymentDetails] = useState(
    settings.paymentDetails ?? "",
  );
  const [footerNotes, setFooterNotes] = useState(settings.footerNotes ?? "");
  const [error, setError] = useState<string | null>(null);

  const previewPrefix = (invoicePrefix.trim() || "FAC").toUpperCase();
  const currentYear = new Date().getFullYear();

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = issuerName.trim();
    if (!trimmedName) {
      setError("Escribe el nombre o razón social del emisor.");
      return;
    }
    const trimmedPrefix = invoicePrefix.trim().toUpperCase();
    if (trimmedPrefix && !/^[A-Z0-9]{1,10}$/.test(trimmedPrefix)) {
      setError("El prefijo debe tener entre 1 y 10 letras o números.");
      return;
    }

    setError(null);
    update.mutate(
      {
        issuerName: trimmedName,
        invoicePrefix: trimmedPrefix || undefined,
        issuerEmail: issuerEmail.trim() || null,
        issuerPhone: issuerPhone.trim() || null,
        issuerAddress: issuerAddress.trim() || null,
        paymentDetails: paymentDetails.trim() || null,
        footerNotes: footerNotes.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success("Datos del emisor guardados.");
          onOpenChange(false);
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <>
      <form
        id="billing-issuer-form"
        onSubmit={onSubmit}
        className="flex flex-col gap-3.5"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <Field>
            <FieldLabel htmlFor="issuer-name">
              Nombre o razón social del emisor
            </FieldLabel>
            <Input
              id="issuer-name"
              required
              maxLength={120}
              placeholder="Ej.: LeadScope Studio"
              value={issuerName}
              onChange={(event) => {
                setIssuerName(event.target.value);
                setError(null);
              }}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="issuer-prefix">
              Prefijo de numeración
            </FieldLabel>
            <Input
              id="issuer-prefix"
              maxLength={10}
              placeholder="FAC"
              className="font-mono uppercase"
              value={invoicePrefix}
              onChange={(event) => {
                setInvoicePrefix(event.target.value);
                setError(null);
              }}
            />
            <FieldDescription>
              Ejemplo: {previewPrefix}-{currentYear}-0001
            </FieldDescription>
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="issuer-email">Email (opcional)</FieldLabel>
            <Input
              id="issuer-email"
              type="email"
              maxLength={160}
              placeholder="facturacion@leadscope.ai"
              value={issuerEmail}
              onChange={(event) => setIssuerEmail(event.target.value)}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="issuer-phone">Teléfono (opcional)</FieldLabel>
            <Input
              id="issuer-phone"
              maxLength={60}
              placeholder="+34 695 40 3932"
              value={issuerPhone}
              onChange={(event) => setIssuerPhone(event.target.value)}
            />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor="issuer-address">Dirección (opcional)</FieldLabel>
          <Textarea
            id="issuer-address"
            rows={2}
            maxLength={500}
            placeholder="Dirección fiscal o comercial que aparecerá en el encabezado."
            value={issuerAddress}
            onChange={(event) => setIssuerAddress(event.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="issuer-payment">
            Datos de pago / cuenta bancaria (opcional)
          </FieldLabel>
          <Textarea
            id="issuer-payment"
            rows={3}
            maxLength={1000}
            placeholder="Banco, titular, IBAN / cuenta, SWIFT o instrucciones de transferencia…"
            value={paymentDetails}
            onChange={(event) => setPaymentDetails(event.target.value)}
          />
          <FieldDescription>
            Se muestra en el bloque de pago de cada factura PDF emitida.
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="issuer-footer">
            Pie de factura (opcional)
          </FieldLabel>
          <Textarea
            id="issuer-footer"
            rows={2}
            maxLength={1000}
            placeholder="Ej.: Gracias por confiar en LeadScope."
            value={footerNotes}
            onChange={(event) => setFooterNotes(event.target.value)}
          />
        </Field>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </form>

      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          disabled={update.isPending}
          onClick={() => onOpenChange(false)}
        >
          Cancelar
        </Button>
        <Button
          type="submit"
          form="billing-issuer-form"
          disabled={update.isPending}
        >
          {update.isPending ? <Spinner /> : null}
          Guardar datos
        </Button>
      </DialogFooter>
    </>
  );
}

export function BillingIssuerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const settingsQuery = useAdminBillingSettings(open);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem-var(--safe-top)-var(--safe-bottom))] flex-col gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Datos del emisor</DialogTitle>
          <DialogDescription>
            Información que aparecerá en las próximas facturas PDF. Las facturas
            ya emitidas conservan los datos con los que se generaron.
          </DialogDescription>
        </DialogHeader>

        {settingsQuery.isPending && !settingsQuery.data ? (
          <div className="flex flex-col gap-3 py-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : settingsQuery.isError ? (
          <>
            <Alert variant="destructive">
              <AlertTitle>No se pudieron cargar los datos</AlertTitle>
              <AlertDescription>{settingsQuery.error.message}</AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
            </DialogFooter>
          </>
        ) : settingsQuery.data ? (
          <BillingIssuerForm
            key={`${settingsQuery.data.settings.updatedAt ?? "initial"}:${settingsQuery.data.settings.issuerName}:${settingsQuery.data.settings.invoicePrefix}`}
            settings={settingsQuery.data.settings}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
