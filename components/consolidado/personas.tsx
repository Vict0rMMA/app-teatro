"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConfirmar } from "@/components/confirmar";
import { IconDownload, IconEye, IconPencil, IconPlus, IconTrash } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Badge, Button, Field, Input, Modal, Notice, cx } from "@/components/ui";
import { leerArchivoTabla } from "@/lib/consolidado/leer";
import { clave, soloDigitos } from "@/lib/consolidado/normalizar";
import { aprender, cedulaGuardable, enmascarar, type Conflicto, type Persona } from "@/lib/consolidado/personas";
import type { ConfigConsolidado } from "@/lib/consolidado/tipos";
import { apiFetch, apiJson } from "@/lib/firebase/client";
import { descargar, revisarArchivo, SubidaVarios } from "./comun";

type Guardar = (c: ConfigConsolidado) => Promise<void>;

/** Personas guardadas (solo si el directorio está encendido). Vive en memoria de la pestaña. */
export function usePersonas(activo: boolean) {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recargar = useCallback(async () => {
    if (!activo) return setPersonas([]);
    setCargando(true);
    try {
      const r = await apiJson<{ personas: Persona[] }>("/api/consolidado/personas");
      setPersonas(r.personas);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar.");
    } finally {
      setCargando(false);
    }
  }, [activo]);
  useEffect(() => {
    void recargar();
  }, [recargar]);

  const guardarVarias = useCallback(
    async (lista: Array<{ nombre: string; cedula: string; celular?: string }>, opts: { reemplazar?: boolean; origen?: "manual" | "archivo" | "confirmada" } = {}) => {
      const r = await apiJson<{ guardadas: number; conflictos: Conflicto[] }>("/api/consolidado/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personas: lista, reemplazar: !!opts.reemplazar, origen: opts.origen ?? "manual" }),
      });
      await recargar();
      return r;
    },
    [recargar],
  );

  const borrar = useCallback(
    async (cuerpo: { id: string } | { todo: true }) => {
      const res = await apiFetch("/api/consolidado/personas", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "No se pudo borrar.");
      await recargar();
    },
    [recargar],
  );

  return { personas, cargando, error, recargar, guardarVarias, borrar };
}

