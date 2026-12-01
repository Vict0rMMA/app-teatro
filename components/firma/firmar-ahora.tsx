"use client";

import { useRef, useState } from "react";
import { Button } from "../ui";
import { SignatureCanvas, type SignatureCanvasHandle } from "./signature-canvas";

/**
 * La persona firma SU fila en el equipo (dedo, lápiz o mouse) en ese momento. La firma va solo en su
 * casilla de esta planilla; al descargar se guarda junto a esa planilla (Historial de hojas) y nunca se
 * usa en otra. Se usa en la Planilla Teatro y en la OPC.
 */
export function FirmarAhora({ nombre, onListo, onCancelar }: { nombre: string; onListo: (png: Uint8Array | null) => void; onCancelar: () => void }) {
  const lienzo = useRef<SignatureCanvasHandle>(null);
  const [vacio, setVacio] = useState(true);
  return (
    <div>
      <p className="text-[13px] text-muted">
        {nombre ? <span className="font-bold text-fg">{nombre}</span> : "La persona"} firma aquí con el dedo o el lápiz. Va solo en esta planilla.
      </p>
      <div className="mt-3 rounded-box border border-border bg-white">
        <SignatureCanvas ref={lienzo} height={190} onChange={(e) => setVacio(e)} />
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <Button type="button" onClick={() => lienzo.current?.undo()}>
            Deshacer
          </Button>
          <Button type="button" onClick={() => lienzo.current?.clear()}>
            Borrar
          </Button>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={vacio}
            onClick={async () => {
              const blob = await lienzo.current?.toPng();
              onListo(blob ? new Uint8Array(await blob.arrayBuffer()) : null);
            }}
          >
            Guardar firma
          </Button>
        </div>
      </div>
    </div>
  );
}
