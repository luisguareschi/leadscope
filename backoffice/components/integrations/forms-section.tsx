"use client";

import { useState } from "react";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import {
  CheckResults,
  CopyRow,
  copyText,
  Guide,
  RowSkeleton,
  Step,
  TestActions,
  testStatus,
} from "@/components/integrations/integration-parts";
import { SecretRow } from "@/components/integrations/secret-row";
import { useSecret } from "@/components/integrations/use-secret";
import { InlineCode, Panel, Section } from "@/components/panel";
import { WelcomeTemplatePanel } from "@/components/settings/config-sections";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { API_URL } from "@/lib/api";
import { useIntegrationCheck, useSettings } from "@/lib/queries";

type FormSource = "zapier" | "n8n" | "hubspot" | "webhook";

function isFormSource(value: unknown): value is FormSource {
  return (
    value === "zapier" ||
    value === "n8n" ||
    value === "hubspot" ||
    value === "webhook"
  );
}

function buildCurlExample(hookUrl: string | null): string {
  const url = hookUrl ?? "https://<tu-backend>/hooks/crm/form-lead/<slug>";
  return [
    `curl -X POST "${url}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "X-LeadScope-Secret: TU_SECRETO" \\`,
    `  -d '{"phone":"+59899123456","name":"Ana Pérez","email":"ana@ejemplo.com"}'`,
  ].join("\n");
}

function SourceGuideTabs({
  hookUrl,
  hubspotEnabled,
}: {
  hookUrl: string | null;
  hubspotEnabled: boolean;
}) {
  const [picked, setPicked] = useState<FormSource | null>(null);
  const active: FormSource = picked ?? (hubspotEnabled ? "hubspot" : "zapier");
  const curlExample = buildCurlExample(hookUrl);

  return (
    <Tabs
      value={active}
      onValueChange={(value) => {
        if (isFormSource(value)) setPicked(value);
      }}
      className="mt-1 gap-2.5"
    >
      <TabsList
        aria-label="Origen del formulario"
        className="h-8! max-w-full overflow-x-auto"
      >
        <TabsTrigger value="zapier" type="button" className="px-2.5 text-xs">
          Zapier
        </TabsTrigger>
        <TabsTrigger value="n8n" type="button" className="px-2.5 text-xs">
          n8n
        </TabsTrigger>
        <TabsTrigger value="hubspot" type="button" className="px-2.5 text-xs">
          HubSpot
        </TabsTrigger>
        <TabsTrigger value="webhook" type="button" className="px-2.5 text-xs">
          Webhook
        </TabsTrigger>
      </TabsList>

      <TabsContent value="zapier" className="flex flex-col gap-1.5 text-[13px]">
        <p>
          En tu Zap, agrega la acción{" "}
          <InlineCode>Webhooks by Zapier</InlineCode> con evento{" "}
          <InlineCode>POST</InlineCode> y pega la URL de arriba en{" "}
          <InlineCode>URL</InlineCode>.
        </p>
        <p>
          En <InlineCode>Payload Type</InlineCode>, usa{" "}
          <InlineCode>Json</InlineCode> (también acepta{" "}
          <InlineCode>Form</InlineCode>). En <InlineCode>Data</InlineCode>,
          mapea <InlineCode>phone</InlineCode> (obligatorio) y opcionalmente{" "}
          <InlineCode>name</InlineCode> y <InlineCode>email</InlineCode>.
        </p>
        <p>
          En <InlineCode>Headers</InlineCode>, agrega{" "}
          <InlineCode>X-LeadScope-Secret</InlineCode> con el secreto del paso 1.
        </p>
      </TabsContent>

      <TabsContent value="n8n" className="flex flex-col gap-1.5 text-[13px]">
        <p>
          Agrega un nodo <InlineCode>HTTP Request</InlineCode> con método{" "}
          <InlineCode>POST</InlineCode> y la URL de arriba.
        </p>
        <p>
          En <InlineCode>Authentication</InlineCode>, elige{" "}
          <InlineCode>Generic Credential Type</InlineCode> con{" "}
          <InlineCode>Header Auth</InlineCode> usando{" "}
          <InlineCode>X-LeadScope-Secret</InlineCode> (o{" "}
          <InlineCode>Bearer Auth</InlineCode>) con el secreto del paso 1.
        </p>
        <p>
          Activa <InlineCode>Send Body</InlineCode> en formato{" "}
          <InlineCode>JSON</InlineCode> con <InlineCode>phone</InlineCode>{" "}
          (obligatorio) y opcionalmente <InlineCode>name</InlineCode> y{" "}
          <InlineCode>email</InlineCode>.
        </p>
      </TabsContent>

      <TabsContent
        value="hubspot"
        className="flex flex-col gap-1.5 text-[13px]"
      >
        <p>
          Ve a <InlineCode>Automatización</InlineCode> →{" "}
          <InlineCode>Flujos de trabajo</InlineCode> y crea uno basado en
          contactos que se active al enviar el formulario.
        </p>
        <p>
          Agrega la acción <InlineCode>Enviar un webhook</InlineCode> con método{" "}
          <InlineCode>POST</InlineCode>, la URL de arriba y el encabezado{" "}
          <InlineCode>X-LeadScope-Secret</InlineCode>.
        </p>
        <p>
          Incluye <InlineCode>phone</InlineCode> (o{" "}
          <InlineCode>mobilephone</InlineCode> o{" "}
          <InlineCode>hs_whatsapp_phone_number</InlineCode>), y opcionalmente{" "}
          <InlineCode>email</InlineCode>, <InlineCode>firstname</InlineCode>,{" "}
          <InlineCode>lastname</InlineCode> y{" "}
          <InlineCode>hs_object_id</InlineCode>.
        </p>
      </TabsContent>

      <TabsContent value="webhook" className="flex flex-col gap-2 text-[13px]">
        <p>
          Envía un <InlineCode>POST</InlineCode> en JSON (o{" "}
          <InlineCode>application/x-www-form-urlencoded</InlineCode>) con el
          encabezado <InlineCode>X-LeadScope-Secret</InlineCode> (o{" "}
          <InlineCode>Authorization: Bearer</InlineCode>). El único campo
          obligatorio es <InlineCode>phone</InlineCode>; si llega sin prefijo,
          usa el país por defecto de la empresa. También acepta{" "}
          <InlineCode>name</InlineCode> (o <InlineCode>firstname</InlineCode> y{" "}
          <InlineCode>lastname</InlineCode>) y <InlineCode>email</InlineCode>.
        </p>
        <div className="overflow-hidden rounded-md border border-(--field-border) bg-(--field)">
          <div className="flex items-center justify-between border-b border-border/60 px-3 py-1.5">
            <span className="font-mono text-[11px] text-muted-foreground">
              Ejemplo cURL
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => copyText(curlExample, "Ejemplo copiado.")}
            >
              <CopyIcon />
              Copiar
            </Button>
          </div>
          <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
            <code>{curlExample}</code>
          </pre>
        </div>
      </TabsContent>
    </Tabs>
  );
}

