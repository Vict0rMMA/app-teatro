"use client";

import { useEffect, useMemo, useState } from "react";
import { Paso } from "@/components/pasos";
import { IconCopy, IconDownload, IconTrash, IconX } from "@/components/icons";
import { useSession } from "@/components/auth-provider";
import { useConfirmar } from "@/components/confirmar";
import { useToast } from "@/components/toast";
import { Badge, Button, Input, Modal, Notice, Select, Textarea, cx } from "@/components/ui";
import { agruparDependencias, asignarEvento, cambiarLabor, completarConCatalogo, eventosDe, idEvento, resumen, type EventoImportado } from "@/lib/consolidado/armar";
import { excelGeneral, excelPorDependencia, mesDe, tablaHtml, tsv, zipPorDependencia } from "@/lib/consolidado/exportar";
import { detectarFormato, dineroEnFormato, FORMATO_POR_DEFECTO, horaEnFormato, type FormatoCopia } from "@/lib/consolidado/formato";
import { corregirConConocidas } from "@/lib/consolidado/directorio";
import { elegirOtra, fusionar, type Conflicto } from "@/lib/consolidado/fusionar";
import { clave, fechaDMA, formatoCentro, hora12 } from "@/lib/consolidado/normalizar";
import { excelPlantilla } from "@/lib/consolidado/plantilla";
import { LABORES, type ConfigConsolidado, type Dependencia, type Fila, type Hallazgo, type Labor } from "@/lib/consolidado/tipos";
import { aplicar, buscarDependencia, combinaciones, seguras, validar } from "@/lib/consolidado/validar";
import { claveHallazgo, descargar, leerArchivo, ListaHallazgos, MAX_ARCHIVOS, Progreso, revisarArchivo, sinCedula, SubidaVarios, useBorradorLocal, type Leido } from "./comun";

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;
const horasTxt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "").replace(".", ","));

