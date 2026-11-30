"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "@/components/auth-provider";
import { usePermisos } from "@/components/permisos";
import { saveBlob } from "@/components/hooks";
import { guardarEnHistorial } from "@/lib/hojas-cliente";
import { borrarBorrador, guardarBorrador, leerBorrador } from "@/lib/borrador";
import { IconAlert, IconCheck, IconDownload, IconFile, IconUpload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { BotonOtraLetra, Paso, PasosSiguientes, SubidaArchivo } from "@/components/pasos";
import { Button, Field, Input, Notice, PageHeader, Select, cx } from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";
import { FIRMA_MAX_BYTES } from "@/components/firma/image-tools";
import { emparejar } from "@/lib/general/emparejar";
import { analizar, extraerFirmas, vistaPrevia, type Pagina } from "@/lib/general/navegador";
import {
  horaPlanilla,
  horasBase,
  pesosPlanilla,
  planificar,
  valoresFila,
  type FilaElegida,
  type Opciones,
  type PaginaGeo,
  type PersonaRegistro,
  type Rol,
  type Trazo,
  type Valores,
} from "@/lib/general/completar";
import { formatMiles, normalize, titleCase } from "@/lib/format";
import { CAMPOS_ENCABEZADO, type CampoEncabezado } from "@/lib/general/cuadricula";
import { moda } from "@/lib/registro/calculo";
import { withDefaults } from "@/lib/schemas";
import { coincidirNombre, type PersonaCoincidencia } from "@/lib/personal/matching";
import { bytesABase64, rectEnPdf } from "@/lib/personal/client";

const MAX = 10 * 1024 * 1024;
/** Título pequeño encima de cada control de la fila. */
/** Los controles no heredan la negrilla ni las mayúsculas del título. */
const NORMAL = "font-normal normal-case tracking-normal";
const ETIQUETA = "flex flex-col gap-1 text-[11px] font-bold uppercase tracking-[0.05em] text-muted";
const FUENTES = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"];
/** Nombre de cada letra tal como lo ve Word (van incrustadas en el .docx). */
const NOMBRES_FUENTES = ["Patrick Hand", "Gochi Hand"];

const ROLES: Array<{ id: Rol; label: string }> = [
  { id: "A", label: "A · acomodador" },
  { id: "AC", label: "AC · apoyo" },
  { id: "C", label: "C · coordinador" },
  { id: "G", label: "Coord. general · se escribe A, con horas de coordinador" },
];

interface FilaUI {
  pagina: number;
  fila: number;
  persona: boolean;
  /** índice de su persona en el REGISTRO del coordinador; -1 = no está (se usa el cargo) */
  enRegistro: number;
  rol: Rol;
  horas: string;
  conFirma: boolean;
  yaLlena: boolean;
  /** texto reconocido del nombre (Goodnotes), para emparejar */
  texto: string;
  /** corrección hecha en la app: se tapa lo escrito en esa celda y se escribe esto (cédula y teléfono no se guardan) */
  corr?: { nombre?: string; cedula?: string; telefono?: string };
}

const COLS_CORREGIBLES = ["nombre", "cedula", "telefono"] as const;

/** Lo que se guarda en el equipo para no perder el avance (sin cédulas ni celulares del REGISTRO). */
interface Borrador {
  hoja: { nombre: string; bytes: Uint8Array };
  filas: FilaUI[];
  registro: RegistroCoord | null;
  citacion: string;
  evento: string;
  fecha: string;
  horaEvento: string;
  llenarEncabezado: boolean;
  salida: string;
  valorHora: string;
  semilla: number;
}

interface RegistroCoord {
  nombre: string;
  personas: PersonaRegistro[];
  horaCitacion: string | null;
  /** salida más común del REGISTRO (para saber quién tuvo horas especiales) */
  salida: string | null;
}

/**
 * Foto → JPEG de máximo 3200 px por lado. Convierte HEIC (iPhone/iPad) u otros formatos que el
 * navegador sepa abrir, y evita fotos enormes que llenan la memoria del iPad.
 */
async function fotoComoJpeg(f: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(f).catch(() => {
    throw new Error("No se pudo abrir la foto. Tómala de nuevo o expórtala como JPG.");
  });
  const k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const blob = await new Promise<Blob>((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error("foto"))), "image/jpeg", 0.9));
  c.width = 0;
  c.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

function parseHoras(s: string): number | null {
  const n = Number(s.replace(",", "."));
  return s.trim() && Number.isFinite(n) && n > 0 && n <= 24 ? n : null;
}

/** Empareja las filas de la hoja con el REGISTRO y marca a la coordinadora general (la última sin pareja). */
function conEmparejamiento(filas: FilaUI[], registro: RegistroCoord | null): FilaUI[] {
  const parejas = registro ? emparejar(filas.map((f) => (f.persona ? f.texto : null)), registro.personas.map((p) => p.nombre)) : filas.map(() => -1);
  const out = filas.map((f, i) => ({ ...f, enRegistro: parejas[i], rol: "A" as Rol }));
  const ultima = [...out].reverse().find((f) => f.persona);
  if (ultima && ultima.enRegistro < 0) ultima.rol = "G";
  return out;
}

