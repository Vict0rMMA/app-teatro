/**
 * Planillas escritas a mano (OPC y SLYA) leídas por Gemini o, si no está disponible, por el texto que
 * reconoce Goodnotes. Gemini solo transcribe lo que ve; las reglas (horas, valor, total, labor,
 * catálogo) las aplica el código. Funciones puras.
 */
import { fromMin, toMin } from "../registro/calculo";
import { fechaLeida } from "../opc/formato";
import { nombreLeido } from "./directorio";
import { horasEntre, leerNumero, limpiar } from "./normalizar";
import { filasDeHojaOpc, horaLeida, type HojaOpcLeida } from "./opc-hoja";
import type { Dependencia, Fila, Tarifas } from "./tipos";
import { buscarDependencia } from "./validar";

/** Lo que Gemini devuelve de una planilla (todo como texto, tal como está escrito). */
export interface LecturaHoja {
  tipo: "opc" | "slya";
  encabezado: {
    evento?: string;
    dependencia?: string;
    area?: string;
    proyecto?: string;
    centroCostos?: string;
    cuenta?: string;
    fecha?: string;
    horaCitacion?: string;
    horaEvento?: string;
    horaFin?: string;
    coordinador?: string;
    cedulaCoordinador?: string;
  };
  filas: Array<{
    nombre?: string;
    cedula?: string;
    llegada?: string;
    salida?: string;
    horas?: string;
    valor?: string;
    /** solo SLYA */
    evento?: string;
    fecha?: string;
  }>;
  total?: string;
}

export const PROMPT_HOJA = `Eres un transcriptor. La imagen es un formato del Teatro Universidad de Medellín llenado a mano (o con letra de computador).
Hay dos tipos:
- "opc": "FORMATO DE REGISTRO DE PERSONAL LOGÍSTICO". Encabezado: NOMBRE DEL EVENTO, AREA, DEPENDENCIA ENCARGADA, PROYECTO, FECHA, CENTRO DE COSTOS, HORA CITACIÓN, HORA EVENTO, HORA FINALIZACIÓN, FIRMA COORDINADOR EVENTO. Tabla: N°, NOMBRE COMPLETO, CEDULA, TELÉFONO, LLEGADA, SALIDA, TOTAL HORAS, VALOR PAGADO, FIRMA.
- "slya": "FORMATO DE REGISTRO DE PERSONAL COORDINADOR". Encabezado: DEPENDENCIA ENCARGADA, AREA, PROYECTO, CENTRO DE COSTOS, CUENTA, NOMBRE COORDINADOR, CEDULA COORDINADOR. Tabla: N°, NOMBRE EVENTO, FECHA, LLEGADA, SALIDA, TOTAL HORAS, VALOR PAGADO.
Transcribe EXACTAMENTE lo escrito, carácter por carácter, sin inventar ni corregir. Reglas:
- Cédulas: solo las cifras de la columna CEDULA (no mezcles el teléfono, que está en su propia columna). Lee cada cifra con cuidado (1 y 7, 4 y 9, 0 y 6, 8 y 0 se confunden).
- Nombres: como están escritos, con tildes, separando bien las palabras.
- Horas como "8:00 AM" o "4:00 PM". Fechas como dd/mm/aaaa (en la hoja las barras a veces parecen 1: "0710912026" es 07/09/2026).
- Valores solo con cifras (88.000 → "88000").
- Omite filas vacías y no incluyas la fila "Total" en filas; el total va en "total".
- Si algo no se lee, deja "".
Responde SOLO JSON con esta forma:
{"tipo":"opc|slya","encabezado":{"evento":"","dependencia":"","area":"","proyecto":"","centroCostos":"","cuenta":"","fecha":"","horaCitacion":"","horaEvento":"","horaFin":"","coordinador":"","cedulaCoordinador":""},"filas":[{"nombre":"","cedula":"","llegada":"","salida":"","horas":"","valor":"","evento":"","fecha":""}],"total":""}`;

const txt = (v: unknown, max = 200) => (typeof v === "string" ? v : v == null ? "" : String(v)).slice(0, max);

/** JSON de Gemini → LecturaHoja (lo que no venga se deja vacío). Null si no sirve. */
export function normalizarLectura(raw: string): LecturaHoja | null {
  const limpio = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const ini = limpio.indexOf("{");
  const fin = limpio.lastIndexOf("}");
  if (ini < 0 || fin < ini) return null;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(limpio.slice(ini, fin + 1));
  } catch {
    return null;
  }
  const e = (d.encabezado ?? {}) as Record<string, unknown>;
  const filas = Array.isArray(d.filas) ? (d.filas as Array<Record<string, unknown>>) : [];
  return {
    tipo: d.tipo === "slya" ? "slya" : "opc",
    encabezado: Object.fromEntries(
      ["evento", "dependencia", "area", "proyecto", "centroCostos", "cuenta", "fecha", "horaCitacion", "horaEvento", "horaFin", "coordinador", "cedulaCoordinador"].map((k) => [k, txt(e[k])]),
    ),
    filas: filas.slice(0, 60).map((f) => ({
      nombre: txt(f.nombre, 120),
      cedula: txt(f.cedula, 40),
      llegada: txt(f.llegada, 20),
      salida: txt(f.salida, 20),
      horas: txt(f.horas, 10),
      valor: txt(f.valor, 20),
      evento: txt(f.evento, 160),
      fecha: txt(f.fecha, 20),
    })),
    total: txt(d.total, 20),
  };
}

