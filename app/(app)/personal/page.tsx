"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { FirmaEditor } from "@/components/firma/firma-editor";
import { blobToBase64, FIRMA_MAX_BYTES } from "@/components/firma/image-tools";
import { IconPlus, IconTrash } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, EmptyState, Field, Input, Modal, Notice, PageHeader } from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";

interface Persona {
  id: string; nombre: string; nombreNorm: string; firma: string;
  consentimiento: { otorgado: boolean; fecha: number; nota?: string };
  tieneCedula: boolean; tieneTelefono: boolean; createdAt: number; updatedAt: number;
  usos: { cantidad: number; ultima: number };
}

export default function PersonalPage() {
  const toast = useToast();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [buscar, setBuscar] = useState("");
  const [editar, setEditar] = useState<Persona | null>(null);
  const [nuevo, setNuevo] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true); setError("");
    try {
      const r = await apiFetch("/api/personal");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo cargar la base.");
      setPersonas(d.personas);
    } catch (e) { setError((e as Error).message); }
    finally { setCargando(false); }
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);

  const visibles = useMemo(() => {
    const q = buscar.trim().toLocaleLowerCase("es");
    return personas.filter((p) => !q || p.nombre.toLocaleLowerCase("es").includes(q));
  }, [personas, buscar]);

  async function borrar(p: Persona) {
    if (!window.confirm(`¿Revocar el consentimiento y borrar la firma de ${p.nombre}?`)) return;
    try {
      const r = await apiFetch(`/api/personal/${p.id}`, { method: "DELETE" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo borrar la persona.");
      setPersonas((items) => items.filter((x) => x.id !== p.id));
      toast.success("Firma borrada", "El consentimiento quedó revocado.");
    } catch (e) { toast.error("No se pudo borrar", (e as Error).message); }
  }

  return <>
    <PageHeader eyebrow="Historial de hojas · Firmas" title="Firmas autorizadas" description="Guarda una firma solo después de recibir autorización expresa de la persona. Cada cuenta tiene su propia base." action={<Button variant="primary" icon={<IconPlus width={16} height={16} />} onClick={() => setNuevo(true)}>Agregar persona</Button>} />
    <nav aria-label="Historial de hojas" className="mb-5 inline-flex rounded-ctl border border-border bg-surface p-1 text-[13px]">
      <Link href="/hojas" className="rounded-[5px] px-3 py-2 font-medium text-muted hover:text-fg">Historial</Link>
      <Link href="/personal" aria-current="page" className="rounded-[5px] bg-brand px-3 py-2 font-medium text-brand-fg">Firmas autorizadas</Link>
    </nav>
    <Notice tone="warn" className="mb-6">La firma y los datos opcionales solo se usan en las planillas que generes. Puedes revocar el permiso y borrar todo desde aquí.</Notice>
    <div className="mb-5 max-w-md"><Field label="Buscar persona">{(id) => <Input id={id} value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre" />}</Field></div>
    {error && <Notice tone="danger" className="mb-5">{error}<button className="ml-2 font-bold underline" onClick={() => void cargar()}>Reintentar</button></Notice>}
    {cargando ? <p role="status" className="py-10 text-center text-sm text-muted">Cargando la base…</p> : visibles.length === 0 ? <EmptyState title={personas.length ? "No hay coincidencias" : "La base está vacía"} description={personas.length ? "Prueba con otro nombre." : "Agrega una persona cuando tengas su autorización expresa."} action={!personas.length ? <Button variant="primary" onClick={() => setNuevo(true)}>Agregar persona</Button> : undefined} /> :
      <ul className="divide-y divide-border border-y border-border">
        {visibles.map((p) => <li key={p.id} className="grid gap-4 py-4 sm:grid-cols-[auto_1fr_auto] sm:items-center">
          <div className="grid h-16 w-36 place-items-center rounded-ctl border border-border bg-white p-2">
            <Image unoptimized width={320} height={96} src={`data:image/png;base64,${p.firma}`} alt={`Firma de ${p.nombre}`} className="max-h-full max-w-full object-contain" />
          </div>
          <div className="min-w-0"><p className="font-bold">{p.nombre}</p><p className="mt-1 text-xs text-muted">Consentimiento: {fecha(p.consentimiento.fecha)}</p><p className="mt-1 text-xs text-muted">Usada en {p.usos.cantidad} {p.usos.cantidad === 1 ? "planilla" : "planillas"}{p.usos.ultima ? ` · última vez ${fecha(p.usos.ultima)}` : ""}</p>
            {(p.tieneCedula || p.tieneTelefono) && <p className="mt-1 text-xs text-muted">Datos opcionales guardados: {[p.tieneCedula && "cédula", p.tieneTelefono && "teléfono"].filter(Boolean).join(" y ")}</p>}
          </div>
          <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => setEditar(p)}>Editar</Button><Button size="sm" variant="danger" icon={<IconTrash width={15} height={15} />} onClick={() => void borrar(p)}>Revocar y borrar</Button></div>
        </li>)}
      </ul>}
    <PersonaModal key={editar?.id ?? (nuevo ? "nueva" : "cerrada")} persona={editar} open={nuevo || !!editar} onClose={() => { setNuevo(false); setEditar(null); }} onSaved={async () => { setNuevo(false); setEditar(null); await cargar(); toast.success("Persona guardada"); }} />
  </>;
}

function PersonaModal({ persona, open, onClose, onSaved }: { persona: Persona | null; open: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [nombre, setNombre] = useState(persona?.nombre ?? "");
  const [firma, setFirma] = useState(persona?.firma ?? "");
  const [firmaEditor, setFirmaEditor] = useState(false);
  const [consentimiento, setConsentimiento] = useState(false);
  const [nota, setNota] = useState(persona?.consentimiento.nota ?? "");
  const [guardarCedula, setGuardarCedula] = useState(persona?.tieneCedula ?? false);
  const [cedula, setCedula] = useState("");
  const [guardarTelefono, setGuardarTelefono] = useState(persona?.tieneTelefono ?? false);
  const [telefono, setTelefono] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");

  async function guardar() {
    setError("");
    if (!nombre.trim()) return setError("Escribe el nombre de la persona.");
    if (!consentimiento) return setError("La persona debe autorizar el uso de su firma.");
    if (!firma) return setError("Agrega la firma de la persona.");
    if (Math.floor(firma.length * 3 / 4) > FIRMA_MAX_BYTES) return setError("La firma supera 150 KB.");
    if (guardarCedula && !cedula.trim() && !persona?.tieneCedula) return setError("Escribe la cédula o desactiva su almacenamiento.");
    if (guardarTelefono && !telefono.trim() && !persona?.tieneTelefono) return setError("Escribe el teléfono o desactiva su almacenamiento.");
    setCargando(true);
    try {
      const r = await apiFetch(persona ? `/api/personal/${persona.id}` : "/api/personal", { method: persona ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre, firma, consentimiento: { otorgado: true, nota }, guardarCedula, ...(cedula ? { cedula } : {}), guardarTelefono, ...(telefono ? { telefono } : {}) }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "No se pudo guardar la persona.");
      await onSaved();
    } catch (e) { setError((e as Error).message); }
    finally { setCargando(false); }
  }

  return <Modal open={open} onClose={onClose} title={persona ? "Editar persona" : "Agregar persona"} wide footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={cargando} onClick={() => void guardar()}>Guardar</Button></>}>
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-4">
        <Field label="Nombre completo">{(id) => <Input id={id} value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />}</Field>
        <div className="space-y-2"><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consentimiento} onChange={(e) => setConsentimiento(e.target.checked)} className="mt-0.5 accent-[rgb(var(--brand))]" /><span>La persona autorizó el uso de su firma en las planillas del Teatro <span className="text-danger">*</span></span></label><p className="text-xs text-muted">Marca esto solo después de recibir la autorización de la persona.</p></div>
        <Field label="Nota de autorización" hint="Opcional; no incluyas datos sensibles">{(id) => <Input id={id} value={nota} maxLength={240} onChange={(e) => setNota(e.target.value)} placeholder="Por ejemplo, autorización verbal el 30/11/2026" />}</Field>
        <div className="space-y-3 border-t border-border pt-4">
          <p className="text-sm font-bold">Datos opcionales</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={guardarCedula} onChange={(e) => setGuardarCedula(e.target.checked)} className="accent-[rgb(var(--brand))]" />Guardar cédula</label>
          {guardarCedula && <Field label="Cédula" hint={persona?.tieneCedula && !cedula ? "Hay una cédula guardada; déjala vacía para conservarla." : undefined}>{(id) => <Input id={id} inputMode="numeric" value={cedula} maxLength={15} onChange={(e) => setCedula(e.target.value.replace(/\D/g, ""))} />}</Field>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={guardarTelefono} onChange={(e) => setGuardarTelefono(e.target.checked)} className="accent-[rgb(var(--brand))]" />Guardar teléfono</label>
          {guardarTelefono && <Field label="Teléfono" hint={persona?.tieneTelefono && !telefono ? "Hay un teléfono guardado; déjalo vacío para conservarlo." : undefined}>{(id) => <Input id={id} inputMode="tel" value={telefono} maxLength={20} onChange={(e) => setTelefono(e.target.value)} />}</Field>}
          <p className="text-xs text-muted">Ambos están desactivados por defecto y no aparecen en el listado.</p>
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-bold">Firma PNG · máximo 150 KB</p>
        {firmaEditor ? <FirmaEditor onCancel={() => setFirmaEditor(false)} onSave={async (png) => { setFirma(await blobToBase64(png)); setFirmaEditor(false); }} /> : <div className="space-y-3">
          <div className="grid min-h-40 place-items-center rounded-box border border-border bg-white p-4">{firma ? <Image unoptimized width={640} height={192} src={`data:image/png;base64,${firma}`} alt="Vista previa de la firma" className="max-h-32 max-w-full object-contain" /> : <span className="text-sm text-muted">Sin firma</span>}</div>
          <Button onClick={() => setFirmaEditor(true)}>{firma ? "Cambiar firma" : "Dibujar o subir firma"}</Button>
        </div>}
      </div>
    </div>
    {error && <Notice tone="danger" className="mt-4">{error}</Notice>}
  </Modal>;
}

function fecha(timestamp: number) {
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "medium" }).format(new Date(timestamp));
}
