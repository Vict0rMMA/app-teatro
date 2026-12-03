/**
 * Revisión del consolidado: encuentra lo que suele salir mal al llenarlo a mano.
 * Cada hallazgo dice la fila, el problema y, si la hay, una corrección sugerida. Solo son "seguras"
 * (se aplican solas con "Aplicar correcciones seguras") las de formato, espacios, tildes, formato del
 * centro de costos y el recálculo del total; lo ambiguo (AM/PM, cédulas, fechas, duplicados, cruces)
 * siempre lo decide una persona.
 */
import { clave, formatoCentro, hora12, horasEntre, leerLabor, limpiar, minutos, soloDigitos } from "./normalizar";
import { buscarPersona, enmascarar, type Persona } from "./personas";
import { LABORES, type Campo, type Combinacion, type Dependencia, type Fila, type Hallazgo, type Labor, type Tarifas } from "./tipos";

export interface Contexto {
  tarifas: Tarifas;
  dependencias: Dependencia[];
  /** directorio de personas guardadas (nombre + cédula), si está encendido */
  personas?: Persona[];
}

const OBLIGATORIOS: Array<[Campo, string]> = [
  ["nombre", "NOMBRE"],
  ["cedula", "CÉDULA"],
  ["dependencia", "FACULTAD/DEPENDENCIA"],
  ["fecha", "FECHA"],
  ["evento", "EVENTO"],
  ["labor", "LABOR REALIZADA"],
  ["inicio", "HORA INICIO"],
  ["final", "HORA FINAL"],
  ["horas", "HORAS TOTALES TRABAJADAS"],
  ["valorHora", "VALOR HORA"],
  ["total", "TOTAL A PAGAR POR EVENTO"],
  ["centroCostos", "CENTRO DE COSTOS"],
];

const vacio = (v: unknown) => v == null || (typeof v === "string" && limpiar(v) === "");
const igual = (a: number, b: number) => Math.abs(a - b) < 0.011;
const fmtHoras = (h: number) => (Number.isInteger(h) ? `${h} h` : `${String(h).replace(".", ",")} h`);
const fmtPesos = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;

/** Catálogo por nombre y alias normalizados. */
export function buscarDependencia(nombre: string, deps: Dependencia[]): Dependencia | null {
  const k = clave(nombre);
  if (!k) return null;
  const exacta = deps.find((d) => clave(d.nombre) === k || d.alias.some((a) => clave(a) === k));
  if (exacta) return exacta;
  // Sin puntuación ni palabras de enlace ("Coordinación de comunicaciones, mercadeo y publicidad"),
  // y tolerando letras mal leídas por Goodnotes: la más parecida, si es casi igual.
  const p = palabrasDep(nombre);
  if (!p.length) return null;
  let mejor: { d: Dependencia; s: number } | null = null;
  for (const d of deps)
    for (const n of [d.nombre, ...d.alias]) {
      const s = parecidoDep(p, palabrasDep(n));
      if (!mejor || s > mejor.s) mejor = { d, s };
    }
  return mejor && mejor.s >= 0.86 ? mejor.d : null;
}

const ENLACE = new Set(["de", "del", "la", "las", "el", "los", "y", "e", "en", "para", "a"]);
const palabrasDep = (v: string) =>
  clave(v)
    .replace(/[^a-z0-9ñ]+/g, " ")
    .split(" ")
    .filter((w) => w && !ENLACE.has(w));