export function Armar({ cfg, guardarCfg }: { cfg: ConfigConsolidado; guardarCfg: (c: ConfigConsolidado) => Promise<void> }) {
  const toast = useToast();
  const { profile } = useSession();
  const [confirmar, ventana] = useConfirmar();
  const [archivos, setArchivos] = useState<Leido[]>([]);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [conflictos, setConflictos] = useState<Conflicto[]>([]);
  const [repetidas, setRepetidas] = useState(0);
  const [ignorados, setIgnorados] = useState<Set<string>>(new Set());
  const [progreso, setProgreso] = useState({ hechos: 0, total: 0 });
  const [soloFaltan, setSoloFaltan] = useState(false);
  const [verFilas, setVerFilas] = useState(false);
  const [exportando, setExportando] = useState<string | null>(null);

  // Borrador en el equipo: lo subido, lo asignado y lo corregido no se pierde al recargar ni al actualizarse la app.
  const borrador = useMemo(
    // Sin cédulas: el borrador se guarda en el equipo y las cédulas nunca se guardan (se recuperan subiendo los archivos otra vez).
    () =>
      archivos.length
        ? {
            archivos: archivos.map((a) => ({ ...a, filas: a.filas.map(sinCedula) })),
            filas: filas.map(sinCedula),
            conflictos: conflictos.map((c) => ({ ...c, otra: sinCedula(c.otra) })),
            repetidas,
            ignorados: [...ignorados],
          }
        : null,
    [archivos, filas, conflictos, repetidas, ignorados],
  );
  const { recuperado, setRecuperado } = useBorradorLocal("armar", borrador, (d) => {
    setArchivos(d.archivos);
    setFilas(d.filas);
    setConflictos(d.conflictos);
    setRepetidas(d.repetidas);
    setIgnorados(new Set(d.ignorados));
  });
  async function empezarDeNuevo() {
    const si = await confirmar({
      titulo: "Empezar de nuevo",
      texto: "Se quitan los archivos y lo que llevas en esta pantalla. El catálogo y las tarifas no se tocan.",
      si: "Empezar de nuevo",
      peligro: true,
    });
    if (!si) return;
    setArchivos([]);
    setFilas([]);
    setConflictos([]);
    setRepetidas(0);
    setIgnorados(new Set());
    setRecuperado(false);
  }

  // Si el catálogo cambia (se agrega una dependencia, otro proyecto…) se completa lo que falte, sin pisar lo escrito.
  useEffect(() => {
    setFilas((f) => (f.length ? completarConCatalogo(f, cfg) : f));
  }, [cfg]);

  const formato = cfg.formato ?? FORMATO_POR_DEFECTO;
  const [editandoFormato, setEditandoFormato] = useState(false);
  const ctx = useMemo(() => ({ tarifas: cfg.tarifas, dependencias: cfg.dependencias }), [cfg]);
  const hallazgos = useMemo(() => validar(filas, ctx), [filas, ctx]);
  const eventos = useMemo(() => eventosDe(filas), [filas]);
  const incompletos = eventos.filter((e) => !e.dependencia || !e.centroCostos);
  const res = useMemo(() => resumen(filas), [filas]);
  const leyendo = progreso.hechos < progreso.total;

  /** Lee los archivos (uno tras otro, con progreso) y los suma a lo que ya hay. */
  async function agregar(lista: File[]) {
    if (!lista.length) return;
    const libres = MAX_ARCHIVOS - archivos.length;
    if (lista.length > libres) toast.error("Demasiados archivos", `Se pueden subir hasta ${MAX_ARCHIVOS} en total.`);
    const nuevos = lista.slice(0, Math.max(0, libres)).filter((f) => !archivos.some((a) => a.archivo === f.name));
    if (!nuevos.length) return;
    setProgreso({ hechos: 0, total: nuevos.length });
    const leidos: Leido[] = [];
    for (const [i, f] of nuevos.entries()) {
      const base = { archivo: f.name, tamano: f.size, existente: /consolidado/i.test(f.name), filas: [] as Fila[], tipo: (/\.(docx|pdf)$/i.test(f.name) ? "registro" : "excel") as Leido["tipo"] };
      const malo = revisarArchivo(f, /\.(docx|pdf|xlsx|csv)$/i);
      if (malo) leidos.push({ ...base, estado: "error", error: malo });
      else {
        try {
          leidos.push({ ...base, ...(await leerArchivo(f, { tarifas: cfg.tarifas, coordinador: profile.nombre, dependencias: cfg.dependencias })), estado: "ok" });
        } catch (e) {
          leidos.push({ ...base, estado: "error", error: e instanceof Error ? e.message : "No se pudo leer." });
        }
      }
      setProgreso({ hechos: i + 1, total: nuevos.length });
    }
    setArchivos((a) => [...a, ...leidos]);
    sumar(leidos.filter((l) => l.estado === "ok"));
    const malos = leidos.filter((l) => l.estado === "error").length;
    if (malos) toast.error(`${malos} archivo${malos === 1 ? "" : "s"} no se pudo leer`, "Mira el motivo en la lista; los demás sí se agregaron.");
  }

  /** Suma filas: primero los consolidados existentes (se conservan); el resto se marca como nuevo si hay uno. */
  function sumar(leidos: Leido[]) {
    // Se rearma con todos: un REGISTRO o Excel que llegue después también corrige lo leído a mano.
    rearmar([...archivos, ...leidos]);
  }

  /** Rearma todo con esta lista de archivos (al quitar uno o cambiar cuál es el consolidado del mes). */
  function rearmar(lista: Leido[]) {
    setArchivos(lista);
    setIgnorados(new Set());
    const ok = lista.filter((a) => a.estado === "ok");
    const hayExistente = ok.some((a) => a.existente);
    // Lo escrito a mano (planilla OPC) toma nombre y cédula exactos de los REGISTRO y Excel subidos.
    const conocidas = ok.filter((a) => a.tipo !== "opc").flatMap((a) => a.filas);
    let corregidasMano = 0;
    const fuentes = ok.map((a) => {
      if (a.tipo !== "opc" || !conocidas.length) return a;
      const r = corregirConConocidas(a.filas, conocidas);
      corregidasMano += r.corregidas;
      return { ...a, filas: r.filas };
    });
    if (corregidasMano) toast.success(`${corregidasMano} nombre${corregidasMano === 1 ? "" : "s"} o cédula${corregidasMano === 1 ? "" : "s"} corregidos`, "Se tomaron del REGISTRO o Excel subido.");
    let actual: Fila[] = [];
    let conf: Conflicto[] = [];
    let rep = 0;
    for (const l of [...fuentes].sort((a, b) => Number(b.existente) - Number(a.existente))) {
      const r = fusionar(actual, completarConCatalogo(l.filas, cfg), { marcar: hayExistente && !l.existente, conflictos: conf });
      actual = r.filas;
      conf = r.conflictos;
      rep += r.repetidas;
    }
    setFilas(actual);
    setConflictos(conf);
    setRepetidas(rep);
  }

  /** Asigna dependencia y datos a un evento; recuerda evento → dependencia para la próxima vez. */
  async function asignar(e: EventoImportado, datos: Pick<EventoImportado, "dependencia" | "centroCostos" | "cuenta" | "proyecto">) {
    const cat = buscarDependencia(datos.dependencia, cfg.dependencias);
    // Al elegir otra dependencia del catálogo se toma su combinación principal; luego se puede cambiar a una alterna.
    const completo = cat && clave(datos.dependencia) !== clave(e.dependencia) ? { dependencia: cat.nombre, centroCostos: cat.centroCostos, cuenta: cat.cuenta, proyecto: cat.proyecto } : datos;
    setFilas((f) => asignarEvento(f, e.id, completo));
    const k = clave(e.evento);
    if (completo.dependencia && cfg.eventoDependencia[k] !== completo.dependencia) {
      guardarCfg({ ...cfg, eventoDependencia: { ...cfg.eventoDependencia, [k]: completo.dependencia } }).catch(() => undefined);
    }
  }

  async function agregarAlCatalogo(e: EventoImportado) {
    if (!/^\d{8}-\d{6}$/.test(formatoCentro(e.centroCostos))) return toast.error("Centro de costos", "Debe ser ########-###### para guardarlo en el catálogo.");
    try {
      await guardarCfg({
        ...cfg,
        dependencias: [...cfg.dependencias, { nombre: e.dependencia.trim(), alias: [], centroCostos: formatoCentro(e.centroCostos), cuenta: e.cuenta.replace(/\D/g, ""), proyecto: e.proyecto.replace(/\D/g, "") }],
      });
      toast.success("Agregada al catálogo", e.dependencia);
    } catch (err) {
      toast.error("No se guardó", err instanceof Error ? err.message : "");
    }
  }

  function aplicarUno(h: Hallazgo) {
    if (h.regla === "duplicado") setFilas((f) => aplicar(f, [], new Set([h.indice])));
    else setFilas((f) => aplicar(f, [h]));
  }
  function aplicarSeguras() {
    const s = seguras(hallazgos).filter((h) => !ignorados.has(claveHallazgo(h)));
    setFilas((f) => aplicar(f, s));
    toast.success(`${s.length} correcciones aplicadas`);
  }

  async function exportar(tipo: "general" | "dependencias" | "zip") {
    if (incompletos.length) return toast.error("Faltan datos", "Completa la dependencia y el centro de costos de todos los eventos.");
    setExportando(tipo);
    try {
      const mes = mesDe(filas) || "SIN MES";
      if (tipo === "general") descargar(await excelGeneral(filas), `CONSOLIDADO ${mes}.xlsx`);
      if (tipo === "dependencias") descargar(await excelPorDependencia(filas), `CONSOLIDADO ${mes} por dependencia.xlsx`);
      if (tipo === "zip") descargar(await zipPorDependencia(filas), `CONSOLIDADO ${mes} por dependencia.zip`);
    } catch (e) {
      toast.error("No se pudo exportar", e instanceof Error ? e.message : "");
    } finally {
      setExportando(null);
    }
  }

  /** Copia filas (todas o las de un evento) para pegarlas en el Excel con Ctrl + V. */
  async function copiar(cuales: Fila[] = filas, de?: string) {
    try {
      const texto = tsv(cuales, formato);
      const html = tablaHtml(cuales, formato);
      // Como tabla (Excel la reparte en columnas, con fecha y cédula en su formato) y como texto.
      // Primero con el evento "copy", que deja la tabla tal cual; el portapapeles moderno la "limpia".
      let copiado = false;
      const alCopiar = (e: ClipboardEvent) => {
        if (!e.clipboardData) return;
        e.clipboardData.setData("text/html", html);
        e.clipboardData.setData("text/plain", texto);
        e.preventDefault();
        copiado = true;
      };
      document.addEventListener("copy", alCopiar);
      try {
        document.execCommand("copy");
      } finally {
        document.removeEventListener("copy", alCopiar);
      }
      if (copiado) {
        /* listo */
      } else if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([texto], { type: "text/plain" }),
          }),
        ]);
      } else await navigator.clipboard.writeText(texto);
      toast.success(
        `${cuales.length} fila${cuales.length === 1 ? "" : "s"} copiada${cuales.length === 1 ? "" : "s"}${de ? ` de ${de}` : ""}`,
        "Pégalas en tu Excel: un clic en la celda de NOMBRE y Ctrl + V.",
      );
    } catch {
      toast.error("No se pudo copiar", "El navegador no dio permiso para el portapapeles.");
    }
  }

  const ok = archivos.filter((a) => a.estado === "ok");
  const visibles = soloFaltan ? incompletos : eventos;

  return (
    <div className="space-y-10">
      {ventana}
      {archivos.length > 0 && (
        <div className="-mb-4 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
          <span>
            {recuperado && filas.some((f) => !f.cedula)
              ? "Seguimos donde ibas. Las cédulas no se guardan: quita y vuelve a subir los archivos para recuperarlas."
              : "Se guarda en este equipo (sin cédulas)."}
          </span>
          <button type="button" onClick={() => void empezarDeNuevo()} className="min-h-10 font-bold text-brand underline-offset-2 hover:underline">
            Empezar de nuevo
          </button>
        </div>
      )}
      {/* 1. Archivos */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Paso n={1} listo={ok.length > 0}>
            Sube los archivos del mes
          </Paso>
          <Button
            icon={<IconDownload width={14} height={14} />}
            onClick={async () => descargar(await excelPlantilla(cfg.dependencias, cfg.tarifas), "Plantilla consolidado.xlsx")}
          >
            Plantilla de Excel
          </Button>
        </div>
        <p className="mt-1 text-[13px] text-muted">Planillas OPC, REGISTRO o Excel. Con la OPC sube también su REGISTRO: así nombres y cédulas salen exactos.</p>
        <div className="mt-4">
          <SubidaVarios
            titulo="Toca o arrastra los archivos"
            ayuda="Puedes subir varios a la vez."
            tipos={["Word", "PDF", "Excel", "CSV"]}
            accept=".docx,.pdf,.xlsx,.csv"
            ocupado={leyendo}
            onArchivos={(f) => void agregar(f)}
          />
          <Progreso {...progreso} />
        </div>
        {archivos.length > 0 && (
          <ul className="mt-4 divide-y divide-border border-y border-border">
            {archivos.map((a) => (
              <li key={a.archivo} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold">{a.archivo}</span>
                  {a.estado === "ok" ? (
                    <span className="text-[12px] text-muted">
                      {a.tipo === "registro" ? "REGISTRO" : a.tipo === "opc" ? "Planilla OPC" : "Excel"} · {a.detalle}
                    </span>
                  ) : (
                    <span className="text-[12px] text-danger">{a.error}</span>
                  )}
                </span>
                {a.estado === "ok" && a.tipo === "excel" && (
                  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-[12px] text-muted">
                    <input
                      type="checkbox"
                      checked={a.existente}
                      className="h-4 w-4 accent-[#C8201A]"
                      onChange={(e) => rearmar(archivos.map((x) => (x.archivo === a.archivo ? { ...x, existente: e.target.checked } : x)))}
                    />
                    Consolidado del mes
                  </label>
                )}
                <button
                  type="button"
                  aria-label={`Quitar ${a.archivo}`}
                  onClick={() => rearmar(archivos.filter((x) => x.archivo !== a.archivo))}
                  className="grid h-10 w-10 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg"
                >
                  <IconTrash width={15} height={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {(repetidas > 0 || filas.some((f) => f.nueva)) && (
          <p className="mt-2 text-[12px] text-muted">
            {repetidas > 0 && `${repetidas} fila${repetidas === 1 ? "" : "s"} repetida${repetidas === 1 ? "" : "s"} entre archivos distintos (quedó una sola). `}
            {filas.some((f) => f.nueva) && `${filas.filter((f) => f.nueva).length} filas nuevas sobre el consolidado existente.`}
          </p>
        )}
      </section>

      {filas.length > 0 && (
        <>
          {/* 2. Eventos y dependencias */}
          <section>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Paso n={2} listo={!incompletos.length}>
                Dependencia de cada evento
              </Paso>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-[13px] text-muted">
                <input type="checkbox" checked={soloFaltan} onChange={(e) => setSoloFaltan(e.target.checked)} className="h-4 w-4 accent-[#C8201A]" />
                Solo los que faltan ({incompletos.length})
              </label>
            </div>
            {incompletos.length > 0 ? (
              <Notice className="mt-2">
                {incompletos.length} evento{incompletos.length === 1 ? "" : "s"} sin dependencia o centro de costos. Complétalos para poder exportar.
              </Notice>
            ) : (
              <p className="mt-1 text-[13px] text-muted">Todos tienen dependencia.</p>
            )}
            <datalist id="deps-catalogo">
              {cfg.dependencias.map((d) => (
                <option key={d.nombre} value={d.nombre} />
              ))}
            </datalist>
            <ul className="mt-4 max-h-[640px] divide-y divide-border overflow-y-auto rounded-box border border-border">
              {visibles.map((e) => (
                <FilaEvento
                  key={e.id}
                  e={e}
                  catalogo={buscarDependencia(e.dependencia, cfg.dependencias)}
                  onAsignar={(d) => void asignar(e, d)}
                  onCatalogo={() => void agregarAlCatalogo(e)}
                  onCopiar={() => void copiar(filas.filter((f) => idEvento(f) === e.id), e.evento)}
                />
              ))}
            </ul>

            {conflictos.length > 0 && (
              <div className="mt-6">
                <h3 className="text-[15px] font-bold">Versiones distintas entre archivos ({conflictos.length})</h3>
                <p className="mt-0.5 text-[13px] text-muted">La misma persona en el mismo evento y fecha, con otras horas u otra cédula. Elige cuál queda.</p>
                <ul className="mt-3 divide-y divide-border rounded-box border border-border">
                  {conflictos.map((c) => {
                    const a = filas[c.indice];
                    if (!a) return null;
                    const ver = (f: Fila) => `${hora12(f.inicio)}–${hora12(f.final)} · ${f.horas ?? "?"} h${c.diferencias.includes("cedula") ? ` · CC ${f.cedula}` : ""}`;
                    return (
                      <li key={c.id} className="px-3 py-3 sm:px-4">
                        <p className="text-[13px] font-bold">
                          {a.nombre} · {a.evento} · {fechaDMA(a.fecha)}
                        </p>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <button type="button" onClick={() => setConflictos((l) => l.filter((x) => x.id !== c.id))} className="min-h-10 rounded-ctl border border-border px-3 py-2 text-left text-[12px] hover:border-fg/30">
                            <span className="block font-bold">Dejar esta</span>
                            <span className="text-muted">
                              {ver(a)} · {a.origen.archivo}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFilas((f) => elegirOtra(f, c));
                              setConflictos((l) => l.filter((x) => x.id !== c.id));
                            }}
                            className="min-h-10 rounded-ctl border border-border px-3 py-2 text-left text-[12px] hover:border-fg/30"
                          >
                            <span className="block font-bold">Usar esta</span>
                            <span className="text-muted">
                              {ver(c.otra)} · {c.otra.origen.archivo}
                            </span>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          {/* 3. Revisión */}
          <section>
            <Paso n={3} listo={!hallazgos.some((h) => h.gravedad === "error" && !ignorados.has(claveHallazgo(h)))}>
              Revisión
            </Paso>
            <div className="mt-3">
              <ListaHallazgos
                hallazgos={hallazgos}
                ignorados={ignorados}
                filas={filas}
                onAplicar={aplicarUno}
                onIgnorar={(h, ign) =>
                  setIgnorados((s) => {
                    const n = new Set(s);
                    if (ign) n.add(claveHallazgo(h));
                    else n.delete(claveHallazgo(h));
                    return n;
                  })
                }
                onAplicarSeguras={aplicarSeguras}
              />
            </div>
            <button type="button" onClick={() => setVerFilas((v) => !v)} className="mt-4 min-h-10 text-[13px] font-bold text-brand underline-offset-2 hover:underline">
              {verFilas ? "Ocultar" : "Ver"} las {filas.length} filas
            </button>
            {verFilas && <TablaFilas filas={filas} onLabor={(i, l) => setFilas((f) => f.map((x, j) => (j === i ? cambiarLabor(x, l, cfg.tarifas) : x)))} onQuitar={(i) => setFilas((f) => f.filter((_, j) => j !== i))} />}
          </section>

          {/* 4. Copia y pega en el consolidado, por dependencia */}
          <section>
            <Paso n={4} listo={false}>
              Copia y pega en el consolidado
            </Paso>
            <p className="mt-1 text-[13px] text-muted">
              <span className="font-bold text-fg">Copiar</span> → en tu Excel, un clic en la celda vacía de NOMBRE → <span className="font-bold text-fg">Ctrl + V</span>.
            </p>
            <ul className="mt-4 divide-y divide-border rounded-box border border-border">
              {agruparDependencias(filas).map(([dep, l]) => {
                const total = l.reduce((t, f) => t + (f.total ?? 0), 0);
                return (
                  <li key={dep} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-4">
                    <div className="min-w-0 flex-1">
                      <p className={cx("font-bold leading-snug", dep === "Sin dependencia" && "text-danger")}>{dep}</p>
                      <p className="tabular text-[12px] text-muted">
                        {l.length} fila{l.length === 1 ? "" : "s"} · {new Set(l.map((f) => clave(f.evento))).size} evento
                        {new Set(l.map((f) => clave(f.evento))).size === 1 ? "" : "s"} · {pesos(total)}
                      </p>
                    </div>
                    <Button variant="primary" className="h-10" icon={<IconCopy width={14} height={14} />} onClick={() => void copiar(l, dep)}>
                      Copiar
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Button icon={<IconCopy width={14} height={14} />} onClick={() => void copiar()}>
                Copiar todas ({filas.length})
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
              <span>
                Se copian así: <span className="tabular font-bold text-fg">{horaEnFormato("06:00", formato.hora)}</span> ·{" "}
                <span className="tabular font-bold text-fg">{dineroEnFormato(80000, formato.dinero)}</span>
              </span>
              <button type="button" onClick={() => setEditandoFormato(true)} className="min-h-10 font-bold text-brand underline-offset-2 hover:underline">
                Cambiar formato
              </button>
            </div>
            {editandoFormato && (
              <FormatoCopiaModal
                actual={formato}
                onCerrar={() => setEditandoFormato(false)}
                onGuardar={async (f) => {
                  try {
                    await guardarCfg({ ...cfg, formato: f });
                    setEditandoFormato(false);
                    toast.success("Formato guardado", `Se copiará como ${horaEnFormato("06:00", f.hora)} · ${dineroEnFormato(80000, f.dinero)}`);
                  } catch (e) {
                    toast.error("No se guardó", e instanceof Error ? e.message : "");
                  }
                }}
              />
            )}
          </section>

          {/* 5. Resumen y exportar */}
          <section>
            <Paso n={5} listo={false}>
              Resumen y Excel
            </Paso>
            <div className="mt-4 overflow-x-auto rounded-box border border-border">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-surface text-[11px] uppercase tracking-[0.05em] text-muted">
                  <tr className="border-b border-border">
                    <th className="px-3 py-2 font-bold">Dependencia</th>
                    <th className="hidden px-3 py-2 font-bold sm:table-cell">Centro de costos</th>
                    <th className="px-3 py-2 text-right font-bold">Personas</th>
                    <th className="px-3 py-2 text-right font-bold">Horas</th>
                    <th className="px-3 py-2 text-right font-bold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {res.porDependencia.map((d) => (
                    <tr key={d.dependencia}>
                      <td className={cx("px-3 py-2", d.dependencia === "Sin dependencia" && "text-danger")}>{d.dependencia}</td>
                      <td className="tabular hidden px-3 py-2 text-muted sm:table-cell">{d.centroCostos}</td>
                      <td className="tabular px-3 py-2 text-right">{d.personas}</td>
                      <td className="tabular px-3 py-2 text-right">{horasTxt(d.horas)}</td>
                      <td className="tabular px-3 py-2 text-right">{pesos(d.total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-fg/40 font-bold">
                    <td className="px-3 py-2">Total general</td>
                    <td className="hidden sm:table-cell" />
                    <td className="tabular px-3 py-2 text-right">{res.personas}</td>
                    <td className="tabular px-3 py-2 text-right">{horasTxt(res.horas)}</td>
                    <td className="tabular px-3 py-2 text-right text-brand">{pesos(res.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {incompletos.length > 0 && <Notice className="mt-3">Falta la dependencia de {incompletos.length} evento{incompletos.length === 1 ? "" : "s"} (paso 2).</Notice>}
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <Button variant="primary" size="lg" disabled={!!incompletos.length} loading={exportando === "general"} icon={<IconDownload width={15} height={15} />} onClick={() => void exportar("general")}>
                Excel general
              </Button>
              <Button size="lg" disabled={!!incompletos.length} loading={exportando === "dependencias"} icon={<IconDownload width={15} height={15} />} onClick={() => void exportar("dependencias")}>
                Por dependencia
              </Button>
              <Button size="lg" disabled={!!incompletos.length} loading={exportando === "zip"} icon={<IconDownload width={15} height={15} />} onClick={() => void exportar("zip")}>
                ZIP por dependencia
              </Button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function FilaEvento({
  e,
  catalogo,
  onAsignar,
  onCatalogo,
  onCopiar,
}: {
  e: EventoImportado;
  catalogo: Dependencia | null;
  onAsignar: (d: Pick<EventoImportado, "dependencia" | "centroCostos" | "cuenta" | "proyecto">) => void;
  onCatalogo: () => void;
  onCopiar: () => void;
}) {
  const [d, setD] = useState({ dependencia: e.dependencia, centroCostos: e.centroCostos, cuenta: e.cuenta, proyecto: e.proyecto });
  const [antes, setAntes] = useState(e);
  if (antes !== e) {
    setAntes(e);
    setD({ dependencia: e.dependencia, centroCostos: e.centroCostos, cuenta: e.cuenta, proyecto: e.proyecto });
  }
  const guardar = (n: typeof d) => {
    if (n.dependencia !== e.dependencia || n.centroCostos !== e.centroCostos || n.cuenta !== e.cuenta || n.proyecto !== e.proyecto) onAsignar(n);
  };
  const falta = !e.dependencia || !e.centroCostos;
  const campo = (k: keyof typeof d, etiqueta: string, ph: string) => (
    <label className="block min-w-0">
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.05em] text-muted">{etiqueta}</span>
      <Input
        value={d[k]}
        placeholder={ph}
        aria-label={`${etiqueta} de ${e.evento}`}
        list={k === "dependencia" ? "deps-catalogo" : undefined}
        inputMode={k === "dependencia" ? undefined : "numeric"}
        className={cx("tabular", !d[k] && (k === "dependencia" || k === "centroCostos") && "border-danger/50")}
        onChange={(ev) => setD({ ...d, [k]: ev.target.value })}
        onBlur={() => guardar(d)}
        onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
      />
    </label>
  );
  return (
    <li className={cx("grid gap-3 px-3 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.6fr)] lg:items-start", falta && "bg-danger/[0.03]")}>
      <div className="min-w-0">
        <p className="font-bold leading-snug">{e.evento || "Sin nombre"}</p>
        <p className="text-[12px] text-muted">
          {fechaDMA(e.fecha) || "Sin fecha"} · {e.personas} persona{e.personas === 1 ? "" : "s"}
        </p>
        <p className="truncate text-[11px] text-faint" title={e.archivos.join(", ")}>
          {e.archivos.length === 1 ? e.archivos[0] : `${e.archivos.length} archivos`}
        </p>
        <Button size="sm" className="mt-2 h-10 sm:h-8" icon={<IconCopy width={13} height={13} />} onClick={onCopiar}>
          Copiar filas
        </Button>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)]">
        <div className="col-span-2 sm:col-span-1">
          {campo("dependencia", "Dependencia", "Elige o escribe")}
          {catalogo && combinaciones(catalogo).length > 1 && (
            <select
              aria-label={`Combinación de ${e.evento}`}
              value={combinaciones(catalogo).findIndex((c) => c.centroCostos === e.centroCostos && c.cuenta === e.cuenta && c.proyecto === e.proyecto)}
              onChange={(ev) => {
                const c = combinaciones(catalogo)[Number(ev.target.value)];
                if (c) onAsignar({ dependencia: e.dependencia, ...c });
              }}
              className="mt-1.5 h-10 w-full rounded-ctl border border-border bg-surface px-2 text-[12px] sm:h-9"
            >
              <option value={-1} disabled>
                Elige la combinación
              </option>
              {combinaciones(catalogo).map((c, n) => (
                <option key={n} value={n}>
                  {n === 0 ? "Principal" : "Alterna"}: proyecto {c.proyecto || "—"} · {c.centroCostos}
                </option>
              ))}
            </select>
          )}
          {e.dependencia && !catalogo && (
            <button type="button" onClick={onCatalogo} className="mt-1 min-h-8 text-[12px] font-bold text-brand underline-offset-2 hover:underline">
              Guardar en el catálogo
            </button>
          )}
        </div>
        <div className="col-span-2 sm:col-span-1">{campo("centroCostos", "Centro de costos", "########-######")}</div>
        {campo("cuenta", "Cuenta", "Solo dígitos")}
        {campo("proyecto", "Proyecto", "Solo dígitos")}
      </div>
    </li>
  );
}

function TablaFilas({ filas, onLabor, onQuitar }: { filas: Fila[]; onLabor: (i: number, l: Labor) => void; onQuitar: (i: number) => void }) {
  const [limite, setLimite] = useState(150);
  return (
    <div className="mt-3">
      <div className="max-h-[560px] overflow-auto rounded-box border border-border">
        <table className="w-full min-w-[980px] text-left text-[12px]">
          <thead className="sticky top-0 z-10 bg-surface text-[10px] uppercase tracking-[0.05em] text-muted">
            <tr className="border-b border-border">
              {["Nombre", "Cédula", "Dependencia", "Fecha", "Evento", "Labor", "Inicio", "Final", "Horas", "Valor hora", "Total", ""].map((h) => (
                <th key={h} className="px-2 py-2 font-bold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filas.slice(0, limite).map((f, i) => (
              <tr key={`${f.origen.archivo}-${f.origen.fila}-${i}`} className={cx(f.corregida ? "bg-brand/[0.05]" : f.nueva && "bg-sky-500/[0.07]")}>
                <td className="px-2 py-1.5">{f.nombre}</td>
                <td className="tabular px-2 py-1.5">{f.cedula || <span className="text-danger">Falta</span>}</td>
                <td className="px-2 py-1.5">{f.dependencia}</td>
                <td className="tabular px-2 py-1.5">{fechaDMA(f.fecha) || f.crudo?.fecha}</td>
                <td className="px-2 py-1.5">{f.evento}</td>
                <td className="px-2 py-1">
                  <Select value={LABORES.includes(f.labor as Labor) ? f.labor : ""} onChange={(e) => onLabor(i, e.target.value as Labor)} aria-label={`Labor de ${f.nombre}`} className="h-9 w-[150px] text-[12px] sm:h-8">
                    {!LABORES.includes(f.labor as Labor) && <option value="">{f.labor || "—"}</option>}
                    {LABORES.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </Select>
                </td>
                <td className="tabular whitespace-nowrap px-2 py-1.5">{hora12(f.inicio) || f.crudo?.inicio}</td>
                <td className="tabular whitespace-nowrap px-2 py-1.5">{hora12(f.final) || f.crudo?.final}</td>
                <td className="tabular px-2 py-1.5 text-right">{f.horas ?? ""}</td>
                <td className="tabular px-2 py-1.5 text-right">{f.valorHora != null ? pesos(f.valorHora) : ""}</td>
                <td className="tabular px-2 py-1.5 text-right">{f.total != null ? pesos(f.total) : ""}</td>
                <td className="px-1 py-1">
                  <button type="button" aria-label={`Quitar la fila de ${f.nombre}`} onClick={() => onQuitar(i)} className="grid h-9 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg">
                    <IconX width={13} height={13} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filas.length > limite && (
        <button type="button" onClick={() => setLimite((l) => l + 300)} className="mt-2 min-h-10 text-[13px] font-bold text-brand">
          Ver más ({filas.length - limite})
        </button>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Badge tone="brand">Corregida</Badge>
        <Badge tone="neutral">Nueva (azul en el Excel)</Badge>
      </div>
    </div>
  );
}

/** Cómo se copian horas y plata; se puede sacar pegando una fila del Excel de cada quien. */
function FormatoCopiaModal({ actual, onCerrar, onGuardar }: { actual: FormatoCopia; onCerrar: () => void; onGuardar: (f: FormatoCopia) => void }) {
  const [f, setF] = useState(actual);
  const [pegada, setPegada] = useState("");
  const [aviso, setAviso] = useState("");
  const opcion = (activa: boolean) => cx("h-10 rounded-ctl border px-3 text-[13px] tabular", activa ? "border-brand bg-brand/[0.06] font-bold text-brand" : "border-border hover:border-fg/30");
  return (
    <Modal
      open
      onClose={onCerrar}
      title="Formato al copiar"
      footer={
        <>
          <Button variant="ghost" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={() => onGuardar(f)}>
            Guardar
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">Pega una fila de tu Excel del consolidado y la app copia igual las horas y la plata.</p>
      <Textarea
        className="mt-2 font-mono text-[12px]"
        rows={3}
        value={pegada}
        placeholder="Ej.: Elkin Pérez	1000000789	Teatro	11/11/2026	FUNCIÓN 1	Logístico	6:00 a.m.	2:00 p.m.	8	$10,000	$80,000	…"
        aria-label="Fila pegada de tu Excel"
        onChange={(e) => {
          setPegada(e.target.value);
          if (!e.target.value.trim()) return setAviso("");
          const r = detectarFormato(e.target.value, f);
          setF(r.formato);
          setAviso(r.reconocido.length ? `Listo: ${r.reconocido.join(" y ")}.` : "No reconocí horas ni plata en esa fila; elige abajo.");
        }}
      />
      {aviso && <p className="mt-1 text-[12px] text-ok">{aviso}</p>}
      <p className="mb-2 mt-4 text-[12px] font-bold uppercase tracking-[0.05em] text-fg/80">Horas</p>
      <div className="flex flex-wrap gap-2">
        {(["a.m.", "AM"] as const).map((h) => (
          <button key={h} type="button" className={opcion(f.hora === h)} onClick={() => setF({ ...f, hora: h })}>
            {horaEnFormato("06:00", h)} · {horaEnFormato("14:00", h)}
          </button>
        ))}
      </div>
      <p className="mb-2 mt-4 text-[12px] font-bold uppercase tracking-[0.05em] text-fg/80">Plata</p>
      <div className="flex flex-wrap gap-2">
        {(["coma", "punto", "simple"] as const).map((d) => (
          <button key={d} type="button" className={opcion(f.dinero === d)} onClick={() => setF({ ...f, dinero: d })}>
            {dineroEnFormato(80000, d)}
          </button>
        ))}
      </div>
    </Modal>
  );
}
