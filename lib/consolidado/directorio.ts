/**
 * Nombres y cédulas exactos para lo que se leyó escrito a mano (planilla OPC de Goodnotes): se buscan en
 * los otros archivos subidos (REGISTRO, Excel o consolidado), que traen el dato escrito a máquina.
 * Solo en memoria, durante el armado; no se guarda nada.
 */
import { similitud } from "../general/emparejar";
import { clave, limpiar } from "./normalizar";
import type { Fila } from "./tipos";

const PALABRAS_MINUSCULA = new Set(["de", "del", "la", "las", "los", "y"]);

/**
 * Nombre reconocido a mano → nombre presentable: separa palabras pegadas ("SaraTobonCano") y pone
 * mayúscula inicial ("laura Gil" → "Laura Gil"), sin tocar las letras de en medio.
 */
export function nombreLeido(v: string): string {
  return limpiar(v.replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, "$1 $2"))
    .split(" ")
    .map((w, i) => (i > 0 && PALABRAS_MINUSCULA.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Cédula que no parece bien leída: muy corta o larga, o con ceros de relleno al inicio. */
export const cedulaDudosa = (c: string) => !c || c.length < 6 || c.length > 11 || /^0{2,}/.test(c);

/** Cifras distintas entre dos cédulas del mismo largo (o Infinity). */
/** Distancia de edición (cambiar, quitar o agregar un carácter); Infinity si falta alguno. */
function edicion(a: string, b: string): number {
  if (!a || !b) return Infinity;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** Cifras distintas entre dos cédulas (también si se comió o agregó una cifra). */
const diferencia = (a: string, b: string) => edicion(a, b);

const palabras = (v: string) =>
  clave(v)
    .replace(/[^a-zñ ]/g, " ")
    .split(" ")
    .filter((w) => w.length >= 2 && !["de", "del", "la", "las", "los", "y"].includes(w));
const parecida = (a: string, b: string) => 1 - edicion(a, b) / Math.max(a.length, b.length, 1);

/**
 * Los dos apellidos de la persona guardada aparecen (casi iguales) en lo leído, en orden: "Dobin Andres Soto
 * Parodi" ↔ "Dubin Andrés Soto Parodi". Así un primer nombre mal leído no impide reconocerla.
 */
function mismosApellidos(leido: string, guardado: string): boolean {
  const l = palabras(leido);
  const g = palabras(guardado);
  if (g.length < 3 || l.length < 2) return false;
  const [a1, a2] = g.slice(-2);
  for (let i = 0; i + 1 < l.length; i++) if (parecida(l[i], a1) >= 0.8 && parecida(l[i + 1], a2) >= 0.8) return true;
  return false;
}
/** Primer nombre parecido (tolera letras mal leídas). */
const mismoPrimerNombre = (leido: string, guardado: string) => {
  const [l] = palabras(leido);
  const [g] = palabras(guardado);
  return !!l && !!g && parecida(l, g) >= 0.5;
};

/**
 * Corrige las filas leídas a mano con las personas de los demás archivos: si la cédula coincide (o casi)
 * o el nombre se parece mucho, se toman el nombre y la cédula de allá. Las que no aparecen se marcan.
 */
export function corregirConConocidas(leidas: Fila[], conocidas: Fila[]): { filas: Fila[]; corregidas: number } {
  const personas = new Map<string, { nombre: string; cedula: string; fuente: string }>();
  for (const f of conocidas) {
    const k = clave(f.nombre);
    if (!k) continue;
    const prev = personas.get(k);
    // lo de la base de Personas manda sobre un archivo (es lo revisado)
    const fuente = f.origen?.archivo || "archivo subido";
    if (!prev || (!prev.cedula && f.cedula) || (fuente === "Personas" && prev.fuente !== "Personas"))
      personas.set(k, { nombre: limpiar(f.nombre), cedula: f.cedula, fuente });
  }
  const lista = [...personas.values()];
  let corregidas = 0;
  const filas = leidas.map((f) => {
    // Única persona guardada con esos dos apellidos: se reconoce aunque el nombre se lea muy distinto (y se pide confirmar).
    const porApellidos = lista.filter((p) => mismosApellidos(f.nombre, p.nombre));
    let mejor: { p: (typeof lista)[number]; s: number } | null = null;
    for (const p of lista) {
      const s = similitud(f.nombre, p.nombre);
      const d = diferencia(f.cedula, p.cedula);
      const apellidos = mismosApellidos(f.nombre, p.nombre);
      // la cédula manda: igual o con 1–2 cifras mal leídas (o una de más o de menos), y un nombre que se parezca algo;
      // con los dos apellidos iguales basta que el primer nombre o la cédula se parezcan
      const puntaje =
        d === 0
          ? 2 + s
          : d <= 2 && (s >= 0.45 || apellidos)
            ? 1.5 + s
            : apellidos && (mismoPrimerNombre(f.nombre, p.nombre) || d <= 3)
              ? 1.2 + s
              : apellidos && porApellidos.length === 1 && (!f.cedula || d <= 3)
                ? 1 + s
                : s;
      if (!mejor || puntaje > mejor.s) mejor = { p, s: puntaje };
    }
    if (mejor && mejor.s >= 0.72) {
      const cambio = mejor.p.nombre !== f.nombre || (!!mejor.p.cedula && mejor.p.cedula !== f.cedula);
      if (cambio) corregidas++;
      const soloApellidos = mejor.s < 1.2 && mejor.s >= 1 && diferencia(f.cedula, mejor.p.cedula) > 0;
      const otraNota = [(f.lecturaDudosa ?? "").replace(/La cédula no se leyó bien\.\s*/, "").trim(), soloApellidos ? `Reconocido por los apellidos (se leyó "${f.nombre}"): confírmalo.` : ""]
        .filter(Boolean)
        .join(" ");
      return {
        ...f,
        nombre: mejor.p.nombre,
        cedula: mejor.p.cedula || f.cedula,
        lecturaDudosa: otraNota || undefined,
        ...(cambio ? { corregida: true, corregidaCon: { fuente: mejor.p.fuente, nombre: f.nombre, cedula: f.cedula } } : {}),
      };
    }
    if (!lista.length) return f;
    const nota = "No está en Personas ni en el REGISTRO o Excel subido: revisa nombre y cédula.";
    return { ...f, lecturaDudosa: [f.lecturaDudosa, nota].filter(Boolean).join(" ") };
  });
  return { filas, corregidas };
}

/**
 * Dos lecturas de la misma hoja (Gemini y Goodnotes): para cada persona, si las cédulas no coinciden se
 * deja la primera y se marca la fila con las dos opciones. Si una lectura no trae cédula, se usa la otra.
 */
export function contrastarCedulas(filas: Fila[], otras: Fila[]): Fila[] {
  return filas.map((f) => {
    let mejor: { o: Fila; s: number } | null = null;
    for (const o of otras) {
      const s = similitud(f.nombre, o.nombre);
      if (!mejor || s > mejor.s) mejor = { o, s };
    }
    if (!mejor || mejor.s < 0.6) return f;
    const otra = mejor.o.cedula;
    if (!f.cedula && otra && !cedulaDudosa(otra)) return { ...f, cedula: otra };
    if (!otra || otra === f.cedula || cedulaDudosa(otra)) return f;
    const nota = `La cédula se lee como ${f.cedula} o ${otra}: confírmala con la planilla.`;
    return { ...f, lecturaDudosa: [f.lecturaDudosa, nota].filter(Boolean).join(" ") };
  });
}
