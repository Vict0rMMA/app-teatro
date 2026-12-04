"use client";

import { TablaDesplazable } from "./tabla-desplazable";
import { useEffect, useState } from "react";
import { formatCOP, hora12, duracionCampo, formatDuracion, parseDuracion, diffHoras } from "@/lib/format";
import { horasPorCargo, type Extras, type FilaCalculada } from "@/lib/registro/calculo";
import { IconPencil, IconPlus, IconTrash } from "./icons";
import { Button, Input, Select, cx } from "./ui";

export interface PersonaDraft {
  key: string;
  nombre: string;
  cargo: "C" | "AC" | "S" | "A" | "";
  horas: string;
  pp: string;
  desempeno: string;
  observacion: string;
  ubi: string;
  cc: string;
  /** salida propia (HH:mm); vacío = la salida común */
  salida: string;
  /** Cédula y teléfono de la fila, incluidos al generar y guardar la planilla. */
  cedula: string;
  telefono: string;
  /** viene del archivo: nombre, cargo y UBI no se editan */
  delArchivo: boolean;
  /** sin horas propias: sigue la regla (A = base, AC/S = base + 1, C = base + 2) */
  auto: boolean;
}

export const nuevaPersona = (): PersonaDraft => ({
  key: Math.random().toString(36).slice(2),
  nombre: "",
  cargo: "A",
  horas: "",
  pp: "5",
  desempeno: "5",
  observacion: "",
  ubi: "",
  cc: "",
  salida: "",
  cedula: "",
  telefono: "",
  delArchivo: false,
  auto: true,
});

/** Horas efectivas: las escritas a mano o, en modo automático, las de la regla por cargo. */
export function horasDe(p: PersonaDraft, base: number, extras: Extras): number | null {
  if (p.auto) return horasPorCargo(p.cargo, base, extras);
  return parseDuracion(p.horas);
}

/*
 * Tabla de una fila por persona que cabe sin moverse de lado (desde tableta). La observación se abre con
 * su botón (si ya tiene texto, se ve sola). En celular cada persona es una tarjeta con etiquetas.
 */
const fila =
  "grid items-center gap-x-1 px-1 grid-cols-[22px_repeat(6,minmax(0,1fr))_32px] gap-y-1 py-2 lg:gap-x-0.5 lg:gap-y-0 lg:py-1 lg:grid-cols-[24px_minmax(130px,1fr)_44px_28px_40px_100px_100px_62px_28px_28px_22px_22px]";
const celda = "block min-w-0";
const etiqueta =
  "before:block before:px-2 before:text-[10px] before:font-bold before:uppercase before:tracking-[0.05em] before:text-faint before:content-[attr(data-label)] lg:before:content-none";

const cell = "h-11 rounded-ctl border-transparent bg-transparent px-2 text-[15px] hover:border-border focus:border-fg/30 focus:bg-surface sm:h-9 sm:text-[14px]";

/**
 * Tabla editable del registro. Horas, P.P, DESEMP y observación se editan; llegada,
 * salida y valor se recalculan en vivo. Nombre y cargo de las filas del archivo no se tocan.
 */
