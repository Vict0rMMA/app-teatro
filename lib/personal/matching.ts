import { nombreNorm } from "@/lib/personal";

export interface PersonaCoincidencia { id: string; nombre: string; nombreNorm: string }
export type ResultadoCoincidencia = { estado: "unica"; persona: PersonaCoincidencia } | { estado: "ambigua"; personas: PersonaCoincidencia[] } | { estado: "sin-firma" };

/** Solo autocompleta coincidencias exactas; una colisión requiere que la persona elija. */
export function coincidirNombre(nombre: string, base: PersonaCoincidencia[]): ResultadoCoincidencia {
  const clave = nombreNorm(nombre);
  if (!clave) return { estado: "sin-firma" };
  const personas = base.filter((p) => p.nombreNorm === clave);
  if (personas.length === 1) return { estado: "unica", persona: personas[0] };
  if (personas.length > 1) return { estado: "ambigua", personas };
  return { estado: "sin-firma" };
}
