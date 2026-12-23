"use client";

import {
  ClientBillingSkeleton,
  ClientBillingView,
} from "@/components/billing/client-billing-view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useClientBilling, useMe } from "@/lib/queries";

export default function BillingPage() {
  const me = useMe();
  const hasCompany = Boolean(me.data?.company);
  const billing = useClientBilling(hasCompany);

  if (me.isPending || !hasCompany) {
    return <ClientBillingSkeleton />;
  }

  if (billing.isPending && !billing.data) {
    return <ClientBillingSkeleton />;
  }

  if (!billing.data && billing.isError) {
    return (
      <div className="px-4 lg:px-6">
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar la facturación</AlertTitle>
          <AlertDescription>{billing.error.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!billing.data) {
    return <ClientBillingSkeleton />;
  }

  return (
    <div className="@container/content flex flex-col gap-6 px-4 lg:px-6">
      {billing.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo actualizar la facturación</AlertTitle>
          <AlertDescription>{billing.error.message}</AlertDescription>
        </Alert>
      ) : null}
      <ClientBillingView data={billing.data} />
    </div>
  );
}
