"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Spinner } from "@/components/ui/spinner";

export default function LegacyCompaniesRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/admin/companies");
  }, [router]);

  return (
    <div className="flex min-h-64 items-center justify-center">
      <Spinner className="size-6 text-muted-foreground" />
    </div>
  );
}
