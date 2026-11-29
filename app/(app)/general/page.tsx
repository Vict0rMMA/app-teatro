"use client";

import { useState } from "react";
import { Dropzone } from "@/components/dropzone";
import { filenameFrom, saveBlob } from "@/components/hooks";
import { IconDownload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";

const CAMPOS = [
  { k: "fecha", label: "Fecha", type: "date" },
  { k: "horaCitacion", label: "Hora citación", type: "time" },
  { k: "horaEvento", label: "Hora evento", type: "time" },
  { k: "salida", label: "Hora de salida", type: "time" },
] as const;

export default function GeneralPage() {
  const toast = useToast();
  const [v, setV] = useState<Record<string, string>>({ evento: "", coordinador: "", fecha: "", horaCitacion: "", horaEvento: "", salida: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  /** Cada descarga usa otra semilla: la misma planilla sale con otro "pulso". */
  async function generar(f: File) {
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", f);
      Object.entries(v).forEach(([k, val]) => body.append(k, val));
      body.append("horaFin", v.salida);
      body.append("semilla", Math.random().toString(36).slice(2, 10));
      const res = await apiFetch("/api/general/manuscrito", { method: "POST", body });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "No se pudo generar.");
      saveBlob(await res.blob(), filenameFrom(res, "REGISTRO_COMPLETO.pdf"));
    } catch (e) {
      toast.error("No se pudo generar", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Coordinación general" description="Sube el registro en PDF: se escribe a mano solo lo que viene vacío. Nombres, cédulas, celulares y firmas de las personas no se tocan." />
      <Card className="grid gap-5 p-4 sm:p-5">
        <p className="text-xs text-muted">Los datos de abajo solo se usan si el registro los trae vacíos. Horas, valores, P.P y DESEMP se calculan con las reglas de las otras planillas.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre del evento">{(id) => <Input id={id} maxLength={160} value={v.evento} onChange={(e) => setV({ ...v, evento: e.target.value })} />}</Field>
          <Field label="Coordinador del evento" hint="Firma que se escribe a mano. La del coordinador general es tu nombre.">
            {(id) => <Input id={id} maxLength={80} value={v.coordinador} onChange={(e) => setV({ ...v, coordinador: e.target.value })} />}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-4">
          {CAMPOS.map((c) => (
            <Field key={c.k} label={c.label}>
              {(id) => <Input id={id} type={c.type} value={v[c.k]} onChange={(e) => setV({ ...v, [c.k]: e.target.value })} />}
            </Field>
          ))}
        </div>
        {file ? (
          <div className="flex flex-wrap items-center gap-3 rounded-box border border-border p-3">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</p>
            <Button variant="primary" loading={busy} icon={<IconDownload width={15} height={15} />} onClick={() => generar(file)}>
              Descargar completo (PDF)
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setFile(null)}>
              Cambiar archivo
            </Button>
          </div>
        ) : (
          <Dropzone onFile={setFile} onError={(m) => toast.error(m)} />
        )}
        <p className="text-xs text-muted">El archivo no se guarda. Cada descarga sale con una letra ligeramente distinta.</p>
      </Card>
    </>
  );
}
