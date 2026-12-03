"use client";

import { TablaDesplazable } from "@/components/tabla-desplazable";
import { useState } from "react";
import { useConfirmar } from "@/components/confirmar";
import { IconPencil, IconPlus, IconTrash, IconX } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Modal, cx } from "@/components/ui";
import { dependenciaSchema } from "@/lib/consolidado/config";
import { leerArchivoTabla } from "@/lib/consolidado/leer";
import { clave, formatoCentro, limpiar, soloDigitos } from "@/lib/consolidado/normalizar";
import { LABORES, type Combinacion, type ConfigConsolidado, type Dependencia, type Labor } from "@/lib/consolidado/tipos";
import { combinaciones } from "@/lib/consolidado/validar";
import { revisarArchivo, SubidaVarios } from "./comun";

type Guardar = (c: ConfigConsolidado) => Promise<void>;
const VACIA: Dependencia = { nombre: "", alias: [], centroCostos: "", cuenta: "", proyecto: "", variantes: [] };
const mismaCombinacion = (a: Combinacion, b: Combinacion) => a.centroCostos === b.centroCostos && a.cuenta === b.cuenta && a.proyecto === b.proyecto;
const textoCombinacion = (c: Combinacion) => [c.centroCostos, c.cuenta, c.proyecto].filter(Boolean).join(" · ");

/** Catálogo de dependencias: crear, editar, borrar y crear desde un Excel existente. */
export function Catalogo({ cfg, guardar, guardando }: { cfg: ConfigConsolidado; guardar: Guardar; guardando: boolean }) {
  const toast = useToast();
  const [confirmar, ventana] = useConfirmar();
  const [editando, setEditando] = useState<{ i: number; d: Dependencia } | null>(null);
  const [buscar, setBuscar] = useState("");
  const [propuesta, setPropuesta] = useState<Propuesta[] | null>(null);
  const [leyendo, setLeyendo] = useState(false);

  const lista = cfg.dependencias
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => !buscar || clave(`${d.nombre} ${d.alias.join(" ")} ${combinaciones(d).map(textoCombinacion).join(" ")}`).includes(clave(buscar)));

  async function guardarUna(i: number, d: Dependencia) {
    const limpia = {
      nombre: limpiar(d.nombre),
      alias: d.alias.map(limpiar).filter(Boolean),
      centroCostos: formatoCentro(d.centroCostos),
      cuenta: soloDigitos(d.cuenta),
      proyecto: soloDigitos(d.proyecto),
      variantes: (d.variantes ?? []).map((v) => ({ centroCostos: formatoCentro(v.centroCostos), cuenta: soloDigitos(v.cuenta), proyecto: soloDigitos(v.proyecto) })),
    };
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
    const si = await confirmar({
      titulo: "Borrar dependencia",
      texto: (
        <>
          Se quita <span className="font-bold text-fg">{d.nombre}</span> del catálogo. Las planillas y los Excel ya hechos no cambian.
        </>
      ),
      si: "Borrar",
      peligro: true,
    });
    if (!si) return;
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
      if (!p.length) toast.success("Nada nuevo", "Las dependencias y combinaciones del Excel ya están en el catálogo.");
      setPropuesta(p.length ? p : null);
    } catch (e) {
      toast.error("No se pudo leer", e instanceof Error ? e.message : "");
    } finally {
      setLeyendo(false);
    }
  }

  /** Agrega las dependencias nuevas y las combinaciones nuevas de las que ya estaban. */
  async function agregarPropuesta(elegidas: Array<{ p: Propuesta; combos: Combinacion[] }>) {
    const deps = [...cfg.dependencias];
    let nuevas = 0;
    let alternas = 0;
    for (const { p, combos } of elegidas) {
      if (!combos.length) continue;
      const j = p.existente != null ? p.existente : -1;
      if (j >= 0) {
        const d = deps[j];
        const extra = combos.filter((c) => !combinaciones(d).some((x) => mismaCombinacion(x, c)));
        deps[j] = { ...d, variantes: [...(d.variantes ?? []), ...extra] };
        alternas += extra.length;
      } else {
        const [principal, ...resto] = combos;
        deps.push({ nombre: p.nombre, alias: p.alias, ...principal, variantes: resto });
        nuevas++;
        alternas += resto.length;
      }
    }
    try {
      await guardar({ ...cfg, dependencias: deps.sort((a, b) => a.nombre.localeCompare(b.nombre, "es")) });
      setPropuesta(null);
      toast.success(
        "Catálogo actualizado",
        [nuevas && `${nuevas} dependencia${nuevas === 1 ? "" : "s"} nueva${nuevas === 1 ? "" : "s"}`, alternas && `${alternas} combinación${alternas === 1 ? "" : "es"} alterna${alternas === 1 ? "" : "s"}`]
          .filter(Boolean)
          .join(" y "),
      );
    } catch (e) {
      toast.error("No se guardó", e instanceof Error ? e.message : "");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar dependencia, centro de costos o proyecto" className="max-w-sm flex-1" aria-label="Buscar dependencia" />
        <Button variant="primary" icon={<IconPlus width={14} height={14} />} onClick={() => setEditando({ i: -1, d: VACIA })}>
          Nueva dependencia
        </Button>
      </div>

      {cfg.dependencias.length === 0 ? (
        <p className="text-[13px] text-muted">El catálogo está vacío. Crea las dependencias una por una o súbelas desde un consolidado que ya tengas.</p>
      ) : (
        <TablaDesplazable className="rounded-box border border-border" altoMax="sm:max-h-[520px]">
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
                <tr key={d.nombre} className="align-top">
                  <td className="px-3 py-2">
                    <p className="font-bold">{d.nombre}</p>
                    {d.alias.length > 0 && <p className="text-[12px] text-muted">También: {d.alias.join(", ")}</p>}
                  </td>
                  {(["centroCostos", "cuenta", "proyecto"] as const).map((k) => (
                    <td key={k} className="tabular px-3 py-2">
                      {d[k]}
                      {(d.variantes ?? []).map((v, n) => (
                        <p key={n} className="text-[12px] text-muted">
                          {v[k] === d[k] ? " " : `o ${v[k] || "—"}`}
                        </p>
                      ))}
                    </td>
                  ))}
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
        </TablaDesplazable>
      )}

      <section className="border-t border-border pt-6">
        <h3 className="text-[15px] font-bold">Crear catálogo desde un Excel existente</h3>
        <p className="mt-0.5 text-[13px] text-muted">
          Toma de un consolidado anterior cada dependencia con su centro de costos, cuenta y proyecto. Si una usa varias combinaciones (por ejemplo
          dos proyectos), marca todas las que sean válidas.
        </p>
        <div className="mt-3">
          <SubidaVarios titulo={leyendo ? "Leyendo…" : "Toca o arrastra el consolidado"} ayuda="Se lee en este equipo; solo se guardan los datos de las dependencias." tipos={["Excel", "CSV"]} accept=".xlsx,.csv" multiple={false} ocupado={leyendo} onArchivos={(l) => void desdeExcel(l[0])} />
        </div>
      </section>

      {ventana}
      {editando && <EditarDependencia inicial={editando.d} guardando={guardando} onCancelar={() => setEditando(null)} onGuardar={(d) => void guardarUna(editando.i, d)} />}
      {propuesta && <ElegirPropuesta propuesta={propuesta} guardando={guardando} onCancelar={() => setPropuesta(null)} onGuardar={(e) => void agregarPropuesta(e)} />}
    </div>
  );
}