/** 0…1 entre dos palabras (distancia de edición). */
function parecidoPalabra(a: string, b: string): number {
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** Parecido entre dos nombres de dependencia: cada palabra de uno con su mejor pareja en el otro (en ambos sentidos). */
function parecidoDep(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const lado = (x: string[], y: string[]) => x.reduce((s, w) => s + Math.max(...y.map((z) => parecidoPalabra(w, z))), 0) / x.length;
  return Math.min(lado(a, b), lado(b, a));
}

/** Combinaciones válidas de una dependencia: la principal y las alternas. */
export function combinaciones(d: Dependencia): Combinacion[] {
  return [{ centroCostos: d.centroCostos, cuenta: d.cuenta, proyecto: d.proyecto }, ...(d.variantes ?? [])];
}

/** La combinación del catálogo que más se parece a la de la fila (la principal si ninguna cuadra). */
export function combinacionDe(f: Pick<Fila, "centroCostos" | "cuenta" | "proyecto">, d: Dependencia): Combinacion {
  const filaC = { centroCostos: formatoCentro(f.centroCostos), cuenta: soloDigitos(f.cuenta), proyecto: soloDigitos(f.proyecto) };
  const puntos = (c: Combinacion) =>
    (filaC.centroCostos && filaC.centroCostos === c.centroCostos ? 1 : 0) + (filaC.cuenta && filaC.cuenta === c.cuenta ? 1 : 0) + (filaC.proyecto && filaC.proyecto === c.proyecto ? 1 : 0);
  return combinaciones(d).reduce((mejor, c) => (puntos(c) > puntos(mejor) ? c : mejor));
}

/** La variante más escrita de cada texto (por clave sin tildes ni mayúsculas). */
function variantes(filas: Fila[], campo: "nombre" | "evento" | "dependencia") {
  const grupos = new Map<string, Map<string, number>>();
  for (const f of filas) {
    const v = limpiar(f[campo]);
    if (!v) continue;
    const k = clave(v);
    const g = grupos.get(k) ?? new Map<string, number>();
    g.set(v, (g.get(v) ?? 0) + 1);
    grupos.set(k, g);
  }
  const elegida = new Map<string, string>();
  for (const [k, g] of grupos) {
    // la más usada; si empatan, la que tiene tildes o mayúscula inicial
    const orden = [...g.entries()].sort((a, b) => b[1] - a[1] || puntaje(b[0]) - puntaje(a[0]));
    elegida.set(k, orden[0][0]);
  }
  return elegida;
}
const puntaje = (s: string) => (/[áéíóúñÁÉÍÓÚÑ]/.test(s) ? 2 : 0) + (/^[A-ZÁÉÍÓÚÑ]/.test(s) ? 1 : 0);

/** Mayoría de un valor dentro de un grupo de filas: { valor → índices }. */
function agrupar<T>(items: Array<[string, T]>) {
  const m = new Map<string, T[]>();
  for (const [k, v] of items) {
    if (!k) continue;
    const l = m.get(k) ?? [];
    l.push(v);
    m.set(k, l);
  }
  return m;
}

const unDigito = (a: string, b: string) => a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1;

/** Cambia AM/PM de una hora "HH:mm". */
const otraMitad = (hhmm: string) => {
  const m = minutos(hhmm);
  const n = (m + 12 * 60) % (24 * 60);
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
};

/**
 * Para una hora final anterior a la de inicio: el AM/PM que cuadra con las horas totales.
 * Prefiere no cruzar medianoche, no usar "12:00 a. m." y horas de 6:00 a. m. en adelante.
 */
export function sugerirMeridiano(inicio: string, final: string, horas: number): { inicio: string; final: string } | null {
  const opciones = [
    { inicio, final: otraMitad(final) },
    { inicio: otraMitad(inicio), final },
    { inicio: otraMitad(inicio), final: otraMitad(final) },
  ].filter((o) => igual(horasEntre(o.inicio, o.final), horas));
  if (!opciones.length) return null;
  const costo = (o: { inicio: string; final: string }) =>
    (minutos(o.final) <= minutos(o.inicio) ? 4 : 0) + (o.final === "00:00" || o.inicio === "00:00" ? 2 : 0) + (minutos(o.inicio) < 6 * 60 ? 1 : 0);
  return opciones.sort((a, b) => costo(a) - costo(b))[0];
}

export function validar(filas: Fila[], ctx: Contexto): Hallazgo[] {
  const out: Hallazgo[] = [];
  const usados = new Map<string, number>();
  const add = (i: number, h: Omit<Hallazgo, "id" | "indice" | "fila" | "archivo">) => {
    const base = `${h.regla}:${i}`;
    const n = usados.get(base) ?? 0;
    usados.set(base, n + 1);
    out.push({ id: n ? `${base}:${n}` : base, indice: i, fila: filas[i].origen.fila, archivo: filas[i].origen.archivo, ...h });
  };

  const nombres = variantes(filas, "nombre");
  const eventos = variantes(filas, "evento");
  const depsArchivo = variantes(filas, "dependencia");

  filas.forEach((f, i) => {
    // ---- obligatorios ----
    const guardada = ctx.personas?.length ? buscarPersona(f.nombre, ctx.personas) : null;
    for (const [c, etiqueta] of OBLIGATORIOS) {
      const crudo = f.crudo?.[c];
      if (!vacio(f[c]) || crudo) continue;
      if (c === "cedula" && guardada)
        add(i, {
          columnas: ["cedula"],
          valor: "",
          problema: `Falta la cédula. Guardada para ${guardada.persona.nombre}: ${enmascarar(guardada.persona.cedula)}.`,
          sugerencia: { cedula: guardada.persona.cedula },
          segura: false,
          gravedad: "error",
          regla: "cedula-guardada",
        });
      else add(i, { columnas: [c], valor: "", problema: `Falta ${etiqueta}.`, segura: false, gravedad: "error", regla: "obligatorio" });
    }
    // Directorio: cédula distinta a la guardada y nombre mal escrito (nunca se cambia solo)
    if (guardada && f.cedula && guardada.tipo === "exacta" && guardada.persona.cedula !== f.cedula)
      add(i, {
        columnas: ["cedula"],
        valor: enmascarar(f.cedula),
        problema: `La cédula no es la guardada para ${guardada.persona.nombre} (${enmascarar(guardada.persona.cedula)}). Elige la correcta.`,
        sugerencia: { cedula: guardada.persona.cedula },
        segura: false,
        gravedad: "aviso",
        regla: "cedula-guardada",
      });
    if (guardada && guardada.tipo === "parecida" && limpiar(f.nombre) !== guardada.persona.nombre)
      add(i, {
        columnas: ["nombre"],
        valor: limpiar(f.nombre),
        problema: `¿Es ${guardada.persona.nombre}? Así está guardado en Personas.`,
        sugerencia: { nombre: guardada.persona.nombre, ...(!f.cedula ? { cedula: guardada.persona.cedula } : {}) },
        segura: false,
        gravedad: "aviso",
        regla: "nombre-guardado",
      });
    if (f.dependencia && !f.cuenta) add(i, { columnas: ["cuenta"], valor: "", problema: "Falta la CUENTA.", segura: false, gravedad: "aviso", regla: "obligatorio" });
    if (f.dependencia && !f.proyecto) add(i, { columnas: ["proyecto"], valor: "", problema: "Falta el PROYECTO.", segura: false, gravedad: "aviso", regla: "obligatorio" });

    // ---- texto: espacios, mayúsculas y tildes ----
    for (const [campo, mapa, etiqueta] of [
      ["nombre", nombres, "El nombre"],
      ["evento", eventos, "El evento"],
    ] as const) {
      const v = f[campo];
      if (!v) continue;
      const mejor = mapa.get(clave(v)) ?? limpiar(v);
      if (mejor !== v)
        add(i, {
          columnas: [campo],
          valor: v,
          problema: limpiar(v) === mejor ? `${etiqueta} tiene espacios de más.` : `${etiqueta} está escrito distinto en otras filas.`,
          sugerencia: { [campo]: mejor },
          segura: true,
          gravedad: "aviso",
          regla: "texto",
        });
    }

    // ---- dependencia ----
    if (f.dependencia) {
      const cat = buscarDependencia(f.dependencia, ctx.dependencias);
      const mejor = cat?.nombre ?? depsArchivo.get(clave(f.dependencia)) ?? limpiar(f.dependencia);
      if (mejor !== f.dependencia)
        add(i, {
          columnas: ["dependencia"],
          valor: f.dependencia,
          problema: cat ? "La dependencia está escrita distinto al catálogo." : "La dependencia está escrita distinto en otras filas.",
          sugerencia: { dependencia: mejor },
          segura: true,
          gravedad: "aviso",
          regla: "dependencia-texto",
        });
      if (!cat && ctx.dependencias.length)
        add(i, { columnas: ["dependencia"], valor: f.dependencia, problema: "Esta dependencia no está en el catálogo.", segura: false, gravedad: "aviso", regla: "dependencia-catalogo" });
      // datos del catálogo
      if (cat) {
        // Se compara con la combinación válida que más se parece (una dependencia puede tener varias).
        const c = combinacionDe(f, cat);
        const dif: Partial<Fila> = {};
        if (f.centroCostos && formatoCentro(f.centroCostos) !== c.centroCostos) dif.centroCostos = c.centroCostos;
        if (f.cuenta && soloDigitos(f.cuenta) !== c.cuenta && c.cuenta) dif.cuenta = c.cuenta;
        if (f.proyecto && soloDigitos(f.proyecto) !== c.proyecto && c.proyecto) dif.proyecto = c.proyecto;
        const cols = Object.keys(dif) as Campo[];
        if (cols.length)
          add(i, {
            columnas: cols,
            valor: cols.map((c) => f[c]).join(" · "),
            problema: `No coincide con el catálogo de ${cat.nombre}.`,
            sugerencia: dif,
            segura: false,
            gravedad: "error",
            regla: "dependencia-datos",
          });
        else if (!f.centroCostos || !f.cuenta || !f.proyecto) {
          const fal: Partial<Fila> = {};
          if (!f.centroCostos) fal.centroCostos = c.centroCostos;
          if (!f.cuenta && c.cuenta) fal.cuenta = c.cuenta;
          if (!f.proyecto && c.proyecto) fal.proyecto = c.proyecto;
          if (Object.keys(fal).length)
            add(i, { columnas: Object.keys(fal) as Campo[], valor: "", problema: `Se puede completar con el catálogo de ${cat.nombre}.`, sugerencia: fal, segura: true, gravedad: "aviso", regla: "dependencia-completar" });
        }
      }
    }

    // ---- labor ----
    if (f.labor) {
      const l = leerLabor(f.labor);
      if (!l)
        add(i, { columnas: ["labor"], valor: f.labor, problema: `La labor debe ser ${LABORES.join(", ")}.`, segura: false, gravedad: "error", regla: "labor" });
      else if (l !== f.labor)
        add(i, { columnas: ["labor"], valor: f.labor, problema: "La labor está escrita distinto.", sugerencia: { labor: l }, segura: true, gravedad: "aviso", regla: "labor" });
    }

    // ---- horas ----
    for (const c of ["inicio", "final"] as const) {
      const crudo = f.crudo?.[c];
      if (!f[c] && crudo) add(i, { columnas: [c], valor: crudo, problema: "No se entiende la hora.", segura: false, gravedad: "error", regla: "hora-ilegible" });
      else if (f[c] && crudo && crudo !== hora12(f[c]))
        add(i, { columnas: [c], valor: crudo, problema: `La hora está en otro formato (queda ${hora12(f[c])}).`, sugerencia: { [c]: f[c] }, segura: true, gravedad: "aviso", regla: "hora-formato" });
    }
    if (f.inicio && f.final) {
      const cruza = minutos(f.final) <= minutos(f.inicio);
      const real = horasEntre(f.inicio, f.final);
      if (f.medianoche)
        add(i, { columnas: ["final"], valor: "12:00 AM", problema: "Termina a medianoche (12:00 a. m.). Confirma que sí fue a esa hora.", segura: false, gravedad: "aviso", regla: "medianoche" });
      if (cruza && !f.medianoche && (f.horas == null || !igual(real, f.horas))) {
        const s = f.horas != null ? sugerirMeridiano(f.inicio, f.final, f.horas) : null;
        add(i, {
          columnas: s && s.inicio !== f.inicio ? ["inicio"] : ["final"],
          valor: `${hora12(f.inicio)} a ${hora12(f.final)}`,
          problema: s
            ? `La hora final es anterior a la de inicio. Con ${fmtHoras(f.horas!)} cuadra ${hora12(s.inicio)} a ${hora12(s.final)}.`
            : "La hora final es anterior a la de inicio. Revisa AM/PM.",
          sugerencia: s ? { inicio: s.inicio, final: s.final } : undefined,
          segura: false,
          gravedad: "error",
          regla: "hora-final-antes",
        });
      } else if (f.horas != null && !igual(real, f.horas)) {
        add(i, {
          columnas: ["horas", "inicio", "final"],
          valor: fmtHoras(f.horas),
          problema: `HORAS TOTALES (${fmtHoras(f.horas)}) no da con ${hora12(f.inicio)} a ${hora12(f.final)} (${fmtHoras(real)}).`,
          segura: false,
          gravedad: "error",
          regla: "horas-no-cuadran",
        });
      }
    }

    // ---- dinero ----
    const l = leerLabor(f.labor);
    if (l && f.valorHora != null && f.valorHora !== ctx.tarifas[l as Labor]) {
      const vh = ctx.tarifas[l as Labor];
      add(i, {
        columnas: ["valorHora"],
        valor: fmtPesos(f.valorHora),
        problema: `El valor hora de ${l} es ${fmtPesos(vh)}.`,
        sugerencia: { valorHora: vh, ...(f.horas != null ? { total: Math.round(f.horas * vh) } : {}) },
        segura: false,
        gravedad: "error",
        regla: "tarifa",
      });
    }
    if (f.horas != null && f.valorHora != null && f.total != null && !igual(f.total, f.horas * f.valorHora)) {
      const t = Math.round(f.horas * f.valorHora);
      add(i, { columnas: ["total"], valor: fmtPesos(f.total), problema: `El total debería ser ${fmtPesos(t)} (horas × valor hora).`, sugerencia: { total: t }, segura: true, gravedad: "error", regla: "total" });
    } else if (f.horas != null && f.valorHora != null && f.total == null && !f.crudo?.total) {
      add(i, { columnas: ["total"], valor: "", problema: "Falta el total; se calcula con horas × valor hora.", sugerencia: { total: Math.round(f.horas * f.valorHora) }, segura: true, gravedad: "aviso", regla: "total" });
    }
    for (const c of ["valorHora", "total"] as const) {
      if (f.crudo?.[c] && f[c] != null)
        add(i, { columnas: [c], valor: f.crudo[c]!, problema: "El valor está escrito como texto; queda como número con formato de pesos.", sugerencia: { [c]: f[c] }, segura: true, gravedad: "aviso", regla: "dinero-formato" });
    }

    // ---- cédula ----
    const crudoCed = f.crudo?.cedula;
    if (crudoCed && crudoCed !== f.cedula)
      add(i, { columnas: ["cedula"], valor: crudoCed, problema: "La cédula tiene puntos o espacios.", sugerencia: { cedula: f.cedula }, segura: true, gravedad: "aviso", regla: "cedula-formato" });
    if (f.cedula && (f.cedula.length < 6 || f.cedula.length > 11))
      add(i, { columnas: ["cedula"], valor: f.cedula, problema: `La cédula tiene ${f.cedula.length} dígitos (deben ser de 6 a 11).`, segura: false, gravedad: "error", regla: "cedula-longitud" });

    // ---- fecha ----
    if (!f.fecha && f.crudo?.fecha) add(i, { columnas: ["fecha"], valor: f.crudo.fecha, problema: "No se entiende la fecha.", segura: false, gravedad: "error", regla: "fecha-ilegible" });
    else if (f.fecha && f.fechaTexto)
      add(i, { columnas: ["fecha"], valor: f.crudo?.fecha ?? f.fecha, problema: "La fecha está escrita como texto; queda como fecha de Excel.", sugerencia: { fecha: f.fecha }, segura: true, gravedad: "aviso", regla: "fecha-texto" });

    // ---- centro de costos, cuenta, proyecto ----
    if (f.centroCostos) {
      const c = formatoCentro(f.centroCostos);
      if (c !== f.centroCostos)
        add(i, { columnas: ["centroCostos"], valor: f.centroCostos, problema: "El centro de costos tiene espacios.", sugerencia: { centroCostos: c }, segura: true, gravedad: "aviso", regla: "centro-formato" });
      if (!/^\d{8}-\d{6}$/.test(c))
        add(i, { columnas: ["centroCostos"], valor: f.centroCostos, problema: "El centro de costos debe ser ########-######.", segura: false, gravedad: "error", regla: "centro-formato" });
    }
    for (const c of ["cuenta", "proyecto"] as const) {
      if (!f[c]) continue;
      const d = soloDigitos(f[c]);
      if (d !== f[c])
        add(i, { columnas: [c], valor: f[c], problema: `${c === "cuenta" ? "La cuenta" : "El proyecto"} debe tener solo dígitos.`, sugerencia: { [c]: d }, segura: true, gravedad: "aviso", regla: `${c}-formato` });
    }
  });

  // ---- longitud de cuenta y proyecto fuera de lo normal ----
  for (const c of ["cuenta", "proyecto"] as const) {
    const distintos = [...new Set(filas.map((f) => soloDigitos(f[c])).filter(Boolean))];
    if (distintos.length < 3) continue;
    for (const v of distintos) {
      const otras = distintos.filter((x) => x !== v).map((x) => x.length);
      if (v.length > Math.max(...otras) || v.length < Math.min(...otras)) {
        filas.forEach((f, i) => {
          if (soloDigitos(f[c]) === v)
            add(i, {
              columnas: [c],
              valor: f[c],
              problema: `${c === "cuenta" ? "La cuenta" : "El proyecto"} tiene ${v.length} dígitos; las demás tienen entre ${Math.min(...otras)} y ${Math.max(...otras)}.`,
              segura: false,
              gravedad: "aviso",
              regla: `${c}-longitud`,
            });
        });
      }
    }
  }

  // ---- una dependencia con varios centros de costos / cuentas / proyectos ----
  const porDep = agrupar(filas.map((f, i) => [clave(f.dependencia), i] as [string, number]));
  for (const [, idx] of porDep) {
    const cat = buscarDependencia(filas[idx[0]].dependencia, ctx.dependencias);
    if (cat) continue; // con catálogo ya se comparó fila por fila
    for (const c of ["centroCostos", "cuenta", "proyecto"] as const) {
      const norm = (f: Fila) => (c === "centroCostos" ? formatoCentro(f[c]) : soloDigitos(f[c]));
      const valores = agrupar(idx.map((i) => [norm(filas[i]), i] as [string, number]));
      if (valores.size < 2) continue;
      const [mayor] = [...valores.entries()].sort((a, b) => b[1].length - a[1].length);
      for (const [v, lista] of valores) {
        if (v === mayor[0]) continue;
        for (const i of lista)
          add(i, {
            columnas: [c],
            valor: filas[i][c],
            problema: `Esta dependencia usa ${mayor[0]} en ${mayor[1].length} fila${mayor[1].length === 1 ? "" : "s"}.`,
            sugerencia: { [c]: mayor[0] },
            segura: false,
            gravedad: "error",
            regla: "dependencia-varios",
          });
      }
    }
  }

  // ---- duplicados exactos ----
  const vistos = new Map<string, number>();
  filas.forEach((f, i) => {
    if (!f.nombre && !f.cedula) return;
    const k = [f.cedula || clave(f.nombre), f.fecha, clave(f.evento), f.inicio, f.final].join("|");
    const prev = vistos.get(k);
    if (prev == null) vistos.set(k, i);
    else
      add(i, {
        columnas: ["nombre", "fecha", "evento"],
        valor: limpiar(f.nombre),
        problema: `Fila repetida: es igual a la fila ${filas[prev].origen.fila}${filas[prev].origen.archivo !== f.origen.archivo ? ` de ${filas[prev].origen.archivo}` : ""}.`,
        segura: false,
        gravedad: "error",
        regla: "duplicado",
      });
  });

  // ---- cédulas por nombre y nombres por cédula ----
  const porNombre = agrupar(filas.map((f, i) => [clave(f.nombre), i] as [string, number]));
  for (const [, idx] of porNombre) {
    const ceds = agrupar(idx.map((i) => [filas[i].cedula, i] as [string, number]));
    if (ceds.size < 2) continue;
    const [mayor] = [...ceds.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [ced, lista] of ceds) {
      if (ced === mayor[0]) continue;
      const unico = unDigito(ced, mayor[0]);
      const domina = mayor[1].length >= 3 && lista.length === 1;
      for (const i of lista)
        add(i, {
          columnas: ["cedula"],
          valor: ced,
          problema: unico
            ? `La cédula difiere en un dígito de ${mayor[0]}, que esta persona usa en ${mayor[1].length} fila${mayor[1].length === 1 ? "" : "s"}.`
            : domina
              ? `Esta persona usa ${mayor[0]} en ${mayor[1].length} filas; esta cédula no le corresponde.`
              : `${limpiar(filas[i].nombre)} aparece con varias cédulas (${[...ceds.keys()].join(", ")}).`,
          sugerencia: unico || domina ? { cedula: mayor[0] } : undefined,
          segura: false,
          gravedad: "error",
          regla: unico ? "cedula-un-digito" : domina ? "cedula-no-corresponde" : "nombre-varias-cedulas",
        });
    }
  }
  const porCedula = agrupar(filas.map((f, i) => [f.cedula, i] as [string, number]));
  for (const [ced, idx] of porCedula) {
    const nombresDistintos = [...new Set(idx.map((i) => clave(filas[i].nombre)).filter(Boolean))];
    if (nombresDistintos.length < 2) continue;
    const lista = [...new Set(idx.map((i) => limpiar(filas[i].nombre)))];
    for (const i of idx)
      if (clave(filas[i].nombre) !== clave(filas[idx[0]].nombre) || i === idx[0])
        add(i, { columnas: ["cedula", "nombre"], valor: ced, problema: `La cédula ${ced} está con varios nombres: ${lista.join(" / ")}.`, segura: false, gravedad: "error", regla: "cedula-varios-nombres" });
  }

  // ---- fechas fuera del mes dominante ----
  const meses = agrupar(filas.map((f, i) => [f.fecha.slice(0, 7), i] as [string, number]));
  if (meses.size > 1) {
    const [dominante] = [...meses.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [mes, idx] of meses)
      if (mes !== dominante[0])
        for (const i of idx)
          add(i, { columnas: ["fecha"], valor: filas[i].fecha, problema: `La fecha no es del mes del consolidado (${dominante[0]}).`, segura: false, gravedad: "aviso", regla: "fecha-mes" });
  }

  // ---- "Día 2" con la misma fecha que "Día 1" ----
  const diaDe = (e: string) => clave(e).match(/\bdia\s*(\d+)\b/);
  const porPersonaEvento = new Map<string, Array<{ dia: string; fecha: string; i: number }>>();
  filas.forEach((f, i) => {
    const d = diaDe(f.evento);
    if (!d || !f.fecha) return;
    const base = clave(f.evento).replace(/\bdia\s*\d+\b/, "").replace(/\s+/g, " ").trim();
    const k = `${f.cedula || clave(f.nombre)}|${base}`;
    const l = porPersonaEvento.get(k) ?? [];
    l.push({ dia: d[1], fecha: f.fecha, i });
    porPersonaEvento.set(k, l);
  });
  for (const l of porPersonaEvento.values())
    for (const a of l)
      for (const b of l)
        if (a.dia < b.dia && a.fecha === b.fecha)
          add(b.i, { columnas: ["fecha"], valor: filas[b.i].fecha, problema: `"Día ${b.dia}" tiene la misma fecha que "Día ${a.dia}".`, segura: false, gravedad: "aviso", regla: "fecha-dias" });

  // ---- cruces de horario de una misma persona el mismo día ----
  const porPersonaDia = agrupar(
    filas.map((f, i) => [f.inicio && f.final && f.fecha ? `${f.cedula || clave(f.nombre)}|${f.fecha}` : "", i] as [string, number]),
  );
  for (const [, idx] of porPersonaDia) {
    if (idx.length < 2) continue;
    const tramo = (i: number) => {
      const a = minutos(filas[i].inicio);
      let b = minutos(filas[i].final);
      if (b <= a) b += 24 * 60;
      return [a, b] as const;
    };
    const cruces = new Set<number>();
    for (let x = 0; x < idx.length; x++)
      for (let y = x + 1; y < idx.length; y++) {
        const [i, j] = [idx[x], idx[y]];
        if (clave(filas[i].evento) === clave(filas[j].evento)) continue;
        const [a1, b1] = tramo(i);
        const [a2, b2] = tramo(j);
        if (a1 < b2 && a2 < b1) cruces.add(i).add(j);
      }
    if (!cruces.size) continue;
    const lista = [...cruces];
    const f0 = filas[lista[0]];
    add(lista[0], {
      columnas: ["inicio", "final"],
      valor: limpiar(f0.nombre),
      problema: `${limpiar(f0.nombre)} tiene horarios que se cruzan el ${f0.fecha.split("-").reverse().join("/")}: ${lista
        .map((i) => `${limpiar(filas[i].evento)} (${hora12(filas[i].inicio)}–${hora12(filas[i].final)}, fila ${filas[i].origen.fila})`)
        .join("; ")}.`,
      segura: false,
      gravedad: "aviso",
      regla: "cruce",
    });
  }

  // ---- lo que no se leyó claro de una planilla escrita a mano ----
  filas.forEach((f, i) => {
    if (f.lecturaDudosa)
      add(i, { columnas: ["inicio", "final", "horas"], valor: `${hora12(f.inicio)} a ${hora12(f.final)} · ${f.horas ?? "?"} h`, problema: `${f.lecturaDudosa} Compáralo con la planilla.`, segura: false, gravedad: "aviso", regla: "lectura-dudosa" });
  });

  // ---- filas fuera de lugar ----
  filas.forEach((f, i) => {
    if (f.aparte)
      add(i, { columnas: ["nombre"], valor: limpiar(f.nombre), problema: "Esta fila está separada del resto (después de filas vacías al final).", segura: false, gravedad: "aviso", regla: "fuera-de-lugar" });
  });

  return out;
}

/** Aplica las sugerencias de los hallazgos elegidos (y quita las filas marcadas para quitar). */
export function aplicar(filas: Fila[], hallazgos: Hallazgo[], quitar: Set<number> = new Set()): Fila[] {
  const cambios = new Map<number, Partial<Fila>>();
  for (const h of hallazgos) {
    if (!h.sugerencia) continue;
    cambios.set(h.indice, { ...(cambios.get(h.indice) ?? {}), ...h.sugerencia });
  }
  return filas.flatMap((f, i) => {
    if (quitar.has(i)) return [];
    const c = cambios.get(i);
    if (!c) return [f];
    const crudo = { ...(f.crudo ?? {}) };
    for (const k of Object.keys(c) as Campo[]) delete crudo[k];
    const g: Fila = { ...f, ...c, crudo, corregida: true };
    if ("fecha" in c) g.fechaTexto = false;
    if ("final" in c || "inicio" in c) g.medianoche = false;
    return [g];
  });
}

/** Solo las correcciones seguras. */
export const seguras = (h: Hallazgo[]) => h.filter((x) => x.segura && x.sugerencia);
