"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/components/auth-provider";
import { saveBlob } from "@/components/hooks";
import { IconCheck, IconUpload } from "@/components/icons";
import { Badge, Button, cx } from "@/components/ui";
import { CONFIG_VACIA } from "@/lib/consolidado/config";
import { describirSugerencia } from "@/lib/consolidado/exportar";
import { leerArchivoTabla } from "@/lib/consolidado/leer";
import type { LecturaHoja } from "@/lib/consolidado/lectura";
import type { ConfigConsolidado, Dependencia, Fila, Hallazgo, Tarifas } from "@/lib/consolidado/tipos";
import { borrarBorrador, guardarBorrador, leerBorrador } from "@/lib/borrador";
import { apiFetch, apiJson } from "@/lib/firebase/client";

/**
 * Lo que se lleva en el consolidado sobrevive a recargar, cerrar la pestaña o que la app se actualice:
 * se guarda en este equipo (IndexedDB, 12 h) y nunca va al servidor. `datos` null = nada que guardar.
 * Devuelve si ya se leyó el borrador (para no pisarlo antes) y si se recuperó algo.
 */
export function useBorradorLocal<T>(nombre: string, datos: T | null, restaurar: (d: T) => void) {
  const { user } = useSession();
  const clave = `consolidado-${nombre}:${user.uid}`;
  const [listo, setListo] = useState(false);
  const [recuperado, setRecuperado] = useState(false);
  const restaurarRef = useRef(restaurar);
  restaurarRef.current = restaurar;
  useEffect(() => {
    let vivo = true;
    void leerBorrador<T>(clave).then((d) => {
      if (!vivo) return;
      if (d) {
        restaurarRef.current(d);
        setRecuperado(true);
      }
      setListo(true);
    });
    return () => {
      vivo = false;
    };
  }, [clave]);
  useEffect(() => {
    if (!listo) return;
    const t = window.setTimeout(() => void (datos == null ? borrarBorrador(clave) : guardarBorrador(clave, datos)), 600);
    return () => window.clearTimeout(t);
  }, [listo, clave, datos]);
  return { listo, recuperado, setRecuperado };
}

export { sinCedula } from "@/lib/consolidado/normalizar";

export const MAX_ARCHIVOS = 60;
export const MAX_BYTES = 10 * 1024 * 1024;