function EditarDependencia({ inicial, guardando, onCancelar, onGuardar }: { inicial: Dependencia; guardando: boolean; onCancelar: () => void; onGuardar: (d: Dependencia) => void }) {
  const [d, setD] = useState({ ...inicial, variantes: inicial.variantes ?? [], aliasTxt: inicial.alias.join(", ") });
  const centro = formatoCentro(d.centroCostos);
  const errCentro = d.centroCostos && !/^\d{8}-\d{6}$/.test(centro) ? "Debe ser ########-######." : null;
  const variantesMalas = d.variantes.some((v) => !/^\d{8}-\d{6}$/.test(formatoCentro(v.centroCostos)));
  const cambiarVariante = (n: number, v: Partial<Combinacion>) => setD({ ...d, variantes: d.variantes.map((x, j) => (j === n ? { ...x, ...v } : x)) });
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
          <Button variant="primary" loading={guardando} disabled={!d.nombre.trim() || !!errCentro || !d.centroCostos || variantesMalas} onClick={() => onGuardar({ ...d, alias: d.aliasTxt.split(",") })}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Nombre" className="sm:col-span-3">
          {(id) => <Input id={id} value={d.nombre} maxLength={120} onChange={(e) => setD({ ...d, nombre: e.target.value })} placeholder="Facultad de Diseño" />}
        </Field>
        <Field label="Otras formas de escribirla" hint="Separadas por coma. Ej.: Diseño, Fac. Diseño" className="sm:col-span-3">
          {(id) => <Input id={id} value={d.aliasTxt} onChange={(e) => setD({ ...d, aliasTxt: e.target.value })} />}
        </Field>
        <Field label="Centro de costos" error={errCentro} hint={centro !== d.centroCostos && !errCentro ? `Queda ${centro}` : undefined}>
          {(id) => <Input id={id} value={d.centroCostos} inputMode="numeric" onChange={(e) => setD({ ...d, centroCostos: e.target.value })} placeholder="29150006-202001" />}
        </Field>
        <Field label="Cuenta">{(id) => <Input id={id} value={d.cuenta} inputMode="numeric" onChange={(e) => setD({ ...d, cuenta: e.target.value.replace(/\D/g, "") })} />}</Field>
        <Field label="Proyecto">{(id) => <Input id={id} value={d.proyecto} inputMode="numeric" onChange={(e) => setD({ ...d, proyecto: e.target.value.replace(/\D/g, "") })} />}</Field>
      </div>

      <div className="mt-5 border-t border-border pt-4">
        <p className="text-[12px] font-bold uppercase tracking-[0.05em] text-fg/80">Otras combinaciones válidas</p>
        <p className="mt-0.5 text-[12px] text-muted">Si esta dependencia también paga con otro proyecto, cuenta o centro de costos.</p>
        {d.variantes.map((v, n) => (
          <div key={n} className="mt-2 grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2">
            <Input aria-label="Centro de costos alterno" value={v.centroCostos} inputMode="numeric" placeholder="Centro de costos" onChange={(e) => cambiarVariante(n, { centroCostos: e.target.value })} className={cx(!/^\d{8}-\d{6}$/.test(formatoCentro(v.centroCostos)) && "border-danger/50")} />
            <Input aria-label="Cuenta alterna" value={v.cuenta} inputMode="numeric" placeholder="Cuenta" onChange={(e) => cambiarVariante(n, { cuenta: e.target.value.replace(/\D/g, "") })} />
            <Input aria-label="Proyecto alterno" value={v.proyecto} inputMode="numeric" placeholder="Proyecto" onChange={(e) => cambiarVariante(n, { proyecto: e.target.value.replace(/\D/g, "") })} />
            <button type="button" aria-label="Quitar esta combinación" onClick={() => setD({ ...d, variantes: d.variantes.filter((_, j) => j !== n) })} className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger">
              <IconX width={14} height={14} />
            </button>
          </div>
        ))}
        {d.variantes.length < 10 && (
          <button
            type="button"
            onClick={() => setD({ ...d, variantes: [...d.variantes, { centroCostos: d.centroCostos, cuenta: d.cuenta, proyecto: "" }] })}
            className="mt-2 min-h-10 text-[13px] font-bold text-brand underline-offset-2 hover:underline"
          >
            + Agregar otra combinación
          </button>
        )}
      </div>
    </Modal>
  );
}

