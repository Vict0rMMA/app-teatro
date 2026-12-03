"use client";

import { TablaDesplazable } from "./tabla-desplazable";
import { useEffect, useState } from "react";
import { formatCOP, hora12, duracionCampo, formatDuracion, parseDuracion, diffHoras } from "@/lib/format";
import { horasPorCargo, type Extras, type FilaCalculada } from "@/lib/registro/calculo";
import { IconPlus, IconTrash } from "./icons";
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
  const update = (key: string, patch: Partial<PersonaDraft>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...patch, auto: "horas" in patch ? false : r.auto } : r)));

  return (
    <div>
      <p className="mb-2 text-[13px] text-muted sm:hidden">Desliza la tabla hacia los lados. Toca una hora para reemplazar el cálculo automático.</p>
      <TablaDesplazable className="-mx-4 sm:mx-0">
        <table className="w-full min-w-[980px] border-collapse text-[15px] sm:text-[14px]">
          <thead>
            <tr className="border-b border-border text-left text-[12px] uppercase tracking-[0.06em] text-muted">
              <th className="w-8 py-2 pl-4 font-medium sm:pl-2">N°</th>
              <th className="w-[220px] min-w-[220px] py-2 font-medium">Nombre</th>
              <th className="w-16 py-2 font-medium">Cargo</th>
              <th className="w-14 py-2 font-medium">UBI</th>
              <th className="w-28 py-2 font-medium">Horas</th>
              <th className="w-28 py-2 font-medium">Llegada</th>
              <th className="w-28 py-2 font-medium">Salida</th>
              <th className="w-24 py-2 text-right font-medium">Valor</th>
              <th className="w-14 py-2 pl-3 font-medium">P.P</th>
              <th className="w-16 py-2 font-medium">Desemp.</th>
              <th className="w-44 py-2 font-medium">Observación</th>
              <th className="w-9" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const f = filas[i];
              const h = horasDe(r, base, extras);
              const sinHoras = h == null || h <= 0;
              const ubiNombre = ubicaciones[r.ubi.trim().toUpperCase()];
              return (
                <tr key={r.key} className={cx("border-b border-border/60 transition-colors duration-100 hover:bg-subtle/40", highlight === r.key && "bg-brand-soft/40 hover:bg-brand-soft/50")}>
                  <td className="tabular py-1 pl-4 text-faint sm:pl-2">{i + 1}</td>
                  <td className="py-1 pr-1">
                    <div className="space-y-1 py-0.5">
                      {r.delArchivo ? (
                        <span className="block whitespace-normal break-words px-2 leading-snug">{r.nombre}</span>
                      ) : (
                        <Input className={cell} value={r.nombre} placeholder="Nombre completo" onChange={(e) => update(r.key, { nombre: e.target.value })} aria-label={`Nombre fila ${i + 1}`} data-pending-field="persona-nombre" />
                      )}
                      {r.delArchivo ? (
                        <div className="grid grid-cols-2 gap-1 px-2 text-[13px] tabular">
                          <span className={r.cedula ? "text-fg" : "text-faint"}>{r.cedula || "Cédula"}</span>
                          <span className={r.telefono ? "text-fg" : "text-faint"}>{r.telefono || "Celular"}</span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-1">
                          <Input
                            className={cx(cell, "tabular h-10 text-[14px] sm:h-8 sm:text-[13px]")}
                            inputMode="numeric"
                            value={r.cedula}
                            maxLength={15}
                            placeholder="Cédula"
                            onChange={(e) => update(r.key, { cedula: e.target.value.replace(/\D/g, "") })}
                            aria-label={`Cédula de ${r.nombre || `la fila ${i + 1}`}`}
                          />
                          <Input
                            className={cx(cell, "tabular h-10 text-[14px] sm:h-8 sm:text-[13px]")}
                            inputMode="tel"
                            value={r.telefono}
                            maxLength={16}
                            placeholder="Celular"
                            onChange={(e) => update(r.key, { telefono: e.target.value.replace(/[^\d+]/g, "") })}
                            aria-label={`Celular de ${r.nombre || `la fila ${i + 1}`}`}
                          />
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="py-1 pr-1">
                    {r.delArchivo ? (
                      <span className="px-2 text-muted">{r.cargo || "—"}</span>
                    ) : (
                      <Select className={cell} value={r.cargo} onChange={(e) => update(r.key, { cargo: e.target.value as PersonaDraft["cargo"] })} aria-label="Cargo">
                        <option value="C">C</option>
                        <option value="AC">AC</option>
                        <option value="S">S</option>
                        <option value="A">A</option>
                      </Select>
                    )}
                  </td>
                  <td className="py-1 pr-1">
                    {r.delArchivo ? (
                      <span className={cx("px-2", ubiNombre ? "cursor-help underline decoration-dotted underline-offset-2" : "text-muted")} title={ubiNombre ?? undefined}>
                        {r.ubi || "—"}
                      </span>
                    ) : (
                      <Input className={cell} value={r.ubi} maxLength={10} title={ubiNombre} onChange={(e) => update(r.key, { ubi: e.target.value.toUpperCase() })} aria-label="UBI" />
                    )}
                  </td>
                  <td className="py-1 pr-1">
                    <Input
                      inputMode="decimal"
                      className={cx(
                        cell,
                        "h-11 min-w-[88px] tabular sm:h-9",
                        sinHoras && escribiendo !== r.key && "border-warn/60 bg-warn/5",
                        r.auto && "text-fg",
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
                    {r.auto && <span className="block px-2 text-[10px] font-medium text-faint">Automático</span>}
                  </td>
                  <td className="py-1 pr-1">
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
                  <td className="py-1 pr-1">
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
                  <td className="tabular whitespace-nowrap py-1 pr-2 text-right">{formatCOP(f?.valor)}</td>
                  <td className="min-w-[64px] py-1 pl-2 pr-1">
                    <Input className={cx(cell, "min-w-[56px] text-center tabular")} value={r.pp} maxLength={4} onChange={(e) => update(r.key, { pp: e.target.value })} aria-label="P.P" />
                  </td>
                  <td className="py-1 pr-1">
                    <Input className={cx(cell, "min-w-[64px] text-center tabular")} value={r.desempeno} maxLength={4} onChange={(e) => update(r.key, { desempeno: e.target.value })} aria-label="Desempeño" />
                  </td>
                  <td className="py-1 pr-1">
                    <Input className={cx(cell, "min-w-[160px]")} value={r.observacion} maxLength={200} onChange={(e) => update(r.key, { observacion: e.target.value })} aria-label="Observación" />
                  </td>
                  <td className="py-1 pr-2">
                    <button
                      type="button"
                      onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
                      className="grid h-7 w-7 place-items-center rounded-ctl text-faint hover:bg-subtle hover:text-danger"
                      aria-label={`Quitar a ${r.nombre || `la fila ${i + 1}`}`}
                    >
                      <IconTrash width={14} height={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="text-[13px]">
                <td colSpan={4} className="py-3 pl-4 text-muted sm:pl-2">
                  Total · {rows.length} {rows.length === 1 ? "persona" : "personas"}
                </td>
                <td className="tabular whitespace-nowrap py-3 pl-2 font-bold tracking-tight text-[17px]">{formatDuracion(totals.horas)}</td>
                <td colSpan={2} />
                <td className="tabular whitespace-nowrap py-3 pr-1 text-right font-bold tracking-tight text-[17px]">{formatCOP(totals.valor)}</td>
                <td colSpan={4} />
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
      className={cx(cell, "tabular", destacada && "border-brand/40 font-bold text-fg")}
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
