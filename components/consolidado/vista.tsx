"use client";

import { useState } from "react";
import { IconCheck, IconSettings, IconTable, IconUsers } from "@/components/icons";
import { Notice, PageHeader, Skeleton, cx } from "@/components/ui";
import type { ConfigConsolidado } from "@/lib/consolidado/tipos";
import { Armar } from "./armar";
import { Catalogo, TarifasForm } from "./catalogo";
import { PersonasVista } from "./personas";
import { Revisar } from "./revisar";

type Pestana = "armar" | "revisar" | "dependencias" | "personas" | "tarifas";

const PESTANAS: Array<[Pestana, string, string, typeof IconTable]> = [
  ["armar", "Armar desde planillas", "REGISTRO y Excel del mes", IconTable],
  ["revisar", "Revisar un Excel", "Informe y archivo corregido", IconCheck],
  ["dependencias", "Dependencias", "Centro de costos, cuenta, proyecto", IconUsers],
  ["personas", "Personas", "Base de nombres y cédulas", IconUsers],
  ["tarifas", "Tarifas", "Valor hora por labor", IconSettings],
];

/** Pantalla del consolidado: título, pestañas y su contenido. */
export function VistaConsolidado({
  cfg,
  error,
  guardando,
  guardar,
  soloAdmin,
}: {
  cfg: ConfigConsolidado | null;
  error: string | null;
  guardando: boolean;
  guardar: (c: ConfigConsolidado) => Promise<void>;
  soloAdmin: boolean;
}) {
  // Las pestañas quedan montadas (ocultas) para no perder lo subido al cambiar de una a otra.
  const [vista, setVista] = useState<Pestana>("armar");
  return (
    <div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            Consolidado
            {soloAdmin && <span className="rounded-ctl border border-brand/40 px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.06em] text-brand">Solo administradora</span>}
          </span>
        }
        description="Sube las planillas, revisa y copia al Excel."
      />

      <div role="tablist" aria-label="Consolidado" className="grid grid-cols-2 gap-2 border-b border-border pb-6 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
        {PESTANAS.map(([id, titulo, sub, Icono]) => {
          const activa = vista === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activa}
              onClick={() => setVista(id)}
              className={cx(
                "flex min-h-[56px] min-w-0 items-center gap-3 rounded-box border px-3 py-2.5 text-left transition-colors duration-100 sm:px-4",
                activa ? "border-brand bg-brand/[0.05]" : "border-border hover:border-fg/30",
              )}
            >
              <span aria-hidden className={cx("hidden h-10 w-10 shrink-0 place-items-center rounded-ctl sm:grid", activa ? "bg-brand text-brand-fg" : "bg-subtle text-muted")}>
                <Icono width={18} height={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className={cx("block text-[14px] font-bold leading-tight sm:text-[15px]", !activa && "text-fg/70")}>{titulo}</span>
                <span className="hidden truncate text-[12px] text-muted sm:block">{sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <Notice tone="danger" className="mt-6">
          No se pudo cargar el catálogo: {error}
        </Notice>
      )}

      <div className="pt-8">
        {!cfg ? (
          <div className="space-y-3">
            <Skeleton className="h-24" />
            <Skeleton className="h-10 w-1/2" />
          </div>
        ) : (
          <>
            <div hidden={vista !== "armar"}>
              <Armar cfg={cfg} guardarCfg={guardar} />
            </div>
            <div hidden={vista !== "revisar"}>
              <Revisar cfg={cfg} />
            </div>
            <div hidden={vista !== "dependencias"}>
              <Catalogo cfg={cfg} guardar={guardar} guardando={guardando} />
            </div>
            <div hidden={vista !== "personas"}>
              <PersonasVista cfg={cfg} guardar={guardar} esAdmin={soloAdmin} />
            </div>
            <div hidden={vista !== "tarifas"}>
              <TarifasForm key={JSON.stringify(cfg.tarifas)} cfg={cfg} guardar={guardar} guardando={guardando} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
