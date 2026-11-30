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
          listo ? "bg-ok text-white" : "border border-border text-muted",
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
            : "border-dashed border-border hover:border-fg/30",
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
          listo
            ? "bg-ok/15 text-ok"
            : "bg-subtle text-muted group-hover:text-fg",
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
                  className="rounded border border-border px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.04em] text-muted"
                >
                  {t}
                </span>
              ))}
            </span>
          </>
        )}
      </span>
      <span className="hidden shrink-0 rounded-ctl border border-border px-3 py-1.5 text-[13px] font-bold transition-colors group-hover:border-fg/30 sm:inline">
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
    <ol className="mt-8 space-y-4">
      {pasos.map(([n, titulo, texto]) => (
        <li key={n} className="flex gap-3">
          <span
            aria-hidden
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-border text-[12px] font-bold text-muted"
          >
            {n}
          </span>
          <span>
            <span className="block text-[14px] font-bold text-fg/60">
              {titulo}
            </span>
            <span className="block text-[13px] text-muted">{texto}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