/** Configuración → Integraciones → Formularios: the hook, its secret, the welcome, and a test. */
export function FormsSection() {
  const settings = useSettings();
  const secret = useSecret("formLeadSecret");
  const check = useIntegrationCheck("forms");
  const data = settings.data;
  const hookUrl = data ? `${API_URL}${data.formLeadPath}` : null;
  const missing = secret ? (secret.set ? 0 : 1) : null;

  return (
    <Section
      title="Formularios"
      description="Envía un mensaje de bienvenida por WhatsApp a los leads que completan un formulario."
    >
      <Panel
        title="Webhook de formularios"
        description="Recibe leads nuevos desde Zapier, n8n, HubSpot o cualquier formulario."
        actions={
          <TestActions
            status={testStatus(check.data, missing)}
            pending={check.isPending}
            onTest={() =>
              check.mutate(undefined, {
                onError: (error) => toast.error(error.message),
              })
            }
          />
        }
      >
        {check.data ? (
          <CheckResults
            result={check.data}
            readyText="Conexión verificada. La plantilla de bienvenida está aprobada."
          />
        ) : null}

        <CopyRow
          label="URL del webhook"
          hint="Endpoint POST que recibe el teléfono del lead en JSON o Form."
          value={hookUrl}
          copyLabel="Copiar URL del webhook"
        />

        {secret ? (
          <SecretRow
            secret={secret}
            generate
            hint={
              <>
                Encabezado <InlineCode>X-LeadScope-Secret</InlineCode> (o{" "}
                <InlineCode>Authorization: Bearer</InlineCode>) requerido en
                cada solicitud.
              </>
            }
          />
        ) : (
          <RowSkeleton />
        )}

        <Guide defaultOpen={secret !== undefined && !secret.set}>
          <ol className="flex flex-col gap-4">
            <Step n={1} title="Genera el secreto y copia la URL">
              <p>
                En Secreto del formulario, haz clic en Configurar → Generar,
                cópialo antes de cerrar y guárdalo. Copia también la URL del
                webhook de arriba.
              </p>
            </Step>
            <Step n={2} title="Conecta tu formulario o CRM">
              <p>Elige la herramienta desde donde llegan tus leads:</p>
              <SourceGuideTabs
                hookUrl={hookUrl}
                hubspotEnabled={Boolean(data?.hubspot.enabled)}
              />
            </Step>
            <Step n={3} title="Configura la plantilla de bienvenida">
              <p>
                Abajo, activa Bienvenida a leads de formulario y elige una
                plantilla en Elegir de WhatsApp (o escribe su nombre e idioma
                exactos). Debe estar aprobada en Meta y no tener variables. Se
                envía una sola vez si el lead aún no tiene conversación.
              </p>
            </Step>
            <Step n={4} title="Prueba la conexión">
              <p>
                Guarda los cambios y haz clic en Probar conexión para validar el
                secreto y la plantilla en Meta (no envía mensajes).
              </p>
            </Step>
          </ol>
        </Guide>
      </Panel>

      <WelcomeTemplatePanel />
    </Section>
  );
}
