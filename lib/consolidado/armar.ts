/**
 * Armado del consolidado: filas a partir de un REGISTRO leído (una por persona), eventos importados
 * y asignación de la dependencia por evento. Funciones puras.
 */
import { prepararPersonal, toMin, fromMin, salidaSugerida, horasBase } from "../registro/calculo";
import type { Registro, StaffRowRaw } from "../registro/types";
import { clave, formatoCentro, laborDeCargo, leerLabor, limpiar } from "./normalizar";
import { buscarDependencia } from "./validar";
import type { ConfigConsolidado, Dependencia, Fila, Labor, Tarifas } from "./tipos";

/** Un REGISTRO → filas del consolidado (cédula incluida: solo en memoria). */
export function filasDeRegistro(reg: Registro<StaffRowRaw>, archivo: string, tarifas: Tarifas): Fila[] {
  const { rows } = prepararPersonal(reg.staff, reg.horaCitacion);
  const base = horasBase(reg.staff);
  const salidaComun = salidaSugerida(reg.staff, reg.horaCitacion, base);
  // Si el REGISTRO no trae el cargo de nadie, se deduce por la regla de horas: base = A (logístico),
  // base + 1 = AC y base + 2 = C (coordinación). Se marca para revisar.
  const sinCargos = reg.staff.every((r) => !r.cargo);
  return rows
    .filter((r) => limpiar(r.nombre))
    .map((r, i) => {
      const deducido = sinCargos && r.horas != null && r.horas >= base + 1;
      const labor = deducido ? "Coordinador" : laborDeCargo(r.cargo);
      const horas = r.horas ?? null;
      const final = r.salida ?? salidaComun ?? "";
      const inicio = r.llegada ?? (final && horas ? fromMin(toMin(final) - horas * 60) : "");
      const valorHora = tarifas[labor];
      return {
        nombre: limpiar(r.nombre),
        cedula: (r.cedula ?? "").replace(/\D/g, ""),
        dependencia: "",
        fecha: reg.fecha ?? "",
        evento: limpiar(reg.evento),
        labor,
        inicio,
        final,
        horas,
        valorHora,
        total: horas != null ? Math.round(horas * valorHora) : null,
        centroCostos: "",
        cuenta: "",
        proyecto: "",
        origen: { archivo, fila: i + 1 },
        ...(deducido ? { lecturaDudosa: `El REGISTRO no trae el cargo: por sus ${r.horas} h (base ${base} h) se tomó como coordinación. Cámbialo si no es así.` } : {}),
      } satisfies Fila;
    });
}

export interface EventoImportado {
  /** evento normalizado + fecha */
  id: string;
  evento: string;
  fecha: string;
  archivos: string[];
  personas: number;
  dependencia: string;
  centroCostos: string;
  cuenta: string;
  proyecto: string;
}

export const idEvento = (f: Pick<Fila, "evento" | "fecha">) => `${clave(f.evento)}|${f.fecha}`;

const mayoria = (vals: string[]) => {
  const m = new Map<string, number>();
  for (const v of vals) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
};

