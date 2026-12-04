"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as PE, type ReactNode } from "react";
import { cx } from "./ui";
import { IconChevron, IconX } from "./icons";

const MIN = 0.5;
const MAX = 4;
const limitar = (z: number) => Math.min(MAX, Math.max(MIN, Math.round(z * 100) / 100));

/** Lupa con + o −: mismo trazo que los demás íconos. */
function IconLupa({ mas }: { mas?: boolean }) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5M8 11h6" />
      {mas && <path d="M11 8v6" />}
    </svg>
  );
}
function IconAmpliar() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  );
}

const boton =
  "grid h-11 min-w-11 place-items-center rounded-ctl px-2 text-[13px] font-bold text-fg hover:bg-subtle disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

interface Props {
  /** imágenes de cada página (null = cargando) */
  paginas: string[] | null;
  /** se está rehaciendo (muestra un aviso sin quitar la imagen anterior) */
  actualizando?: boolean;
  /** imagen en alta resolución de la página n, para leer de cerca (se pide solo al acercar) */
  alta?: (n: number) => Promise<string | null>;
  /** acciones junto a la vista previa (descargar, avisos) */
  children?: ReactNode;
  /** alto máximo del recuadro en la página (clases Tailwind) */
  alto?: string;
  texto?: string;
  /** el pie (acciones) solo en pantallas grandes: en celular ya están arriba */
  pieSoloEscritorio?: boolean;
}

/**
 * Vista previa de la planilla para revisarla antes de descargar: acercar/alejar, ajustar al ancho, 100 %,
 * pantalla completa, cambiar de página y pellizcar en pantallas táctiles. Un dedo desplaza (no se roba el
 * scroll de la página: solo con dos dedos se hace zoom).
 */
export function VisorPlanilla({ paginas, actualizando, alta, children, alto = "max-h-[78vh]", texto = "Vista previa", pieSoloEscritorio }: Props) {
  const [pagina, setPagina] = useState(0);
  const [completa, setCompleta] = useState(false);
  const total = paginas?.length ?? 0;
  useEffect(() => {
    if (pagina >= total && total) setPagina(total - 1);
  }, [pagina, total]);

  return (
    <div className="rounded-box border border-border bg-surface">
      <Lienzo
        key="en-pagina"
        paginas={paginas}
        pagina={pagina}
        setPagina={setPagina}
        actualizando={actualizando}
        alta={alta}
        alto={alto}
        texto={texto}
        onCompleta={() => setCompleta(true)}
      />
      {children && <div className={cx("border-t border-border px-3 py-3 sm:px-4", pieSoloEscritorio && "hidden lg:block")}>{children}</div>}
      {completa && (
        <PantallaCompleta onClose={() => setCompleta(false)} texto={texto}>
          <Lienzo
            key="completa"
            paginas={paginas}
            pagina={pagina}
            setPagina={setPagina}
            actualizando={actualizando}
            alta={alta}
            alto="h-full"
            texto={texto}
            completa
          />
        </PantallaCompleta>
      )}
    </div>
  );
}

