"use client";

import { useState, type ReactNode } from "react";
import { IconCheck, IconFile, IconUpload } from "./icons";
import { Spinner, cx } from "./ui";

/** Título de paso: el número se vuelve un chulo verde cuando el paso está completo. */
export function Paso({
  n,
  listo,
  children,
  className,
}: {
  n: number;
  listo: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <h2
      className={cx(
        "flex items-center gap-2.5 text-[17px] font-bold",
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-bold transition-colors duration-150",
          listo ? "bg-ok text-white" : "bg-brand text-brand-fg",
        )}
      >
        {listo ? <IconCheck width={13} height={13} /> : n}
      </span>
      {children}
      {listo && <span className="sr-only">(listo)</span>}
    </h2>
  );
}

/**
 * Tarjeta para subir un archivo: se toca o se arrastra. Vacía muestra qué subir; con archivo, su nombre
 * en verde y "Cambiar".
 */
export function SubidaArchivo({
  titulo,
  ayuda,
  tipos,
  archivo,
  detalle,
  leyendo,
  accept,
  onFile,
}: {
  titulo: string;
  ayuda: string;
  /** p. ej. ["PDF", "Foto"] */
  tipos: string[];
  archivo?: string | null;
  /** texto bajo el nombre del archivo ya subido (p. ej. "7 personas") */
  detalle?: ReactNode;
  leyendo: boolean;
  accept: string;
  onFile: (f: File | null | undefined) => Promise<void>;
}) {
  const [encima, setEncima] = useState(false);
  const listo = !!archivo && !leyendo;
  return (
    <label
      className={cx(
        "group flex min-h-[92px] cursor-pointer items-center gap-4 rounded-box border px-4 py-4 transition-colors duration-100 sm:px-5",
        encima
          ? "border-brand bg-brand/5"
          : listo
            ? "border-ok/40 bg-ok/5"
            : "border-dashed border-brand/35 bg-brand/[0.035] hover:border-brand/70 hover:bg-brand/[0.06]",
        leyendo && "pointer-events-none",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setEncima(true);
      }}
      onDragLeave={() => setEncima(false)}
      onDrop={(e) => {
        e.preventDefault();
        setEncima(false);
        void onFile(e.dataTransfer.files?.[0]);
      }}
    >
      <span
        className={cx(
          "grid h-11 w-11 shrink-0 place-items-center rounded-ctl",
          listo ? "bg-ok/15 text-ok" : "bg-brand text-brand-fg",
        )}
      >
        {leyendo ? (
          <Spinner />
        ) : listo ? (
          <IconFile width={20} height={20} />
        ) : (
          <IconUpload width={20} height={20} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">
          {leyendo ? "Leyendo…" : titulo}
        </span>
        {listo ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px]">
            <IconCheck width={13} height={13} className="shrink-0 text-ok" />
            <span className="truncate">{archivo}</span>
            {detalle && (
              <span className="shrink-0 text-muted">· {detalle}</span>
            )}
          </span>
        ) : (
          <>
            <span className="mt-0.5 block text-[12px] text-muted">{ayuda}</span>
            <span className="mt-1.5 flex flex-wrap gap-1">
              {tipos.map((t) => (
                <span
                  key={t}
                  className="rounded border border-brand/30 px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.04em] text-brand"
                >
                  {t}
                </span>
              ))}
            </span>
          </>
        )}
      </span>
      <span
        className={cx(
          "hidden shrink-0 rounded-ctl px-3.5 py-1.5 text-[13px] font-bold transition-colors sm:inline",
          listo
            ? "border border-border group-hover:border-fg/30"
            : "bg-brand text-brand-fg group-hover:bg-brand-hover",
        )}
      >
        {listo ? "Cambiar" : "Elegir"}
      </span>
      <input
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) =>
          void onFile(e.target.files?.[0]).finally(() => (e.target.value = ""))
        }
      />
    </label>
  );
}

/** Lo que viene después, en gris, para que la pantalla no se vea vacía antes de subir los archivos. */
export function PasosSiguientes({
  pasos,
}: {
  pasos: Array<[number, string, string]>;
}) {
  return (
    <div className="mt-6">
      <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-brand">
        Después
      </p>
      <ol className="mt-3">
        {pasos.map(([n, titulo, texto], i) => (
          <li key={n} className="relative flex gap-3 pb-5 last:pb-0">
            {/* línea que une los pasos */}
            {i < pasos.length - 1 && (
              <span
                aria-hidden
                className="absolute left-3 top-7 h-[calc(100%-1.75rem)] w-px bg-brand/25"
              />
            )}
            <span
              aria-hidden
              className="relative grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 border-brand/40 bg-bg text-[11px] font-bold text-brand"
            >
              {n}
            </span>
            <span className="pt-0.5">
              <span className="block text-[14px] font-bold">{titulo}</span>
              <span className="block text-[13px] text-muted">{texto}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** "Cambiar la letra": vuelve a escribir la hoja con otra mano (más visible que un enlace). */
export function BotonOtraLetra({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-ctl border border-brand/40 bg-brand/[0.06] px-3 py-1.5 text-[13px] font-bold text-brand transition-colors duration-100 hover:bg-brand hover:text-brand-fg",
        className,
      )}
    >
      <svg
        aria-hidden
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
      Cambiar la letra
    </button>
  );
}