/** Catálogo, tarifas y mapa evento → dependencia de la cuenta (se guardan en el servidor). */
export function useConfig() {
  const [cfg, setCfg] = useState<ConfigConsolidado | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const ultimo = useRef<ConfigConsolidado | null>(null);

  useEffect(() => {
    apiJson<ConfigConsolidado>("/api/consolidado/config")
      .then((c) => {
        ultimo.current = c;
        setCfg(c);
      })
      .catch((e: Error) => {
        setError(e.message);
        setCfg(CONFIG_VACIA);
      });
  }, []);

  const guardar = useCallback(async (nueva: ConfigConsolidado) => {
    setCfg(nueva);
    setGuardando(true);
    try {
      const r = await apiJson<{ versionCatalogo?: number }>("/api/consolidado/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(nueva) });
      const guardada = { ...nueva, versionCatalogo: r.versionCatalogo ?? nueva.versionCatalogo };
      setCfg(guardada);
      ultimo.current = guardada;
      setError(null);
    } catch (e) {
      if (ultimo.current) setCfg(ultimo.current);
      throw e;
    } finally {
      setGuardando(false);
    }
  }, []);

  return { cfg, error, guardando, guardar };
}

export function descargar(bytes: Uint8Array, nombre: string) {
  const tipo = nombre.endsWith(".zip") ? "application/zip" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  saveBlob(new Blob([bytes as BlobPart], { type: tipo }), nombre);
}

export interface Leido {
  archivo: string;
  tamano: number;
  estado: "leyendo" | "ok" | "error";
  error?: string;
  filas: Fila[];
  tipo: "registro" | "excel" | "opc" | "slya";
  /** consolidado existente del mes (sus filas se conservan; las demás se marcan como nuevas) */
  existente: boolean;
  detalle?: string;
}

/**
 * Lee un archivo: Excel/CSV y planilla OPC (PDF de Goodnotes) en el equipo; REGISTRO .docx/.pdf en el
 * servidor (en memoria).
 */
export async function leerArchivo(file: File, opts: { tarifas: Tarifas; coordinador?: string; dependencias?: Dependencia[] }): Promise<Omit<Leido, "archivo" | "tamano" | "estado" | "existente">> {
  if (/\.pdf$/i.test(file.name)) {
    const opc = await leerPlanillaOpc(file, opts).catch(() => null);
    if (opc) return opc;
  }
  if (/\.(xlsx|csv)$/i.test(file.name)) {
    const r = await leerArchivoTabla(file.name, await file.arrayBuffer());
    return { filas: r.filas, tipo: "excel", detalle: `${r.filas.length} fila${r.filas.length === 1 ? "" : "s"}${r.hojas.length > 1 ? ` · ${r.hojas.length} hojas` : ""}` };
  }
  const fd = new FormData();
  fd.append("file", file);
  const res = await apiFetch("/api/consolidado/importar", { method: "POST", body: fd });
  const data = (await res.json().catch(() => ({}))) as { filas?: Fila[]; evento?: string; error?: string };
  if (!res.ok || !data.filas) throw new Error(data.error ?? "No se pudo leer el registro.");
  return { filas: data.filas, tipo: "registro", detalle: `${data.evento || "Evento"} · ${data.filas.length} persona${data.filas.length === 1 ? "" : "s"}` };
}

/**
 * Planilla OPC o SLYA (carta horizontal con el título del formato): null si el PDF no es una.
 * Se lee con Gemini (la letra a mano sale mucho mejor); si Gemini no responde, en silencio se usa lo que
 * reconoció Goodnotes (OPC) o el texto del PDF (SLYA).
 */
async function leerPlanillaOpc(file: File, opts: { tarifas: Tarifas; coordinador?: string; dependencias?: Dependencia[] }) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { fotografiarPlanilla, slyaDeTexto } = await import("@/lib/consolidado/hoja-navegador");
  const foto = await fotografiarPlanilla(bytes).catch(() => null);
  const { filasDeLectura } = await import("@/lib/consolidado/lectura");
  const detalle = (filas: Fila[], tipo: "opc" | "slya") =>
    tipo === "slya"
      ? `SLYA · ${filas[0]?.nombre || "Coordinador"} · ${filas.length} evento${filas.length === 1 ? "" : "s"}`
      : `${filas[0]?.evento || "Evento"} · ${filas.length} persona${filas.length === 1 ? "" : "s"}`;

  if (foto?.imagenes.length) {
    // Gemini y Goodnotes leen al mismo tiempo (no uno después del otro).
    const [lectura, segunda] = await Promise.all([
      leerConGemini(foto.imagenes),
      foto.tipo === "opc" ? lecturaGoodnotes(bytes, file.name, opts) : Promise.resolve(null),
    ]);
    if (lectura) {
      let filas = filasDeLectura({ ...lectura, tipo: foto.tipo }, file.name, opts.tarifas, opts);
      if (filas.length && segunda?.length) {
        const { contrastarCedulas } = await import("@/lib/consolidado/directorio");
        filas = contrastarCedulas(filas, segunda);
      }
      if (filas.length) return { filas, tipo: foto.tipo, detalle: detalle(filas, foto.tipo) };
    }
    if (foto.tipo === "opc" && segunda?.length) return { filas: segunda, tipo: "opc" as const, detalle: detalle(segunda, "opc") };
  }
  // Sin Gemini (sin cupo, sin conexión, lento): lo de siempre, sin avisar.
  if (foto?.tipo === "slya") {
    const l = await slyaDeTexto(bytes).catch(() => null);
    const filas = l ? filasDeLectura(l, file.name, opts.tarifas, opts) : [];
    if (!filas.length) throw new Error("No se pudo leer la SLYA.");
    return { filas, tipo: "slya" as const, detalle: detalle(filas, "slya") };
  }
  const { analizarHojaOpc } = await import("@/lib/opc/hoja-navegador");
  const paginas = await analizarHojaOpc(bytes);
  if (!paginas.length) return null;
  const { filasDeHojaOpc } = await import("@/lib/consolidado/opc-hoja");
  const filas = filasDeHojaOpc(paginas, file.name, opts.tarifas, { coordinador: opts.coordinador, dependencias: opts.dependencias });
  if (!filas.length) throw new Error("La planilla OPC no tiene personas con nombre reconocido.");
  return { filas, tipo: "opc" as const, detalle: detalle(filas, "opc") };
}

