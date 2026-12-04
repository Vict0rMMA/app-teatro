"use client";

import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from "firebase/auth";
import { useEffect, useState } from "react";
import { authMessage } from "@/lib/auth-errors";
import { firebaseAuth } from "@/lib/firebase/client";
import { reportAuthFailure } from "@/lib/report-client-error";
import { IconGoogle } from "./icons";
import { useToast } from "./toast";
import { Button } from "./ui";

/** Ingreso con Google (Gmail). El resto entra con correo y contraseña. */
export function GoogleButton({ verb = "Continuar" }: { verb?: string }) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);

  // Si alguna vez se entró por redirección (navegadores sin ventanas emergentes), se procesa al volver.
  useEffect(() => {
    getRedirectResult(firebaseAuth()).catch((err) => {
      reportAuthFailure("Google", err);
      toast.error("No se pudo entrar con Google", authMessage(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function go() {
    setLoading(true);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await signInWithPopup(firebaseAuth(), provider);
    } catch (err) {
      const code = (err as { code?: string }).code;
      // Solo donde no existen ventanas emergentes (apps dentro de otras). En Edge/Chrome la redirección
      // se pierde por el bloqueo de almacenamiento entre sitios: mejor pedir que permitan la ventana.
      if (code === "auth/operation-not-supported-in-this-environment") {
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
      setLoading(false);
    }
  }

  return (
    <>
      <Button className="w-full" onClick={go} loading={loading} icon={<IconGoogle />}>
        {verb} con Google
      </Button>
      <div className="my-5 flex items-center gap-3 text-xs text-faint">
        <span className="h-px flex-1 bg-border" />o<span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}
