"use client";

import { useConfig } from "@/components/consolidado/comun";
import { VistaConsolidado } from "@/components/consolidado/vista";
import { usePermisos } from "@/components/permisos";

/**
 * Consolidado del mes: arma el Excel "CONSOLIDADO <MES> <AÑO>" desde los REGISTRO y los Excel de las
 * coordinadoras, lo revisa y lo exporta por dependencia. Las cédulas solo viven en esta pantalla
 * (memoria del navegador) y en los archivos que se descargan.
 */
export default function ConsolidadoPage() {
  const { esAdmin } = usePermisos();
  const { cfg, error, guardando, guardar } = useConfig();
  return <VistaConsolidado cfg={cfg} error={error} guardando={guardando} guardar={guardar} soloAdmin={esAdmin} />;
}
