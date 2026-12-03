"use client";

import { TablaDesplazable } from "@/components/tabla-desplazable";
import { useEffect, useMemo, useState } from "react";
import { Paso } from "@/components/pasos";
import { IconCopy, IconDownload, IconPlus, IconTrash, IconX } from "@/components/icons";
import { useSession } from "@/components/auth-provider";
import { useConfirmar } from "@/components/confirmar";
import { useToast } from "@/components/toast";
import { Badge, Button, Input, Modal, Notice, Select, Textarea, cx } from "@/components/ui";
import { agruparDependencias, asignarEvento, cambiarLabor, completarConCatalogo, eventosDe, idEvento, resumen, type EventoImportado } from "@/lib/consolidado/armar";
import { excelGeneral, excelPorDependencia, mesDe, tablaHtml, tsv, zipPorDependencia } from "@/lib/consolidado/exportar";
import { detectarFormato, dineroEnFormato, FORMATO_POR_DEFECTO, horaEnFormato, type FormatoCopia } from "@/lib/consolidado/formato";
import { corregirConConocidas } from "@/lib/consolidado/directorio";
import { aprender, autollenarExactas, enmascarar, type Conflicto as ConflictoPersona } from "@/lib/consolidado/personas";
import { elegirOtra, fusionar, type Conflicto } from "@/lib/consolidado/fusionar";
import { clave, fechaDMA, formatoCentro, hora12, horasEntre } from "@/lib/consolidado/normalizar";
import { fromMin, toMin } from "@/lib/registro/calculo";
import { excelPlantilla } from "@/lib/consolidado/plantilla";
import { LABORES, type ConfigConsolidado, type Dependencia, type Fila, type Hallazgo, type Labor } from "@/lib/consolidado/tipos";
import { aplicar, buscarDependencia, combinaciones, seguras, validar } from "@/lib/consolidado/validar";
import { ElegirConflictos, usePersonas } from "./personas";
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
  const [verFilas, setVerFilas] = useState(true);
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
  // Directorio de personas (nombre + cédula), si está encendido con consentimiento.
  const directorioActivo = !!cfg.directorio?.activo && !!cfg.directorio?.aceptadoEn;
  const { personas, guardarVarias } = usePersonas(directorioActivo);
  const [conflictosDir, setConflictosDir] = useState<ConflictoPersona[] | null>(null);
  const [vistaAutollenar, setVistaAutollenar] = useState<ReturnType<typeof autollenarExactas> | null>(null);
  // Deshacer el último cambio en lote (autollenar, quitar fila)
  const [deshacer, setDeshacer] = useState<{ filas: Fila[]; texto: string } | null>(null);
  const autollenables = useMemo(() => (directorioActivo ? autollenarExactas(filas, personas) : []), [directorioActivo, filas, personas]);
  // Autocorregir con Personas: filas cuyo nombre o cédula no coinciden con la base (se ve antes de aplicar).
  const autocorregidas = useMemo(() => {
    if (!directorioActivo || !personas.length || !filas.length) return null;
    const base = personas.map((p) => ({ nombre: p.nombre, cedula: p.cedula, origen: { archivo: "Personas", fila: 0 } }) as Fila);
    const r = corregirConConocidas(filas, base);
    const cambios = r.filas.filter((f, i) => f.nombre !== filas[i].nombre || f.cedula !== filas[i].cedula).length;
    // filas sin coincidencia no se marcan aquí (eso lo dice la revisión)
    return cambios ? { filas: r.filas.map((f, i) => (f.nombre !== filas[i].nombre || f.cedula !== filas[i].cedula ? f : filas[i])), cambios } : null;
  }, [directorioActivo, personas, filas]);

  /** Guarda en el directorio las parejas nombre–cédula válidas; si hay otra cédula guardada, se pregunta. */
  function aprenderDe(cuales: Fila[]) {
    if (!directorioActivo) return;
    const a = aprender(cuales, personas);
    if (a.nuevas.length) void guardarVarias(a.nuevas, { origen: "confirmada" }).catch(() => undefined);
    if (a.conflictos.length) setConflictosDir(a.conflictos);
  }

  const ctx = useMemo(() => ({ tarifas: cfg.tarifas, dependencias: cfg.dependencias, personas: directorioActivo ? personas : [] }), [cfg, directorioActivo, personas]);

  // Cuando llega la base de Personas, lo escrito a mano se vuelve a cruzar con ella (nombres y cédulas exactos).
  const nPersonas = personas.length;
  useEffect(() => {
    if (nPersonas && archivos.some((x) => x.tipo === "opc" || x.tipo === "slya")) rearmar(archivos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nPersonas]);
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
    const aMano = (t: Leido["tipo"]) => t === "opc" || t === "slya";
    // ...y de la base de Personas (nombre y cédula guardados), si está encendida.
    const deLaBase = personas.map((p) => ({ nombre: p.nombre, cedula: p.cedula, origen: { archivo: "Personas", fila: 0 } }) as Fila);
    const conocidas = [...ok.filter((a) => !aMano(a.tipo)).flatMap((a) => a.filas), ...deLaBase];
    let corregidasMano = 0;
    const fuentes = ok.map((a) => {
      if (!aMano(a.tipo) || !conocidas.length) return a;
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
    aprenderDe(filas);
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
      aprenderDe(cuales);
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
        <p className="mt-1 text-[13px] text-muted">Planillas OPC o SLYA, REGISTRO o Excel del mes.</p>
        <div className="mt-3 flex items-start gap-3 rounded-box border border-brand/30 bg-brand/[0.06] px-4 py-3">
          <span aria-hidden className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand text-[13px] font-bold text-brand-fg">
            !
          </span>
          <p className="text-[13px] leading-snug">
            <span className="font-bold">Sube la planilla OPC junto con su REGISTRO.</span> Así los nombres y las cédulas salen exactos: lo escrito a mano
            no siempre se lee bien.
          </p>
        </div>
        <div className="mt-4">
          <SubidaVarios
            titulo="Toca o arrastra los archivos"
            ayuda={`Hasta ${MAX_ARCHIVOS} archivos a la vez, de máximo 10 MB cada uno.`}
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
                      {a.tipo === "registro" ? "REGISTRO" : a.tipo === "opc" ? "Planilla OPC" : a.tipo === "slya" ? "Planilla SLYA" : "Excel"} · {a.detalle}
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
            <ul className="mt-4 divide-y divide-border rounded-box border border-border">
              {visibles.map((e) => (
                <FilaEvento
                  key={e.id}
                  e={e}
                  catalogo={buscarDependencia(e.dependencia, cfg.dependencias)}
                  dependencias={cfg.dependencias}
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
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold">Filas ({filas.length})</h3>
              <div className="flex flex-wrap gap-2">
                {directorioActivo &&
                  (autocorregidas ? (
                    <Button
                      variant="primary"
                      onClick={() => {
                        setDeshacer({ filas, texto: `Se corrigieron ${autocorregidas.cambios} nombre${autocorregidas.cambios === 1 ? "" : "s"} o cédula${autocorregidas.cambios === 1 ? "" : "s"} con Personas.` });
                        setFilas(autocorregidas.filas);
                      }}
                    >
                      Corregir con Personas ({autocorregidas.cambios})
                    </Button>
                  ) : (
                    <span className="inline-flex min-h-10 items-center gap-1.5 rounded-ctl border border-ok/30 bg-ok/[0.07] px-3 text-[13px] font-bold text-ok">
                      ✓ Todo coincide con Personas
                      {filas.some((f) => f.corregidaCon?.fuente === "Personas") && (
                        <span className="font-normal">· {filas.filter((f) => f.corregidaCon?.fuente === "Personas").length} corregidas</span>
                      )}
                    </span>
                  ))}
                {!directorioActivo && (
                  <span className="inline-flex min-h-10 items-center text-[12px] text-muted">Activa la pestaña Personas para corregir nombres y cédulas con tu base.</span>
                )}
                {autollenables.length > 0 && (
                  <Button variant="primary" onClick={() => setVistaAutollenar(autollenables)}>
                    Autollenar cédulas guardadas ({autollenables.length})
                  </Button>
                )}
                <Button
                  icon={<IconPlus width={14} height={14} />}
                  onClick={() => {
                    const base = filas[filas.length - 1];
                    setFilas((f) => [
                      ...f,
                      {
                        nombre: "",
                        cedula: "",
                        dependencia: base?.dependencia ?? "",
                        fecha: base?.fecha ?? "",
                        evento: base?.evento ?? "",
                        labor: "Logístico",
                        inicio: base?.inicio ?? "",
                        final: base?.final ?? "",
                        horas: base?.horas ?? null,
                        valorHora: cfg.tarifas.Logístico,
                        total: base?.horas != null ? Math.round(base.horas * cfg.tarifas.Logístico) : null,
                        centroCostos: base?.centroCostos ?? "",
                        cuenta: base?.cuenta ?? "",
                        proyecto: base?.proyecto ?? "",
                        origen: { archivo: "Agregada a mano", fila: f.length + 1 },
                        nueva: true,
                      },
                    ]);
                  }}
                >
                  Agregar fila
                </Button>
              </div>
            </div>
            {deshacer && (
              <div className="mt-2 flex flex-wrap items-center gap-3 rounded-box border border-border bg-surface px-3 py-2 text-[13px]">
                <span className="flex-1">{deshacer.texto}</span>
                <Button
                  size="sm"
                  className="h-9"
                  onClick={() => {
                    setFilas(deshacer.filas);
                    setDeshacer(null);
                  }}
                >
                  Deshacer
                </Button>
              </div>
            )}
            {verFilas && (
              <TablaFilas
                filas={filas}
                onLabor={(i, l) => setFilas((f) => f.map((x, j) => (j === i ? cambiarLabor(x, l, cfg.tarifas) : x)))}
                onCambiar={(i, c) => setFilas((f) => f.map((x, j) => (j === i ? editarFila(x, c) : x)))}
                onQuitar={(i) => {
                  setDeshacer({ filas, texto: `Se quitó la fila de ${filas[i]?.nombre || "una persona"}.` });
                  setFilas((f) => f.filter((_, j) => j !== i));
                }}
              />
            )}
            {vistaAutollenar && (
              <Modal
                open
                onClose={() => setVistaAutollenar(null)}
                title="Autollenar cédulas guardadas"
                footer={
                  <>
                    <Button variant="ghost" onClick={() => setVistaAutollenar(null)}>
                      Cancelar
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => {
                        const cambios = new Map(vistaAutollenar.map((c) => [c.indice, c.cedula]));
                        setDeshacer({ filas, texto: `Se autollenaron ${cambios.size} cédula${cambios.size === 1 ? "" : "s"}.` });
                        setFilas((f) => f.map((x, i) => (cambios.has(i) ? { ...x, cedula: cambios.get(i)!, corregida: true } : x)));
                        setVistaAutollenar(null);
                      }}
                    >
                      Autollenar {vistaAutollenar.length}
                    </Button>
                  </>
                }
              >
                <p className="text-[13px] text-muted">Solo personas con el mismo nombre que en Personas. Las cédulas se ven ocultas.</p>
                <ul className="mt-3 max-h-[50vh] divide-y divide-border overflow-y-auto rounded-box border border-border">
                  {vistaAutollenar.map((c) => (
                    <li key={c.indice} className="flex justify-between gap-3 px-3 py-2 text-[13px]">
                      <span className="truncate font-bold">{c.nombre}</span>
                      <span className="tabular text-muted">{enmascarar(c.cedula)}</span>
                    </li>
                  ))}
                </ul>
              </Modal>
            )}
            {conflictosDir && (
              <ElegirConflictos
                conflictos={conflictosDir}
                onListo={(usar) => {
                  setConflictosDir(null);
                  if (usar.length) void guardarVarias(usar.map((c) => ({ nombre: c.nombre, cedula: c.nueva })), { reemplazar: true, origen: "confirmada" }).catch(() => undefined);
                }}
              />
            )}
          </section>

          {/* 4. Copia y pega en el consolidado, por dependencia */}
          <section>
            <Paso n={4} listo={false}>
              Copia y pega en el consolidado
            </Paso>
            {/* Cómo pegar, en tres pasos cortos */}
            <ol className="mt-3 flex flex-wrap gap-2 text-[12px]">
              {["Toca Copiar", "En tu Excel, un clic en la celda vacía de NOMBRE", "Ctrl + V"].map((t, n) => (
                <li key={t} className="flex items-center gap-2 rounded-full border border-border bg-surface py-1 pl-1 pr-3">
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-brand text-[11px] font-bold text-brand-fg">{n + 1}</span>
                  {t}
                </li>
              ))}
            </ol>
            <ul className="mt-4 grid gap-3">
              {agruparDependencias(filas).map(([dep, l]) => {
                const total = l.reduce((t, f) => t + (f.total ?? 0), 0);
                const eventosDep = new Set(l.map((f) => clave(f.evento))).size;
                const sin = dep === "Sin dependencia";
                return (
                  <li
                    key={dep}
                    className={cx(
                      "flex flex-wrap items-center gap-x-4 gap-y-3 rounded-box border border-l-4 bg-surface px-4 py-3.5",
                      sin ? "border-danger/40 border-l-danger" : "border-border border-l-brand",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className={cx("text-[15px] font-bold leading-snug", sin && "text-danger")}>{dep}</p>
                      <p className="mt-0.5 text-[12px] text-muted">
                        {l.length} persona{l.length === 1 ? "" : "s"} · {eventosDep} evento{eventosDep === 1 ? "" : "s"}
                      </p>
                    </div>
                    <p className="tabular text-[17px] font-bold">{pesos(total)}</p>
                    <Button variant="primary" className="h-10 min-w-[112px]" icon={<IconCopy width={14} height={14} />} onClick={() => void copiar(l, dep)}>
                      Copiar
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <Button icon={<IconCopy width={14} height={14} />} onClick={() => void copiar()}>
                Copiar todas ({filas.length})
              </Button>
              <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                Se pega así:
                <span className="tabular rounded-ctl border border-border px-1.5 py-0.5 font-bold text-fg">{horaEnFormato("06:00", formato.hora)}</span>
                <span className="tabular rounded-ctl border border-border px-1.5 py-0.5 font-bold text-fg">{dineroEnFormato(80000, formato.dinero)}</span>
                <button type="button" onClick={() => setEditandoFormato(true)} className="min-h-10 font-bold text-brand underline-offset-2 hover:underline">
                  Cambiar
                </button>
              </p>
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
            {/* Totales del mes */}
            <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
              {[
                ["Personas", String(res.personas)],
                ["Horas", horasTxt(res.horas)],
                ["Total", pesos(res.total)],
              ].map(([t, v], n) => (
                <div key={t} className={cx("rounded-box border px-3 py-3 sm:px-4", n === 2 ? "border-brand/30 bg-brand/[0.05]" : "border-border bg-surface")}>
                  <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">{t}</p>
                  <p className={cx("tabular mt-0.5 text-[20px] font-bold leading-tight sm:text-[24px]", n === 2 && "text-brand")}>{v}</p>
                </div>
              ))}
            </div>
            <ul className="mt-3 divide-y divide-border rounded-box border border-border bg-surface">
              {res.porDependencia.map((d) => (
                <li key={d.dependencia} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 text-[13px]">
                  <span className={cx("min-w-0 flex-1 font-bold", d.dependencia === "Sin dependencia" && "text-danger")}>{d.dependencia}</span>
                  <span className="tabular text-muted">{d.centroCostos}</span>
                  <span className="tabular text-muted">
                    {d.personas} pers. · {horasTxt(d.horas)} h
                  </span>
                  <span className="tabular w-[96px] text-right font-bold">{pesos(d.total)}</span>
                </li>
              ))}
            </ul>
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

/** Parte que coincide con lo escrito, en negrita roja. */
function Resaltar({ texto, busca }: { texto: string; busca: string }) {
  const k = clave(busca);
  const i = k ? clave(texto).indexOf(k) : -1;
  if (i < 0) return <>{texto}</>;
  return (
    <>
      {texto.slice(0, i)}
      <mark className="bg-transparent font-bold text-brand">{texto.slice(i, i + busca.trim().length)}</mark>
      {texto.slice(i + busca.trim().length)}
    </>
  );
}

/**
 * Buscador de dependencias guardadas: la lista se abre DENTRO de la tarjeta (no flota ni se corta).
 * Al elegir una se llenan centro de costos, cuenta y proyecto. Flechas ↑ ↓ y Enter para elegir.
 */
function ElegirDependencia({
  valor,
  dependencias,
  etiqueta,
  onEscribir,
  onElegir,
  onSalir,
}: {
  valor: string;
  dependencias: Dependencia[];
  etiqueta: string;
  onEscribir: (v: string) => void;
  onElegir: (d: Dependencia) => void;
  onSalir: () => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const [activa, setActiva] = useState(0);
  const k = clave(valor);
  const exacta = dependencias.find((d) => clave(d.nombre) === k);
  const opciones = dependencias.filter((d) => !k || clave(`${d.nombre} ${d.alias.join(" ")}`).includes(k)).slice(0, 30);
  const mostrar = abierta && opciones.length > 0 && !(exacta && opciones.length === 1);
  const elegir = (d: Dependencia) => {
    onElegir(d);
    setAbierta(false);
  };
  return (
    <div>
      <Input
        value={valor}
        placeholder="Busca o escribe la dependencia"
        aria-label={etiqueta}
        role="combobox"
        aria-expanded={mostrar}
        autoComplete="off"
        className={cx(!valor && "border-danger/50")}
        onFocus={() => {
          setAbierta(true);
          setActiva(0);
        }}
        onChange={(ev) => {
          onEscribir(ev.target.value);
          setAbierta(true);
          setActiva(0);
        }}
        onBlur={() => {
          window.setTimeout(() => setAbierta(false), 150);
          onSalir();
        }}
        onKeyDown={(ev) => {
          if (!mostrar) return;
          if (ev.key === "ArrowDown") {
            ev.preventDefault();
            setActiva((a) => Math.min(a + 1, opciones.length - 1));
          } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            setActiva((a) => Math.max(a - 1, 0));
          } else if (ev.key === "Enter") {
            ev.preventDefault();
            elegir(opciones[activa] ?? opciones[0]);
          } else if (ev.key === "Escape") setAbierta(false);
        }}
      />
      {mostrar && (
        <ul role="listbox" className="mt-1.5 max-h-72 overflow-y-auto rounded-box border border-border bg-bg p-1 shadow-sm">
          {opciones.map((d, n) => (
            <li key={d.nombre}>
              <button
                type="button"
                role="option"
                aria-selected={n === activa}
                onMouseDown={(ev) => ev.preventDefault()}
                onMouseEnter={() => setActiva(n)}
                onClick={() => elegir(d)}
                className={cx(
                  "flex min-h-11 w-full items-center gap-3 rounded-ctl px-3 py-2 text-left transition-colors duration-75",
                  n === activa ? "bg-brand/[0.07]" : "hover:bg-subtle",
                )}
              >
                <span className={cx("h-2 w-2 shrink-0 rounded-full", n === activa ? "bg-brand" : "bg-border")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold leading-snug">
                    <Resaltar texto={d.nombre} busca={valor} />
                  </span>
                  <span className="tabular block truncate text-[11px] text-muted">
                    Centro {d.centroCostos} · Cuenta {d.cuenta || "—"} · Proyecto {d.proyecto || "—"}
                    {d.variantes?.length ? ` · +${d.variantes.length} alterna${d.variantes.length === 1 ? "" : "s"}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {abierta && valor && !opciones.length && <p className="mt-1.5 px-1 text-[12px] text-muted">No está guardada: escribe sus datos abajo y guárdala.</p>}
    </div>
  );
}

function FilaEvento({
  e,
  catalogo,
  dependencias,
  onAsignar,
  onCatalogo,
  onCopiar,
}: {
  e: EventoImportado;
  catalogo: Dependencia | null;
  dependencias: Dependencia[];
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
  const campo = (k: "centroCostos" | "cuenta" | "proyecto", etiqueta: string, ph: string) => (
    <label className="block min-w-0">
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.05em] text-muted">{etiqueta}</span>
      <Input
        value={d[k]}
        placeholder={ph}
        aria-label={`${etiqueta} de ${e.evento}`}
        inputMode="numeric"
        className={cx("tabular", !d[k] && k === "centroCostos" && "border-danger/50")}
        onChange={(ev) => setD({ ...d, [k]: ev.target.value })}
        onBlur={() => guardar(d)}
        onKeyDown={(ev) => ev.key === "Enter" && (ev.target as HTMLInputElement).blur()}
      />
    </label>
  );
  return (
    <li className={cx("px-3 py-4 sm:px-5", falta && "bg-danger/[0.03]")}>
      {/* Encabezado: evento, fecha y personas; copiar a la derecha */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-[15px] font-bold leading-snug">{e.evento || "Sin nombre"}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            <span className="tabular">{fechaDMA(e.fecha) || "Sin fecha"}</span>
            <span aria-hidden>·</span>
            <span>
              {e.personas} persona{e.personas === 1 ? "" : "s"}
            </span>
            {falta ? <Badge tone="danger">Falta dependencia</Badge> : <Badge tone="ok">Listo</Badge>}
          </p>
        </div>
        <Button size="sm" variant="primary" className="h-10 sm:h-9" icon={<IconCopy width={13} height={13} />} onClick={onCopiar}>
          Copiar filas
        </Button>
      </div>

      {/* Dependencia (ancho completo) y sus números debajo */}
      <div className="mt-3">
        <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.05em] text-muted">Dependencia</span>
        <ElegirDependencia
          valor={d.dependencia}
          dependencias={dependencias}
          etiqueta={`Dependencia de ${e.evento}`}
          onEscribir={(v) => setD({ ...d, dependencia: v })}
          onElegir={(dep) => {
            const n = { dependencia: dep.nombre, centroCostos: dep.centroCostos, cuenta: dep.cuenta, proyecto: dep.proyecto };
            setD(n);
            onAsignar(n);
          }}
          onSalir={() => guardar(d)}
        />
        {catalogo && combinaciones(catalogo).length > 1 && (
          <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={`Proyecto de ${e.evento}`}>
            {combinaciones(catalogo).map((c, n) => {
              const activa = c.centroCostos === e.centroCostos && c.cuenta === e.cuenta && c.proyecto === e.proyecto;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={activa}
                  onClick={() => onAsignar({ dependencia: e.dependencia, ...c })}
                  className={cx(
                    "tabular min-h-10 rounded-ctl border px-3 text-[12px] transition-colors duration-100 sm:min-h-9",
                    activa ? "border-brand bg-brand/[0.06] font-bold text-brand" : "border-border text-muted hover:border-fg/30 hover:text-fg",
                  )}
                >
                  Proyecto {c.proyecto || "—"}
                </button>
              );
            })}
          </div>
        )}
        {e.dependencia && !catalogo && (
          <button type="button" onClick={onCatalogo} className="mt-1 min-h-8 text-[12px] font-bold text-brand underline-offset-2 hover:underline">
            Guardar en las dependencias
          </button>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">{campo("centroCostos", "Centro de costos", "########-######")}</div>
        {campo("cuenta", "Cuenta", "Solo dígitos")}
        {campo("proyecto", "Proyecto", "Solo dígitos")}
      </div>
    </li>
  );
}

/** Corrige una fila a mano: horas y total se recalculan solos. */
function editarFila(f: Fila, c: Partial<Pick<Fila, "nombre" | "cedula" | "inicio" | "final" | "horas">>): Fila {
  const g: Fila = { ...f, ...c, corregida: true, lecturaDudosa: undefined };
  if (("inicio" in c || "final" in c) && g.inicio && g.final && !("horas" in c)) g.horas = horasEntre(g.inicio, g.final);
  if ("horas" in c && g.horas != null && g.inicio) g.final = fromMin(toMin(g.inicio) + g.horas * 60);
  if (g.horas != null && g.valorHora != null) g.total = Math.round(g.horas * g.valorHora);
  const crudo = { ...(g.crudo ?? {}) };
  for (const k of Object.keys(c) as Array<keyof typeof crudo>) delete crudo[k];
  return { ...g, crudo };
}

/** Celda que se corrige escribiendo; se guarda al salir de ella o con Enter. */
function Editable({
  valor,
  onListo,
  etiqueta,
  tipo = "text",
  ancho,
  alerta,
}: {
  valor: string;
  onListo: (v: string) => void;
  etiqueta: string;
  tipo?: "text" | "time" | "numero";
  ancho: string;
  alerta?: boolean;
}) {
  const [v, setV] = useState(valor);
  const [antes, setAntes] = useState(valor);
  if (antes !== valor) {
    setAntes(valor);
    setV(valor);
  }
  return (
    <input
      value={v}
      type={tipo === "time" ? "time" : "text"}
      inputMode={tipo === "numero" ? "decimal" : undefined}
      aria-label={etiqueta}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== valor && onListo(v)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className={cx(
        "tabular h-9 rounded-ctl border bg-transparent px-2 text-[13px] hover:border-fg/25 focus:border-brand/60 focus:outline-none focus:ring-2 focus:ring-brand/20 sm:h-8 sm:text-[12px]",
        alerta ? "border-danger/60" : "border-transparent",
        ancho,
      )}
    />
  );
}

function TablaFilas({
  filas,
  onLabor,
  onCambiar,
  onQuitar,
}: {
  filas: Fila[];
  onLabor: (i: number, l: Labor) => void;
  onCambiar: (i: number, c: Partial<Pick<Fila, "nombre" | "cedula" | "inicio" | "final" | "horas">>) => void;
  onQuitar: (i: number) => void;
}) {
  const [limite, setLimite] = useState(150);
  return (
    <div className="mt-3">
      <p className="mb-2 text-[12px] text-muted">Toca un dato para corregirlo. Las horas y el total se recalculan solos.</p>
      <TablaDesplazable className="rounded-box border border-border" altoMax="sm:max-h-[560px]">
        <table className="w-full min-w-[760px] text-left text-[12px]">
          <thead className="sticky top-0 z-10 bg-surface text-[10px] uppercase tracking-[0.05em] text-muted">
            <tr className="border-b border-border">
              {["Nombre", "Cédula", "Labor", "Llegada", "Salida", "Horas", "Valor hora", "Total", ""].map((h) => (
                <th key={h} className="px-2 py-2 font-bold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filas.slice(0, limite).map((f, i) => [
              // Encabezado de cada evento (evento, fecha y dependencia van aquí, no en cada fila)
              i === 0 || idEvento(filas[i - 1]) !== idEvento(f) ? (
                <tr key={`ev-${i}`} className="bg-subtle/60">
                  <td colSpan={9} className="px-3 py-2">
                    <span className="text-[13px] font-bold">{f.evento || "Sin evento"}</span>
                    <span className="ml-2 text-[12px] text-muted">
                      {fechaDMA(f.fecha) || f.crudo?.fecha || "Sin fecha"} · {f.dependencia || "Sin dependencia"}
                    </span>
                  </td>
                </tr>
              ) : null,
              <tr
                key={`${f.origen.archivo}-${f.origen.fila}-${i}`}
                className={cx(
                  f.lecturaDudosa ? "bg-warn/[0.07]" : f.corregidaCon ? "bg-ok/[0.07]" : f.corregida ? "bg-brand/[0.05]" : f.nueva && "bg-sky-500/[0.07]",
                )}
                title={f.lecturaDudosa}
              >
                <td className="px-1 py-1">
                  <Editable valor={f.nombre} etiqueta={`Nombre de la fila ${i + 1}`} ancho="w-[200px]" onListo={(v) => onCambiar(i, { nombre: v.trim() })} />
                  {f.corregidaCon && (
                    <span
                      className="ml-2 inline-flex items-center gap-1 text-[11px] font-bold text-ok"
                      title={`Se había leído: ${f.corregidaCon.nombre || "—"} · cédula ${f.corregidaCon.cedula ? `•••••${f.corregidaCon.cedula.slice(-4)}` : "vacía"}`}
                    >
                      ✓ {f.corregidaCon.fuente === "Personas" ? "Personas" : "Archivo"}
                    </span>
                  )}
                </td>
                <td className="px-1 py-1">
                  <Editable
                    valor={f.cedula}
                    etiqueta={`Cédula de ${f.nombre}`}
                    tipo="numero"
                    ancho="w-[115px]"
                    alerta={!f.cedula || f.cedula.length < 6 || f.cedula.length > 11}
                    onListo={(v) => onCambiar(i, { cedula: v.replace(/\D/g, "") })}
                  />
                </td>
                <td className="min-w-[136px] px-2 py-1">
                  <Select value={LABORES.includes(f.labor as Labor) ? f.labor : ""} onChange={(e) => onLabor(i, e.target.value as Labor)} aria-label={`Labor de ${f.nombre}`} className="h-9 w-[128px] min-w-[128px] text-[12px] sm:h-8">
                    {!LABORES.includes(f.labor as Labor) && <option value="">{f.labor || "—"}</option>}
                    {LABORES.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </Select>
                </td>
                <td className="px-1 py-1">
                  <Editable valor={f.inicio} tipo="time" etiqueta={`Llegada de ${f.nombre}`} ancho="w-[104px]" onListo={(v) => onCambiar(i, { inicio: v })} />
                </td>
                <td className="px-1 py-1">
                  <Editable valor={f.final} tipo="time" etiqueta={`Salida de ${f.nombre}`} ancho="w-[104px]" onListo={(v) => onCambiar(i, { final: v })} />
                </td>
                <td className="px-1 py-1 text-right">
                  <Editable
                    valor={f.horas != null ? String(f.horas).replace(".", ",") : ""}
                    tipo="numero"
                    etiqueta={`Horas de ${f.nombre}`}
                    ancho="w-[56px] text-right"
                    onListo={(v) => {
                      const n = Number(v.replace(",", "."));
                      if (Number.isFinite(n) && n > 0 && n <= 24) onCambiar(i, { horas: n });
                    }}
                  />
                </td>
                <td className="tabular px-2 py-1.5 text-right">{f.valorHora != null ? pesos(f.valorHora) : ""}</td>
                <td className="tabular px-2 py-1.5 text-right font-bold">{f.total != null ? pesos(f.total) : ""}</td>
                <td className="px-1 py-1">
                  <button type="button" aria-label={`Quitar la fila de ${f.nombre}`} onClick={() => onQuitar(i)} className="grid h-9 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg">
                    <IconX width={13} height={13} />
                  </button>
                </td>
              </tr>,
            ])}
          </tbody>
        </table>
      </TablaDesplazable>
      {filas.length > limite && (
        <button type="button" onClick={() => setLimite((l) => l + 300)} className="mt-2 min-h-10 text-[13px] font-bold text-brand">
          Ver más ({filas.length - limite})
        </button>
      )}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Badge tone="warn">Revisar contra la planilla</Badge>
        <Badge tone="ok">Nombre y cédula de Personas</Badge>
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
