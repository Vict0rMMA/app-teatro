"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { Button, Modal } from "./ui";

interface Pregunta {
  titulo: string;
  texto?: ReactNode;
  /** texto del botón que confirma */
  si: string;
  peligro?: boolean;
}

/**
 * Confirmación con el diseño de la app (en vez del aviso del navegador).
 * `const [confirmar, ventana] = useConfirmar();` → `if (await confirmar({...})) …` y `{ventana}` en el JSX.
 */
export function useConfirmar(): [(p: Pregunta) => Promise<boolean>, ReactNode] {
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);
  const responder = useCallback((v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setPregunta(null);
  }, []);
  const confirmar = useCallback((p: Pregunta) => {
    resolver.current?.(false);
    setPregunta(p);
    return new Promise<boolean>((r) => (resolver.current = r));
  }, []);
  const ventana = (
    <Modal
      open={!!pregunta}
      onClose={() => responder(false)}
      title={pregunta?.titulo ?? ""}
      footer={
        <>
          <Button variant="ghost" onClick={() => responder(false)}>
            Cancelar
          </Button>
          <Button variant={pregunta?.peligro ? "danger" : "primary"} onClick={() => responder(true)} autoFocus>
            {pregunta?.si}
          </Button>
        </>
      }
    >
      {pregunta?.texto && <div className="text-[14px] text-muted">{pregunta.texto}</div>}
    </Modal>
  );
  return [confirmar, ventana];
}
