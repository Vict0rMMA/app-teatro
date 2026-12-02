"use client";

import { useMemo, useState } from "react";
import { useConfirmar } from "@/components/confirmar";
import { IconDownload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { excelRevisado, type EstadoHallazgo } from "@/lib/consolidado/exportar";
import { leerArchivoTabla } from "@/lib/consolidado/leer";
import type { ConfigConsolidado, Fila, Hallazgo } from "@/lib/consolidado/tipos";
import { aplicar, seguras, validar } from "@/lib/consolidado/validar";
import { claveHallazgo, descargar, ListaHallazgos, revisarArchivo, sinCedula, SubidaVarios, useBorradorLocal } from "./comun";

/** Revisar un Excel ya armado: informe + archivo corregido (con la hoja "Informe"). */
export function Revisar({ cfg }: { cfg: ConfigConsolidado }) {
  const toast = useToast();
  const [confirmar, ventana] = useConfirmar();
  const [archivo, setArchivo] = useState<string | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ignorados, setIgnorados] = useState<Set<string>>(new Set());
  /** hallazgos ya aplicados (para el informe) */
  const [aplicados, setAplicados] = useState<Hallazgo[]>([]);
  const ctx = useMemo(() => ({ tarifas: cfg.tarifas, dependencias: cfg.dependencias }), [cfg]);
  const hallazgos = useMemo(() => validar(filas, ctx), [filas, ctx]);
  // Borrador en el equipo (no se pierde al recargar ni al actualizarse la app).
  // Sin cédulas (no se guardan en ningún lado): al recargar se vuelve a subir el Excel para tenerlas.
  const borrador = useMemo(
    () => (archivo ? { archivo, filas: filas.map(sinCedula), ignorados: [...ignorados], aplicados: aplicados.map((h) => ({ ...h, valor: h.columnas.includes("cedula") ? "" : h.valor })) } : null),
    [archivo, filas, ignorados, aplicados],
  );
  useBorradorLocal("revisar", borrador, (d) => {
    setArchivo(d.archivo);
    setFilas(d.filas);
    setIgnorados(new Set(d.ignorados));
    setAplicados(d.aplicados);
  });

  async function leer(f: File | undefined) {
    if (!f) return;
    const malo = revisarArchivo(f, /\.(xlsx|csv)$/i);
    if (malo) return setError(malo);
    setLeyendo(true);
    setError(null);
    try {
      const r = await leerArchivoTabla(f.name, await f.arrayBuffer());
      setArchivo(f.name);
      setFilas(r.filas);
      setIgnorados(new Set());
      setAplicados([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    } finally {
      setLeyendo(false);
    }
  }

  function aplicarLista(lista: Hallazgo[]) {
    const quitar = new Set(lista.filter((h) => h.regla === "duplicado").map((h) => h.indice));
    setFilas((f) => aplicar(f, lista.filter((h) => h.regla !== "duplicado"), quitar));
    setAplicados((a) => [...a, ...lista]);
  }

  async function bajar() {
    const estado = (h: Hallazgo): EstadoHallazgo => (ignorados.has(claveHallazgo(h)) ? "ignorado" : "pendiente");
    const informe = [...aplicados.map((h) => ({ ...h, estado: "aplicado" as const })), ...hallazgos.map((h) => ({ ...h, estado: estado(h) }))];
    const nombre = (archivo ?? "consolidado").replace(/\.(xlsx|csv)$/i, "");
    descargar(await excelRevisado(filas, informe), `${nombre} revisado.xlsx`);
  }

  return (
    <div className="space-y-6">
      {ventana}
      <div>
        <p className="text-[13px] text-muted">Sube un consolidado ya armado (.xlsx o .csv). Se revisa en este equipo y te devuelve el archivo corregido con la hoja “Informe”.</p>
        <div className="mt-4">
          <SubidaVarios
            titulo={leyendo ? "Leyendo…" : archivo ? `Revisando ${archivo}` : "Toca o arrastra el Excel"}
            ayuda="Hasta 10 MB y 20.000 filas. Sirve con la fila de título del mes y con filtros."
            tipos={["Excel", "CSV"]}
            accept=".xlsx,.csv"
            multiple={false}
            ocupado={leyendo}
            onArchivos={(l) => void leer(l[0])}
          />
          {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
        </div>
      </div>
      {archivo && (
        <>
          <p className="text-[13px] text-muted">
            {filas.length} fila{filas.length === 1 ? "" : "s"} leída{filas.length === 1 ? "" : "s"}
            {aplicados.length ? ` · ${aplicados.length} corrección${aplicados.length === 1 ? "" : "es"} aplicada${aplicados.length === 1 ? "" : "s"}` : ""}
          </p>
          <ListaHallazgos
            hallazgos={hallazgos}
            ignorados={ignorados}
            filas={filas}
            onAplicar={(h) => aplicarLista([h])}
            onIgnorar={(h, ign) =>
              setIgnorados((s) => {
                const n = new Set(s);
                if (ign) n.add(claveHallazgo(h));
                else n.delete(claveHallazgo(h));
                return n;
              })
            }
            onAplicarSeguras={() => {
              const s = seguras(hallazgos).filter((h) => !ignorados.has(claveHallazgo(h)));
              aplicarLista(s);
              toast.success(`${s.length} correcciones aplicadas`);
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="lg" icon={<IconDownload width={15} height={15} />} onClick={() => void bajar()}>
              Descargar corregido con informe
            </Button>
            <button
              type="button"
              className="min-h-10 text-[13px] font-bold text-brand underline-offset-2 hover:underline"
              onClick={async () => {
                const si = await confirmar({ titulo: "Empezar de nuevo", texto: "Se quita este Excel y lo que llevas de la revisión.", si: "Empezar de nuevo", peligro: true });
                if (!si) return;
                setArchivo(null);
                setFilas([]);
                setIgnorados(new Set());
                setAplicados([]);
              }}
            >
              Empezar de nuevo
            </button>
          </div>
        </>
      )}
    </div>
  );
}
