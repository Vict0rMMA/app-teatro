"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { IconDownload, IconTrash } from "@/components/icons";
import { useToast } from "@/components/toast";
import {
  Button,
  EmptyState,
  Input,
  Notice,
  PageHeader,
  Skeleton,
  cx,
} from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";
import { MESES, normalize } from "@/lib/format";
import { NOMBRE_TIPO, type HojaGuardada, type TipoHoja } from "@/lib/hojas";
import { fechaOpc, horaOpc, horasOpc, valorOpc } from "@/lib/opc/formato";

type Filtro = "todas" | TipoHoja;

const mesDe = (h: HojaGuardada) =>
  h.fecha
    ? h.fecha.slice(0, 7)
    : new Date(h.actualizado).toISOString().slice(0, 7);
const nombreMes = (m: string) => {
  const [a, mm] = m.split("-").map(Number);
  const n = MESES[mm - 1] ?? "";
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} ${a}`;
};
/** "18:30" → "6:30 PM"; si ya viene escrito ("6:30 pm"), se deja. */
const hora = (v: string) => (/^\d{2}:\d{2}$/.test(v) ? horaOpc(v) : v);

export default function HistorialHojasPage() {
  const toast = useToast();
  const [hojas, setHojas] = useState<HojaGuardada[] | null>(null);
  const [error, setError] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [mes, setMes] = useState("todos");
  const [buscar, setBuscar] = useState("");
  const [borrando, setBorrando] = useState("");

  useEffect(() => {
    let vivo = true;
    apiFetch("/api/hojas")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok)
          throw new Error(d.error ?? "No se pudo cargar el historial.");
        if (vivo) setHojas(d.hojas ?? []);
      })
      .catch((e) => vivo && setError((e as Error).message));
    return () => {
      vivo = false;
    };
  }, []);

  const meses = useMemo(
    () => [...new Set((hojas ?? []).map(mesDe))].sort().reverse(),
    [hojas],
  );
  const visibles = useMemo(() => {
    const q = normalize(buscar);
    return (hojas ?? []).filter((h) => {
      if (filtro !== "todas" && h.tipo !== filtro) return false;
      if (mes !== "todos" && mesDe(h) !== mes) return false;
      if (!q) return true;
      const enTexto = normalize(
        `${h.evento} ${h.dependencia} ${h.coordinador} ${h.centroCostos}`,
      ).includes(q);
      return (
        enTexto ||
        h.personas.some((p) => normalize(p.nombre).includes(q)) ||
        h.eventos.some((e) => normalize(e.evento).includes(q))
      );
    });
  }, [hojas, filtro, mes, buscar]);
  const total = visibles.reduce((a, h) => a + h.totalValor, 0);

  async function borrar(h: HojaGuardada) {
    setBorrando(h.id);
    try {
      const r = await apiFetch(`/api/hojas?id=${encodeURIComponent(h.id)}`, {
        method: "DELETE",
      });
      if (!r.ok)
        throw new Error(
          (await r.json().catch(() => ({}))).error ?? "No se pudo borrar.",
        );
      setHojas((l) => (l ?? []).filter((x) => x.id !== h.id));
      toast.success("Borrada del historial");
    } catch (e) {
      toast.error("No se pudo borrar", (e as Error).message);
    } finally {
      setBorrando("");
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Historial de hojas"
        title="Lo que has completado"
        description="Cada Planilla Teatro, OPC y SLYA que descargas queda aquí: evento, personas, horas y valores. Sin cédulas ni teléfonos."
      />

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-5">
        <div
          role="tablist"
          aria-label="Tipo de planilla"
          className="inline-flex rounded-ctl border border-border bg-surface p-1 text-[13px]"
        >
          {(["todas", "teatro", "opc", "slya"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={filtro === t}
              onClick={() => setFiltro(t)}
              className={cx(
                "h-8 rounded-[5px] px-3 font-medium transition-colors duration-100",
                filtro === t
                  ? "bg-brand text-brand-fg"
                  : "text-muted hover:text-fg",
              )}
            >
              {t === "todas"
                ? "Todas"
                : t === "teatro"
                  ? "Teatro"
                  : t.toUpperCase()}
            </button>
          ))}
        </div>
        <select
          aria-label="Mes"
          value={mes}
          onChange={(e) => setMes(e.target.value)}
          className="h-10 rounded-ctl border border-border bg-surface px-3 text-[13px]"
        >
          <option value="todos">Todos los meses</option>
          {meses.map((m) => (
            <option key={m} value={m}>
              {nombreMes(m)}
            </option>
          ))}
        </select>
        <Input
          aria-label="Buscar"
          value={buscar}
          onChange={(e) => setBuscar(e.target.value)}
          placeholder="Buscar evento, persona o dependencia"
          className="min-w-[200px] flex-1"
        />
      </div>

      {error && (
        <Notice tone="danger" className="mt-4">
          {error}
        </Notice>
      )}

      {!hojas && !error && (
        <div className="mt-6 space-y-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )}

      {hojas && !hojas.length && (
        <div className="mt-8">
          <EmptyState
            title="Aún no hay hojas"
            description="Cuando descargues una Planilla Teatro, OPC o SLYA, aparece aquí."
          />
        </div>
      )}

      {hojas && hojas.length > 0 && (
        <>
          <p className="mt-5 text-[13px] text-muted">
            {visibles.length} {visibles.length === 1 ? "hoja" : "hojas"} · Total{" "}
            <span className="tabular font-bold text-fg">
              ${valorOpc(total) || "0"}
            </span>
          </p>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {visibles.map((h) => (
              <li key={h.id} className="py-3">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <span
                          className={cx(
                            "rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.04em]",
                            h.tipo === "slya"
                              ? "bg-fg/10 text-fg"
                              : "bg-brand/10 text-brand",
                          )}
                        >
                          {NOMBRE_TIPO[h.tipo]}
                        </span>
                        <span className="truncate text-[15px] font-bold">
                          {h.evento || h.dependencia || "Sin nombre"}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-[12px] text-muted">
                        {[
                          h.fecha ? fechaOpc(h.fecha) : "",
                          h.dependencia && h.evento ? h.dependencia : "",
                          h.tipo === "slya"
                            ? `${h.eventos.length} eventos`
                            : `${h.personas.length} personas`,
                          h.firmasEquipo ? `${h.firmasEquipo} firmaron en el equipo` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="tabular block text-[15px] font-bold">
                        ${valorOpc(h.totalValor) || "0"}
                      </span>
                      <span className="block text-[12px] text-muted group-open:hidden">
                        Ver detalle
                      </span>
                      <span className="hidden text-[12px] text-muted group-open:block">
                        Cerrar
                      </span>
                    </span>
                  </summary>

                  {!!h.firmasEquipo && <FirmasDeHoja id={h.id} />}
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[520px] text-[13px]">
                      <thead>
                        <tr className="border-b border-border text-left text-[11px] uppercase tracking-[0.05em] text-muted">
                          <th className="py-1.5 pr-2 font-bold">
                            {h.tipo === "slya" ? "Evento" : "Nombre"}
                          </th>
                          {h.tipo === "slya" ? (
                            <th className="py-1.5 pr-2 font-bold">Fecha</th>
                          ) : (
                            <th className="py-1.5 pr-2 font-bold">Cargo</th>
                          )}
                          <th className="py-1.5 pr-2 font-bold">Llegada</th>
                          <th className="py-1.5 pr-2 font-bold">Salida</th>
                          <th className="py-1.5 pr-2 text-right font-bold">
                            Horas
                          </th>
                          <th className="py-1.5 text-right font-bold">Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(h.tipo === "slya"
                          ? h.eventos.map((e) => ({
                              a: e.evento,
                              b: fechaOpc(e.fecha),
                              ...e,
                            }))
                          : h.personas.map((p) => ({
                              a: p.nombre,
                              b: p.cargo ?? "",
                              ...p,
                            }))
                        ).map((f, i) => (
                          <tr key={i} className="border-b border-border/50">
                            <td className="py-1.5 pr-2">{f.a}</td>
                            <td className="py-1.5 pr-2 text-muted">{f.b}</td>
                            <td className="tabular whitespace-nowrap py-1.5 pr-2">
                              {hora(f.llegada)}
                            </td>
                            <td className="tabular whitespace-nowrap py-1.5 pr-2">
                              {hora(f.salida)}
                            </td>
                            <td className="tabular py-1.5 pr-2 text-right">
                              {horasOpc(f.horas)}
                            </td>
                            <td className="tabular whitespace-nowrap py-1.5 text-right">
                              {valorOpc(f.valor)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
                    <span>
                      {h.centroCostos &&
                        `Centro de costos ${h.centroCostos} · `}
                      Guardada{" "}
                      {new Date(h.actualizado).toLocaleString("es-CO", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                    <span className="flex gap-2">
                      {h.tipo === "slya" && (
                        <Link
                          href={`/opc?vista=slya&cargar=${encodeURIComponent(h.id)}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-ctl bg-brand px-3 text-[13px] font-bold text-brand-fg hover:bg-brand-hover"
                        >
                          <IconDownload width={14} height={14} /> Volver a
                          descargar
                        </Link>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<IconTrash width={14} height={14} />}
                        loading={borrando === h.id}
                        onClick={() => borrar(h)}
                        className="text-muted hover:text-danger"
                      >
                        Borrar
                      </Button>
                    </span>
                  </div>
                </details>
              </li>
            ))}
          </ul>
          {!visibles.length && (
            <p className="mt-4 text-[13px] text-muted">
              Nada coincide con el filtro.
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Firmas que las personas hicieron en el equipo para ESTA hoja (se cargan al abrir el detalle). */
function FirmasDeHoja({ id }: { id: string }) {
  const [firmas, setFirmas] = useState<Array<{ fila: number; nombre: string; png: string; firmadoEn: number | null }> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let vivo = true;
    apiFetch(`/api/hojas/${encodeURIComponent(id)}/firmas`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => vivo && setFirmas(d.firmas ?? []))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, [id]);
  if (error) return <p className="mt-3 text-[12px] text-muted">No se pudieron cargar las firmas.</p>;
  if (!firmas) return <p className="mt-3 text-[12px] text-muted">Cargando firmas…</p>;
  return (
    <div className="mt-3">
      <p className="text-[12px] font-bold">Firmaron en el equipo ({firmas.length})</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {firmas.map((f) => (
          <li key={f.fila} className="w-[150px] rounded-ctl border border-border bg-white p-2 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`data:image/png;base64,${f.png}`} alt={`Firma de ${f.nombre}`} className="mx-auto h-12 max-w-full object-contain" />
            <p className="mt-1 truncate text-[11px] text-stone-700">{f.nombre}</p>
            {f.firmadoEn && (
              <p className="text-[10px] text-stone-500">{new Date(f.firmadoEn).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
