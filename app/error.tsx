"use client";

import Link from "next/link";
import { useEffect } from "react";
import { reportClientError } from "@/lib/report-client-error";

/**
 * Si una pantalla falla en el navegador, en vez de la página blanca de Next ("Application error")
 * se muestra esto, con opción de reintentar. El detalle queda en la consola para revisarlo.
 */
/** Error de una versión vieja abierta mientras se publicó otra: falta un pedazo de la app. */
const esDeVersion = (e: Error) => /ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|importing a module script failed/i.test(`${e.name} ${e.message}`);

export default function ErrorDePantalla({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Versión vieja: se recarga sola una vez (con la nueva queda bien), sin mostrar el error.
    if (esDeVersion(error)) {
      try {
        const ultima = Number(sessionStorage.getItem("recargaPorVersion") ?? 0);
        if (Date.now() - ultima > 60_000) {
          sessionStorage.setItem("recargaPorVersion", String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        window.location.reload();
        return;
      }
    }
    console.error("[pantalla]", error);
    reportClientError({ source: "Pantalla", message: error.message || "Error de renderizado", stack: error.stack, digest: error.digest });
  }, [error]);

  return (
    <main className="mx-auto max-w-md px-6 py-20">
      <h1 className="text-2xl font-bold tracking-tight">Algo falló al mostrar esta pantalla</h1>
      <p className="mt-2 text-sm text-muted">Tus datos están bien. Intenta de nuevo; si sigue pasando, recarga la página.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          onClick={() => {
            try {
              sessionStorage.clear(); // copias guardadas de una versión anterior
            } catch {
              /* sin almacenamiento */
            }
            // recargar del todo: si la app se actualizó, así se usa la versión nueva
            window.location.reload();
          }}
          className="h-10 rounded-ctl bg-brand px-4 text-sm font-medium text-brand-fg hover:bg-brand-hover"
        >
          Volver a intentar
        </button>
        <Link href="/planillas" className="inline-flex h-10 items-center rounded-ctl border border-border px-4 text-sm font-medium hover:bg-surface">
          Ir al inicio
        </Link>
      </div>
    </main>
  );
}
