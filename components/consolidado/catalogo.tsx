"use client";

import { useMemo, useState } from "react";
import { IconPencil, IconPlus, IconTrash } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Modal } from "@/components/ui";
import { dependenciaSchema } from "@/lib/consolidado/config";
import { leerArchivoTabla } from "@/lib/consolidado/leer";
import { clave, formatoCentro, limpiar, soloDigitos } from "@/lib/consolidado/normalizar";
import { LABORES, type ConfigConsolidado, type Dependencia, type Labor } from "@/lib/consolidado/tipos";
import { revisarArchivo, SubidaVarios } from "./comun";

type Guardar = (c: ConfigConsolidado) => Promise<void>;
const VACIA: Dependencia = { nombre: "", alias: [], centroCostos: "", cuenta: "", proyecto: "" };

/** Catálogo de dependencias: crear, editar, borrar y crear desde un Excel existente. */
export function Catalogo({ cfg, guardar, guardando }: { cfg: ConfigConsolidado; guardar: Guardar; guardando: boolean }) {
  const toast = useToast();
  const [editando, setEditando] = useState<{ i: number; d: Dependencia } | null>(null);
  const [buscar, setBuscar] = useState("");
  const [propuesta, setPropuesta] = useState<Propuesta[] | null>(null);
  const [leyendo, setLeyendo] = useState(false);

  const lista = cfg.dependencias.map((d, i) => ({ d, i })).filter(({ d }) => !buscar || clave(`${d.nombre} ${d.alias.join(" ")} ${d.centroCostos}`).includes(clave(buscar)));

  async function guardarUna(i: number, d: Dependencia) {
    const limpia = { nombre: limpiar(d.nombre), alias: d.alias.map(limpiar).filter(Boolean), centroCostos: formatoCentro(d.centroCostos), cuenta: soloDigitos(d.cuenta), proyecto: soloDigitos(d.proyecto) };
    const r = dependenciaSchema.safeParse(limpia);
    if (!r.success) return toast.error("Revisa los datos", r.error.issues[0]?.message);
    if (cfg.dependencias.some((x, j) => j !== i && clave(x.nombre) === clave(limpia.nombre))) return toast.error("Ya existe", "Hay otra dependencia con ese nombre.");
    const deps = [...cfg.dependencias];
    if (i < 0) deps.push(r.data);
    else deps[i] = r.data;
    try {
      await guardar({ ...cfg, dependencias: deps.sort((a, b) => a.nombre.localeCompare(b.nombre, "es")) });
      setEditando(null);
      toast.success("Catálogo guardado");
    } catch (e) {
      toast.error("No se guardó", e instanceof Error ? e.message : "");
    }
  }

  async function borrar(i: number) {
    const d = cfg.dependencias[i];
    if (!confirm(`¿Borrar ${d.nombre} del catálogo?`)) return;
    try {
      await guardar({ ...cfg, dependencias: cfg.dependencias.filter((_, j) => j !== i) });
    } catch (e) {
      toast.error("No se borró", e instanceof Error ? e.message : "");
    }
  }

  async function desdeExcel(f: File | undefined) {
    if (!f) return;
    const malo = revisarArchivo(f, /\.(xlsx|csv)$/i);
    if (malo) return toast.error("Archivo", malo);
    setLeyendo(true);
    try {
      const r = await leerArchivoTabla(f.name, await f.arrayBuffer());
      const p = proponer(r.filas, cfg.dependencias);
      if (!p.length) toast.error("Nada nuevo", "Todas las dependencias del Excel ya están en el catálogo.");
      setPropuesta(p.length ? p : null);
    } catch (e) {
      toast.error("No se pudo leer", e instanceof Error ? e.message : "");
    } finally {
      setLeyendo(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar dependencia o centro de costos" className="max-w-sm flex-1" aria-label="Buscar dependencia" />
        <Button variant="primary" icon={<IconPlus width={14} height={14} />} onClick={() => setEditando({ i: -1, d: VACIA })}>
          Nueva dependencia
        </Button>
      </div>

      {cfg.dependencias.length === 0 ? (
        <p className="text-[13px] text-muted">El catálogo está vacío. Crea las dependencias una por una o súbelas desde un consolidado que ya tengas.</p>
      ) : (
        <div className="max-h-[520px] overflow-auto rounded-box border border-border">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead className="sticky top-0 bg-surface text-[11px] uppercase tracking-[0.05em] text-muted">
              <tr className="border-b border-border">
                <th className="px-3 py-2 font-bold">Dependencia</th>
                <th className="px-3 py-2 font-bold">Centro de costos</th>
                <th className="px-3 py-2 font-bold">Cuenta</th>
                <th className="px-3 py-2 font-bold">Proyecto</th>
                <th className="w-24 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lista.map(({ d, i }) => (
                <tr key={d.nombre}>
                  <td className="px-3 py-2">
                    <p className="font-bold">{d.nombre}</p>
                    {d.alias.length > 0 && <p className="text-[12px] text-muted">También: {d.alias.join(", ")}</p>}
                  </td>
                  <td className="tabular px-3 py-2">{d.centroCostos}</td>
                  <td className="tabular px-3 py-2">{d.cuenta}</td>
                  <td className="tabular px-3 py-2">{d.proyecto}</td>
                  <td className="px-2 py-1">
                    <div className="flex justify-end">
                      <button type="button" aria-label={`Editar ${d.nombre}`} onClick={() => setEditando({ i, d })} className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg">
                        <IconPencil width={15} height={15} />
                      </button>
                      <button type="button" aria-label={`Borrar ${d.nombre}`} onClick={() => void borrar(i)} className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger">
                        <IconTrash width={15} height={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="border-t border-border pt-6">
        <h3 className="text-[15px] font-bold">Crear catálogo desde un Excel existente</h3>
        <p className="mt-0.5 text-[13px] text-muted">Toma de un consolidado anterior cada dependencia con su centro de costos, cuenta y proyecto. Si una tiene varios, eliges el correcto.</p>
        <div className="mt-3">
          <SubidaVarios titulo={leyendo ? "Leyendo…" : "Toca o arrastra el consolidado"} ayuda="Se lee en este equipo; solo se guardan los datos de las dependencias." tipos={["Excel", "CSV"]} accept=".xlsx,.csv" multiple={false} ocupado={leyendo} onArchivos={(l) => void desdeExcel(l[0])} />
        </div>
      </section>

      {editando && <EditarDependencia inicial={editando.d} guardando={guardando} onCancelar={() => setEditando(null)} onGuardar={(d) => void guardarUna(editando.i, d)} />}
      {propuesta && (
        <ElegirPropuesta
          propuesta={propuesta}
          guardando={guardando}
          onCancelar={() => setPropuesta(null)}
          onGuardar={async (nuevas) => {
            try {
              await guardar({ ...cfg, dependencias: [...cfg.dependencias, ...nuevas].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")) });
              setPropuesta(null);
              toast.success(`${nuevas.length} dependencia${nuevas.length === 1 ? "" : "s"} agregada${nuevas.length === 1 ? "" : "s"}`);
            } catch (e) {
              toast.error("No se guardó", e instanceof Error ? e.message : "");
            }
          }}
        />
      )}
    </div>
  );
}

function EditarDependencia({ inicial, guardando, onCancelar, onGuardar }: { inicial: Dependencia; guardando: boolean; onCancelar: () => void; onGuardar: (d: Dependencia) => void }) {
  const [d, setD] = useState({ ...inicial, aliasTxt: inicial.alias.join(", ") });
  const centro = formatoCentro(d.centroCostos);
  const errCentro = d.centroCostos && !/^\d{8}-\d{6}$/.test(centro) ? "Debe ser ########-######." : null;
  return (
    <Modal
      open
      onClose={onCancelar}
      title={inicial.nombre ? "Editar dependencia" : "Nueva dependencia"}
      footer={
        <>
          <Button variant="ghost" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button variant="primary" loading={guardando} disabled={!d.nombre.trim() || !!errCentro || !d.centroCostos} onClick={() => onGuardar({ ...d, alias: d.aliasTxt.split(",") })}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nombre" className="sm:col-span-2">
          {(id) => <Input id={id} value={d.nombre} maxLength={120} onChange={(e) => setD({ ...d, nombre: e.target.value })} placeholder="Facultad de Diseño" />}
        </Field>
        <Field label="Otras formas de escribirla" hint="Separadas por coma. Ej.: Diseño, Fac. Diseño" className="sm:col-span-2">
          {(id) => <Input id={id} value={d.aliasTxt} onChange={(e) => setD({ ...d, aliasTxt: e.target.value })} />}
        </Field>
        <Field label="Centro de costos" error={errCentro} hint={centro !== d.centroCostos && !errCentro ? `Queda ${centro}` : undefined}>
          {(id) => <Input id={id} value={d.centroCostos} inputMode="numeric" onChange={(e) => setD({ ...d, centroCostos: e.target.value })} placeholder="29150006-202001" />}
        </Field>
        <Field label="Cuenta">{(id) => <Input id={id} value={d.cuenta} inputMode="numeric" onChange={(e) => setD({ ...d, cuenta: e.target.value.replace(/\D/g, "") })} />}</Field>
        <Field label="Proyecto">{(id) => <Input id={id} value={d.proyecto} inputMode="numeric" onChange={(e) => setD({ ...d, proyecto: e.target.value.replace(/\D/g, "") })} />}</Field>
      </div>
    </Modal>
  );
}

interface Propuesta {
  nombre: string;
  alias: string[];
  centroCostos: Array<[string, number]>;
  cuenta: Array<[string, number]>;
  proyecto: Array<[string, number]>;
}

/** Dependencias de un Excel que aún no están en el catálogo, con los valores que usa cada una (más usado primero). */
function proponer(filas: Array<{ dependencia: string; centroCostos: string; cuenta: string; proyecto: string }>, catalogo: Dependencia[]): Propuesta[] {
  const g = new Map<string, { nombres: Map<string, number>; c: Map<string, number>; cu: Map<string, number>; p: Map<string, number> }>();
  const sumar = (m: Map<string, number>, v: string) => v && m.set(v, (m.get(v) ?? 0) + 1);
  for (const f of filas) {
    const k = clave(f.dependencia);
    if (!k || catalogo.some((d) => clave(d.nombre) === k || d.alias.some((a) => clave(a) === k))) continue;
    const x = g.get(k) ?? { nombres: new Map(), c: new Map(), cu: new Map(), p: new Map() };
    sumar(x.nombres, limpiar(f.dependencia));
    sumar(x.c, formatoCentro(f.centroCostos));
    sumar(x.cu, soloDigitos(f.cuenta));
    sumar(x.p, soloDigitos(f.proyecto));
    g.set(k, x);
  }
  const orden = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);
  return [...g.values()]
    .map((x) => {
      const nombres = orden(x.nombres).map(([n]) => n);
      return { nombre: nombres[0], alias: nombres.slice(1), centroCostos: orden(x.c), cuenta: orden(x.cu), proyecto: orden(x.p) };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

function ElegirPropuesta({ propuesta, guardando, onCancelar, onGuardar }: { propuesta: Propuesta[]; guardando: boolean; onCancelar: () => void; onGuardar: (d: Dependencia[]) => void }) {
  const [eleccion, setEleccion] = useState(() => propuesta.map((p) => ({ incluir: true, centroCostos: p.centroCostos[0]?.[0] ?? "", cuenta: p.cuenta[0]?.[0] ?? "", proyecto: p.proyecto[0]?.[0] ?? "" })));
  const conflictos = useMemo(() => propuesta.filter((p) => p.centroCostos.length > 1 || p.cuenta.length > 1 || p.proyecto.length > 1).length, [propuesta]);
  const validas = propuesta
    .map((p, i) => ({ nombre: p.nombre, alias: p.alias, ...eleccion[i], ok: /^\d{8}-\d{6}$/.test(eleccion[i].centroCostos) }))
    .filter((d) => eleccion[propuesta.findIndex((p) => p.nombre === d.nombre)].incluir);
  const opciones = (vals: Array<[string, number]>, i: number, k: "centroCostos" | "cuenta" | "proyecto") =>
    vals.length <= 1 ? (
      <span className="tabular">{vals[0]?.[0] || <span className="text-muted">—</span>}</span>
    ) : (
      <span className="flex flex-col gap-1">
        {vals.map(([v, n]) => (
          <label key={v} className="flex min-h-8 cursor-pointer items-center gap-2">
            <input type="radio" name={`${k}-${i}`} checked={eleccion[i][k] === v} onChange={() => setEleccion((e) => e.map((x, j) => (j === i ? { ...x, [k]: v } : x)))} className="accent-[#C8201A]" />
            <span className="tabular">{v}</span>
            <span className="text-[11px] text-muted">
              {n} fila{n === 1 ? "" : "s"}
            </span>
          </label>
        ))}
      </span>
    );
  return (
    <Modal
      open
      wide
      onClose={onCancelar}
      title="Dependencias encontradas"
      footer={
        <>
          <Button variant="ghost" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button variant="primary" loading={guardando} disabled={!validas.length || validas.some((d) => !d.ok)} onClick={() => onGuardar(validas.map(({ ok: _ok, incluir: _i, ...d }) => d))}>
            Agregar {validas.length}
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">
        {propuesta.length} dependencia{propuesta.length === 1 ? "" : "s"} nueva{propuesta.length === 1 ? "" : "s"}
        {conflictos ? `; ${conflictos} con valores distintos: elige el correcto.` : "."}
      </p>
      <div className="mt-3 max-h-[60vh] overflow-auto rounded-box border border-border">
        <table className="w-full min-w-[620px] text-left text-[12px]">
          <thead className="sticky top-0 bg-surface text-[10px] uppercase tracking-[0.05em] text-muted">
            <tr className="border-b border-border">
              <th className="w-10 px-2 py-2" />
              <th className="px-2 py-2 font-bold">Dependencia</th>
              <th className="px-2 py-2 font-bold">Centro de costos</th>
              <th className="px-2 py-2 font-bold">Cuenta</th>
              <th className="px-2 py-2 font-bold">Proyecto</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {propuesta.map((p, i) => (
              <tr key={p.nombre} className="align-top">
                <td className="px-2 py-2">
                  <input type="checkbox" aria-label={`Incluir ${p.nombre}`} checked={eleccion[i].incluir} onChange={(e) => setEleccion((x) => x.map((y, j) => (j === i ? { ...y, incluir: e.target.checked } : y)))} className="h-4 w-4 accent-[#C8201A]" />
                </td>
                <td className="px-2 py-2">
                  <p className="font-bold">{p.nombre}</p>
                  {p.alias.length > 0 && <p className="text-[11px] text-muted">También: {p.alias.join(", ")}</p>}
                  {eleccion[i].incluir && !/^\d{8}-\d{6}$/.test(eleccion[i].centroCostos) && <p className="text-[11px] text-danger">Sin centro de costos válido</p>}
                </td>
                <td className="px-2 py-2">{opciones(p.centroCostos, i, "centroCostos")}</td>
                <td className="px-2 py-2">{opciones(p.cuenta, i, "cuenta")}</td>
                <td className="px-2 py-2">{opciones(p.proyecto, i, "proyecto")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

/** Tarifas por labor (valor hora). */
export function TarifasForm({ cfg, guardar, guardando }: { cfg: ConfigConsolidado; guardar: Guardar; guardando: boolean }) {
  const toast = useToast();
  const [t, setT] = useState(cfg.tarifas);
  const cambio = LABORES.some((l) => t[l] !== cfg.tarifas[l]);
  return (
    <div className="max-w-xl">
      <p className="text-[13px] text-muted">Valor de la hora para cada labor. Se usa al armar las filas y en la revisión del valor hora.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        {LABORES.map((l: Labor) => (
          <Field key={l} label={l}>
            {(id) => (
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">$</span>
                <Input
                  id={id}
                  inputMode="numeric"
                  className="tabular pl-6"
                  value={t[l] ? t[l].toLocaleString("es-CO") : ""}
                  onChange={(e) => setT({ ...t, [l]: Number(e.target.value.replace(/\D/g, "").slice(0, 7)) || 0 })}
                />
              </div>
            )}
          </Field>
        ))}
      </div>
      <div className="mt-5 flex gap-2">
        <Button
          variant="primary"
          disabled={!cambio}
          loading={guardando}
          onClick={async () => {
            try {
              await guardar({ ...cfg, tarifas: t });
              toast.success("Tarifas guardadas");
            } catch (e) {
              toast.error("No se guardó", e instanceof Error ? e.message : "");
            }
          }}
        >
          Guardar tarifas
        </Button>
        {cambio && (
          <Button variant="ghost" onClick={() => setT(cfg.tarifas)}>
            Deshacer
          </Button>
        )}
      </div>
    </div>
  );
}