export default function CoordinacionGeneralPage() {
  const { profile, user } = useSession();
  const { puede } = usePermisos();
  const toast = useToast();
  const defaults = withDefaults(profile.defaults);

  const [hoja, setHoja] = useState<{ nombre: string; bytes: Uint8Array } | null>(null);
  const [paginas, setPaginas] = useState<Pagina[] | null>(null);
  const [filas, setFilas] = useState<FilaUI[]>([]);
  const [registro, setRegistro] = useState<RegistroCoord | null>(null);
  const [leyendo, setLeyendo] = useState<"" | "hoja" | "registro">("");
  const [error, setError] = useState("");
  const [citacion, setCitacion] = useState("");
  // Encabezado: se escribe solo donde la hoja lo trae vacío (las firmas de coordinadores, nunca).
  const [evento, setEvento] = useState("");
  const [fecha, setFecha] = useState("");
  const [horaEvento, setHoraEvento] = useState("");
  const [llenarEncabezado, setLlenarEncabezado] = useState(true);
  const [salida, setSalida] = useState("");
  const [valorHora, setValorHora] = useState(formatMiles(defaults.valorHora));
  const [verVacias, setVerVacias] = useState(false);
  const [completarFirmas, setCompletarFirmas] = useState(false);
  const [completarCedula, setCompletarCedula] = useState(false);
  const [completarTelefono, setCompletarTelefono] = useState(false);
  const [basePersonal, setBasePersonal] = useState<Array<PersonaCoincidencia & { firma: string; updatedAt: number; cedula?: string; telefono?: string }>>([]);
  const [baseCargada, setBaseCargada] = useState(false);
  const [firmaPorFila, setFirmaPorFila] = useState<Record<number, string>>({});
  const [guardarFirmaFila, setGuardarFirmaFila] = useState<Record<number, boolean>>({});
  const [generando, setGenerando] = useState<"" | "pdf" | "word">("");
  const [previa, setPrevia] = useState<string[] | null>(null);
  // Último PDF de la vista previa: "Abrir en Goodnotes" lo comparte al instante (Safari exige que sea
  // justo después del toque; si se armara en ese momento, el iPad no abriría el menú).
  const ultimoPdf = useRef<{ clave: string; out: Uint8Array } | null>(null);
  const [puedeCompartir, setPuedeCompartir] = useState(false);
  useEffect(() => {
    try {
      const prueba = new File([new Uint8Array(1)], "a.pdf", { type: "application/pdf" });
      setPuedeCompartir(!!navigator.canShare?.({ files: [prueba] }));
    } catch {
      setPuedeCompartir(false);
    }
  }, []);
  const [actualizando, setActualizando] = useState(false);
  const [fuentes, setFuentes] = useState<Uint8Array[] | null>(null);
  // Misma semilla para la vista previa y la descarga: se descarga exactamente lo que se ve.
  const [semilla, setSemilla] = useState(() => Math.floor(Math.random() * 2 ** 31));

  async function cargarBasePersonal(): Promise<Array<PersonaCoincidencia & { firma: string; updatedAt: number; cedula?: string; telefono?: string }>> {
    const res = await apiFetch("/api/personal");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "No se pudo cargar la base de firmas.");
    const personas = data.personas ?? [];
    setBasePersonal(personas);
    setBaseCargada(true);
    return personas;
  }

  const nombreParaFirma = (f: FilaUI) => f.corr?.nombre?.trim() || f.texto || (f.enRegistro >= 0 ? registro?.personas[f.enRegistro]?.nombre ?? "" : "");
  const coincidenciaFirma = (f: FilaUI, base = basePersonal) => coincidirNombre(nombreParaFirma(f), base);
  const idFirmaFila = (i: number, f: FilaUI, base = basePersonal) => {
    const match = coincidenciaFirma(f, base);
    return Object.prototype.hasOwnProperty.call(firmaPorFila, i) ? firmaPorFila[i] : match.estado === "unica" ? match.persona.id : "";
  };

  // ---- Borrador: lo que se lleva sobrevive a recargar, cerrar la pestaña o que la app se actualice ----
  // Solo en este equipo (12 h). Del REGISTRO se guarda nombre, cargo y horas: nunca cédulas ni celulares.
  const claveBorrador = `completar:${user.uid}`;
  const [restaurado, setRestaurado] = useState(false);
  const [recuperado, setRecuperado] = useState(false);
  useEffect(() => {
    let vivo = true;
    void leerBorrador<Borrador>(claveBorrador)
      .then(async (b) => {
        if (!b || !vivo) return;
        setLeyendo("hoja");
        const pags = await analizar(b.hoja.bytes).catch(() => null);
        if (!vivo || !pags?.length) return;
        setHoja(b.hoja);
        setPaginas(pags);
        setFilas(b.filas);
        setRegistro(b.registro);
        setCitacion(b.citacion);
        setEvento(b.evento);
        setFecha(b.fecha);
        setHoraEvento(b.horaEvento);
        setLlenarEncabezado(b.llenarEncabezado);
        setSalida(b.salida);
        setValorHora(b.valorHora);
        setSemilla(b.semilla);
        setRecuperado(true);
      })
      .finally(() => {
        if (!vivo) return;
        setLeyendo("");
        setRestaurado(true);
      });
    return () => {
      vivo = false;
    };
  }, [claveBorrador]);
  useEffect(() => {
    if (!restaurado) return; // no pisar el borrador antes de leerlo
    const t = window.setTimeout(() => {
      if (!hoja) return void borrarBorrador(claveBorrador);
      const reg = registro && {
        ...registro,
        personas: registro.personas.map((p) => ({ nombre: p.nombre, cargo: p.cargo, llegada: p.llegada, salida: p.salida, horas: p.horas, valor: p.valor })),
      };
      void guardarBorrador<Borrador>(claveBorrador, {
        hoja,
        filas: filas.map((f) => (f.corr ? { ...f, corr: f.corr.nombre ? { nombre: f.corr.nombre } : undefined } : f)),
        registro: reg, citacion, evento, fecha, horaEvento, llenarEncabezado, salida, valorHora, semilla });
    }, 500);
    return () => window.clearTimeout(t);
  }, [restaurado, claveBorrador, hoja, filas, registro, citacion, evento, fecha, horaEvento, llenarEncabezado, salida, valorHora, semilla]);

  function empezarDeNuevo() {
    setHoja(null);
    setPaginas(null);
    setFilas([]);
    setRegistro(null);
    setCitacion("");
    setEvento("");
    setFecha("");
    setHoraEvento("");
    setLlenarEncabezado(true);
    setSalida("");
    setValorHora(formatMiles(defaults.valorHora));
    setPrevia(null);
    setError("");
    setRecuperado(false);
    setSemilla(Math.floor(Math.random() * 2 ** 31));
    void borrarBorrador(claveBorrador);
  }

  // Las letras manuscritas se piden una sola vez (y quedan en caché del navegador).
  useEffect(() => {
    void Promise.all(FUENTES.map((f) => fetch(`/fonts/manuscrita/${f}`).then((r) => r.arrayBuffer()))).then((b) => setFuentes(b.map((x) => new Uint8Array(x))));
  }, []);

  async function elegirHoja(f: File | null | undefined) {
    if (!f) return;
    setError("");
    setGuardarFirmaFila({});
    setRecuperado(false);
    setPrevia(null);
    setSemilla(Math.floor(Math.random() * 2 ** 31));
    const esPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    const esImagen = f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif)$/i.test(f.name);
    if (!esPdf && !esImagen) return setError("La hoja firmada debe ser PDF o una foto.");
    if (f.size > MAX) return setError("El archivo supera 10 MB.");
    setLeyendo("hoja");
    try {
      let bytes: Uint8Array;
      if (esPdf) bytes = new Uint8Array(await f.arrayBuffer());
      else {
        const foto = await fotoComoJpeg(f);
        bytes = await (await import("@/lib/general/escribir")).imagenAPdf(foto, "image/jpeg");
      }
      const pags = await analizar(bytes);
      if (!pags.length) throw new Error("No se reconoció la tabla; sube el PDF sin recortar.");
      const lista: FilaUI[] = [];
      pags.forEach((p, i) =>
        p.tabla.filas.forEach((f2, j) =>
          lista.push({ pagina: i, fila: j, persona: f2.conNombre && !f2.yaLlena, enRegistro: -1, rol: "A", horas: "", conFirma: f2.conFirma, yaLlena: f2.yaLlena, texto: p.textos[j] ?? "" }),
        ),
      );
      setHoja({ nombre: f.name.replace(/\.[^.]+$/, ""), bytes });
      setPaginas(pags);
      setFilas(conEmparejamiento(lista, registro));
    } catch (e) {
      setHoja(null);
      setPaginas(null);
      setFilas([]);
      const msg = (e as Error).message;
      setError(/tabla|foto/i.test(msg) ? msg : "No se pudo abrir la hoja. Prueba con el PDF original o una foto más nítida.");
    } finally {
      setLeyendo("");
    }
  }

  async function elegirRegistro(f: File | null | undefined) {
    if (!f) return;
    setError("");
    setGuardarFirmaFila({});
    if (!/\.(docx|pdf)$/i.test(f.name)) return setError("El REGISTRO del coordinador debe ser Word (.docx) o PDF.");
    if (f.size > MAX) return setError("El archivo supera 10 MB.");
    setLeyendo("registro");
    try {
      const body = new FormData();
      body.append("file", f);
      const res = await apiFetch("/api/parse", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo leer el REGISTRO.");
      const personas = (data.staff as PersonaRegistro[]).filter((p) => p.nombre?.trim());
      const sal = moda(personas.map((p) => p.salida).filter((s): s is string => !!s));
      const reg: RegistroCoord = { nombre: f.name, personas, horaCitacion: data.horaCitacion ?? null, salida: sal };
      setRegistro(reg);
      // Horario del REGISTRO; si se cambia aquí, se recalcula toda la hoja.
      if (reg.horaCitacion) setCitacion(reg.horaCitacion);
      if (data.evento) setEvento(titleCase(String(data.evento)));
      if (data.fecha) setFecha(String(data.fecha));
      if (data.horaEvento) setHoraEvento(String(data.horaEvento));
      if (sal) setSalida(sal);
      setFilas((l) => conEmparejamiento(l, reg));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLeyendo("");
    }
  }

  const cambiar = (i: number, patch: Partial<FilaUI>) => {
    setFilas((l) => l.map((f, j) => (j === i ? { ...f, ...patch } : f)));
    if ("enRegistro" in patch || (patch.corr && "nombre" in patch.corr)) {
      setGuardarFirmaFila((s) => ({ ...s, [i]: false }));
    }
    if (patch.persona === false) setGuardarFirmaFila((s) => ({ ...s, [i]: false }));
  };

  const opciones: Opciones = useMemo(
    () => ({
      citacion: /^\d{2}:\d{2}$/.test(citacion) ? citacion : null,
      salida,
      valorHora: Number(valorHora.replace(/\D/g, "")) || 0,
      extras: { ac: defaults.extraAC, c: defaults.extraC },
    }),
    [citacion, salida, valorHora, defaults.extraAC, defaults.extraC],
  );
  // La hoja firmada es obligatoria; el REGISTRO es opcional (con él salen solos cargo, horario y horas).
  const listo = /^\d{2}:\d{2}$/.test(salida) && opciones.valorHora > 0;
  /**
   * Del REGISTRO se toma el cargo y, si la persona tuvo horas distintas a las de su cargo (llegó antes,
   * se fue después), esas horas. El horario y el valor por hora salen de aquí para todos: si se cambian,
   * se recalcula toda la hoja.
   */
  const valores = (f: FilaUI): Valores | null => {
    if (!listo || !f.persona) return null;
    if (registro && f.enRegistro >= 0) {
      const p = registro.personas[f.enRegistro];
      const rol: Rol = p.cargo === "C" ? "C" : p.cargo === "AC" ? "AC" : "A";
      const original = { ...opciones, citacion: registro.horaCitacion, salida: registro.salida ?? opciones.salida };
      const porCargo = valoresFila(rol, original).horasNum;
      const especiales = p.horas != null && p.horas > 0 && Math.abs(p.horas - porCargo) > 0.01 ? p.horas : null;
      return valoresFila(rol, opciones, especiales);
    }
    return valoresFila(f.rol, opciones, parseHoras(f.horas));
  };

  const personas = filas.filter((f) => f.persona);
  const sinFirma = personas.filter((f) => !f.conFirma);
  const yaLlenas = filas.filter((f) => f.yaLlena);
  const usados = new Set(filas.filter((f) => f.persona).map((f) => f.enRegistro));
  const noEstanEnHoja = registro ? registro.personas.filter((_, j) => !usados.has(j)) : [];
  const resumen = listo
    ? personas.reduce(
        (a, f) => {
          const v = valores(f)!;
          return { horas: a.horas + v.horasNum, valor: a.valor + v.valorNum };
        },
        { horas: 0, valor: 0 },
      )
    : null;

  // Fila del Total: la primera libre después de la última persona.
  function celdaTotal() {
    if (!paginas) return null;
    const idx = filas.map((f) => f.persona).lastIndexOf(true);
    const sig = filas[idx + 1];
    if (!sig || sig.pagina !== filas[idx].pagina || sig.persona || sig.yaLlena) return null;
    const c = paginas[sig.pagina].tabla.filas[sig.fila].celdas;
    return { pagina: paginas[sig.pagina].n, horas: c.horas, valor: c.valor };
  }

  const valoresEncabezado: Record<CampoEncabezado, string> = {
    evento: evento.trim(),
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}` : "",
    citacion: opciones.citacion ? horaPlanilla(opciones.citacion) : "",
    horaEvento: /^\d{2}:\d{2}$/.test(horaEvento) ? horaPlanilla(horaEvento) : "",
    finalizacion: /^\d{2}:\d{2}$/.test(salida) ? horaPlanilla(salida) : "",
  };
  /** Campos del encabezado que se van a escribir (vacíos en la hoja y con dato). */
  const porEscribir = (p: Pagina) => (llenarEncabezado ? CAMPOS_ENCABEZADO.filter((c) => p.encabezado[c] && !p.encabezado[c]!.conTinta && valoresEncabezado[c]) : []);
  function trazosEncabezado(): Trazo[] {
    if (!paginas) return [];
    return paginas.flatMap((p, i) => porEscribir(p).map((c) => ({ pagina: p.n, celda: p.encabezado[c]!.caja, texto: valoresEncabezado[c], pluma: 10_000 + i })));
  }
  const NOMBRE_CAMPO: Record<CampoEncabezado, string> = { evento: "evento", fecha: "fecha", citacion: "hora de citación", horaEvento: "hora del evento", finalizacion: "hora de finalización" };

  /** Correcciones de nombre, cédula o teléfono: se tapa la celda (sin borrar sus líneas) y se escribe encima. */
  function trazosCorrecciones(): Trazo[] {
    if (!paginas) return [];
    return filas.flatMap((f, i) => {
      if (!f.corr) return [];
      const p = paginas[f.pagina];
      const k = p.geo.pxPorPt;
      return COLS_CORREGIBLES.flatMap((col) => {
        const texto = f.corr?.[col]?.trim();
        if (!texto) return [];
        const c = p.tabla.filas[f.fila].celdas[col];
        const m = 1.3 * k;
        return [{ pagina: p.n, celda: { x0: c.x0 + 2 * k, x1: c.x1 - 2 * k, y0: c.y0 + k, y1: c.y1 - k }, texto, pluma: 20_000 + i, tapar: { x0: c.x0 + m, x1: c.x1 - m, y0: c.y0 + m, y1: c.y1 - m } }];
      });
    });
  }
  const [corrigiendo, setCorrigiendo] = useState<number | null>(null);

  /** Arma el PDF completo con lo que hay en pantalla (misma semilla = misma letra). */
  async function armar(firmasParaArmar = basePersonal, incluirFirmas = true): Promise<{ out: Uint8Array; total: boolean; trazos: Trazo[]; geos: PaginaGeo[] } | null> {
    if (!hoja || !paginas || !listo || !fuentes || !personas.length) return null;
    const elegidas: FilaElegida[] = personas.map((f) => {
      const c = paginas[f.pagina].tabla.filas[f.fila].celdas;
      return {
        pagina: paginas[f.pagina].n,
        celdas: { cargo: c.cargo, llegada: c.llegada, salida: c.salida, horas: c.horas, valor: c.valor },
        rol: f.rol,
        horasManual: parseHoras(f.horas),
        valores: valores(f) ?? undefined,
      };
    });
    const total = celdaTotal();
    const plan = planificar(elegidas, total, opciones);
    const firmas = personas.flatMap((f, i) => {
      if (!incluirFirmas || !completarFirmas || !f.persona || !idFirmaFila(i, f, firmasParaArmar)) return [];
      const original = paginas[f.pagina].tabla.filas[f.fila];
      if (original.conFirma) return [];
      const base = firmasParaArmar.find((p) => p.id === idFirmaFila(i, f, firmasParaArmar));
      if (!base || base.nombreNorm !== normalize(nombreParaFirma(f))) return [];
      const firma = Uint8Array.from(atob(base.firma), (c) => c.charCodeAt(0));
      const celda = original.celdas.firma;
      const tr: Trazo[] = [{ pagina: f.pagina, celda, texto: "", pluma: 30_000 + i, imagen: firma, firmaPersonal: true }];
      if (completarCedula && !original.conCedula && base.cedula) tr.push({ pagina: f.pagina, celda: original.celdas.cedula, texto: base.cedula, pluma: 30_000 + i });
      if (completarTelefono && !original.conTelefono && base.telefono) tr.push({ pagina: f.pagina, celda: original.celdas.telefono, texto: base.telefono, pluma: 30_000 + i });
      return tr;
    });
    const trazos = [...plan.trazos, ...firmas, ...trazosEncabezado(), ...trazosCorrecciones()];
    const geos: PaginaGeo[] = [];
    paginas.forEach((p) => (geos[p.n] = p.geo));
    const { escribirPdf } = await import("@/lib/general/escribir");
    return { out: await escribirPdf(hoja.bytes, trazos, geos, fuentes, semilla), total: !!total, trazos, geos };
  }

  // Vista previa en vivo: cualquier cambio (horario, valor, cargo, persona) redibuja la hoja.
  const clave = JSON.stringify([filas, opciones, registro?.nombre, semilla, !!fuentes, hoja?.nombre, valoresEncabezado, llenarEncabezado, completarFirmas, completarCedula, completarTelefono, firmaPorFila, basePersonal.map((p) => [p.id, p.updatedAt])]);
  useEffect(() => {
    if (!listo || !fuentes || !paginas || !personas.length) return;
    let vigente = true;
    setActualizando(true);
    const t = window.setTimeout(async () => {
      try {
        const r = await armar();
        if (r && vigente) {
          ultimoPdf.current = { clave, out: r.out };
          setPrevia(await vistaPrevia(r.out));
        }
      } catch {
        /* la descarga mostrará el error */
      } finally {
        if (vigente) setActualizando(false);
      }
    }, 600);
    return () => {
      vigente = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave]);

  /** Guarda firmas manuscritas seleccionadas solo después de marcar la autorización de cada persona. */
  async function guardarFirmasSeleccionadas() {
    const candidatas = filas.flatMap((f, i) => {
      const pagina = paginas?.[f.pagina];
      const original = pagina?.tabla.filas[f.fila];
      const nombre = nombreParaFirma(f).trim();
      return guardarFirmaFila[i] && f.conFirma && pagina && original && nombre
        ? [{ i, nombre, pagina: pagina.n, celda: original.celdas.firma, pxPorPt: pagina.geo.pxPorPt }]
        : [];
    });
    if (!candidatas.length || !hoja) return { guardadas: 0, yaExistian: 0, errores: [] as string[] };
    try {
      const base = baseCargada ? basePersonal : await cargarBasePersonal();
      const pendientes: typeof candidatas = [];
      const nombresVistos = new Set<string>();
      let yaExistian = 0;
      for (const p of candidatas) {
        const clave = normalize(p.nombre);
        if (!clave || nombresVistos.has(clave)) continue;
        nombresVistos.add(clave);
        if (coincidirNombre(p.nombre, base).estado !== "sin-firma") {
          yaExistian++;
          continue;
        }
        pendientes.push(p);
      }
      const imagenes = await extraerFirmas(hoja.bytes, pendientes.map(({ pagina, celda, pxPorPt }) => ({ pagina, celda, pxPorPt })));
      let guardadas = 0;
      const errores: string[] = [];
      for (let i = 0; i < pendientes.length; i++) {
        const p = pendientes[i];
        const png = imagenes[i];
        if (!png?.length) { errores.push(`${p.nombre}: no se pudo recortar la firma.`); continue; }
        if (png.byteLength > FIRMA_MAX_BYTES) { errores.push(`${p.nombre}: la firma supera 150 KB.`); continue; }
        const firma = bytesABase64(png);
        const res = await apiFetch("/api/personal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nombre: p.nombre,
            firma,
            consentimiento: { otorgado: true, nota: "Autorización para reutilizar la firma confirmada al guardar la hoja." },
            guardarCedula: false,
            guardarTelefono: false,
            eventoNombre: evento,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { errores.push(`${p.nombre}: ${data.error ?? "no se pudo guardar."}`); continue; }
        guardadas++;
        setBasePersonal((actual) => [...actual, { id: data.id, nombre: p.nombre, nombreNorm: normalize(p.nombre), firma, updatedAt: Date.now() }]);
      }
      return { guardadas, yaExistian, errores };
    } catch (e) {
      return { guardadas: 0, yaExistian: 0, errores: [(e as Error).message] };
    }
  }

  function avisarFirmasGuardadas(resultado: Awaited<ReturnType<typeof guardarFirmasSeleccionadas>>) {
    if (resultado.guardadas) toast.success("Firmas autorizadas guardadas", resultado.guardadas === 1 ? "1 firma se agregó a Firmas autorizadas." : `${resultado.guardadas} firmas se agregaron a Firmas autorizadas.`);
    if (resultado.yaExistian) toast.info("Firmas ya registradas", resultado.yaExistian === 1 ? "1 firma no se reemplazó porque ya estaba en la base." : `${resultado.yaExistian} firmas no se reemplazaron porque ya estaban en la base.`);
    if (resultado.errores.length) toast.error("Algunas firmas no se guardaron", resultado.errores[0]);
  }

  /** Guarda esta hoja en el Historial de hojas (sin cédulas ni teléfonos). */
  async function registrarHoja() {
    if (!hoja) return { guardadas: 0, yaExistian: 0, errores: [] as string[] };
    guardarEnHistorial({
      tipo: "teatro",
      clave: hoja.nombre,
      evento,
      fecha,
      personas: personas.map((f) => {
        const v = valores(f);
        const nombre = registro && f.enRegistro >= 0 ? registro.personas[f.enRegistro].nombre : f.corr?.nombre?.trim() || f.texto || `Fila ${f.fila + 1}`;
        return { nombre: nombre.slice(0, 80), cargo: v?.cargo ?? "", llegada: v?.llegada ?? "", salida: v?.salida ?? "", horas: v?.horasNum ?? null, valor: v?.valorNum ?? null };
      }),
      totalHoras: resumen?.horas ?? 0,
      totalValor: resumen?.valor ?? 0,
    });
    return guardarFirmasSeleccionadas();
  }

  /** Abre el menú Compartir del iPad/tableta con el PDF listo (Goodnotes, Notability, Archivos, WhatsApp…). */
  async function compartir() {
    if (!hoja) return;
    const listoPdf = ultimoPdf.current?.clave === clave ? ultimoPdf.current.out : null;
    if (!listoPdf) return toast.error("Un momento", "Se está actualizando la hoja; intenta en un segundo.");
    const archivo = new File([new Uint8Array(listoPdf)], `${hoja.nombre}-completo.pdf`, { type: "application/pdf" });
    try {
      await navigator.share({ files: [archivo], title: archivo.name });
      avisarFirmasGuardadas(await registrarHoja());
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return; // cerró el menú
      saveBlob(archivo, archivo.name);
    }
  }

  /** PDF o Word (cada página como imagen, para agregarle cosas encima en Word). Igual a la vista previa. */
  async function descargar(formato: "pdf" | "word") {
    if (!hoja) return;
    if (!fuentes) return toast.error("Un momento", "Se están cargando las letras; intenta de nuevo.");
    setGenerando(formato);
    try {
      let firmasParaArmar = basePersonal;
      const elegidas = personas.flatMap((f, i) => {
          const fila = paginas?.[f.pagina]?.tabla.filas[f.fila];
          const id = idFirmaFila(i, f);
          const nombre = nombreParaFirma(f);
        const necesitaDatos = (completarCedula && !fila?.conCedula) || (completarTelefono && !fila?.conTelefono);
          return f.persona && fila && necesitaDatos && id && nombre ? [{ id, nombre, eventoNombre: evento }] : [];
      });
      if (elegidas.length) {
          const uso = await apiFetch("/api/personal/uso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firmas: false, personas: elegidas }) });
          const datos = await uso.json();
          if (!uso.ok) throw new Error(datos.error ?? "No se pudieron consultar los datos autorizados.");
          firmasParaArmar = basePersonal.map((p) => ({ ...p, ...datos.personas.find((x: { id: string }) => x.id === p.id) }));
      }
      const r = await armar(firmasParaArmar, formato === "word");
      if (!r) return;
      if (formato === "pdf") {
        let pdfOut = r.out;
        if (completarFirmas) {
          const firmas = personas.flatMap((f, i) => {
            const original = paginas?.[f.pagina]?.tabla.filas[f.fila];
            const id = idFirmaFila(i, f), nombre = nombreParaFirma(f);
            if (!f.persona || !original || original.conFirma || !id || !nombre) return [];
            return [{ id, nombre, pagina: f.pagina, ...rectEnPdf(paginas![f.pagina].geo, original.celdas.firma) }];
          });
          if (firmas.length) {
            const insertado = await apiFetch("/api/personal/insertar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origen: "general", eventoNombre: evento, pdf: bytesABase64(r.out), firmas }) });
            if (!insertado.ok) { const d = await insertado.json().catch(() => ({})); throw new Error(d.error ?? "No se pudieron insertar las firmas autorizadas."); }
            pdfOut = new Uint8Array(await insertado.arrayBuffer());
          }
        }
        saveBlob(new Blob([new Uint8Array(pdfOut).buffer], { type: "application/pdf" }), `${hoja.nombre}-completo.pdf`);
      } else {
        if (completarFirmas) {
          const personasConFirma = personas.flatMap((f, i) => {
            const original = paginas?.[f.pagina]?.tabla.filas[f.fila];
            const id = idFirmaFila(i, f), nombre = nombreParaFirma(f);
            return f.persona && original && !original.conFirma && id && nombre ? [{ id, nombre, eventoNombre: evento }] : [];
          });
          if (personasConFirma.length) {
            const uso = await apiFetch("/api/personal/uso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firmas: true, personas: personasConFirma }) });
            const datos = await uso.json();
            if (!uso.ok) throw new Error(datos.error ?? "No se pudieron verificar las firmas autorizadas.");
          }
        }
        // Word editable: de fondo la hoja original y cada dato en su cuadro de texto, en su celda.
        const [{ paginasComoImagen }, { hojaEditableAWord }] = await Promise.all([import("@/lib/general/navegador"), import("@/lib/general/word")]);
        // Nombre, cédula y teléfono de cada fila van aparte para poder corregirlos (la firma queda en el fondo).
        const recortes = (paginas ?? []).flatMap((p) =>
          p.tabla.filas.flatMap((f) =>
            (["nombre", "cedula", "telefono"] as const).map((col) => {
              const c = f.celdas[col];
              const k = p.geo.pxPorPt;
              const m = 1.6; // deja las líneas de la tabla en el fondo
              return { pagina: p.n, x: c.x0 / k + m, y: c.y0 / k + m, ancho: (c.x1 - c.x0) / k - 2 * m, alto: (c.y1 - c.y0) / k - 2 * m };
            }),
          ),
        );
        const { fondos, celdas } = await paginasComoImagen(hoja.bytes, recortes);
        // Celdas corregidas en la app: sin la letra original (la corrección va en su propio cuadro de texto).
        const corregidas = new Set(
          filas.flatMap((f) => COLS_CORREGIBLES.filter((col) => f.corr?.[col]?.trim()).map((col) => `${paginas![f.pagina].n}|${f.fila}|${col}`)),
        );
        const claves = (paginas ?? []).flatMap((p) => p.tabla.filas.flatMap((_, j) => COLS_CORREGIBLES.map((col) => `${p.n}|${j}|${col}`)));
        const originales = recortes.map((r, i) => ({ ...r, jpeg: corregidas.has(claves[i]) ? null : celdas[i] }));
        const firmaWord = r.trazos.filter((t) => t.firmaPersonal && t.imagen).map((t) => {
          const bytes = t.imagen!;
          const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const iw = v.getUint32(16), ih = v.getUint32(20);
          const k = r.geos[t.pagina].pxPorPt;
          const W = (t.celda.x1 - t.celda.x0) / k, H = (t.celda.y1 - t.celda.y0) / k;
          const scale = Math.min(W * 0.85 / iw, H * 0.85 / ih);
          const ancho = iw * scale, alto = ih * scale;
          return { pagina: t.pagina, x: t.celda.x0 / k + (W - ancho) / 2, y: t.celda.y0 / k + (H - alto) / 2, ancho, alto, jpeg: bytes, png: true };
        });
        const cajas = r.trazos.map((t) => {
          const k = r.geos[t.pagina].pxPorPt;
          return { pagina: t.pagina, x: t.celda.x0 / k, y: t.celda.y0 / k, ancho: (t.celda.x1 - t.celda.x0) / k, alto: (t.celda.y1 - t.celda.y0) / k, texto: t.texto, pluma: t.pluma };
        });
        const letras = FUENTES.map((_, i) => ({ nombre: NOMBRES_FUENTES[i], bytes: fuentes[i] }));
        saveBlob(await hojaEditableAWord(fondos, cajas, letras, semilla, [...originales, ...firmaWord]), `${hoja.nombre}-completo.docx`);
      }
      const resultadoFirmas = await registrarHoja();
      toast.success(formato === "pdf" ? "PDF descargado" : "Word descargado", r.total ? undefined : "No había fila libre para el Total; escríbelo a mano.");
      avisarFirmasGuardadas(resultadoFirmas);
    } catch {
      toast.error("No se pudo completar", "Intenta de nuevo o sube el PDF original.");
    } finally {
      setGenerando("");
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Planilla Teatro"
        title="Completar la hoja firmada"
        description="Sube la hoja firmada y el REGISTRO del coordinador: se completa con letra a mano."
      />

      {recuperado && hoja && (
        <Notice tone="ok" className="mb-4">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>Se recuperó lo que llevabas con «{hoja.nombre}».</span>
            <button type="button" onClick={empezarDeNuevo} className="font-bold underline underline-offset-2">
              Empezar otra hoja
            </button>
          </span>
        </Notice>
      )}

      {/* 1 y 2 · Archivos: siempre se piden los dos */}
      <section className="grid gap-x-4 gap-y-6 border-t border-border pb-8 pt-6 md:grid-cols-2">
        <div>
          <Paso n={1} listo={!!hoja && !!paginas}>
            Hoja firmada a mano
          </Paso>
          <div className="mt-3">
            <SubidaArchivo
              titulo={hoja ? "Hoja firmada" : "Sube la hoja firmada"}
              ayuda="La que firmó el personal (Goodnotes, escaneo o foto)"
              tipos={["PDF", "Foto"]}
              archivo={hoja?.nombre}
              detalle={hoja ? `${personas.length} personas` : undefined}
              leyendo={leyendo === "hoja"}
              accept="application/pdf,.pdf,image/*"
              onFile={elegirHoja}
            />
          </div>
        </div>
        <div>
          <Paso n={2} listo={!!registro}>
            REGISTRO del coordinador
          </Paso>
          <div className="mt-3">
            <SubidaArchivo
              titulo={registro ? "REGISTRO" : "Sube el REGISTRO"}
              ayuda="Opcional: con él salen solos el horario, el cargo y las horas"
              tipos={["Word", "PDF"]}
              archivo={registro?.nombre}
              detalle={registro ? `${registro.personas.length} personas` : undefined}
              leyendo={leyendo === "registro"}
              accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onFile={elegirRegistro}
            />
          </div>
        </div>
        {error && (
          <Notice tone="danger" className="md:col-span-2">
            {error}
          </Notice>
        )}
        {!hoja && (
          <div className="md:col-span-2">
            <PasosSiguientes
              pasos={[
                [3, "Evento, horario y valor", "Salen del REGISTRO o los escribes tú."],
                [4, "Personas", "Cada fila se une con su persona del REGISTRO."],
                [5, "Descargar", "PDF o Word, con vista previa."],
              ]}
            />
          </div>
        )}
      </section>

      {paginas && (
        <>
          {/* 3 · Horario y valor */}
          <section className="border-t border-border pb-8 pt-6">
            <Paso n={3} listo={listo}>Evento, horario y valor</Paso>
            <p className="mt-1 text-[13px] text-muted">
              {registro
                ? "Vienen del REGISTRO. Si los cambias, se recalcula toda la hoja."
                : "Se llenan solos con el REGISTRO (paso 2); sin él, escríbelos aquí."}
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Evento" hint="Va en el encabezado si está vacío" className="sm:col-span-2">
                {(id) => <Input id={id} value={evento} onChange={(e) => setEvento(e.target.value)} placeholder="Nombre del evento" />}
              </Field>
              <Field label="Fecha">
                {(id) => <Input id={id} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />}
              </Field>
              <Field label="Hora del evento">
                {(id) => <Input id={id} type="time" value={horaEvento} onChange={(e) => setHoraEvento(e.target.value)} />}
              </Field>
              <Field label="Hora de citación" hint="Llegada de los acomodadores">
                {(id) => <Input id={id} type="time" value={citacion} onChange={(e) => setCitacion(e.target.value)} />}
              </Field>
              <Field label="Salida de todos" hint="También es la hora de finalización">
                {(id) => <Input id={id} type="time" value={salida} onChange={(e) => setSalida(e.target.value)} />}
              </Field>
              <Field label="Valor por hora" hint="De Ajustes; puedes cambiarlo aquí">
                {(id) => <Input id={id} inputMode="numeric" value={valorHora} onChange={(e) => setValorHora(formatMiles(e.target.value))} />}
              </Field>
            </div>
            <label className="mt-4 flex items-start gap-2.5 text-[13px]">
              <input type="checkbox" checked={llenarEncabezado} onChange={(e) => setLlenarEncabezado(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" />
              <span>
                <span className="font-bold">Llenar el encabezado si está vacío</span>
                <span className="block text-muted">
                  {(() => {
                    const p = paginas[0];
                    if (!p || !Object.keys(p.encabezado).length) return "No se encontraron las líneas del encabezado en esta hoja.";
                    if (!llenarEncabezado) return "El encabezado se deja como viene.";
                    const vacios = CAMPOS_ENCABEZADO.filter((c) => p.encabezado[c] && !p.encabezado[c]!.conTinta);
                    if (!vacios.length) return "El encabezado ya viene completo; no se escribe nada.";
                    const sinDato = vacios.filter((c) => !valoresEncabezado[c]);
                    const seEscribe = vacios.filter((c) => valoresEncabezado[c]);
                    const partes = [];
                    if (seEscribe.length) partes.push(`Se escribe: ${seEscribe.map((c) => NOMBRE_CAMPO[c]).join(", ")}.`);
                    if (sinDato.length) partes.push(`Vacío en la hoja pero sin dato: ${sinDato.map((c) => NOMBRE_CAMPO[c]).join(", ")}${registro ? " (complétalo arriba)" : " (sube el REGISTRO o escríbelo arriba)"}.`);
                    partes.push("Las firmas de los coordinadores no se tocan.");
                    return partes.join(" ");
                  })()}
                </span>
              </span>
            </label>
            {listo && (
              <p className="mt-3 text-[13px] text-muted">
                Por cargo: A = {horasBase(opciones)} h · AC = {horasBase(opciones) + opciones.extras.ac} h · C y coordinación general = {horasBase(opciones) + opciones.extras.c} h
              </p>
            )}
          </section>

          {/* 4 · Personas */}
          <section className="border-t border-border pb-8 pt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Paso n={4} listo={listo && personas.length > 0}>{`Personas (${personas.length})`}</Paso>
              {filas.some((f) => !f.persona) && (
                <button type="button" onClick={() => setVerVacias((v) => !v)} className="text-[13px] text-muted underline-offset-2 hover:text-fg hover:underline">
                  {verVacias ? "Ocultar filas vacías" : "Ver también las filas vacías"}
                </button>
              )}
            </div>

            {sinFirma.length > 0 && (
              <Aviso titulo={sinFirma.length === 1 ? "1 persona no ha firmado" : `${sinFirma.length} personas no han firmado`}>
                Pídeles que firmen antes de entregar. La firma es de cada persona: la app no la pone.
              </Aviso>
            )}
            {noEstanEnHoja.length > 0 && (
              <Aviso titulo={`${noEstanEnHoja.length === 1 ? "1 persona del REGISTRO no está" : `${noEstanEnHoja.length} personas del REGISTRO no están`} en la hoja`}>
                {noEstanEnHoja.map((p) => p.nombre).join(", ")}. Si sí firmaron, elígelas en su fila.
              </Aviso>
            )}
            {yaLlenas.length > 0 && (
              <p className="mt-3 text-[13px] text-muted">
                {yaLlenas.length === 1 ? "1 fila ya tiene" : `${yaLlenas.length} filas ya tienen`} cargo y horas escritos: se dejan como están.
              </p>
            )}

            {puede("hojas") && <div className="mt-4 space-y-2 border-l-2 border-brand pl-3">
              <label className="flex items-center gap-2 text-[13px] font-bold"><input type="checkbox" checked={completarFirmas} onChange={async (e) => {
                const on = e.target.checked;
                if (on && !baseCargada) { try { await cargarBasePersonal(); } catch (err) { toast.error("No se pudo cargar la base", (err as Error).message); return; } }
                setCompletarFirmas(on);
              }} className="accent-[rgb(var(--brand))]" />Completar firmas desde la base</label>
              {completarFirmas && <div className="flex flex-wrap gap-x-5 gap-y-2 pl-6 text-[12px] text-muted">
                <label className="flex items-center gap-2"><input type="checkbox" checked={completarCedula} onChange={(e) => setCompletarCedula(e.target.checked)} className="accent-[rgb(var(--brand))]" />Ofrecer cédulas guardadas</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={completarTelefono} onChange={(e) => setCompletarTelefono(e.target.checked)} className="accent-[rgb(var(--brand))]" />Ofrecer teléfonos guardados</label>
              </div>}
              <p className="pl-6 text-[12px] text-muted">Solo coincidencias exactas. Las firmas existentes y los nombres sin confirmar se dejan en blanco.</p>
            </div>}

            <ul className="mt-4 divide-y divide-border border-y border-border">
              {filas.map((f, i) => {
                if (!f.persona && !verVacias && !f.yaLlena) return null;
                const v = valores(f);
                const deRegistro = !!registro && f.enRegistro >= 0;
                const matchFirma = completarFirmas && f.persona ? coincidenciaFirma(f) : null;
                const seleccionFirma = firmaPorFila[i] ?? (matchFirma?.estado === "unica" ? matchFirma.persona.id : "");
                const firmaEnCelda = paginas[f.pagina].tabla.filas[f.fila].conFirma;
                const nombreFirmaHoja = nombreParaFirma(f).trim();
                const yaGuardada = baseCargada && nombreFirmaHoja ? coincidirNombre(nombreFirmaHoja, basePersonal).estado !== "sin-firma" : false;
                return (
                  <li key={i} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5", !f.persona && "opacity-60")}>
                    <label className="flex items-center gap-2 text-[12px] text-muted">
                      <input
                        type="checkbox"
                        checked={f.persona}
                        disabled={f.yaLlena}
                        onChange={(e) => cambiar(i, { persona: e.target.checked })}
                        className="h-4 w-4 accent-[rgb(var(--brand))]"
                        aria-label={`La fila ${f.fila + 1} es una persona`}
                      />
                      <span className="tabular w-10">{paginas.length > 1 ? `${f.pagina + 1}·${f.fila + 1}` : f.fila + 1}</span>
                    </label>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={paginas[f.pagina].nombres[f.fila]}
                      alt={`Nombre escrito en la fila ${f.fila + 1}`}
                      className="h-8 w-[190px] max-w-[42vw] rounded border border-border bg-white object-contain object-left"
                    />
                    {f.persona ? (
                      <>
                        {!f.conFirma && <span className="text-[12px] font-bold text-warn">Sin firma</span>}
                        {/* Controles con título, en su propio renglón y con anchos fijos (no se estiran). */}
                        <div className="flex w-full flex-wrap items-end gap-x-3 gap-y-2 pl-[52px]">
                          {registro && (
                            <label className={ETIQUETA + " w-[240px] max-w-full"}>
                              Persona del REGISTRO
                              <Select className={NORMAL} value={String(f.enRegistro)} onChange={(e) => cambiar(i, { enRegistro: Number(e.target.value) })}>
                                <option value="-1">— No está en el REGISTRO —</option>
                                {registro.personas.map((p, j) => (
                                  <option key={j} value={j}>
                                    {p.nombre}
                                    {usados.has(j) && j !== f.enRegistro ? " (ya elegida)" : ""}
                                  </option>
                                ))}
                              </Select>
                            </label>
                          )}
                          {!deRegistro && (
                            <>
                              <label className={ETIQUETA + " w-[300px] max-w-full"}>
                                Cargo
                                <Select className={NORMAL} value={f.rol} onChange={(e) => cambiar(i, { rol: e.target.value as Rol })}>
                                  {ROLES.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.label}
                                    </option>
                                  ))}
                                </Select>
                              </label>
                              <label className={ETIQUETA + " w-[130px]"} title="Solo si esta persona tuvo otras horas distintas a las de su cargo">
                                Otras horas
                                <Input className={NORMAL} inputMode="decimal" value={f.horas} placeholder="Opcional" onChange={(e) => cambiar(i, { horas: e.target.value.replace(/[^\d.,]/g, "") })} />
                              </label>
                            </>
                          )}
                          <p className="tabular pb-2 text-[12px] text-muted">
                            {v ? (
                              <>
                                <span className="font-bold text-fg">Se escribe:</span> {v.cargo} · {v.llegada} – {v.salida} · {v.horas} h · ${v.valor}
                              </>
                            ) : (
                              "Falta la salida"
                            )}
                          </p>
                          <button
                            type="button"
                            onClick={() => setCorrigiendo((c) => (c === i ? null : i))}
                            className="pb-2 text-[12px] font-bold text-brand underline-offset-2 hover:underline"
                          >
                            {corrigiendo === i ? "Cerrar" : f.corr && Object.values(f.corr).some((x) => x?.trim()) ? "Corregido · cambiar" : "Corregir datos"}
                          </button>
                        </div>
                        {corrigiendo === i && (
                          <div className="w-full pl-[52px]">
                            <div className="rounded-ctl border border-brand/30 bg-brand/[0.04] p-3">
                              <p className="text-[12px] text-muted">
                                Escribe solo lo que está mal. En la hoja se tapa lo escrito en esa casilla y se escribe esto con letra a mano. La firma no se toca.
                              </p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                {(
                                  [
                                    ["nombre", "Nombre", "w-[260px]", "text"],
                                    ["cedula", "Cédula", "w-[150px]", "numeric"],
                                    ["telefono", "Teléfono", "w-[150px]", "tel"],
                                  ] as const
                                ).map(([col, etiqueta, ancho, modo]) => (
                                  <label key={col} className={ETIQUETA + " " + ancho + " max-w-full"}>
                                    {etiqueta}
                                    <Input
                                      className={NORMAL}
                                      inputMode={modo}
                                      value={f.corr?.[col] ?? ""}
                                      placeholder="Sin cambio"
                                      onChange={(e) =>
                                        cambiar(i, {
                                          corr: { ...f.corr, [col]: col === "nombre" ? e.target.value : e.target.value.replace(/[^\d ]/g, "").slice(0, 14) },
                                        })
                                      }
                                    />
                                  </label>
                                ))}
                              </div>
                              <p className="mt-2 text-[11px] text-muted">La cédula y el teléfono no se guardan.</p>
                            </div>
                          </div>
                        )}
                        {completarFirmas && !firmaEnCelda && <div className="w-full pl-[52px] text-[12px]">
                          {matchFirma?.estado === "unica" && !firmaPorFila[i] ? <p className="text-ok">Coincidencia exacta: {matchFirma.persona.nombre}</p> : matchFirma?.estado === "ambigua" ? <p className="text-warn">Hay varias personas con este nombre; elige una.</p> : !seleccionFirma ? <p className="text-muted">Sin coincidencia exacta. Puedes elegir manualmente o dejar la firma vacía.</p> : null}
                          <label className="mt-1 block max-w-sm text-[11px] font-bold uppercase tracking-[0.05em] text-muted">Firma autorizada
                            <Select className="mt-1 normal-case tracking-normal" value={seleccionFirma} onChange={(e) => setFirmaPorFila((s) => ({ ...s, [i]: e.target.value }))}>
                              <option value="">Sin firma</option>
                              {(matchFirma?.estado === "ambigua" ? matchFirma.personas : matchFirma?.estado === "unica" ? [matchFirma.persona] : []).map((p) => <option key={p.id} value={p.id}>{p.nombre}{matchFirma?.estado === "ambigua" ? " · mismo nombre" : ""}</option>)}
                            </Select>
                          </label>
                        </div>}
                      </>
                    ) : (
                      <span className="text-[12px] text-muted">{f.yaLlena ? "Ya tiene datos escritos" : "Vacía"}</span>
                    )}
                    {puede("hojas") && f.conFirma && nombreFirmaHoja && <div className="w-full pl-[52px] text-[12px]">
                      {yaGuardada ? <p className="text-ok">La firma de {nombreFirmaHoja} ya está en Firmas autorizadas; se conservará sin cambios.</p> : <label className="flex items-start gap-2 text-muted">
                        <input type="checkbox" checked={!!guardarFirmaFila[i]} onChange={async (e) => {
                          const activar = e.target.checked;
                          setGuardarFirmaFila((actual) => ({ ...actual, [i]: activar }));
                          if (!activar) return;
                          if (activar && !baseCargada) {
                            try {
                              const base = await cargarBasePersonal();
                              if (coincidirNombre(nombreFirmaHoja, base).estado !== "sin-firma") {
                                setGuardarFirmaFila((actual) => ({ ...actual, [i]: false }));
                                toast.info("La firma ya existe", "No se reemplazará la firma que ya está guardada para este nombre.");
                                return;
                              }
                            } catch (err) { toast.error("No se pudo consultar Firmas autorizadas", (err as Error).message); return; }
                          }
                        }} className="mt-0.5 accent-[rgb(var(--brand))]" />
                        <span>Guardar esta firma en Firmas autorizadas. Confirmo que la persona autorizó reutilizarla en otras planillas.<span className="mt-1 block text-[11px]">Se guardará al descargar o compartir la hoja completada.</span></span>
                      </label>}
                    </div>}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* 5 · Descargar */}
          <section className="border-t border-border pb-10 pt-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <Paso n={5} listo={!!previa}>Descargar</Paso>
                <p className="mt-1 text-[13px] text-muted">
                  {resumen ? (
                    <>
                      {personas.length} personas · Total <span className="font-bold text-fg">{resumen.horas} h · ${pesosPlanilla(resumen.valor)}</span>
                    </>
                  ) : (
                    !hoja ? "Sube la hoja firmada (paso 1)." : "Escribe la salida y el valor por hora."
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="lg"
                  icon={<IconDownload width={16} height={16} />}
                  loading={generando === "pdf"}
                  disabled={!listo || !personas.length || !!generando}
                  onClick={() => descargar("pdf")}
                >
                  Descargar PDF
                </Button>
                <Button size="lg" icon={<IconFile width={16} height={16} />} loading={generando === "word"} disabled={!listo || !personas.length || !!generando} onClick={() => descargar("word")}>
                  Descargar Word
                </Button>
                {puedeCompartir && (
                  <Button size="lg" icon={<IconUpload width={16} height={16} />} disabled={!listo || !personas.length || !!generando || actualizando} onClick={compartir}>
                    Abrir en Goodnotes
                  </Button>
                )}
              </div>
            </div>
            {listo && personas.length > 0 && (
              <div className="mt-6">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-[13px] font-bold">
                    {actualizando ? (
                      <span className="text-muted">Actualizando la vista previa…</span>
                    ) : (
                      <>
                        <IconCheck width={15} height={15} className="text-ok" /> Así queda la hoja (se actualiza sola)
                      </>
                    )}
                  </p>
                  <BotonOtraLetra onClick={() => setSemilla(Math.floor(Math.random() * 2 ** 31))} />
                </div>
                <div className={cx("space-y-3 transition-opacity duration-150", actualizando && "opacity-60")}>
                  {previa?.map((src, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={src} alt={`Vista previa, página ${i + 1}`} className="w-full rounded-box border border-border bg-white" />
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

function Aviso({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="mt-4 rounded-ctl border border-warn/40 bg-warn/10 px-4 py-3 text-[13px]">
      <p className="flex items-center gap-2 font-bold text-warn">
        <IconAlert width={15} height={15} /> {titulo}
      </p>
      <p className="mt-1 text-fg/85">{children}</p>
    </div>
  );
}
