/**
 * Planilla OPC (PDF de Goodnotes, firmada y llenada) → filas del consolidado. Se lee en el equipo:
 * encabezado (evento, dependencia, proyecto, fecha, centro de costos, horario) y, por fila, nombre,
 * cédula, llegada, salida, horas y valor según lo que reconoció Goodnotes. Lo que no se lea bien
 * se completa con el horario del encabezado y las tarifas; la revisión señala lo dudoso.
 */
import { similitud } from "../general/emparejar";
import { fechaLeida } from "../opc/formato";
import { fromMin, toMin } from "../registro/calculo";
import { formatoCentro, horasEntre, leerHora, leerNumero, limpiar } from "./normalizar";
import type { Dependencia, Fila, Labor, Tarifas } from "./tipos";
import { cedulaDudosa, nombreLeido } from "./directorio";
import { buscarDependencia } from "./validar";

type Texto = Partial<Record<string, string>>;

export interface HojaOpcLeida {
  filas: Array<{ conNombre: boolean }>;
  nombres: string[];
  celdas: Texto[];
  textosEncabezado: Texto;
  /** total escrito a mano en la casilla Total */
  totalEscrito?: string;
}

/**
 * Hora escrita a mano como la reconoce Goodnotes: "8 :00 AM", "12 : 00 PM", "0OPM" (la O es un cero),
 * "/2:00PM" (la raya es un 1). `dudosa` = hubo que adivinar una cifra.
 */
export function horaLeida(v?: string): { hhmm: string; dudosa: boolean; opciones: string[] } | null {
  if (!v) return null;
  let t = v.replace(/\s+/g, "").replace(/([ap])\.?m\.?/i, "$1m").replace(/(am|pm).*$/i, "$1");
  t = t.replace(/(\d)[oO]|[oO](\d)/g, (m) => m.replace(/[oO]/, "0")).replace(/[oO](?=[ap]m)/i, "0");
  const dudosa = /^[/|lI]/.test(t);
  // La raya puede ser un 1 ("/2" = 12) o sobrar ("/1" = 1), o la cifra de al lado estar mal ("/1" = 12).
  const textos = dudosa
    ? [t.replace(/^[/|lI]/, "1"), t.replace(/^[/|lI]/, ""), t.replace(/^[/|lI]\d/, "12"), t.replace(/^[/|lI]\d/, "10")]
    : [t];
  const opciones = [...new Set(textos.map((x) => leerHora(x)?.hhmm).filter((x): x is string => !!x))];
  return opciones.length ? { hhmm: opciones[0], dudosa, opciones } : null;
}
const hora = (v?: string) => horaLeida(v)?.hhmm ?? null;

/** Valor pagado leído → horas y si es tarifa de coordinador (44.000 = 4 h a 11.000). */
function horasPorValor(v: number | null, t: Tarifas): { horas: number; coordinador: boolean } | null {
  if (v == null || v < 5000) return null;
  const entero = (x: number) => Math.abs(x * 2 - Math.round(x * 2)) < 0.02 && x > 0 && x <= 16;
  const c = v / t.Coordinador;
  const l = v / t.Logístico;
  if (t.Coordinador !== t.Logístico && entero(c) && !entero(l)) return { horas: Math.round(c * 2) / 2, coordinador: true };
  if (entero(l)) return { horas: Math.round(l * 2) / 2, coordinador: false };
  return null;
}

/**
 * Cédula reconocida: solo dígitos. Si vino pegada al celular (Goodnotes junta las dos columnas), se corta
 * donde empieza el celular (un 3 después de 6–11 cifras, con al menos 7 cifras detrás).
 */
export function cedulaLeida(v?: string): string {
  // Letras que el reconocimiento confunde con cifras: D, O, o → 0 · l, I, | → 1 (solo entre cifras)
  const t = (v ?? "").replace(/(?<=\d|^)\s*[DOo]\s*(?=\d)/g, "0").replace(/(?<=\d|^)\s*[lI|]\s*(?=\d)/g, "1");
  const d = t.replace(/\D/g, "");
  if (d.length <= 11) return d;
  for (let i = Math.min(11, d.length - 7); i >= 6; i--) if (d[i] === "3") return d.slice(0, i);
  return d.slice(0, 10);
}

