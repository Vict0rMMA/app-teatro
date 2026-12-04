"use client";

import { useEffect, useState } from "react";
import { IconX } from "./icons";

const CLAVE = "aviso-instalar-ios";

/**
 * En iPhone/iPad, Safari (y Chrome, que usa el mismo motor) borra los datos de un sitio que no se abre en
 * 7 días, y la sesión se pierde. Instalada en la pantalla de inicio no pasa. Este aviso lo explica una vez,
 * solo en iPhone/iPad y solo si se está usando desde el navegador (no desde la app instalada).
 */
export function InstalarIos() {
  const [ver, setVer] = useState(false);
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const instalada =
      window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let cerrado = false;
    try {
      cerrado = localStorage.getItem(CLAVE) === "1";
    } catch {
      /* sin almacenamiento */
    }
    setVer(ios && !instalada && !cerrado);
  }, []);
  if (!ver) return null;
  const cerrar = () => {
    setVer(false);
    try {
      localStorage.setItem(CLAVE, "1");
    } catch {
      /* sin almacenamiento */
    }
  };
  return (
    <div role="note" className="mb-5 flex items-start gap-3 rounded-box border border-brand/30 bg-brand-soft/40 px-4 py-3 text-[13px] leading-relaxed">
      <p className="flex-1">
        <span className="font-bold">Para no tener que entrar cada vez:</span> en el iPhone toca{" "}
        <span className="font-bold">Compartir</span> (el cuadrito con la flecha) →{" "}
        <span className="font-bold">Agregar a inicio</span>, y entra desde ese ícono. Así la sesión no se borra.
      </p>
      <button type="button" onClick={cerrar} className="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-fg" aria-label="Cerrar el aviso">
        <IconX width={14} height={14} />
      </button>
    </div>
  );
}
