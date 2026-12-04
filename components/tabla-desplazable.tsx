"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

/**
 * Tabla ancha cómoda en computador y tableta: alto máximo con su propio scroll (la barra de abajo queda
 * siempre a la vista), encabezado fijo y una segunda barra horizontal arriba, sincronizada con la de abajo.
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
  const caja = useRef<HTMLDivElement>(null);
  const arriba = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(0);
  const [desborda, setDesborda] = useState(false);

  useEffect(() => {
    const c = caja.current;
    if (!c) return;
    const medir = () => {
      setAncho(c.scrollWidth);
      setDesborda(c.scrollWidth > c.clientWidth + 1);
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(c);
    if (c.firstElementChild) ro.observe(c.firstElementChild);
    return () => ro.disconnect();
  }, []);

  // Las dos barras se mueven juntas.
  const sincronizando = useRef(false);
  const mover = (de: HTMLDivElement | null, a: HTMLDivElement | null) => {
    if (!de || !a || sincronizando.current) return;
    sincronizando.current = true;
    a.scrollLeft = de.scrollLeft;
    requestAnimationFrame(() => (sincronizando.current = false));
  };

  return (
    <div className={className}>
      {desborda && (
        <div ref={arriba} aria-hidden onScroll={() => mover(arriba.current, caja.current)} className="barras-bonitas mb-1 hidden overflow-x-auto overflow-y-hidden sm:block">
          <div style={{ width: ancho, height: 1 }} />
        </div>
      )}
      <div
        ref={caja}
        onScroll={() => mover(caja.current, arriba.current)}
        className={cx("barras-bonitas overflow-x-auto sm:overflow-auto sm:overscroll-x-contain", altoMax, "[&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10", fondoEncabezado)}
      >
        {children}
      </div>
    </div>
  );
}