export function RegistroTable({
  rows,
  filas,
  totals,
  onChange,
  highlight,
  base,
  extras,
  ubicaciones,
  salida,
}: {
  rows: PersonaDraft[];
  filas: FilaCalculada[];
  totals: { horas: number; valor: number };
  onChange: (rows: PersonaDraft[]) => void;
  highlight?: string | null;
  base: number;
  extras: Extras;
  ubicaciones: Record<string, string>;
  /** salida común: la llegada que escribas se resta de aquí para sacar las horas */
  salida: string | null;
}) {
  // Escribir horas a mano saca la fila del modo automático; la regla ya no se le vuelve a aplicar.
  // Fila cuyas horas se están escribiendo: no se marca en amarillo a medio escribir ("5:").
  const [escribiendo, setEscribiendo] = useState<string | null>(null);
  // Filas con la observación abierta (en tableta y computador va escondida tras su botón).
  const [obsAbierta, setObsAbierta] = useState<Set<string>>(() => new Set());
  const update = (key: string, patch: Partial<PersonaDraft>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch, auto: "horas" in patch ? false : r.auto } : r)));

  return (
    <div>
      <p className="mb-2 text-[13px] text-muted sm:hidden">Toca una hora para reemplazar el cálculo automático.</p>
      <TablaDesplazable className="-mx-2 sm:mx-0">
        <table className="block w-full border-collapse text-[15px] sm:text-[14px]">
          <thead className="hidden lg:block">
            <tr className={cx(fila, "border-b border-border text-left text-[10.5px] uppercase tracking-[0.03em] text-muted")}>
              <th className={cx(celda, "py-2 font-medium")}>N°</th>
              <th className={cx(celda, "px-2 py-2 font-medium")}>Nombre</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>Cargo</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>UBI</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>Horas</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>Llegada</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>Salida</th>
              <th className={cx(celda, "py-2 pr-1 text-right font-medium")}>Valor</th>
              <th className={cx(celda, "py-2 text-center font-medium")}>P.P</th>
              <th className={cx(celda, "py-2 text-center font-medium")} title="Desempeño">Des.</th>
              <th className={cx(celda, "py-2 text-center font-medium")} title="Observación">Obs.</th>
              <th className={celda} />
            </tr>
          </thead>
          <tbody className="block">
            {rows.map((r, i) => {
              const f = filas[i];
              const h = horasDe(r, base, extras);
              const sinHoras = h == null || h <= 0;
              const ubiNombre = ubicaciones[r.ubi.trim().toUpperCase()];
              const conObs = !!r.observacion.trim() || obsAbierta.has(r.key);
              return (
                <tr key={r.key} className={cx(fila, "border-b border-border/60 transition-colors duration-100 hover:bg-subtle/40", highlight === r.key && "bg-brand-soft/40 hover:bg-brand-soft/50")}>
                  <td className={cx(celda, "tabular col-start-1 row-start-1 pl-1 text-[13px] text-faint")}>{i + 1}</td>
                  {/* Nombre, y debajo cédula · celular en letra pequeña */}
                  <td className={cx(celda, "col-span-6 col-start-2 row-start-1 lg:col-span-1")}>
                    {r.delArchivo ? (
                      <div className="px-2 py-0.5" title={r.nombre}>
                        <span className="block font-medium leading-tight">{r.nombre}</span>
                        <span className="block truncate text-[11px] leading-tight text-muted tabular">
                          <span className={r.cedula ? undefined : "text-faint"}>{r.cedula || "Sin cédula"}</span>
                          <span className="text-faint"> · </span>
                          <span className={r.telefono ? undefined : "text-faint"}>{r.telefono || "Sin celular"}</span>
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-0.5 py-0.5">
                        <Input className={cx(cell, "h-9 sm:h-8")} value={r.nombre} placeholder="Nombre completo" onChange={(e) => update(r.key, { nombre: e.target.value })} aria-label={`Nombre fila ${i + 1}`} data-pending-field="persona-nombre" />
                        <span className="flex flex-wrap gap-1 lg:hidden [&>*]:min-w-[100px] [&>*]:flex-1">
                          <Input
                            className={cx(cell, "tabular h-8 !px-1.5 text-[13px] sm:h-7")}
                            inputMode="numeric"
                            value={r.cedula}
                            maxLength={15}
                            placeholder="Cédula"
                            onChange={(e) => update(r.key, { cedula: e.target.value.replace(/\D/g, "") })}
                            aria-label={`Cédula de ${r.nombre || `la fila ${i + 1}`}`}
                          />
                          <Input
                            className={cx(cell, "tabular h-8 !px-1.5 text-[13px] sm:h-7")}
                            inputMode="tel"
                            value={r.telefono}
                            maxLength={16}
                            placeholder="Celular"
                            onChange={(e) => update(r.key, { telefono: e.target.value.replace(/[^\d+]/g, "") })}
                            aria-label={`Celular de ${r.nombre || `la fila ${i + 1}`}`}
                          />
                        </span>
                      </div>
                    )}
                  </td>
                  {!r.delArchivo && (
                    <td className={cx(celda, "hidden lg:col-span-3 lg:col-start-2 lg:row-start-2 lg:grid lg:grid-cols-2 lg:gap-1 lg:pb-1")}>
                      <Input
                        className={cx(cell, "tabular h-8 !px-1.5 text-[13px] sm:h-7")}
                        inputMode="numeric"
                        value={r.cedula}
                        maxLength={15}
                        placeholder="Cédula"
                        onChange={(e) => update(r.key, { cedula: e.target.value.replace(/\D/g, "") })}
                        aria-label={`Cédula de ${r.nombre || `la fila ${i + 1}`} (tableta)`}
                      />
                      <Input
                        className={cx(cell, "tabular h-8 !px-1.5 text-[13px] sm:h-7")}
                        inputMode="tel"
                        value={r.telefono}
                        maxLength={16}
                        placeholder="Celular"
                        onChange={(e) => update(r.key, { telefono: e.target.value.replace(/[^\d+]/g, "") })}
                        aria-label={`Celular de ${r.nombre || `la fila ${i + 1}`} (tableta)`}
                      />
                    </td>
                  )}
                  <td data-label="Cargo" className={cx(celda, etiqueta, "col-start-2 lg:col-start-auto")}>
                    {r.delArchivo ? (
                      <span className="block px-2 py-1 text-muted lg:px-0 lg:text-center">{r.cargo || "—"}</span>
                    ) : (
                      <Select className={cx(cell, "!pl-1.5 !pr-4 lg:text-center")} value={r.cargo} onChange={(e) => update(r.key, { cargo: e.target.value as PersonaDraft["cargo"] })} aria-label="Cargo">
                        <option value="C">C</option>
                        <option value="AC">AC</option>
                        <option value="S">S</option>
                        <option value="A">A</option>
                      </Select>
                    )}
                  </td>
                  <td data-label="UBI" className={cx(celda, etiqueta)}>
                    {r.delArchivo ? (
                      <span className={cx("block px-2 py-1 lg:px-0 lg:text-center", ubiNombre ? "cursor-help underline decoration-dotted underline-offset-2" : "text-muted")} title={ubiNombre ?? undefined}>
                        {r.ubi || "—"}
                      </span>
                    ) : (
                      <Input className={cx(cell, "!px-1 lg:text-center")} value={r.ubi} maxLength={10} title={ubiNombre} onChange={(e) => update(r.key, { ubi: e.target.value.toUpperCase() })} aria-label="UBI" />
                    )}
                  </td>
                  <td data-label="Horas" className={cx(celda, etiqueta, "col-span-2 lg:col-span-1")}>
                    <Input
                      inputMode="decimal"
                      className={cx(
                        cell,
                        "h-11 tabular sm:h-9 lg:!px-1 lg:text-center",
                        sinHoras && escribiendo !== r.key && "border-warn/60 bg-warn/5",
                        r.auto ? "text-fg" : "font-bold",
                      )}
                      value={r.auto ? duracionCampo(h) : r.horas}
                      onFocus={(e) => {
                        setEscribiendo(r.key);
                        e.currentTarget.select();
                      }}
                      onBlur={() => setEscribiendo(null)}
                      placeholder="5:30"
                      onChange={(e) => update(r.key, { horas: e.target.value.replace(/[^\d.,:hm ]/gi, "") })}
                      aria-label={`Horas de ${r.nombre || `la fila ${i + 1}`}`}
                      title={r.auto ? "Automático según cargo y horas base. Escribe para fijarlas a mano (ej. 5:30)." : "Escritas a mano. Escribe 5 o 5:30."}
                    />
                  </td>
                  <td data-label="Llegada" className={cx(celda, etiqueta, "col-span-3 col-start-2 row-start-3 lg:col-span-1 lg:col-start-auto lg:row-start-auto")}>
                    <HoraInput
                      value={f?.llegada ?? ""}
                      disabled={!(r.salida || salida)}
                      title={r.salida || salida ? `Escribe la llegada: las horas se calculan hasta la salida (${hora12(r.salida || salida, true)}).` : "Primero define la salida"}
                      label={`Llegada de ${r.nombre || `la fila ${i + 1}`}`}
                      onCommit={(llegada) => {
                        if (!llegada) return;
                        // Llegada escrita → horas = salida − llegada (ej. 1:30 a 5:30 = 4 h).
                        const h = diffHoras(llegada, r.salida || salida);
                        if (h != null && h > 0) update(r.key, { horas: duracionCampo(h) });
                      }}
                    />
                  </td>
                  <td data-label="Salida" className={cx(celda, etiqueta, "col-span-3 row-start-3 lg:col-span-1 lg:row-start-auto")}>
                    <HoraInput
                      value={f?.salida ?? ""}
                      destacada={!!r.salida && r.salida !== salida}
                      title={
                        r.salida && r.salida !== salida
                          ? `Salida propia. La común es ${hora12(salida, true)}; borra la hora para volver a ella.`
                          : "Escribe otra salida si esta persona se fue a otra hora: la llegada se mantiene y las horas se recalculan."
                      }
                      label={`Salida de ${r.nombre || `la fila ${i + 1}`}`}
                      onCommit={(nueva) => {
                        // Borrar = volver a la salida común.
                        if (!nueva) return onChange(rows.map((x) => (x.key === r.key ? { ...x, salida: "" } : x)));
                        const propia = nueva === salida ? "" : nueva;
                        // Salida escrita → la llegada se queda y las horas = salida nueva − llegada.
                        const h = f?.llegada ? diffHoras(f.llegada, nueva) : null;
                        if (h != null && h > 0) update(r.key, { salida: propia, horas: duracionCampo(h) });
                        else onChange(rows.map((x) => (x.key === r.key ? { ...x, salida: propia } : x)));
                      }}
                    />
                  </td>
                  <td data-label="Valor" className={cx(celda, etiqueta, "col-span-2 col-start-6 row-start-2 tabular whitespace-nowrap lg:col-span-1 lg:col-start-auto lg:row-start-auto lg:pr-1 lg:text-right")}>
                    <span className="block px-2 py-1 lg:px-0">{formatCOP(f?.valor)}</span>
                  </td>
                  <td data-label="P.P" className={cx(celda, etiqueta, "col-span-2 col-start-2 row-start-4 lg:col-span-1 lg:col-start-auto lg:row-start-auto")}>
                    <Input className={cx(cell, "!px-1 text-center tabular")} value={r.pp} maxLength={4} onChange={(e) => update(r.key, { pp: e.target.value })} aria-label="P.P" />
                  </td>
                  <td data-label="Desemp." className={cx(celda, etiqueta, "col-span-2 row-start-4 lg:col-span-1 lg:row-start-auto")}>
                    <Input className={cx(cell, "!px-1 text-center tabular")} value={r.desempeno} maxLength={4} onChange={(e) => update(r.key, { desempeno: e.target.value })} aria-label="Desempeño" />
                  </td>
                  {/* Botón de observación (tableta y computador) */}
                  <td className={cx(celda, "hidden justify-self-center lg:block")}>
                    <button
                      type="button"
                      onClick={() =>
                        setObsAbierta((s) => {
                          const n = new Set(s);
                          if (n.has(r.key)) n.delete(r.key);
                          else n.add(r.key);
                          return n;
                        })
                      }
                      className={cx(
                        "grid h-7 w-7 place-items-center rounded-ctl hover:bg-subtle",
                        r.observacion.trim() ? "text-brand" : "text-faint hover:text-fg",
                      )}
                      aria-label={conObs ? `Ocultar observación de ${r.nombre || `la fila ${i + 1}`}` : `Agregar observación a ${r.nombre || `la fila ${i + 1}`}`}
                      aria-expanded={conObs}
                      title={r.observacion.trim() || "Agregar observación"}
                    >
                      <IconPencil width={14} height={14} />
                    </button>
                  </td>
                  <td className={cx(celda, "col-start-8 row-start-1 justify-self-end lg:col-start-auto lg:row-start-auto lg:justify-self-center")}>
                    <button
                      type="button"
                      onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                      className="grid h-7 w-7 place-items-center rounded-ctl text-faint hover:bg-subtle hover:text-danger"
                      aria-label={`Quitar a ${r.nombre || `la fila ${i + 1}`}`}
                    >
                      <IconTrash width={14} height={14} />
                    </button>
                  </td>
                  {/* Observación: siempre en celular; en tableta y computador, solo si tiene texto o se abrió */}
                  <td data-label="Observación" className={cx(celda, etiqueta, "col-span-6 col-start-2 lg:col-span-10 lg:col-start-2 lg:pb-1", !conObs && "lg:hidden")}>
                    <Input className={cx(cell, "h-9 sm:h-8")} placeholder="Observación" value={r.observacion} maxLength={200} onChange={(e) => update(r.key, { observacion: e.target.value })} aria-label="Observación" />
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="block">
              <tr className="flex flex-wrap items-baseline gap-x-4 px-2 text-[13px]">
                <td className="block py-3 text-muted">
                  Total · {rows.length} {rows.length === 1 ? "persona" : "personas"}
                </td>
                <td className="tabular block whitespace-nowrap py-3 font-bold tracking-tight text-[17px]">{formatDuracion(totals.horas)}</td>
                <td className="tabular ml-auto block whitespace-nowrap py-3 pr-1 text-right font-bold tracking-tight text-[17px]">{formatCOP(totals.valor)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </TablaDesplazable>
      <Button type="button" size="sm" variant="ghost" icon={<IconPlus />} className="mt-2" onClick={() => onChange([...rows, nuevaPersona()])}>
        Agregar persona
      </Button>
    </div>
  );
}

/**
 * Hora editable (llegada o salida). Mientras tiene el foco, el campo conserva lo que escribes
 * (no salta entre teclas aunque la tabla se recalcule).
 */
function HoraInput({
  value,
  label,
  title,
  disabled,
  destacada,
  onCommit,
}: {
  value: string;
  label: string;
  title: string;
  disabled?: boolean;
  destacada?: boolean;
  onCommit: (hora: string) => void;
}) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);

  function commit() {
    setEditing(false);
    if (text !== value) onCommit(text);
  }

  return (
    <Input
      type="time"
      className={cx(cell, "tabular px-1 text-[13px] [&::-webkit-calendar-picker-indicator]:hidden lg:text-center", destacada && "border-brand/40 font-bold text-fg")}
      value={text}
      disabled={disabled}
      title={title}
      onFocus={() => setEditing(true)}
      onChange={(e) => {
        // El texto se queda como lo escribes; las horas se actualizan apenas la hora está completa.
        setText(e.target.value);
        if (/^\d{2}:\d{2}$/.test(e.target.value)) onCommit(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
      aria-label={label}
    />
  );
}
