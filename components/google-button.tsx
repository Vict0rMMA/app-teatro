"use client";

import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from "firebase/auth";
import { useEffect, useState } from "react";
import { authMessage } from "@/lib/auth-errors";
import { entrarConGoogleMismoDominio, firebaseAuth } from "@/lib/firebase/client";
import { reportAuthFailure } from "@/lib/report-client-error";
import { IconGoogle } from "./icons";
import { useToast } from "./toast";
import { Button } from "./ui";

const MARCA_REDIRECCION = "login-google-redireccion";

/** Ingreso con Google (Gmail). El resto entra con correo y contraseña. */
export function GoogleButton({ verb = "Continuar" }: { verb?: string }) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  // Tras un fallo se ofrece la segunda vía (por el dominio de la app), la que funciona en Edge.
  const [otraVia, setOtraVia] = useState(false);

  // Solo si de verdad se salió por redirección (marca puesta antes de irse): revisar el resultado mete un
  // marco invisible en la página, y hacerlo en cada carga chocaba con React mientras armaba la página.
  useEffect(() => {
    let volvio = false;
    try {
      volvio = sessionStorage.getItem(MARCA_REDIRECCION) === "1";
      sessionStorage.removeItem(MARCA_REDIRECCION);
    } catch {
      /* sin almacenamiento */
    }
    if (!volvio) return;
    getRedirectResult(firebaseAuth()).catch((err) => {
      reportAuthFailure("Google", err);
      toast.error("No se pudo entrar con Google", authMessage(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const proveedor = () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    return provider;
  };

  /** Segunda vía: la ventana de Google pasa por el dominio de la app (Edge, bloqueo entre sitios). */
  async function porMismoDominio() {
    setLoading(true);
    try {
      await entrarConGoogleMismoDominio(proveedor());
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "auth/popup-blocked") {
        toast.error(
          "El navegador bloqueó la ventana de Google",
          "Permite las ventanas emergentes para este sitio (ícono a la derecha de la barra de direcciones) y vuelve a intentar.",
        );
      } else if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        reportAuthFailure("Google", err);
        toast.error("No se pudo entrar con Google", `${authMessage(err)} También puedes entrar con tu correo y contraseña.`);
      }
      setLoading(false);
    }
  }

  async function go() {
    setLoading(true);
    const provider = proveedor();
    try {
      await signInWithPopup(firebaseAuth(), provider);
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Fallos típicos de Edge (protección contra rastreo / almacenamiento entre sitios): se reintenta
      // solo por el dominio de la app.
      if (code === "auth/network-request-failed" || code === "auth/internal-error" || code === "auth/web-storage-unsupported") {
        setOtraVia(true);
        await porMismoDominio();
        return;
      }
      // Solo donde no existen ventanas emergentes (apps dentro de otras). En Edge/Chrome la redirección
      // se pierde por el bloqueo de almacenamiento entre sitios: mejor pedir que permitan la ventana.
      if (code === "auth/operation-not-supported-in-this-environment") {
        try {
          sessionStorage.setItem(MARCA_REDIRECCION, "1");
        } catch {
          /* sin almacenamiento */
        }
        await signInWithRedirect(firebaseAuth(), provider);
        return;
      }
      if (code === "auth/popup-blocked") {
        toast.error(
          "El navegador bloqueó la ventana de Google",
          "Permite las ventanas emergentes para este sitio (ícono a la derecha de la barra de direcciones) y vuelve a tocar el botón.",
        );
        setLoading(false);
        return;
      }
      if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        reportAuthFailure("Google", err);
        toast.error("No se pudo entrar con Google", authMessage(err));
      }
      // Si la ventana se cerró sola (Edge a veces no deja que llegue la respuesta), se ofrece la otra vía.
      setOtraVia(true);
      setLoading(false);
    }
  }

  return (
    <>
      <Button className="w-full" onClick={go} loading={loading} icon={<IconGoogle />}>
        {verb} con Google
      </Button>
      {otraVia && (
        <button
          type="button"
          onClick={porMismoDominio}
          disabled={loading}
          className="mt-2 w-full text-center text-[13px] font-bold text-brand underline-offset-2 hover:underline disabled:opacity-50"
        >
          ¿No entró? Probar otra forma de entrar con Google
        </button>
      )}
      <div className="my-5 flex items-center gap-3 text-xs text-faint">
        <span className="h-px flex-1 bg-border" />o<span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}