function PantallaCompleta({ children, onClose, texto }: { children: ReactNode; onClose: () => void; texto: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={`${texto} en pantalla completa`}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-bg p-0 text-fg backdrop:bg-[#09090b]/60"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-border px-3 py-1">
          <p className="text-[14px] font-bold">{texto}</p>
          <button type="button" onClick={onClose} className={boton} aria-label="Cerrar pantalla completa">
            <IconX />
          </button>
        </div>
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </dialog>
  );
}

function Lienzo({
  paginas,
  pagina,
  setPagina,
  actualizando,
  alta,
  alto,
  texto,
  completa,
  onCompleta,
}: {
  paginas: string[] | null;
  pagina: number;
  setPagina: (n: number) => void;
  actualizando?: boolean;
  alta?: (n: number) => Promise<string | null>;
  alto: string;
  texto: string;
  completa?: boolean;
  onCompleta?: () => void;
}) {
  // zoom = veces el ancho del recuadro (1 = ajustado al ancho)
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState(0);
  const [ancho, setAncho] = useState(0);
  const [hd, setHd] = useState<Record<number, string>>({});
  const caja = useRef<HTMLDivElement>(null);
  const previo = useRef(1);
  const total = paginas?.length ?? 0;
  const src = paginas?.[pagina];

  // Al cambiar las imágenes (la planilla se rehízo), la alta resolución vieja ya no sirve.
  useEffect(() => setHd({}), [paginas]);

  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAncho(el.clientWidth));
    ro.observe(el);
    setAncho(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Acercar sin perder el punto que se estaba mirando (el centro del recuadro).
  useLayoutEffect(() => {
    const el = caja.current;
    const f = zoom / previo.current;
    previo.current = zoom;
    if (!el || f === 1) return;
    const cx0 = el.scrollLeft + el.clientWidth / 2;
    const cy0 = el.scrollTop + el.clientHeight / 2;
    el.scrollLeft = cx0 * f - el.clientWidth / 2;
    el.scrollTop = cy0 * f - el.clientHeight / 2;
  }, [zoom]);

  // Más resolución solo cuando hace falta: al acercar más allá de la imagen liviana.
  const anchoPx = zoom * ancho;
  useEffect(() => {
    if (!alta || hd[pagina] || !natural || anchoPx <= natural * 1.05) return;
    let vigente = true;
    void alta(pagina)
      .then((u) => vigente && u && setHd((h) => ({ ...h, [pagina]: u })))
      .catch(() => undefined);
    return () => {
      vigente = false;
    };
  }, [alta, hd, pagina, natural, anchoPx]);

  const porcentaje = natural ? Math.round((anchoPx / natural) * 100) : 100;
  const real = natural && ancho ? natural / ancho : 1;

  // Pellizcar (dos dedos) para acercar; un dedo desplaza como siempre. Con el mouse se arrastra.
  const punteros = useRef(new Map<number, { x: number; y: number }>());
  const inicio = useRef<{ d: number; z: number } | null>(null);
  const arrastre = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const distancia = () => {
    const [a, b] = [...punteros.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const abajo = useCallback(
    (e: PE<HTMLDivElement>) => {
      punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (punteros.current.size === 2) inicio.current = { d: distancia(), z: zoom };
      if (e.pointerType === "mouse" && e.button === 0 && zoom > 1 && caja.current) {
        arrastre.current = { x: e.clientX, y: e.clientY, l: caja.current.scrollLeft, t: caja.current.scrollTop };
        caja.current.setPointerCapture(e.pointerId);
      }
    },
    [zoom],
  );
  const mover = useCallback((e: PE<HTMLDivElement>) => {
    if (!punteros.current.has(e.pointerId)) return;
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (punteros.current.size === 2 && inicio.current) {
      setZoom(limitar((inicio.current.z * distancia()) / Math.max(inicio.current.d, 1)));
      return;
    }
    const a = arrastre.current;
    if (a && caja.current) {
      caja.current.scrollLeft = a.l - (e.clientX - a.x);
      caja.current.scrollTop = a.t - (e.clientY - a.y);
    }
  }, []);
  const arriba = useCallback((e: PE<HTMLDivElement>) => {
    punteros.current.delete(e.pointerId);
    if (punteros.current.size < 2) inicio.current = null;
    arrastre.current = null;
  }, []);

  return (
    <div className={cx("flex flex-col", completa && "h-full")}>
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1" role="toolbar" aria-label="Controles de la vista previa">
        <span className="mr-1 rounded-full bg-brand px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.05em] text-brand-fg">
          {actualizando ? "Actualizando…" : texto}
        </span>
        <button type="button" className={boton} onClick={() => setZoom((z) => limitar(z / 1.25))} disabled={zoom <= MIN} aria-label="Alejar">
          <IconLupa />
        </button>
        <span className="tabular w-12 text-center text-[13px] text-muted" aria-live="polite">
          {porcentaje}%
        </span>
        <button type="button" className={boton} onClick={() => setZoom((z) => limitar(z * 1.25))} disabled={zoom >= MAX} aria-label="Acercar">
          <IconLupa mas />
        </button>
        <button type="button" className={cx(boton, zoom === 1 && "bg-subtle")} onClick={() => setZoom(1)}>
          Ajustar
        </button>
        <button type="button" className={boton} onClick={() => setZoom(limitar(real))} disabled={!natural}>
          100%
        </button>
        {total > 1 && (
          <div className="flex items-center">
            <button type="button" className={boton} onClick={() => setPagina(Math.max(0, pagina - 1))} disabled={pagina === 0} aria-label="Página anterior">
              <IconChevron className="rotate-180" width={16} height={16} />
            </button>
            <span className="tabular text-[13px] text-muted">
              {pagina + 1} / {total}
            </span>
            <button type="button" className={boton} onClick={() => setPagina(Math.min(total - 1, pagina + 1))} disabled={pagina >= total - 1} aria-label="Página siguiente">
              <IconChevron width={16} height={16} />
            </button>
          </div>
        )}
        {onCompleta && (
          <button type="button" className={cx(boton, "ml-auto")} onClick={onCompleta} aria-label="Ver en pantalla completa">
            <IconAmpliar />
            <span className="sr-only">Pantalla completa</span>
          </button>
        )}
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          ref={caja}
          onPointerDown={abajo}
          onPointerMove={mover}
          onPointerUp={arriba}
          onPointerCancel={arriba}
          className={cx(
            "overflow-auto bg-subtle p-2 sm:p-3 [touch-action:pan-x_pan-y]",
            completa ? "h-full" : alto,
            zoom > 1 && "cursor-grab active:cursor-grabbing",
          )}
        >
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={hd[pagina] ?? src}
              alt={`${texto}, página ${pagina + 1} de ${total}`}
              draggable={false}
              onLoad={(e) => {
                // el ancho de la imagen liviana es la referencia del 100 %
                if (!hd[pagina]) setNatural(e.currentTarget.naturalWidth);
              }}
              style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
              className={cx("mx-auto block select-none rounded-[4px] bg-white shadow transition-opacity", actualizando && "opacity-70")}
            />
          ) : (
            <div className="mx-auto aspect-[8.5/11] w-full max-w-[640px] animate-pulse rounded-[4px] bg-border/60" aria-label="Cargando la vista previa" role="status" />
          )}
        </div>
      </div>
    </div>
  );
}
