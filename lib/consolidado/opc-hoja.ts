/**
 * Planilla OPC (PDF de Goodnotes, firmada y llenada) → filas del consolidado. Se lee en el equipo:
 * encabezado (evento, dependencia, proyecto, fecha, centro de costos, horario) y, por fila, nombre,
 * cédula, llegada, salida, horas y valor según lo que reconoció Goodnotes. Lo que no se lea bien
 * se completa con el horario del encabezado y las tarifas; la revisión señala lo dudoso.
 */
import { similitud } from "../general/emparejar";
import { fechaLeida } from "../opc/formato";
import { formatoCentro, horasEntre, leerHora, leerNumero, limpiar } from "./normalizar";
import type { Dependencia, Fila, Labor, Tarifas } from "./tipos";
import { buscarDependencia } from "./validar";

type Texto = Partial<Record<string, string>>;

export interface HojaOpcLeida {
  filas: Array<{ conNombre: boolean }>;
  nombres: string[];
  celdas: Texto[];
  textosEncabezado: Texto;
}

const hora = (v?: string) => {
  if (!v) return null;
  // "8 :00 AM", "4:00PM", "8.00 a m": se juntan los pedazos que separa el reconocimiento
  const t = v.replace(/\s+/g, "").replace(/([ap])\.?m\.?/i, "$1m").replace(/(am|pm).*$/i, "$1");
  return leerHora(t)?.hhmm ?? null;
};

/**
 * Cédula reconocida: solo dígitos. Si vino pegada al celular (Goodnotes junta las dos columnas), se corta
 * donde empieza el celular (un 3 después de 6–11 cifras, con al menos 7 cifras detrás).
 */
export function cedulaLeida(v?: string): string {
  const d = (v ?? "").replace(/\D/g, "");
  if (d.length <= 11) return d;
  for (let i = Math.min(11, d.length - 7); i >= 6; i--) if (d[i] === "3") return d.slice(0, i);
  return d.slice(0, 10);
}

/** "Montaje_Vive_Tu_Futuro_Fest_SIN_HORAS_NI_VALOR - completa (2).pdf" → "Montaje Vive Tu Futuro Fest". */
export function eventoDeArchivo(nombre: string): string {
  return limpiar(
    nombre
      .replace(/\.[^.]+$/, "")
      .replace(/[_]+/g, " ")
      .replace(/\(\d+\)/g, " ")
      .replace(/\b(sin horas ni valor|completa|firmada|llena|opc|planilla)\b/gi, " ")
      .replace(/\s+-\s*$/, " ")
      .replace(/\s+-\s+/g, " "),
  );
}

/** Centro de costos leído: 14 cifras → ########-######. */
const centroLeido = (v?: string) => {
  const d = (v ?? "").replace(/\D/g, "");
  return d.length === 14 ? `${d.slice(0, 8)}-${d.slice(8)}` : formatoCentro(v ?? "");
};

export function filasDeHojaOpc(
  paginas: HojaOpcLeida[],
  archivo: string,
  tarifas: Tarifas,
  opts: { coordinador?: string; dependencias?: Dependencia[] } = {},
): Fila[] {
  const enc = paginas[0]?.textosEncabezado ?? {};
  // El nombre del evento: Goodnotes lo lee a medias ("Montage vire to futuro"); si el nombre del archivo se le
  // parece, se usa el del archivo, que suele estar bien escrito.
  const leido = limpiar(enc.evento);
  const delArchivo = eventoDeArchivo(archivo);
  const evento = delArchivo.split(" ").length >= 2 && (!leido || similitud(leido, delArchivo) >= 0.5) ? delArchivo : leido || delArchivo;
  const fecha = fechaLeida(enc.fecha) ?? "";
  const citacion = hora(enc.horaCitacion);
  const fin = hora(enc.horaFin);
  const coordinador = limpiar(enc.firmaCoordinador) || opts.coordinador || "";
  // Goodnotes lee mal los números: si la dependencia está en el catálogo, mandan los del catálogo; si no,
  // el centro de costos leído solo se usa si tiene el formato completo (si no, queda vacío para llenarlo).
  const cat = buscarDependencia(limpiar(enc.dependencia), opts.dependencias ?? []);
  const dependencia = cat?.nombre ?? limpiar(enc.dependencia);
  const leidoCentro = centroLeido(enc.centroCostos);
  const centroCostos = cat?.centroCostos ?? (/^\d{8}-\d{6}$/.test(leidoCentro) ? leidoCentro : "");
  const proyecto = cat?.proyecto || (enc.proyecto ?? "").replace(/\D/g, "");
  const cuenta = cat?.cuenta ?? "";

  const out: Fila[] = [];
  paginas.forEach((pg, p) =>
    pg.filas.forEach((f, i) => {
      const nombre = limpiar(pg.nombres[i]);
      if (!f.conNombre || !nombre) return;
      const c = pg.celdas[i] ?? {};
      const inicio = hora(c.llegada) ?? citacion ?? "";
      const final = hora(c.salida) ?? fin ?? "";
      const horasLeidas = leerNumero((c.horas ?? "").replace(/[^\d.,]/g, ""));
      const horasCalc = inicio && final ? horasEntre(inicio, final) : null;
      const horas = horasLeidas != null && horasLeidas > 0 && horasLeidas <= 16 ? horasLeidas : horasCalc;
      const valorLeido = leerNumero((c.valor ?? "").replace(/[^\d.,]/g, ""));
      // Coordinador: es quien firma como coordinador, o su valor por hora es el de coordinador.
      const porValor = horas && valorLeido ? valorLeido / horas >= (tarifas.Coordinador + tarifas.Logístico) / 2 && tarifas.Coordinador > tarifas.Logístico : false;
      const labor: Labor = (coordinador && similitud(nombre, coordinador) >= 0.6) || porValor ? "Coordinador" : "Logístico";
      const valorHora = tarifas[labor];
      out.push({
        nombre,
        cedula: cedulaLeida(c.cedula),
        dependencia,
        fecha,
        evento,
        labor,
        inicio,
        final,
        horas,
        valorHora,
        total: horas != null ? Math.round(horas * valorHora) : null,
        centroCostos,
        cuenta,
        proyecto,
        origen: { archivo, fila: p * 10 + i + 1 },
      });
    }),
  );
  return out;
}
