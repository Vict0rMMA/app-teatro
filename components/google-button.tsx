"use client";

import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect } from "firebase/auth";
import { useEffect, useState } from "react";
import { authMessage } from "@/lib/auth-errors";
import { firebaseAuth } from "@/lib/firebase/client";
import { reportAuthFailure } from "@/lib/report-client-error";
import { IconGoogle } from "./icons";
import { useToast } from "./toast";
import { Button } from "./ui";

const FLAG = "google-redirect-pendiente";
const guardar = (v: boolean) => {
  try {
    if (v) sessionStorage.setItem(FLAG, "1");
    else sessionStorage.removeItem(FLAG);
  } catch {
    /* sin sessionStorage */
  }
};
const habia = () => {
  try {
    return sessionStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
};

/** Ingreso con Google (Gmail). El resto entra con correo y contraseña. */
export function GoogleButton({ verb = "Continuar" }: { verb?: string }) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);

  // Si Google redirigió a esta página, procesa el resultado y MUESTRA el error: antes, si el navegador (Edge con
  // prevención de seguimiento, por ejemplo) bloqueaba el almacenamiento, volvía al login sin decir nada.
  useEffect(() => {
    const auth = firebaseAuth();
    const pendiente = habia();
    getRedirectResult(auth)
      .then((r) => {
        if (!r && pendiente && !auth.currentUser) {
          toast.error("No se pudo entrar con Google", authMessage({ code: "auth/web-storage-unsupported" }));
        }
      })
      .catch((err) => {
        reportAuthFailure("Google", err);
        toast.error("No se pudo entrar con Google", authMessage(err));
      })
      .finally(() => {
        setLoading(false);
        guardar(false);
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
      // Ventana bloqueada: se intenta por redirección; si el navegador bloquea también el almacenamiento,
      // al volver se avisa con instrucciones (efecto de arriba) en lugar de quedar en silencio.
      if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
        guardar(true);
        try {
          await signInWithRedirect(firebaseAuth(), provider);
        } catch (e) {
          guardar(false);
          reportAuthFailure("Google", e);
          toast.error("No se pudo entrar con Google", authMessage(e));
          setLoading(false);
        }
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