interface Propuesta {
  nombre: string;
  alias: string[];
  /** índice en el catálogo si la dependencia ya estaba (solo se proponen combinaciones nuevas) */
  existente: number | null;
  /** combinaciones centro de costos · cuenta · proyecto que usa, la más usada primero */
  combos: Array<Combinacion & { n: number }>;
}

/**
 * Dependencias de un Excel: las que no están en el catálogo y, de las que ya están, las combinaciones de
 * centro de costos, cuenta y proyecto que aún no tiene. Cada una con cuántas filas la usan.
 */
function proponer(filas: Array<{ dependencia: string; centroCostos: string; cuenta: string; proyecto: string }>, catalogo: Dependencia[]): Propuesta[] {
  const g = new Map<string, { nombres: Map<string, number>; combos: Map<string, Combinacion & { n: number }> }>();
  for (const f of filas) {
    const k = clave(f.dependencia);
    if (!k) continue;
    const x = g.get(k) ?? { nombres: new Map(), combos: new Map() };
    const nombre = limpiar(f.dependencia);
    x.nombres.set(nombre, (x.nombres.get(nombre) ?? 0) + 1);
    const c = { centroCostos: formatoCentro(f.centroCostos), cuenta: soloDigitos(f.cuenta), proyecto: soloDigitos(f.proyecto) };
    if (c.centroCostos || c.cuenta || c.proyecto) {
      const kc = textoCombinacion(c);
      const prev = x.combos.get(kc);
      x.combos.set(kc, { ...c, n: (prev?.n ?? 0) + 1 });
    }
    g.set(k, x);
  }
  const out: Propuesta[] = [];
  for (const [k, x] of g) {
    const nombres = [...x.nombres.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    const existente = catalogo.findIndex((d) => clave(d.nombre) === k || d.alias.some((a) => clave(a) === k));
    let combos = [...x.combos.values()].sort((a, b) => b.n - a.n);
    if (existente >= 0) combos = combos.filter((c) => !combinaciones(catalogo[existente]).some((y) => mismaCombinacion(y, c)));
    if (existente >= 0 && !combos.length) continue;
    out.push({ nombre: existente >= 0 ? catalogo[existente].nombre : nombres[0], alias: existente >= 0 ? [] : nombres.slice(1), existente: existente >= 0 ? existente : null, combos });
  }
  return out.sort((a, b) => Number(a.existente != null) - Number(b.existente != null) || a.nombre.localeCompare(b.nombre, "es"));
}

const centroValido = (c: Combinacion) => /^\d{8}-\d{6}$/.test(c.centroCostos);

function ElegirPropuesta({
  propuesta,
  guardando,
  onCancelar,
  onGuardar,
}: {
  propuesta: Propuesta[];
  guardando: boolean;
  onCancelar: () => void;
  onGuardar: (e: Array<{ p: Propuesta; combos: Combinacion[] }>) => void;
}) {
  // Por defecto: la combinación más usada de cada dependencia nueva (las demás se marcan a mano).
  const [marcadas, setMarcadas] = useState<boolean[][]>(() => propuesta.map((p) => p.combos.map((c, j) => j === 0 && p.existente == null && centroValido(c))));
  const elegidas = propuesta.map((p, i) => ({ p, combos: p.combos.filter((_, j) => marcadas[i][j]).map(({ n: _n, ...c }) => c) })).filter((e) => e.combos.length);
  const invalidas = elegidas.some((e) => e.combos.some((c) => !centroValido(c)));
  const varias = propuesta.filter((p) => p.combos.length > 1).length;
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
          <Button variant="primary" loading={guardando} disabled={!elegidas.length || invalidas} onClick={() => onGuardar(elegidas)}>
            Agregar al catálogo
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">
        Marca las combinaciones válidas. La primera marcada de cada dependencia queda como principal; las demás, como alternas.
        {varias ? ` ${varias} dependencia${varias === 1 ? "" : "s"} usa${varias === 1 ? "" : "n"} más de una.` : ""}
      </p>
      <ul className="mt-3 max-h-[60vh] divide-y divide-border overflow-y-auto rounded-box border border-border">
        {propuesta.map((p, i) => (
          <li key={p.nombre} className="grid gap-2 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:px-4">
            <div className="min-w-0">
              <p className="font-bold leading-snug">{p.nombre}</p>
              {p.existente != null ? (
                <p className="text-[12px] text-muted">Ya está en el catálogo: combinaciones nuevas</p>
              ) : (
                p.alias.length > 0 && <p className="text-[12px] text-muted">También: {p.alias.join(", ")}</p>
              )}
            </div>
            <div className="space-y-1">
              {p.combos.map((c, j) => {
                const ok = centroValido(c);
                return (
                  <label key={j} className={cx("flex min-h-10 cursor-pointer items-center gap-3 rounded-ctl px-2", marcadas[i][j] ? "bg-brand/[0.05]" : "hover:bg-subtle")}>
                    <input
                      type="checkbox"
                      checked={marcadas[i][j]}
                      onChange={(e) => setMarcadas((m) => m.map((fila, a) => (a === i ? fila.map((v, b) => (b === j ? e.target.checked : v)) : fila)))}
                      className="h-4 w-4 shrink-0 accent-[#C8201A]"
                    />
                    <span className="tabular min-w-0 flex-1 text-[13px]">
                      <span className={cx(!ok && "text-danger")}>{c.centroCostos || "sin centro"}</span>
                      <span className="text-muted"> · {c.cuenta || "sin cuenta"} · </span>
                      <span className="font-bold">{c.proyecto || "sin proyecto"}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-muted">
                      {c.n} fila{c.n === 1 ? "" : "s"}
                    </span>
                  </label>
                );
              })}
              {p.combos.some((c, j) => marcadas[i][j] && !centroValido(c)) && <p className="px-2 text-[11px] text-danger">El centro de costos debe ser ########-######: corrígelo después en el catálogo o no lo marques.</p>}
            </div>
          </li>
        ))}
      </ul>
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
      <p className="text-[13px] text-muted">Valor de la hora para cada labor, el mismo para todas las cuentas con Consolidado.</p>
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