/** Eventos de las filas (con la dependencia más usada en cada uno). */
export function eventosDe(filas: Fila[]): EventoImportado[] {
  const grupos = new Map<string, Fila[]>();
  for (const f of filas) {
    const k = idEvento(f);
    const l = grupos.get(k) ?? [];
    l.push(f);
    grupos.set(k, l);
  }
  return [...grupos.entries()]
    .map(([id, l]) => ({
      id,
      evento: mayoria(l.map((f) => limpiar(f.evento))),
      fecha: l[0].fecha,
      archivos: [...new Set(l.map((f) => f.origen.archivo))],
      personas: new Set(l.map((f) => f.cedula || clave(f.nombre))).size,
      dependencia: mayoria(l.map((f) => limpiar(f.dependencia))),
      centroCostos: mayoria(l.map((f) => formatoCentro(f.centroCostos))),
      cuenta: mayoria(l.map((f) => f.cuenta)),
      proyecto: mayoria(l.map((f) => f.proyecto)),
    }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.evento.localeCompare(b.evento, "es"));
}

/** Pone dependencia, centro de costos, cuenta y proyecto a todas las filas de un evento. */
export function asignarEvento(filas: Fila[], id: string, datos: Pick<EventoImportado, "dependencia" | "centroCostos" | "cuenta" | "proyecto">): Fila[] {
  return filas.map((f) =>
    idEvento(f) === id
      ? { ...f, dependencia: datos.dependencia, centroCostos: formatoCentro(datos.centroCostos), cuenta: datos.cuenta.replace(/\D/g, ""), proyecto: datos.proyecto.replace(/\D/g, "") }
      : f,
  );
}

/**
 * Completa lo que falta por evento con lo guardado: dependencia del mapa evento→dependencia y
 * centro de costos, cuenta y proyecto del catálogo. No pisa lo que ya venía escrito.
 */
export function completarConCatalogo(filas: Fila[], cfg: ConfigConsolidado): Fila[] {
  return filas.map((f) => {
    let dep: Dependencia | null = f.dependencia ? buscarDependencia(f.dependencia, cfg.dependencias) : null;
    let dependencia = f.dependencia;
    if (!dependencia) {
      const guardada = cfg.eventoDependencia[clave(f.evento)];
      if (guardada) {
        dependencia = guardada;
        dep = buscarDependencia(guardada, cfg.dependencias);
      }
    }
    if (!dep && !dependencia) return f;
    return {
      ...f,
      dependencia: dependencia,
      centroCostos: f.centroCostos || dep?.centroCostos || "",
      cuenta: f.cuenta || dep?.cuenta || "",
      proyecto: f.proyecto || dep?.proyecto || "",
    };
  });
}

/** Eventos que no se pueden exportar todavía (sin dependencia o sin centro de costos). */
export const eventosIncompletos = (ev: EventoImportado[]) => ev.filter((e) => !e.dependencia || !e.centroCostos);

/** Cambia la labor de una fila y recalcula valor hora y total con la tarifa. */
export function cambiarLabor(f: Fila, labor: Labor, tarifas: Tarifas): Fila {
  const valorHora = tarifas[labor];
  return { ...f, labor, valorHora, total: f.horas != null ? Math.round(f.horas * valorHora) : f.total, corregida: true };
}

/** Labor normalizada o la original. */
export const laborDe = (f: Fila) => leerLabor(f.labor) ?? f.labor;

export interface ResumenDependencia {
  dependencia: string;
  centroCostos: string;
  cuenta: string;
  proyecto: string;
  personas: number;
  filas: number;
  horas: number;
  total: number;
}

/** Resumen por dependencia y total general. */
export function resumen(filas: Fila[]): { porDependencia: ResumenDependencia[]; horas: number; total: number; personas: number } {
  const porDependencia = agruparDependencias(filas)
    .map(([dependencia, l]) => ({
      dependencia,
      centroCostos: mayoria(l.map((f) => formatoCentro(f.centroCostos))),
      cuenta: mayoria(l.map((f) => f.cuenta)),
      proyecto: mayoria(l.map((f) => f.proyecto)),
      personas: new Set(l.map((f) => f.cedula || clave(f.nombre))).size,
      filas: l.length,
      horas: redondear(l.reduce((s, f) => s + (f.horas ?? 0), 0)),
      total: l.reduce((s, f) => s + (f.total ?? 0), 0),
    }))
    .sort((a, b) => a.dependencia.localeCompare(b.dependencia, "es"));
  return {
    porDependencia,
    horas: redondear(porDependencia.reduce((s, d) => s + d.horas, 0)),
    total: porDependencia.reduce((s, d) => s + d.total, 0),
    personas: new Set(filas.map((f) => f.cedula || clave(f.nombre))).size,
  };
}
const redondear = (n: number) => Math.round(n * 100) / 100;

/** Filas por dependencia, sin distinguir tildes, mayúsculas ni espacios; el nombre es la forma más escrita. */
export function agruparDependencias(filas: Fila[]): Array<[string, Fila[]]> {
  const g = new Map<string, Fila[]>();
  for (const f of filas) {
    const k = clave(f.dependencia);
    g.set(k, [...(g.get(k) ?? []), f]);
  }
  return [...g.values()]
    .map((l) => [mayoria(l.map((f) => limpiar(f.dependencia))) || "Sin dependencia", l] as [string, Fila[]])
    .sort((a, b) => a[0].localeCompare(b[0], "es"));
}