/** "Montaje_Feria_de_Prueba_SIN_HORAS_NI_VALOR - completa (2).pdf" → "Montaje Feria de Prueba". */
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
  // filas que quedaron de coordinador solo por el valor leído (un 80.000 mal leído como 88.000 las vuelve coordinador)
  const coordPorValor = new Set<number>();
  const alternativas = new Map<number, number>();
  paginas.forEach((pg, p) =>
    pg.filas.forEach((f, i) => {
      const nombre = nombreLeido(pg.nombres[i] ?? "");
      if (!f.conNombre || !nombre) return;
      const c = pg.celdas[i] ?? {};
      // Cada persona tiene su horario: el de su fila manda; el del encabezado es lo que se usa si no se lee.
      const ll = horaLeida(c.llegada);
      const sa = horaLeida(c.salida);
      const inicio = ll?.hhmm ?? citacion ?? "";
      const valor = horasPorValor(leerNumero((c.valor ?? "").replace(/[^\d.,]/g, "")), tarifas);
      // Salida dudosa: de sus lecturas posibles, la que cuadra con el valor pagado o, si no, la primera con un turno razonable.
      const salidaElegida = (() => {
        if (!sa || !inicio) return sa?.hhmm;
        const ops = sa.opciones.filter((o) => horasEntre(inicio, o) <= 12);
        return ops.find((o) => valor && Math.abs(horasEntre(inicio, o) - valor.horas) < 0.01) ?? ops[0] ?? sa.hhmm;
      })();
      let final = salidaElegida ?? fin ?? "";
      const conHorario = !!(ll ?? citacion) && !!sa;
      // Tres pistas de las horas: el horario, la columna HORAS y el VALOR PAGADO. Se cruzan.
      const porHorario = inicio && final && conHorario ? horasEntre(inicio, final) : null;
      const escritas = leerNumero((c.horas ?? "").replace(/[^\d.,]/g, ""));
      const porColumna = escritas != null && escritas > 0 && escritas <= 16 ? escritas : null;
      const igual = (a: number | null, b: number | null | undefined) => a != null && b != null && Math.abs(a - b) < 0.01;
      let horas: number | null;
      let dudosa = "";
      // otra lectura posible de las horas (se decide con el total escrito de la planilla)
      let otra: number | null = null;
      if (porColumna != null && (igual(porColumna, porHorario) || igual(porColumna, valor?.horas))) horas = porColumna;
      else if (porHorario != null && igual(porHorario, valor?.horas)) horas = porHorario;
      else if (porHorario != null && !sa?.dudosa && !ll?.dudosa) horas = porHorario;
      else if (porHorario != null) {
        // hora dudosa ("/1:00 PM"): primero la hora leída; el valor pagado queda como otra opción
        horas = porHorario;
        otra = valor && !igual(valor.horas, porHorario) ? valor.horas : null;
        dudosa = "No se leyó claro la hora de salida.";
      } else if (valor) {
        horas = valor.horas;
        dudosa = "No se leyó la hora de salida; se calculó con el valor pagado.";
      } else if (porColumna != null) horas = porColumna;
      else horas = inicio && final ? horasEntre(inicio, final) : null;
      if (!dudosa && (sa?.dudosa || ll?.dudosa)) dudosa = "No se leyó claro una hora de esta fila.";
      if (!dudosa && !sa && porHorario == null && horas != null) dudosa = "No se leyó la hora de salida; se calculó con las horas.";
      // Si las horas salieron de la columna o del valor, la salida es llegada + horas.
      if (horas != null && inicio && (!igual(horas, porHorario) || !sa)) final = fromMin(toMin(inicio) + horas * 60);
      // Coordinador: quien firma como coordinador, o le pagaron a tarifa de coordinador.
      const firmaComoCoordinador = !!coordinador && similitud(nombre, coordinador) >= 0.6;
      const labor: Labor = firmaComoCoordinador || valor?.coordinador ? "Coordinador" : "Logístico";
      if (!firmaComoCoordinador && valor?.coordinador) coordPorValor.add(out.length);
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
        ...(dudosa || cedulaDudosa(cedulaLeida(c.cedula))
          ? { lecturaDudosa: [cedulaDudosa(cedulaLeida(c.cedula)) ? "La cédula no se leyó bien." : "", dudosa].filter(Boolean).join(" ") }
          : {}),
      });
      if (otra != null) alternativas.set(out.length - 1, otra);
    }),
  );
  return ajustarLaborConTotal(cuadrarConTotal(out, alternativas, paginas), coordPorValor, paginas, tarifas);
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