/**
 * Segunda lectura (la de Goodnotes) para la misma OPC: si para una persona las cédulas no coinciden, la fila
 * queda marcada con las dos opciones para que se corrija en la tabla.
 */
async function lecturaGoodnotes(bytes: Uint8Array, archivo: string, opts: { tarifas: Tarifas; coordinador?: string; dependencias?: Dependencia[] }): Promise<Fila[] | null> {
  try {
    const { analizarHojaOpc } = await import("@/lib/opc/hoja-navegador");
    const { filasDeHojaOpc } = await import("@/lib/consolidado/opc-hoja");
    return filasDeHojaOpc(await analizarHojaOpc(bytes), archivo, opts.tarifas, opts);
  } catch {
    return null;
  }
}

/** Lectura con Gemini de las páginas (de a 2 por pedido). Null si falla: quien llama sigue sin Gemini. */
async function leerConGemini(imagenes: Array<{ base64: string; mediaType: "image/jpeg" }>): Promise<LecturaHoja | null> {
  try {
    const partes: LecturaHoja[] = [];
    for (let i = 0; i < imagenes.length; i += 2) {
      // Si Gemini no responde en 30 s, se sigue con lo de Goodnotes.
      const res = await apiFetch("/api/consolidado/leer-hoja", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paginas: imagenes.slice(i, i + 2) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) return null;
      const { lectura } = (await res.json()) as { lectura?: LecturaHoja };
      if (!lectura) return null;
      partes.push(lectura);
    }
    if (!partes.length) return null;
    // Encabezado de la primera página; filas de todas; el total escrito, el último que aparezca.
    return { ...partes[0], filas: partes.flatMap((p) => p.filas), total: [...partes].reverse().find((p) => p.total)?.total ?? "" };
  } catch {
    return null;
  }
}

/** Revisa nombre, tipo y tamaño antes de leer. */
export function revisarArchivo(f: File, tipos: RegExp): string | null {
  if (!tipos.test(f.name)) return "Tipo de archivo no permitido.";
  if (f.size > MAX_BYTES) return "Supera el máximo de 10 MB.";
  if (f.size === 0) return "El archivo está vacío.";
  return null;
}