/** Lectura de una OPC → la misma forma que lo de Goodnotes, para usar las mismas reglas. */
export function hojaOpcDeLectura(l: LecturaHoja): HojaOpcLeida {
  const filas = l.filas.filter((f) => limpiar(f.nombre));
  return {
    filas: filas.map(() => ({ conNombre: true })),
    nombres: filas.map((f) => f.nombre ?? ""),
    celdas: filas.map((f) => ({ cedula: f.cedula, llegada: f.llegada, salida: f.salida, horas: f.horas, valor: f.valor })),
    textosEncabezado: {
      evento: l.encabezado.evento,
      dependencia: l.encabezado.dependencia,
      area: l.encabezado.area,
      proyecto: l.encabezado.proyecto,
      fecha: l.encabezado.fecha,
      centroCostos: l.encabezado.centroCostos,
      horaCitacion: l.encabezado.horaCitacion,
      horaEvento: l.encabezado.horaEvento,
      horaFin: l.encabezado.horaFin,
      firmaCoordinador: l.encabezado.coordinador,
    },
    totalEscrito: l.total,
  };
}

/** SLYA: una fila por evento del coordinador (labor Coordinador). */
export function filasDeSlya(l: LecturaHoja, archivo: string, tarifas: Tarifas, opts: { dependencias?: Dependencia[] } = {}): Fila[] {
  const e = l.encabezado;
  const cat = buscarDependencia(limpiar(e.dependencia), opts.dependencias ?? []);
  const centroTexto = (e.centroCostos ?? "").replace(/\D/g, "");
  const centroLeido = centroTexto.length === 14 ? `${centroTexto.slice(0, 8)}-${centroTexto.slice(8)}` : "";
  const nombre = nombreLeido(e.coordinador ?? "");
  const cedula = (e.cedulaCoordinador ?? "").replace(/\D/g, "");
  return l.filas
    .filter((f) => limpiar(f.evento))
    .map((f, i) => {
      const inicio = horaLeida(f.llegada)?.hhmm ?? "";
      let final = horaLeida(f.salida)?.hhmm ?? "";
      const porHorario = inicio && final ? horasEntre(inicio, final) : null;
      const escritas = leerNumero((f.horas ?? "").replace(/[^\d.,]/g, ""));
      const valor = leerNumero((f.valor ?? "").replace(/[^\d.,]/g, ""));
      const porValor = valor && tarifas.Coordinador ? valor / tarifas.Coordinador : null;
      const cerca = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) < 0.05;
      const horas =
        escritas != null && escritas > 0 && escritas <= 16 && (cerca(escritas, porHorario) || cerca(escritas, porValor)) ? escritas : porHorario ?? escritas ?? (porValor != null ? Math.round(porValor * 2) / 2 : null);
      if (horas != null && inicio && !final) final = fromMin(toMin(inicio) + horas * 60);
      const dudosa = porHorario != null && escritas != null && !cerca(porHorario, escritas) ? "Las horas escritas no dan con la llegada y la salida." : "";
      return {
        nombre,
        cedula,
        dependencia: cat?.nombre ?? limpiar(e.dependencia),
        fecha: fechaLeida(f.fecha) ?? fechaLeida(e.fecha) ?? "",
        evento: limpiar(f.evento),
        labor: "Coordinador",
        inicio,
        final,
        horas,
        valorHora: tarifas.Coordinador,
        total: horas != null ? Math.round(horas * tarifas.Coordinador) : null,
        centroCostos: cat?.centroCostos ?? centroLeido,
        cuenta: cat?.cuenta || (e.cuenta ?? "").replace(/\D/g, ""),
        proyecto: cat?.proyecto || (e.proyecto ?? "").replace(/\D/g, ""),
        origen: { archivo, fila: i + 1 },
        ...(dudosa || !cedula ? { lecturaDudosa: [!cedula ? "Falta la cédula del coordinador en la SLYA." : "", dudosa].filter(Boolean).join(" ") } : {}),
      } satisfies Fila;
    });
}

/** Lectura (de Gemini o de Goodnotes) → filas del consolidado. */
export function filasDeLectura(l: LecturaHoja, archivo: string, tarifas: Tarifas, opts: { coordinador?: string; dependencias?: Dependencia[] } = {}): Fila[] {
  if (l.tipo === "slya") return filasDeSlya(l, archivo, tarifas, opts);
  return filasDeHojaOpc([hojaOpcDeLectura(l)], archivo, tarifas, opts);
}

/** ¿El texto de la página es de una SLYA (formato del coordinador)? */
export const esSlya = (texto: string) => /PERSONAL\s+COORDINADOR/i.test(texto) || /NOMBRE\s+COORDINADOR/i.test(texto);