/**
 * El total escrito a mano en la planilla decide las filas dudosas: se prueba cada combinación (hora leída o
 * valor pagado) y se queda la que más se acerca. Si aun así no cuadra, se avisa en la primera fila.
 */
function cuadrarConTotal(filas: Fila[], alternativas: Map<number, number>, paginas: HojaOpcLeida[]): Fila[] {
  const escritos = paginas.map((p) => (p.totalEscrito ?? "").replace(/\D/g, "")).filter((d) => d.length >= 4);
  if (!escritos.length || !filas.length) return filas;
  const total = escritos.reduce((s, d) => s + Number(d), 0);
  const fijo = filas.reduce((s, f, i) => (alternativas.has(i) ? s : s + (f.total ?? 0)), 0);
  const dudosas = [...alternativas.keys()].slice(0, 12);
  let mejor = { mascara: 0, dif: Infinity };
  for (let m = 0; m < 1 << dudosas.length; m++) {
    const suma =
      fijo +
      dudosas.reduce((s, i, k) => {
        const h = m & (1 << k) ? alternativas.get(i)! : (filas[i].horas ?? 0);
        return s + Math.round(h * (filas[i].valorHora ?? 0));
      }, 0);
    const dif = Math.abs(suma - total);
    if (dif < mejor.dif) mejor = { mascara: m, dif };
  }
  const out = filas.map((f, i) => {
    const k = dudosas.indexOf(i);
    if (k < 0 || !(mejor.mascara & (1 << k))) return f;
    const horas = alternativas.get(i)!;
    return {
      ...f,
      horas,
      final: f.inicio ? fromMin(toMin(f.inicio) + horas * 60) : f.final,
      total: Math.round(horas * (f.valorHora ?? 0)),
      lecturaDudosa: "No se leyó claro la hora de salida; se tomó del valor pagado porque así cuadra el total de la planilla.",
    };
  });
  const suma = out.reduce((s, f) => s + (f.total ?? 0), 0);
  if (suma !== total) {
    const nota = `La suma de esta planilla da ${pesos(suma)} y el total escrito es ${pesos(total)}: revisa horas y labor (coordinador o logístico) de cada fila.`;
    out[0] = { ...out[0], lecturaDudosa: [out[0].lecturaDudosa, nota].filter(Boolean).join(" ") };
  }
  return out;
}

/**
 * Si la suma no da con el total escrito, prueba pasar a logístico a quienes quedaron de coordinador solo
 * por el valor leído; si alguna combinación cuadra exacto, se usa y se quita el aviso de la suma.
 */
function ajustarLaborConTotal(filas: Fila[], coordPorValor: Set<number>, paginas: HojaOpcLeida[], tarifas: Tarifas): Fila[] {
  const escritos = paginas.map((p) => (p.totalEscrito ?? "").replace(/\D/g, "")).filter((d) => d.length >= 4);
  if (!escritos.length || !coordPorValor.size || tarifas.Coordinador === tarifas.Logístico) return filas;
  const total = escritos.reduce((s, d) => s + Number(d), 0);
  const suma = (fs: Fila[]) => fs.reduce((s, f) => s + (f.total ?? 0), 0);
  if (suma(filas) === total) return filas;
  const candidatas = [...coordPorValor].slice(0, 12);
  for (let m = 1; m < 1 << candidatas.length; m++) {
    const prueba = filas.map((f, i) => {
      const k = candidatas.indexOf(i);
      if (k < 0 || !(m & (1 << k)) || f.horas == null) return f;
      return { ...f, labor: "Logístico", valorHora: tarifas.Logístico, total: Math.round(f.horas * tarifas.Logístico) };
    });
    if (suma(prueba) === total) {
      // cuadra: se quita el aviso de "la suma no da" de la primera fila
      const nota = (prueba[0].lecturaDudosa ?? "").replace(/La suma de esta planilla da[^.]*\.[^.]*\./, "").trim();
      prueba[0] = { ...prueba[0], lecturaDudosa: nota || undefined };
      return prueba;
    }
  }
  return filas;
}
