"use client";

import { useState } from "react";
import { useSession } from "@/components/auth-provider";
import { IconUpload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Notice, PageHeader, Textarea } from "@/components/ui";
import { apiJson } from "@/lib/firebase/client";
import { MAX_DESTINATARIOS, MAX_PDF_BYTES, parsearCorreos } from "@/lib/hojas-de-vida";

type Respuesta = { enviados: string[]; fallidos: string[] };

function aBase64(file: File): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(new Error("No se pudo leer el archivo."));
    r.readAsDataURL(file);
  });
}

export default function HojasDeVidaPage() {
  const toast = useToast();
  const { user } = useSession();
  const [pdf, setPdf] = useState<File | null>(null);
  const [para, setPara] = useState("");
  const [asunto, setAsunto] = useState("Hoja de vida");
  const [mensaje, setMensaje] = useState("Buen día,\n\nAdjunto mi hoja de vida para su consideración.\n\nQuedo atento(a).\n\nCordial saludo.");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Respuesta | null>(null);

  const correos = parsearCorreos(para);

  function elegir(file: File | undefined) {
    if (!file) return;
    if (file.type !== "application/pdf") return toast.error("El archivo debe ser un PDF.");
    if (file.size > MAX_PDF_BYTES) return toast.error("El PDF supera los 3 MB.");
    setPdf(file);
  }

  async function enviar() {
    if (!pdf) return toast.error("Adjunta tu hoja de vida en PDF.");
    if (!correos.length) return toast.error("Agrega al menos un destinatario.");
    if (correos.length > MAX_DESTINATARIOS) return toast.error(`Máximo ${MAX_DESTINATARIOS} destinatarios por envío.`);
    setEnviando(true);
    setResultado(null);
    try {
      const res = await apiJson<Respuesta>("/api/hojas-de-vida", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinatarios: correos, asunto, mensaje, nombreArchivo: pdf.name, pdfBase64: await aBase64(pdf) }),
      });
      setResultado(res);
      toast.success(`Enviada a ${res.enviados.length} destinatario(s).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo enviar.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="Hojas de vida" description={`Se envía con tu correo (${user.email ?? "—"}) como respuesta.`} />
      <div className="space-y-5">
        <Field label="Hoja de vida (PDF, máx. 3 MB)">
          {(id) => (
            <label htmlFor={id} className="flex h-11 cursor-pointer items-center gap-2 rounded-ctl border border-dashed border-border px-3 text-sm hover:bg-surface">
              <IconUpload />
              <span className="truncate">{pdf ? pdf.name : "Elegir archivo…"}</span>
              <input id={id} type="file" accept="application/pdf" className="sr-only" onChange={(e) => elegir(e.target.files?.[0])} />
            </label>
          )}
        </Field>
        <Field label="Destinatarios" hint={`${correos.length}/${MAX_DESTINATARIOS} · separa con coma o salto de línea. Cada uno recibe su propio correo.`}>
          {(id) => <Textarea id={id} rows={3} value={para} onChange={(e) => setPara(e.target.value)} placeholder="rrhh@empresa.com, contacto@otra.com" />}
        </Field>
        <Field label="Asunto">{(id) => <Input id={id} value={asunto} maxLength={150} onChange={(e) => setAsunto(e.target.value)} />}</Field>
        <Field label="Mensaje">{(id) => <Textarea id={id} rows={8} value={mensaje} maxLength={5000} onChange={(e) => setMensaje(e.target.value)} />}</Field>
        <Button variant="primary" size="lg" loading={enviando} onClick={enviar}>
          Enviar hoja de vida
        </Button>
        {resultado && (
          <Notice tone={resultado.fallidos.length ? "warn" : "ok"}>
            Enviados: {resultado.enviados.join(", ")}.
            {resultado.fallidos.length > 0 && <> No se pudo enviar a: {resultado.fallidos.join(", ")}.</>}
          </Notice>
        )}
      </div>
    </div>
  );
}