/** Zona para soltar o elegir varios archivos. */
export function SubidaVarios({
  titulo,
  ayuda,
  tipos,
  accept,
  multiple = true,
  ocupado,
  onArchivos,
}: {
  titulo: string;
  ayuda: string;
  tipos: string[];
  accept: string;
  multiple?: boolean;
  ocupado?: boolean;
  onArchivos: (f: File[]) => void;
}) {
  const [encima, setEncima] = useState(false);
  return (
    <label
      className={cx(
        "group flex min-h-[96px] cursor-pointer items-center gap-4 rounded-box border px-4 py-4 transition-colors duration-100 sm:px-5",
        encima ? "border-brand bg-brand/5" : "border-dashed border-brand/35 bg-brand/[0.035] hover:border-brand/70 hover:bg-brand/[0.06]",
        ocupado && "pointer-events-none opacity-70",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setEncima(true);
      }}
      onDragLeave={() => setEncima(false)}
      onDrop={(e) => {
        e.preventDefault();
        setEncima(false);
        onArchivos([...(e.dataTransfer.files ?? [])]);
      }}
    >
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-ctl bg-brand text-brand-fg">
        <IconUpload width={20} height={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">{titulo}</span>
        <span className="mt-0.5 block text-[12px] text-muted">{ayuda}</span>
        <span className="mt-1.5 flex flex-wrap gap-1">
          {tipos.map((t) => (
            <span key={t} className="rounded border border-brand/30 px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.04em] text-brand">
              {t}
            </span>
          ))}
        </span>
      </span>
      <span className="hidden shrink-0 rounded-ctl bg-brand px-3.5 py-1.5 text-[13px] font-bold text-brand-fg group-hover:bg-brand-hover sm:inline">Elegir</span>
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        onChange={(e) => {
          onArchivos([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </label>
  );
}

/** Barra de progreso al leer varios archivos. */
export function Progreso({ hechos, total }: { hechos: number; total: number }) {
  if (!total || hechos >= total) return null;
  return (
    <div className="mt-3" role="status" aria-live="polite">
      <div className="flex justify-between text-[12px] text-muted">
        <span>Leyendo archivos…</span>
        <span className="tabular">
          {hechos} de {total}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-brand transition-[width] duration-200" style={{ width: `${(hechos / total) * 100}%` }} />
      </div>
    </div>
  );
}

/** Clave estable de un hallazgo (no cambia si se quitan otras filas). */
export const claveHallazgo = (h: Hallazgo) => `${h.regla}|${h.archivo}|${h.fila}|${h.columnas.join(",")}`;

const NOMBRE_REGLA: Record<string, string> = {
  obligatorio: "Datos vacíos",
  texto: "Espacios, tildes y mayúsculas",
  "dependencia-texto": "Dependencia escrita distinto",
  "dependencia-catalogo": "Dependencia fuera del catálogo",
  "dependencia-datos": "No coincide con el catálogo",
  "dependencia-completar": "Completar con el catálogo",
  "dependencia-varios": "Varios centros de costos",
  labor: "Labor",
  "hora-ilegible": "Hora ilegible",
  "hora-formato": "Formato de hora",
  "hora-final-antes": "Final antes del inicio (AM/PM)",
  "horas-no-cuadran": "Horas no cuadran",
  medianoche: "Medianoche",
  tarifa: "Valor hora",
  total: "Total",
  "dinero-formato": "Formato de pesos",
  "cedula-formato": "Formato de cédula",
  "cedula-longitud": "Cédula incompleta",
  "cedula-un-digito": "Cédula con un dígito distinto",
  "cedula-no-corresponde": "Cédula que no corresponde",
  "nombre-varias-cedulas": "Nombre con varias cédulas",
  "cedula-varios-nombres": "Cédula con varios nombres",
  "fecha-ilegible": "Fecha ilegible",
  "fecha-texto": "Fecha como texto",
  "fecha-mes": "Fuera del mes",
  "fecha-dias": "Día 2 con la fecha del Día 1",
  "centro-formato": "Centro de costos",
  "cuenta-formato": "Formato de cuenta",
  "proyecto-formato": "Formato de proyecto",
  "cuenta-longitud": "Longitud de cuenta",
  "proyecto-longitud": "Longitud de proyecto",
  duplicado: "Filas repetidas",
  cruce: "Horarios que se cruzan",
  "fuera-de-lugar": "Fila fuera de lugar",
  "lectura-dudosa": "Revisar contra la planilla",
  "cedula-guardada": "Cédula guardada",
  "nombre-guardado": "Nombre guardado",
};
export const nombreRegla = (r: string) => NOMBRE_REGLA[r] ?? r;

/**
 * Lista de hallazgos con filtros, "Aplicar" / "Ignorar" y "Aplicar correcciones seguras".
 * "Aplicar" en una fila repetida la quita.
 */
export function ListaHallazgos({
  hallazgos,
  ignorados,
  filas,
  onAplicar,
  onIgnorar,
  onAplicarSeguras,
}: {
  hallazgos: Hallazgo[];
  ignorados: Set<string>;
  filas: Fila[];
  onAplicar: (h: Hallazgo) => void;
  onIgnorar: (h: Hallazgo, ignorar: boolean) => void;
  onAplicarSeguras: () => void;
}) {
  const [gravedad, setGravedad] = useState<"todo" | "error" | "aviso">("todo");
  const [regla, setRegla] = useState("");
  const [verIgnorados, setVerIgnorados] = useState(false);
  const [limite, setLimite] = useState(80);

  const activos = hallazgos.filter((h) => !ignorados.has(claveHallazgo(h)));
  const errores = activos.filter((h) => h.gravedad === "error").length;
  const avisos = activos.length - errores;
  const nSeguras = activos.filter((h) => h.segura && h.sugerencia).length;
  const reglas = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of activos) m.set(h.regla, (m.get(h.regla) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [activos]);
  const visibles = (verIgnorados ? hallazgos : activos).filter((h) => (gravedad === "todo" || h.gravedad === gravedad) && (!regla || h.regla === regla));

  if (!hallazgos.length)
    return (
      <p className="flex items-center gap-2 text-[14px] font-bold text-ok">
        <IconCheck width={16} height={16} /> Sin hallazgos: todo cuadra.
      </p>
    );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Badge tone={errores ? "danger" : "ok"}>
          {errores} error{errores === 1 ? "" : "es"}
        </Badge>
        <Badge tone={avisos ? "warn" : "neutral"}>
          {avisos} aviso{avisos === 1 ? "" : "s"}
        </Badge>
        {ignorados.size > 0 && (
          <button type="button" onClick={() => setVerIgnorados((v) => !v)} className="min-h-10 text-[12px] text-muted underline-offset-2 hover:underline">
            {verIgnorados ? "Ocultar" : "Ver"} {ignorados.size} ignorado{ignorados.size === 1 ? "" : "s"}
          </button>
        )}
        <span className="flex-1" />
        <Button variant="primary" disabled={!nSeguras} onClick={onAplicarSeguras} icon={<IconCheck width={14} height={14} />}>
          Aplicar correcciones seguras{nSeguras ? ` (${nSeguras})` : ""}
        </Button>
      </div>
      <p className="mt-1.5 text-[12px] text-muted">Las seguras solo arreglan formato y totales; lo demás lo decides tú.</p>

      <div className="mt-4 flex flex-wrap gap-2">
        {(["todo", "error", "aviso"] as const).map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGravedad(g)}
            className={cx("h-10 rounded-ctl border px-3 text-[13px] font-bold sm:h-9", gravedad === g ? "border-brand bg-brand/[0.06] text-brand" : "border-border text-muted hover:text-fg")}
          >
            {{ todo: "Todo", error: "Errores", aviso: "Avisos" }[g]}
          </button>
        ))}
        <select
          value={regla}
          onChange={(e) => setRegla(e.target.value)}
          aria-label="Filtrar por tipo"
          className="h-10 min-w-0 max-w-full rounded-ctl border border-border bg-surface px-2 text-[13px] sm:h-9"
        >
          <option value="">Todos los tipos</option>
          {reglas.map(([r, n]) => (
            <option key={r} value={r}>
              {nombreRegla(r)} ({n})
            </option>
          ))}
        </select>
      </div>

      <ul className="mt-3 max-h-[520px] divide-y divide-border overflow-y-auto rounded-box border border-border">
        {visibles.slice(0, limite).map((h) => {
          const ign = ignorados.has(claveHallazgo(h));
          const f = filas[h.indice];
          const quitar = h.regla === "duplicado";
          return (
            <li key={h.id} className={cx("flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:gap-4 sm:px-4", ign && "opacity-50")}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                  <span className={cx("font-bold uppercase tracking-[0.05em]", h.gravedad === "error" ? "text-danger" : "text-warn")}>{h.gravedad === "error" ? "Error" : "Aviso"}</span>
                  <span>·</span>
                  <span>{nombreRegla(h.regla)}</span>
                  <span>·</span>
                  <span className="truncate">
                    Fila {h.fila} · {h.archivo}
                  </span>
                </p>
                <p className="mt-0.5 text-[13px]">
                  {f?.nombre && h.regla !== "cruce" && <span className="font-bold">{f.nombre.trim()}: </span>}
                  {h.problema}
                </p>
                {h.sugerencia && <p className="mt-0.5 text-[12px] text-muted">Queda: {describirSugerencia(h.sugerencia, { enmascarar: true })}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                {(h.sugerencia || quitar) && !ign && (
                  <Button size="sm" className="h-10 sm:h-8" variant={h.segura ? "secondary" : "primary"} onClick={() => onAplicar(h)}>
                    {quitar ? "Quitar fila" : "Aplicar"}
                  </Button>
                )}
                <Button size="sm" className="h-10 sm:h-8" variant="ghost" onClick={() => onIgnorar(h, !ign)}>
                  {ign ? "Volver" : "Ignorar"}
                </Button>
              </div>
            </li>
          );
        })}
        {!visibles.length && <li className="px-4 py-6 text-center text-[13px] text-muted">Nada con este filtro.</li>}
      </ul>
      {visibles.length > limite && (
        <button type="button" onClick={() => setLimite((l) => l + 200)} className="mt-2 min-h-10 text-[13px] font-bold text-brand">
          Ver más ({visibles.length - limite})
        </button>
      )}
    </div>
  );
}
