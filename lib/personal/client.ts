import type { PaginaGeo } from "@/lib/general/completar";
import type { Rect } from "@/lib/general/cuadricula";

export function bytesABase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

/** Pasa una celda de la vista previa a coordenadas del PDF para que la firma se inserte en servidor. */
export function rectEnPdf(geo: PaginaGeo, r: Rect) {
  const puntos = [geo.aPdf(r.x0, r.y0), geo.aPdf(r.x1, r.y0), geo.aPdf(r.x0, r.y1), geo.aPdf(r.x1, r.y1)];
  return {
    x0: Math.min(...puntos.map((p) => p[0])), x1: Math.max(...puntos.map((p) => p[0])),
    y0: Math.min(...puntos.map((p) => p[1])), y1: Math.max(...puntos.map((p) => p[1])),
    rotacion: Math.atan2(puntos[1][1] - puntos[0][1], puntos[1][0] - puntos[0][0]) * 180 / Math.PI,
  };
}
