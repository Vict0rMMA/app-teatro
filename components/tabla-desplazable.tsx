"use client";

import type { ReactNode } from "react";
import { cx } from "./ui";

/**
 * Tabla ancha cómoda en computador y tableta: scroll nativo, alto máximo y encabezado fijo.
 * En celular baja con la página y se desliza de lado con el dedo.
 */
export function TablaDesplazable({
  children,
  className,
  // en celular la tabla baja con la página (sin un scroll dentro de otro); el alto fijo es desde tableta
  altoMax = "sm:max-h-[70vh]",
  fondoEncabezado = "[&_thead]:bg-bg",
}: {
  children: ReactNode;
  className?: string;
  altoMax?: string;
  /** clase literal de Tailwind para el fondo del encabezado fijo (p. ej. "[&_thead]:bg-surface") */
  fondoEncabezado?: string;
}) {
  return (
    <div className={className}>
      <div
        className={cx("overflow-x-auto overscroll-x-contain sm:overflow-auto", altoMax, "[&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10", fondoEncabezado)}
      >
        {children}
      </div>
    </div>
  );
}