/** Elegir entre la cédula guardada y la nueva cuando no coinciden. */
export function ElegirConflictos({ conflictos, onListo }: { conflictos: Conflicto[]; onListo: (usarNuevas: Conflicto[]) => void }) {
  const [nuevas, setNuevas] = useState<Set<string>>(new Set());
  return (
    <Modal
      open
      onClose={() => onListo([])}
      title="Cédulas distintas a las guardadas"
      footer={
        <Button variant="primary" onClick={() => onListo(conflictos.filter((c) => nuevas.has(c.nombre)))}>
          Listo
        </Button>
      }
    >
      <p className="text-[13px] text-muted">Estas personas ya tienen otra cédula guardada. Elige cuál dejar (no se cambia sola).</p>
      <ul className="mt-3 divide-y divide-border rounded-box border border-border">
        {conflictos.map((c) => (
          <li key={c.nombre} className="px-3 py-3">
            <p className="text-[13px] font-bold">{c.nombre}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {[
                ["guardada", c.guardada, "Dejar la guardada"],
                ["nueva", c.nueva, "Usar la nueva"],
              ].map(([k, ced, t]) => {
                const activa = (k === "nueva") === nuevas.has(c.nombre);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() =>
                      setNuevas((s) => {
                        const n = new Set(s);
                        if (k === "nueva") n.add(c.nombre);
                        else n.delete(c.nombre);
                        return n;
                      })
                    }
                    className={cx("min-h-10 rounded-ctl border px-3 py-2 text-left text-[12px]", activa ? "border-brand bg-brand/[0.06]" : "border-border hover:border-fg/30")}
                  >
                    <span className="block font-bold">{t}</span>
                    <span className="tabular text-muted">{ced}</span>
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function PersonasVista({ cfg, guardar, esAdmin }: { cfg: ConfigConsolidado; guardar: Guardar; esAdmin: boolean }) {
  const toast = useToast();
  const [confirmar, ventana] = useConfirmar();
  const aceptado = !!cfg.directorio?.aceptadoEn;
  const activo = aceptado && !!cfg.directorio?.activo;
  const { personas, cargando, error, guardarVarias, borrar } = usePersonas(aceptado);
  const [buscar, setBuscar] = useState("");
  const [visibles, setVisibles] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<Persona | null>(null);
  const [acepta, setAcepta] = useState(false);
  const [importacion, setImportacion] = useState<{ nuevas: Array<{ nombre: string; cedula: string }>; conflictos: Conflicto[]; invalidas: number } | null>(null);
  const [conflictos, setConflictos] = useState<Conflicto[] | null>(null);
  const [leyendo, setLeyendo] = useState(false);

  const lista = useMemo(() => {
    const k = clave(buscar);
    const d = soloDigitos(buscar);
    return personas.filter((p) => !k || clave(p.nombre).includes(k) || (d.length >= 3 && p.cedula.includes(d)));
  }, [personas, buscar]);

  async function cambiarDirectorio(activoNuevo: boolean) {
    try {
      await guardar({ ...cfg, directorio: { activo: activoNuevo, aceptadoEn: cfg.directorio?.aceptadoEn ?? Date.now() } });
      toast.success(activoNuevo ? "Directorio encendido" : "Directorio apagado", activoNuevo ? "Se recordarán nombres y cédulas para autollenar." : "No se guardará nada nuevo.");
    } catch (e) {
      toast.error("No se guardó", e instanceof Error ? e.message : "");
    }
  }

  /** Uno o varios Excel (p. ej. los consolidados de dos meses): junta nombre y cédula de todos. */
  async function desdeExcel(archivos: File[]) {
    if (!archivos.length) return;
    setLeyendo(true);
    try {
      const filas: Array<{ nombre: string; cedula: string }> = [];
      const malos: string[] = [];
      for (const f of archivos.slice(0, 10)) {
        const malo = revisarArchivo(f, /\.(xlsx|csv)$/i);
        if (malo) {
          malos.push(`${f.name}: ${malo}`);
          continue;
        }
        try {
          filas.push(...(await leerArchivoTabla(f.name, await f.arrayBuffer())).filas);
        } catch (e) {
          malos.push(`${f.name}: ${e instanceof Error ? e.message : "no se pudo leer"}`);
        }
      }
      if (malos.length) toast.error("Algunos archivos no se leyeron", malos.join(" · "));
      const validas = filas.filter((x) => x.nombre && cedulaGuardable(x.cedula));
      // Si una misma persona viene con dos cédulas entre archivos, se toma la más repetida.
      const porNombre = new Map<string, Map<string, { nombre: string; cedula: string; n: number }>>();
      for (const v of validas) {
        const k = clave(v.nombre);
        const m = porNombre.get(k) ?? new Map();
        const prev = m.get(v.cedula);
        m.set(v.cedula, { nombre: prev?.nombre ?? v.nombre.trim(), cedula: v.cedula, n: (prev?.n ?? 0) + 1 });
        porNombre.set(k, m);
      }
      const unicas = [...porNombre.values()].map((m) => [...m.values()].sort((a, b) => b.n - a.n)[0]);
      const a = aprender(unicas, personas);
      setImportacion({ ...a, invalidas: filas.length - validas.length });
    } finally {
      setLeyendo(false);
    }
  }

  async function exportar() {
    const { default: Excel } = await import("exceljs");
    const wb = new Excel.Workbook();
    const ws = wb.addWorksheet("Personas");
    ws.columns = [{ width: 40 }, { width: 16 }];
    ws.addRow(["NOMBRE", "CÉDULA"]).font = { name: "Arial", bold: true };
    for (const p of personas) {
      const row = ws.addRow([p.nombre, p.cedula]);
      row.getCell(2).numFmt = "@";
    }
    descargar(new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer), "Personas.xlsx");
  }

  if (!aceptado)
    return (
      <div className="max-w-xl">
        <h3 className="text-[17px] font-bold">Recordar nombres y cédulas</h3>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          La app recordará, en una base <span className="font-bold text-fg">compartida con las cuentas que tienen Consolidado</span>, el{" "}
          <span className="font-bold text-fg">nombre y la cédula</span> de las personas (y el{" "}
          <span className="font-bold text-fg">celular</span>, solo si lo escribes) para autollenar el consolidado y corregir lo que se lea mal. Nunca guarda
          firmas. Úsalo solo con datos que ya manejas y con la autorización de tratamiento de datos de la universidad (Ley 1581 de 2012). Lo ves, editas y
          borras en esta pestaña; puedes apagarlo o borrar todo cuando quieras, y se borra al eliminar tu cuenta.
        </p>
        <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-[13px]">
          <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[#C8201A]" />
          <span>Entiendo y acepto que se guarden nombres, cédulas y, si los escribo, celulares en la base compartida, con autorización de las personas.</span>
        </label>
        <Button variant="primary" className="mt-4" disabled={!acepta} onClick={() => void cambiarDirectorio(true)}>
          Activar
        </Button>
      </div>
    );

  return (
    <div className="space-y-5">
      {ventana}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" role="switch" aria-checked={activo} onClick={() => void cambiarDirectorio(!activo)} className="flex min-h-10 items-center gap-2.5 text-[14px]">
          <span aria-hidden className={cx("relative h-[22px] w-10 shrink-0 rounded-full transition-colors duration-150", activo ? "bg-brand" : "bg-border")}>
            <span className={cx("absolute left-[3px] top-[3px] h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150", activo && "translate-x-[18px]")} />
          </span>
          <span className="font-bold">Recordar nombres y cédulas</span>
        </button>
        <Badge tone="neutral">
          {personas.length} persona{personas.length === 1 ? "" : "s"} · base compartida
        </Badge>
      </div>
      {!activo && <Notice>Está apagado: no se guarda nada nuevo ni se autollena. Lo guardado sigue aquí hasta que lo borres.</Notice>}

      <div className="flex flex-wrap items-center gap-2">
        <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar por nombre o cédula" aria-label="Buscar persona" className="max-w-sm flex-1" />
        <Button variant="primary" disabled={!activo} icon={<IconPlus width={14} height={14} />} onClick={() => setEditando({ id: "", nombre: "", cedula: "" })}>
          Agregar
        </Button>
        <Button disabled={!personas.length} icon={<IconDownload width={14} height={14} />} onClick={() => void exportar()}>
          Exportar
        </Button>
      </div>

      {error && <Notice tone="danger">{error}</Notice>}
      {cargando && !personas.length ? (
        <p className="text-[13px] text-muted">Cargando…</p>
      ) : !personas.length ? (
        <p className="text-[13px] text-muted">Aún no hay personas. Se agregan solas al copiar o exportar el consolidado, o súbelas desde un Excel.</p>
      ) : (
        <ul className="max-h-[480px] divide-y divide-border overflow-y-auto rounded-box border border-border bg-surface">
          {lista.map((p) => {
            const ver = visibles.has(p.id);
            return (
              <li key={p.id} className="flex items-center gap-2 px-3 py-1.5 sm:px-4">
                <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{p.nombre}</span>
                <span className="tabular w-[104px] text-right text-[13px] text-muted">{ver ? p.cedula : enmascarar(p.cedula)}</span>
                <span className="tabular hidden w-[104px] text-right text-[12px] text-faint sm:inline">{p.celular ? (ver ? p.celular : enmascarar(p.celular)) : ""}</span>
                <button
                  type="button"
                  aria-label={ver ? `Ocultar la cédula de ${p.nombre}` : `Mostrar la cédula de ${p.nombre}`}
                  onClick={() =>
                    setVisibles((s) => {
                      const n = new Set(s);
                      if (ver) n.delete(p.id);
                      else n.add(p.id);
                      return n;
                    })
                  }
                  className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg"
                >
                  <IconEye width={15} height={15} />
                </button>
                <button type="button" aria-label={`Editar ${p.nombre}`} disabled={!activo} onClick={() => setEditando(p)} className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg disabled:opacity-40">
                  <IconPencil width={15} height={15} />
                </button>
                <button
                  type="button"
                  aria-label={`Borrar ${p.nombre}`}
                  onClick={async () => {
                    if (!(await confirmar({ titulo: "Borrar persona", texto: `Se quita ${p.nombre} del directorio.`, si: "Borrar", peligro: true }))) return;
                    await borrar({ id: p.id }).catch((e: Error) => toast.error("No se borró", e.message));
                  }}
                  className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger"
                >
                  <IconTrash width={15} height={15} />
                </button>
              </li>
            );
          })}
          {!lista.length && <li className="px-4 py-6 text-center text-[13px] text-muted">Nadie con esa búsqueda.</li>}
        </ul>
      )}

      {activo && (
        <section className="border-t border-border pt-5">
          <h3 className="text-[15px] font-bold">Cargar desde tus consolidados</h3>
          <p className="mt-0.5 text-[13px] text-muted">Se toman las columnas NOMBRE y CÉDULA. Antes de guardar ves qué entra.</p>
          <div className="mt-3">
            <SubidaVarios titulo={leyendo ? "Leyendo…" : "Toca o arrastra los Excel"} ayuda="Uno o varios consolidados (o listas con nombre y cédula). Se juntan todos." tipos={["Excel", "CSV"]} accept=".xlsx,.csv" multiple ocupado={leyendo} onArchivos={(l) => void desdeExcel(l)} />
          </div>
        </section>
      )}

      {esAdmin && personas.length > 0 && (
        <section className="border-t border-border pt-5">
          <Button
            variant="ghost"
            className="text-danger"
            icon={<IconTrash width={14} height={14} />}
            onClick={async () => {
              if (!(await confirmar({ titulo: "Borrar todo el directorio", texto: `Se borran las ${personas.length} personas guardadas, para todas las cuentas.`, si: "Continuar", peligro: true }))) return;
              if (!(await confirmar({ titulo: "¿Seguro?", texto: "No se puede deshacer.", si: "Borrar todo", peligro: true }))) return;
              await borrar({ todo: true })
                .then(() => toast.success("Directorio borrado"))
                .catch((e: Error) => toast.error("No se borró", e.message));
            }}
          >
            Borrar todo el directorio
          </Button>
        </section>
      )}

      {editando && (
        <EditarPersona
          inicial={editando}
          onCancelar={() => setEditando(null)}
          onGuardar={async (p) => {
            try {
              if (editando.id && clave(editando.nombre) !== clave(p.nombre)) await borrar({ id: editando.id });
              await guardarVarias([p], { reemplazar: true, origen: "manual" });
              setEditando(null);
              toast.success("Guardado", p.nombre);
            } catch (e) {
              toast.error("No se guardó", e instanceof Error ? e.message : "");
            }
          }}
        />
      )}

      {importacion && (
        <Modal
          open
          onClose={() => setImportacion(null)}
          title="Personas del Excel"
          footer={
            <>
              <Button variant="ghost" onClick={() => setImportacion(null)}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                disabled={!importacion.nuevas.length && !importacion.conflictos.length}
                onClick={async () => {
                  try {
                    if (importacion.nuevas.length) await guardarVarias(importacion.nuevas, { origen: "archivo" });
                    const c = importacion.conflictos;
                    setImportacion(null);
                    toast.success(`${importacion.nuevas.length} persona${importacion.nuevas.length === 1 ? "" : "s"} guardada${importacion.nuevas.length === 1 ? "" : "s"}`);
                    if (c.length) setConflictos(c);
                  } catch (e) {
                    toast.error("No se guardó", e instanceof Error ? e.message : "");
                  }
                }}
              >
                Guardar
              </Button>
            </>
          }
        >
          <ul className="space-y-1 text-[13px]">
            <li>
              <span className="font-bold">{importacion.nuevas.length}</span> nuevas
            </li>
            <li>
              <span className="font-bold">{importacion.conflictos.length}</span> con otra cédula guardada (eliges después)
            </li>
            <li className="text-muted">{importacion.invalidas} filas sin nombre o con cédula no válida (no se guardan)</li>
          </ul>
          {importacion.nuevas.length > 0 && (
            <ul className="mt-3 max-h-[40vh] divide-y divide-border overflow-y-auto rounded-box border border-border">
              {importacion.nuevas.slice(0, 200).map((p) => (
                <li key={p.nombre} className="flex justify-between gap-3 px-3 py-1.5 text-[12px]">
                  <span className="truncate">{p.nombre}</span>
                  <span className="tabular text-muted">{enmascarar(p.cedula)}</span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}

      {conflictos && (
        <ElegirConflictos
          conflictos={conflictos}
          onListo={async (usar) => {
            setConflictos(null);
            if (usar.length) await guardarVarias(usar.map((c) => ({ nombre: c.nombre, cedula: c.nueva })), { reemplazar: true, origen: "confirmada" }).catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}

function EditarPersona({ inicial, onCancelar, onGuardar }: { inicial: Persona; onCancelar: () => void; onGuardar: (p: { nombre: string; cedula: string; celular?: string }) => void }) {
  const [nombre, setNombre] = useState(inicial.nombre);
  const [cedula, setCedula] = useState(inicial.cedula);
  const [celular, setCelular] = useState(inicial.celular ?? "");
  const celularOk = !celular || /^\d{7,12}$/.test(celular);
  const ok = nombre.trim().length >= 3 && cedulaGuardable(cedula) && celularOk;
  return (
    <Modal
      open
      onClose={onCancelar}
      title={inicial.id ? "Editar persona" : "Agregar persona"}
      footer={
        <>
          <Button variant="ghost" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!ok} onClick={() => onGuardar({ nombre: nombre.trim(), cedula, ...(celular ? { celular } : {}) })}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
        <Field label="Nombre completo">{(id) => <Input id={id} value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />}</Field>
        <Field label="Cédula" error={cedula && !cedulaGuardable(cedula) ? "De 6 a 11 dígitos." : null}>
          {(id) => <Input id={id} value={cedula} inputMode="numeric" onChange={(e) => setCedula(e.target.value.replace(/\D/g, "").slice(0, 11))} />}
        </Field>
        <Field label="Celular (opcional)" error={!celularOk ? "De 7 a 12 dígitos." : null} className="sm:col-span-2">
          {(id) => <Input id={id} value={celular} inputMode="tel" onChange={(e) => setCelular(e.target.value.replace(/\D/g, "").slice(0, 12))} />}
        </Field>
      </div>
    </Modal>
  );
}
