"use client";

import { useState } from "react";
import { Dropzone } from "@/components/dropzone";
import { filenameFrom, saveBlob } from "@/components/hooks";
import { IconDownload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";
import { COORDINADORAS_GENERALES } from "@/lib/permisos";

const CLAVE = "general:nombre";

export default function GeneralPage() {
  const toast = useToast();
  const [general, setGeneral] = useState<string>(() => {
    try {
      return localStorage.getItem(CLAVE) ?? COORDINADORAS_GENERALES[0];
    } catch {
      return COORDINADORAS_GENERALES[0];
    }
  });
  const [coordinador, setCoordinador] = useState("");
  const [salida, setSalida] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  function elegir(n: string) {
    setGeneral(n);
    try {
      localStorage.setItem(CLAVE, n);
    } catch {
      /* solo se pierde el atajo */
    }
  }

  /** Cada clic usa otra semilla: la misma planilla sale con otro "pulso". */
  async function generar(f: File) {
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", f);
      body.append("general", general);
      body.append("coordinador", coordinador);
      body.append("salida", salida);
      body.append("semilla", Math.random().toString(36).slice(2, 10));
      const res = await apiFetch("/api/general/manuscrito", { method: "POST", body });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "No se pudo generar.");
      saveBlob(await res.blob(), filenameFrom(res, "REGISTRO_A_MANO.pdf"));
    } catch (e) {
      toast.error("No se pudo generar", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Coordinación general" description="Sube el registro y descarga la planilla como escrita a mano. La columna FIRMA queda en blanco." />
      <Card className="grid gap-5 p-4 sm:p-5">
        <Field label="Coordinadora general">
          {() => (
            <div role="radiogroup" className="flex flex-wrap gap-2">
              {COORDINADORAS_GENERALES.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={general === n}
                  onClick={() => elegir(n)}
                  className={`h-9 rounded-ctl border px-3 text-sm font-medium transition-colors duration-100 ${general === n ? "border-brand bg-brand text-white" : "border-border hover:bg-subtle"}`}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field label="Coordinador del evento" hint="Opcional: sale firmado a mano en su casilla.">
          {(id) => <Input id={id} maxLength={80} className="sm:w-72" value={coordinador} onChange={(e) => setCoordinador(e.target.value)} />}
        </Field>
        <Field label="Hora de salida" hint="Opcional: si el registro no la trae. Las horas faltantes se calculan como en las otras planillas.">
          {(id) => <Input id={id} type="time" className="sm:w-40" value={salida} onChange={(e) => setSalida(e.target.value)} />}
        </Field>
        {file ? (
          <div className="flex flex-wrap items-center gap-3 rounded-box border border-border p-3">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</p>
            <Button variant="primary" loading={busy} icon={<IconDownload width={15} height={15} />} onClick={() => generar(file)}>
              Descargar a mano (PDF)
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
