"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "@/components/auth-provider";
import { usePermisos } from "@/components/permisos";
import { filenameFrom, saveBlob } from "@/components/hooks";
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconFile,
  IconPlus,
  IconTrash,
  IconUpload,
  IconUsers,
} from "@/components/icons";
import { useToast } from "@/components/toast";
import { FirmaEditor } from "@/components/firma/firma-editor";
import { blobToBase64, FIRMA_MAX_BYTES } from "@/components/firma/image-tools";
import {
  SignatureCanvas,
  type SignatureCanvasHandle,
} from "@/components/firma/signature-canvas";
import { BotonOtraLetra, Paso, SubidaArchivo } from "@/components/pasos";
import {
  Button,
  Field,
  Input,
  Modal,
  Notice,
  PageHeader,
  Select,
  cx,
} from "@/components/ui";
import { borrarBorrador, guardarBorrador, leerBorrador } from "@/lib/borrador";
import { setFirma } from "@/lib/data";
import { apiFetch } from "@/lib/firebase/client";
import { guardarEnHistorial } from "@/lib/hojas-cliente";
import type { HojaGuardada } from "@/lib/hojas";
import { diffHoras, formatMiles, normalize, parseHora } from "@/lib/format";
import type { PaginaGeo, Trazo } from "@/lib/general/completar";
import { similitud } from "@/lib/general/emparejar";
import { fechaOpc, horaOpc, horasOpc, valorOpc } from "@/lib/opc/formato";
import { trazosHojaOpc, type CampoOpc } from "@/lib/opc/hoja";
import { OPC } from "@/lib/opc/plantillas";
import type { PaginaHoja } from "@/lib/opc/hoja-navegador";
import type { Dependencia } from "@/lib/opc/schema";
import { withDefaults } from "@/lib/schemas";
import { coincidirNombre, type PersonaCoincidencia } from "@/lib/personal/matching";
import { bytesABase64, rectEnPdf } from "@/lib/personal/client";

/** Persona de la planilla OPC. Llegada/salida vacías = las del evento; horas/valor vacíos = calculados. */
interface Persona {
  id: number;
  /** el coordinador del evento también va en la OPC, con su valor por hora */
  coord: boolean;
  nombre: string;
  cedula: string;
  telefono: string;
  llegada: string;
  salida: string;
  horas: string;
  valor: string;
  /** firma que la persona dibujó en el equipo porque no había firmado la hoja (solo en memoria) */
  firmaDibujada?: Uint8Array;
  /** fila de la hoja firmada donde está la persona (página y fila detectadas) */
  ref?: { pagina: number; fila: number };
}

interface EventoSlya {
  id: number;
  evento: string;
  fecha: string;
  llegada: string;
  salida: string;
  horas: string;
  valor: string;
}

/** Lo que se guarda en el equipo (12 h) por si se recarga: nunca cédulas ni teléfonos escritos aquí. */
interface Borrador {
  dep: Dependencia;
  hoja?: { nombre: string; bytes: Uint8Array } | null;
  evento: string;
  fecha: string;
  horaCitacion: string;
  horaEvento: string;
  horaFin: string;
  coordinador: string;
  valorHora: string;
  personal: Array<Omit<Persona, "cedula" | "telefono">>;
  slyaCoordinador: string;
  depSlya?: Dependencia;
  slyaValorHora: string;
  eventos: EventoSlya[];
}

const VACIA: Dependencia = {
  dependencia: "",
  centroCostos: "",
  area: "",
  proyecto: "",
  cuenta: "",
};
const FUENTES = ["PatrickHand-Regular.ttf", "GochiHand-Regular.ttf"];
/** Nombre de cada letra tal como lo ve Word (van incrustadas en el .docx). */
const NOMBRES_FUENTES = ["Patrick Hand", "Gochi Hand"];
let siguiente = 1;
const nuevaPersona = (p: Partial<Persona> = {}): Persona => ({
  id: siguiente++,
  coord: false,
  nombre: "",
  cedula: "",
  telefono: "",
  llegada: "",
  salida: "",
  horas: "",
  valor: "",
  ...p,
});
const nuevoEvento = (p: Partial<EventoSlya> = {}): EventoSlya => ({
  id: siguiente++,
  evento: "",
  fecha: "",
  llegada: "",
  salida: "",
  horas: "",
  valor: "",
  ...p,
});

const numero = (s: string) => {
  const t = s.replace(/\./g, "").replace(",", ".").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const soloDigitos = (s: string) => s.replace(/\D/g, "");
/**
 * Fecha escrita a mano como la reconoce Goodnotes: "07/09/2026", "7-9-2026" o "0710912026" (las barras
 * suelen leerse como "1"). Devuelve "aaaa-mm-dd" o null si no es una fecha válida.
 */
function fechaLeida(v?: string): string | null {
  if (!v) return null;
  let d: string, m: string, a: string;
  const partes = v.match(/(\d{1,2})\D+(\d{1,2})\D+(\d{4})/);
  if (partes) [, d, m, a] = partes;
  else {
    const n = v.replace(/\D/g, "");
    if (n.length === 10) [d, m, a] = [n.slice(0, 2), n.slice(3, 5), n.slice(6)];
    else if (n.length === 8)
      [d, m, a] = [n.slice(0, 2), n.slice(2, 4), n.slice(4)];
    else return null;
  }
  const dia = Number(d);
  const mes = Number(m);
  const anio = Number(a);
  if (!(
    dia >= 1 &&
    dia <= 31 &&
    mes >= 1 &&
    mes <= 12 &&
    anio >= 2020 &&
    anio <= 2100
  ))
    return null;
  return `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
/** Quita el nombre si trae rayas "____" (quedan de copiar el formato o de lecturas viejas). */
const limpiarEvento = (s: string) => (/_{3,}/.test(s) ? "" : s);

/** Horas y valor efectivos de una fila: lo escrito o, si está vacío, lo calculado. */
function efectivos(
  f: { llegada: string; salida: string; horas: string; valor: string },
  llegadaComun: string,
  salidaComun: string,
  valorHora: number,
) {
  const llegada = f.llegada || llegadaComun;
  const salida = f.salida || salidaComun;
  const horas = numero(f.horas) ?? diffHoras(llegada || null, salida || null);
  const valor =
    numero(f.valor) ??
    (horas != null && valorHora > 0 ? Math.round(horas * valorHora) : null);
  return { llegada, salida, horas, valor };
}

/** Personas de la hoja firmada: filas con nombre que aún no traen horas. El coordinador queda marcado. */
function personasDeHoja(paginas: PaginaHoja[], coordinador: string): Persona[] {
  const out: Persona[] = [];
  paginas.forEach((pg, i) =>
    pg.filas.forEach((f, j) => {
      if (!f.conNombre || f.yaLlena) return;
      const nombre = pg.nombres[j] || "";
      out.push(
        nuevaPersona({
          nombre,
          ref: { pagina: i, fila: j },
          coord:
            !!coordinador.trim() &&
            !!nombre &&
            similitud(nombre, coordinador) >= 0.6,
        }),
      );
    }),
  );
  return out;
}

const NOMBRE_CAMPO: Record<CampoOpc, string> = {
  evento: "evento",
  area: "área",
  dependencia: "dependencia",
  proyecto: "proyecto",
  fecha: "fecha",
  centroCostos: "centro de costos",
  horaCitacion: "citación",
  horaEvento: "hora del evento",
  horaFin: "finalización",
  firmaCoordinador: "firma del coordinador",
};

export default function PlanillaOpcPage() {
  const { profile, user } = useSession();
  const { puede } = usePermisos();
  // Firma propia (Ajustes) en PNG: va en las líneas de firma cuando el coordinador es esta cuenta.
  const firmaPng = useMemo(() => {
    if (!profile.firma) return null;
    try {
      return Uint8Array.from(atob(profile.firma), (c) => c.charCodeAt(0));
    } catch {
      return null;
    }
  }, [profile.firma]);
  const esMiNombre = (n: string) =>
    !!n.trim() &&
    (normalize(n) === normalize(profile.nombre ?? "") ||
      similitud(n, profile.nombre ?? "") >= 0.8);
  /** Qué dice debajo de la casilla del coordinador sobre la firma. */
  const notaFirma = (n: string) =>
    !n.trim() ? (
      "Escribe el nombre"
    ) : !esMiNombre(n) ? (
      "La firma queda en blanco: la pone esa persona"
    ) : firmaPng ? (
      "Va tu firma (la de Ajustes)"
    ) : (
      <span>
        No tienes firma guardada.{" "}
        <button
          type="button"
          onClick={() => setEditandoMiFirma(true)}
          className="font-bold text-brand underline-offset-2 hover:underline"
        >
          Agregar mi firma
        </button>
      </span>
    );
  const toast = useToast();
  const defaults = withDefaults(profile.defaults);

  const [guardadas, setGuardadas] = useState<Dependencia[]>([]);
  const [dep, setDep] = useState<Dependencia>(VACIA);
  // La SLYA tiene sus propios datos de dependencia (puede ser otra dependencia, otro centro de costos).
  const [depSlya, setDepSlya] = useState<Dependencia>(VACIA);
  const [vista, setVista] = useState<"opc" | "slya">("opc");
  // ?vista=slya abre directo la SLYA (enlace o recarga).
  useEffect(() => {
    if (new URLSearchParams(location.search).get("vista") === "slya")
      setVista("slya");
  }, []);
  const [precargada, setPrecargada] = useState(false);
  const [hoja, setHoja] = useState<{
    nombre: string;
    bytes: Uint8Array;
  } | null>(null);
  const [paginas, setPaginas] = useState<PaginaHoja[] | null>(null);
  const [manual, setManual] = useState(false);
  const [evento, setEvento] = useState("");
  const [fecha, setFecha] = useState("");
  const [horaCitacion, setHoraCitacion] = useState("");
  // La citación se llena sola con la hora del evento mientras nadie la cambie a mano.
  const [citacionAuto, setCitacionAuto] = useState(false);
  // Firmar en el equipo: id de la persona que está firmando; y agregar la firma propia sin ir a Ajustes.
  const [firmando, setFirmando] = useState<number | null>(null);
  const [editandoMiFirma, setEditandoMiFirma] = useState(false);
  const [horaEvento, setHoraEvento] = useState("");
  const [horaFin, setHoraFin] = useState("");
  useEffect(() => {
    if (horaEvento && (!horaCitacion || citacionAuto)) {
      setHoraCitacion(horaEvento);
      setCitacionAuto(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [horaEvento]);

  const [coordinador, setCoordinador] = useState(profile.nombre ?? "");
  const [valorHora, setValorHora] = useState(formatMiles(defaults.valorHora));
  const [personal, setPersonal] = useState<Persona[]>([]);
  const [completarFirmas, setCompletarFirmas] = useState(false);
  const [completarDatosBase, setCompletarDatosBase] = useState(false);
  const [basePersonal, setBasePersonal] = useState<Array<PersonaCoincidencia & { firma: string; updatedAt: number; cedula?: string; telefono?: string }>>([]);
  const [baseCargada, setBaseCargada] = useState(false);
  const [firmaPorPersona, setFirmaPorPersona] = useState<Record<number, string>>({});
  const [guardarFirmaBase, setGuardarFirmaBase] = useState<Record<number, boolean>>({});
  const [slyaCoordinador, setSlyaCoordinador] = useState(profile.nombre ?? "");
  const [cedulaCoordinador, setCedulaCoordinador] = useState("");
  // Valor por hora del coordinador: su fila en la OPC y la SLYA (en los formatos llenos: 2 h = 22.000).
  const [slyaValorHora, setSlyaValorHora] = useState("11.000");
  const [eventos, setEventos] = useState<EventoSlya[]>([nuevoEvento()]);
  const [leyendo, setLeyendo] = useState(false);
  const [generando, setGenerando] = useState<"" | "opc" | "slya" | "word">("");
  const [error, setError] = useState("");
  const [restaurado, setRestaurado] = useState(false);
  const [fuentes, setFuentes] = useState<Uint8Array[] | null>(null);
  const [semilla, setSemilla] = useState(() =>
    Math.floor(Math.random() * 2 ** 31),
  );
  const [previa, setPrevia] = useState<string[] | null>(null);
  const [actualizando, setActualizando] = useState(false);
  // En iPad/tabletas: abrir el PDF en Goodnotes (menú Compartir con archivos).
  const [puedeCompartir, setPuedeCompartir] = useState(false);
  useEffect(() => {
    try {
      setPuedeCompartir(
        !!navigator.canShare?.({
          files: [
            new File([new Uint8Array(1)], "a.pdf", { type: "application/pdf" }),
          ],
        }),
      );
    } catch {
      setPuedeCompartir(false);
    }
  }, []);
  // Encabezado de la hoja: lo que Goodnotes leyó en cada línea y qué líneas se corrigen (se tapan y se reescriben).
  const [leidos, setLeidos] = useState<Partial<Record<CampoOpc, string>>>({});
  const [corregir, setCorregir] = useState<CampoOpc[]>([]);
  // SLYA: vista previa antes de descargar (se descarga exactamente lo que se vio).
  const [slyaLista, setSlyaLista] = useState<{
    clave: string;
    blob: Blob;
    nombre: string;
    imagenes: string[];
  } | null>(null);
  const [viendoSlya, setViendoSlya] = useState(false);
  const ultimoPdf = useRef<{ clave: string; out: Uint8Array } | null>(null);

  const conHoja = !!hoja && !!paginas;

  async function cargarBasePersonal(): Promise<Array<PersonaCoincidencia & { firma: string; updatedAt: number; cedula?: string; telefono?: string }>> {
    const res = await apiFetch("/api/personal");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "No se pudo cargar la base de firmas.");
    const personas = data.personas ?? [];
    setBasePersonal(personas);
    setBaseCargada(true);
    return personas;
  }
  const coincidenciaPersona = (p: Persona) => coincidirNombre(p.nombre, basePersonal);
  const idFirmaPersona = (p: Persona) => {
    const match = coincidenciaPersona(p);
    return Object.prototype.hasOwnProperty.call(firmaPorPersona, p.id) ? firmaPorPersona[p.id] : match.estado === "unica" ? match.persona.id : "";
  };

  async function firmasParaUso() {
    if (!completarDatosBase || !personal.some((p) => p.ref)) return basePersonal;
    const elegidas = personal.flatMap((p) => {
      if (!p.ref || p.firmaDibujada) return [];
      const pg = paginas?.[p.ref.pagina];
      const fila = pg?.filas[p.ref.fila];
      const id = idFirmaPersona(p);
      const necesitaDatos = completarDatosBase && (!fila?.conCedula || !fila?.conTelefono);
      return fila && id && necesitaDatos ? [{ id, nombre: p.nombre, eventoNombre: evento }] : [];
    });
    if (!elegidas.length) return basePersonal;
    const res = await apiFetch("/api/personal/uso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firmas: false, personas: elegidas }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "No se pudieron verificar las firmas autorizadas.");
    return basePersonal.map((p) => ({ ...p, ...data.personas.find((x: { id: string }) => x.id === p.id) }));
  }

  function firmasDeLaHoja() {
    if (!completarFirmas || !paginas) return [];
    return personal.flatMap((p) => {
      if (!p.ref || p.firmaDibujada || !p.nombre.trim()) return [];
      const pg = paginas[p.ref.pagina], fila = pg.filas[p.ref.fila], id = idFirmaPersona(p);
      if (fila.conFirma || !id) return [];
      const base = basePersonal.find((x) => x.id === id);
      if (!base || base.nombreNorm !== normalize(p.nombre)) return [];
      const celda = { x0: OPC.columnas.valor.x1 + 6, x1: OPC.bordesX[OPC.bordesX.length - 1] - 6, y0: fila.y0 + 1, y1: fila.y1 - 1 };
      return [{ id, nombre: p.nombre, pagina: pg.n, ...rectEnPdf(pg.geo, celda) }];
    });
  }

  async function insertarFirmasPdf(pdf: Uint8Array) {
    const firmas = firmasDeLaHoja();
    if (!firmas.length) return pdf;
    const res = await apiFetch("/api/personal/insertar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origen: "opc", eventoNombre: evento, pdf: bytesABase64(pdf), firmas }) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error ?? "No se pudieron insertar las firmas autorizadas."); }
    return new Uint8Array(await res.arrayBuffer());
  }

  async function registrarFirmasEnWord() {
    if (!completarFirmas) return;
    const firmas = firmasDeLaHoja().map(({ id, nombre }) => ({ id, nombre, eventoNombre: evento }));
    if (!firmas.length) return;
    const res = await apiFetch("/api/personal/uso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firmas: true, personas: firmas }) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error ?? "No se pudieron verificar las firmas autorizadas."); }
  }

  // Dependencias ya usadas (centro de costos, área, proyecto, cuenta).
  useEffect(() => {
    void apiFetch("/api/opc/datos")
      .then((r) => (r.ok ? r.json() : { dependencias: [] }))
      .then((d) => setGuardadas(d.dependencias ?? []))
      .catch(() => undefined);
  }, []);

  // Letras manuscritas (una vez; quedan en caché del navegador).
  useEffect(() => {
    void Promise.all(
      FUENTES.map((f) =>
        fetch(`/fonts/manuscrita/${f}`).then((r) => r.arrayBuffer()),
      ),
    )
      .then((b) => setFuentes(b.map((x) => new Uint8Array(x))))
      .catch(() => undefined);
  }, []);

  // ---- Borrador en el equipo ----
  const claveBorrador = `opc:${user.uid}`;
  useEffect(() => {
    let vivo = true;
    void leerBorrador<Borrador>(claveBorrador)
      .then(async (b) => {
        if (!b || !vivo) return;
        setDep(b.dep);
        setEvento(limpiarEvento(b.evento));
        setFecha(b.fecha);
        setHoraCitacion(b.horaCitacion);
        setHoraEvento(b.horaEvento);
        setHoraFin(b.horaFin);
        setCoordinador(b.coordinador);
        setValorHora(b.valorHora);
        setSlyaCoordinador(b.slyaCoordinador);
        if (b.depSlya) setDepSlya(b.depSlya);
        setSlyaValorHora(b.slyaValorHora || "11.000");
        if (b.eventos.length) setEventos(b.eventos.map((e) => nuevoEvento(e)));
        const personas = b.personal.map((p) =>
          nuevaPersona({ ...p, cedula: "", telefono: "" }),
        );
        if (b.hoja) {
          setLeyendo(true);
          const { analizarHojaOpc } = await import("@/lib/opc/hoja-navegador");
          const pags = await analizarHojaOpc(b.hoja.bytes).catch(() => null);
          if (!vivo) return;
          if (pags?.length) {
            setHoja(b.hoja);
            setPaginas(pags);
            setPersonal(
              personas.filter(
                (p) => p.ref && pags[p.ref.pagina]?.filas[p.ref.fila],
              ),
            );
          }
        } else if (personas.length) {
          setManual(true);
          setPersonal(personas);
        }
      })
      .finally(() => {
        if (!vivo) return;
        setLeyendo(false);
        setRestaurado(true);
      });
    return () => {
      vivo = false;
    };
  }, [claveBorrador]);
  useEffect(() => {
    if (!restaurado) return;
    const t = window.setTimeout(() => {
      void guardarBorrador<Borrador>(claveBorrador, {
        dep,
        hoja,
        evento,
        fecha,
        horaCitacion,
        horaEvento,
        horaFin,
        coordinador,
        valorHora,
        personal: personal.map(
          ({ cedula: _c, telefono: _t, firmaDibujada: _f, ...resto }) => resto,
        ),
        slyaCoordinador,
        depSlya,
        slyaValorHora,
        eventos,
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [
    restaurado,
    claveBorrador,
    depSlya,
    dep,
    hoja,
    evento,
    fecha,
    horaCitacion,
    horaEvento,
    horaFin,
    coordinador,
    valorHora,
    personal,
    slyaCoordinador,
    slyaValorHora,
    eventos,
  ]);

  // ?cargar=<id> (desde el Historial de hojas): llena la SLYA guardada para volver a descargarla.
  useEffect(() => {
    if (!restaurado) return;
    const id = new URLSearchParams(location.search).get("cargar");
    if (!id) return;
    void apiFetch("/api/hojas")
      .then((r) => (r.ok ? r.json() : { hojas: [] }))
      .then((d: { hojas: HojaGuardada[] }) => {
        const h = d.hojas.find((x) => x.id === id && x.tipo === "slya");
        if (!h) return;
        setVista("slya");
        setDepSlya({
          dependencia: h.dependencia,
          centroCostos: h.centroCostos,
          area: h.area,
          proyecto: h.proyecto,
          cuenta: h.cuenta,
        });
        setSlyaCoordinador(h.coordinador);
        setEventos(
          h.eventos.length
            ? h.eventos.map((e) =>
                nuevoEvento({
                  evento: e.evento,
                  fecha: e.fecha,
                  llegada: e.llegada,
                  salida: e.salida,
                  horas: horasOpc(e.horas),
                  valor: valorOpc(e.valor),
                }),
              )
            : [nuevoEvento()],
        );
        toast.success(
          "SLYA cargada",
          "Escribe la cédula del coordinador y descárgala.",
        );
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurado]);

  function empezarDeNuevo() {
    setDep(VACIA);
    setPrecargada(false);
    setHoja(null);
    setPaginas(null);
    setManual(false);
    setEvento("");
    setFecha("");
    setHoraCitacion("");
    setHoraEvento("");
    setHoraFin("");
    setPersonal([]);
    setGuardarFirmaBase({});
    setEventos([nuevoEvento()]);
    setPrevia(null);
    setError("");
    void borrarBorrador(claveBorrador);
  }

  /** Al escribir una dependencia conocida se precargan sus datos (a la vista y editables). */
  function cambiarDependencia(nombre: string) {
    const conocida = guardadas.find(
      (g) => normalize(g.dependencia) === normalize(nombre),
    );
    if (conocida) {
      setDep({ ...conocida, dependencia: nombre });
      setPrecargada(true);
    } else {
      setDep((d) => ({ ...d, dependencia: nombre }));
      setPrecargada(false);
    }
  }

  /** Llena las casillas con lo que ya está escrito en la hoja (para que las horas se calculen igual). */
  function usarLeidos(t: Partial<Record<CampoOpc, string>>) {
    setLeidos(t);
    // Números: sin espacios. Goodnotes a veces los lee mal, así que si la dependencia ya se usó
    // antes se prefieren los números guardados (y no se aprende un número mal leído).
    const digitos = (v?: string) => (v ?? "").replace(/\D/g, "");
    if (t.evento?.trim()) setEvento(t.evento.trim());
    const nombreDep = t.dependencia?.trim();
    const conocida = nombreDep
      ? guardadas.find((g) => normalize(g.dependencia) === normalize(nombreDep))
      : undefined;
    setDep((d) => ({
      ...d,
      dependencia: nombreDep || d.dependencia,
      area: conocida?.area || digitos(t.area) || d.area,
      proyecto: conocida?.proyecto || digitos(t.proyecto) || d.proyecto,
      centroCostos:
        conocida?.centroCostos || digitos(t.centroCostos) || d.centroCostos,
      cuenta: conocida?.cuenta || d.cuenta,
    }));
    const f = fechaLeida(t.fecha);
    if (f) setFecha(f);
    const hora = (v?: string) =>
      v ? parseHora(v.replace(/(\d)\s*[:.]\s*(\d)/, "$1:$2")) : null;
    const cit = hora(t.horaCitacion);
    const ev = hora(t.horaEvento);
    const fin = hora(t.horaFin);
    if (cit) setHoraCitacion(cit);
    if (ev) setHoraEvento(ev);
    if (fin) setHoraFin(fin);
  }

  async function subirHoja(f: File | null | undefined) {
    if (!f) return;
    setError("");
    setGuardarFirmaBase({});
    if (!(f.type === "application/pdf" || /\.pdf$/i.test(f.name)))
      return setError(
        "Sube el PDF de la planilla OPC (el que exporta Goodnotes).",
      );
    if (f.size > 15 * 1024 * 1024) return setError("El archivo supera 15 MB.");
    setLeyendo(true);
    setPrevia(null);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const { analizarHojaOpc } = await import("@/lib/opc/hoja-navegador");
      const pags = await analizarHojaOpc(bytes);
      if (!pags.length)
        throw new Error(
          "No encontré la tabla de la planilla OPC. Sube el PDF de la hoja (no una foto ni otro formato).",
        );
      const personas = personasDeHoja(pags, coordinador);
      setHoja({ nombre: f.name.replace(/\.[^.]+$/, ""), bytes });
      setPaginas(pags);
      setManual(false);
      setCorregir([]);
      usarLeidos(pags[0].textosEncabezado);
      // El coordinador primero en la lista (en la hoja queda donde lo escribieron).
      setPersonal(personas);
      setSemilla(Math.floor(Math.random() * 2 ** 31));
      if (!personas.length)
        setError(
          "La hoja no tiene filas por llenar: o está vacía o todas ya traen horas.",
        );
    } catch (e) {
      setHoja(null);
      setPaginas(null);
      setError((e as Error).message || "No se pudo abrir la hoja.");
    } finally {
      setLeyendo(false);
    }
  }

  const vh = Number(soloDigitos(valorHora)) || 0;
  const vhCoord = Number(soloDigitos(slyaValorHora)) || 0;
  const calcPersonal = personal.map((p) =>
    efectivos(p, horaCitacion, horaFin, p.coord ? vhCoord : vh),
  );
  const hayCoordinador = personal.some((p) => p.coord);
  const calcEventos = eventos.map((e) => efectivos(e, "", "", vhCoord));
  const totalOpc = calcPersonal.reduce((a, f) => a + (f.valor ?? 0), 0);
  const totalSlya = calcEventos.reduce((a, f) => a + (f.valor ?? 0), 0);

  // Lo que la hoja ya trae escrito en el encabezado (no se toca).
  const escritos = useMemo(
    () => new Set<CampoOpc>(paginas?.[0]?.encabezadoEscrito ?? []),
    [paginas],
  );
  const yaLlenas =
    paginas?.reduce(
      (a, p) => a + p.filas.filter((f) => f.conNombre && f.yaLlena).length,
      0,
    ) ?? 0;
  const sinFirma = conHoja
    ? personal.filter(
        (p) =>
          p.ref &&
          !p.firmaDibujada &&
          !paginas![p.ref.pagina].filas[p.ref.fila].conFirma,
      )
    : [];

  const faltaDep =
    !dep.dependencia.trim() && !escritos.has("dependencia")
      ? "Escribe la dependencia encargada."
      : !dep.centroCostos.trim() && !escritos.has("centroCostos")
        ? "Falta el centro de costos (cada dependencia tiene uno distinto)."
        : "";
  const personasValidas = conHoja
    ? personal
    : personal.filter((p) => p.nombre.trim());
  const sinHoras = personal.filter(
    (p, i) => personasValidas.includes(p) && calcPersonal[i].horas == null,
  ).length;
  const eventosValidos = eventos.filter((e) => e.evento.trim());
  const faltaOpc =
    faltaDep ||
    (!conHoja && !manual
      ? "Sube la planilla OPC firmada."
      : !evento.trim() && !escritos.has("evento")
        ? "Escribe el nombre del evento."
        : !personasValidas.length
          ? "No hay personas por llenar."
          : sinHoras
            ? "Falta la hora de citación o de finalización (o las horas de alguien)."
            : "");
  const faltaSlya = !depSlya.dependencia.trim()
    ? "Escribe la dependencia encargada."
    : !depSlya.centroCostos.trim()
      ? "Falta el centro de costos."
      : !slyaCoordinador.trim()
        ? "Escribe el nombre del coordinador."
        : !eventosValidos.length
          ? "Agrega al menos un evento a la SLYA."
          : "";

  const sugerencias = useMemo(
    () => guardadas.map((g) => g.dependencia),
    [guardadas],
  );
  // Números que más se repiten (centro de costos, área, proyecto, cuenta): se sugieren al escribir,
  // el más usado primero. Salen de las dependencias ya usadas (se guardan al descargar).
  const repetidos = useMemo(() => {
    const lista = (campo: "centroCostos" | "area" | "proyecto" | "cuenta") => {
      const cuenta = new Map<string, number>();
      for (const g of guardadas) {
        const v = (g[campo] ?? "").trim();
        if (v)
          cuenta.set(
            v,
            (cuenta.get(v) ?? 0) + ((g as { usos?: number }).usos ?? 1),
          );
      }
      return [...cuenta].sort((a, b) => b[1] - a[1]).map(([v]) => v);
    };
    return {
      centroCostos: lista("centroCostos"),
      area: lista("area"),
      proyecto: lista("proyecto"),
      cuenta: lista("cuenta"),
    };
  }, [guardadas]);
  const eventoListo = !!evento.trim() || escritos.has("evento");
  const horarioListo = !!horaCitacion && !!horaFin;
  const pendientes: Array<[string, boolean]> = [
    ["Hoja firmada", conHoja || manual],
    ["Dependencia y centro de costos", !faltaDep],
    ["Evento", eventoListo],
    [
      "Citación y finalización",
      horarioListo || (personasValidas.length > 0 && !sinHoras),
    ],
    ["Personal con horas", personasValidas.length > 0 && !sinHoras],
  ];

  /** Valores del encabezado tal como se escriben a mano. */
  const encabezado: Record<CampoOpc, string> = {
    evento,
    area: dep.area,
    dependencia: dep.dependencia,
    proyecto: dep.proyecto,
    fecha: fechaOpc(fecha),
    centroCostos: dep.centroCostos,
    horaCitacion: horaOpc(horaCitacion),
    horaEvento: horaOpc(horaEvento),
    horaFin: horaOpc(horaFin),
    firmaCoordinador: "", // la firma es la imagen de la firma propia, nunca el nombre
  };

  /** Qué se escribe en la hoja firmada: llegada, salida, horas, valor, total y el encabezado que falte. */
  function trazosHoja(firmasEnUso = basePersonal, incluirFirmas = true): Trazo[] | null {
    if (!paginas) return null;
    const filas = personal
      .map((p, i) => ({ p, c: calcPersonal[i] }))
      .filter(({ p }) => p.ref)
      .map(({ p, c }) => {
        const pg = paginas[p.ref!.pagina];
        const f = pg.filas[p.ref!.fila];
        return {
          pagina: pg.n,
          y0: f.y0,
          y1: f.y1,
          llegada: c.llegada,
          salida: c.salida,
          horas: c.horas,
          valor: c.valor,
        };
      });
    const usadas = paginas.filter((_, i) =>
      personal.some((p) => p.ref?.pagina === i),
    );
    const ultima = usadas[usadas.length - 1];
    const total = ultima?.total
      ? { pagina: ultima.n, celda: ultima.total, valor: totalOpc }
      : null;
    const enc = paginas.flatMap((pg) =>
      (Object.keys(encabezado) as CampoOpc[])
        .filter(
          (c) =>
            (!pg.encabezadoEscrito.includes(c) || corregir.includes(c)) &&
            encabezado[c].trim(),
        )
        .map((campo) => ({
          pagina: pg.n,
          campo,
          texto: encabezado[campo],
          corregir:
            corregir.includes(campo) && pg.encabezadoEscrito.includes(campo),
        })),
    );
    // Tu firma en "FIRMA COORDINADOR EVENTO" si eres el coordinador y la línea está vacía.
    if (firmaPng && esMiNombre(coordinador))
      for (const pg of paginas)
        if (!pg.encabezadoEscrito.includes("firmaCoordinador"))
          enc.push({
            pagina: pg.n,
            campo: "firmaCoordinador",
            texto: "",
            corregir: false,
            imagen: firmaPng,
          } as (typeof enc)[number]);
    // Firmas hechas en el equipo por quien no había firmado: en su casilla FIRMA.
    const firmasEnVivo: Trazo[] = personal
      .filter((x) => x.firmaDibujada && x.ref)
      .map((x) => {
        const pg = paginas[x.ref!.pagina];
        const f = pg.filas[x.ref!.fila];
        return {
          pagina: pg.n,
          celda: {
            x0: OPC.columnas.valor.x1 + 6,
            x1: OPC.bordesX[OPC.bordesX.length - 1] - 6,
            y0: f.y0 + 1,
            y1: f.y1 - 1,
          },
          texto: "",
          pluma: 0,
          imagen: x.firmaDibujada,
        };
      });
    const firmasBase: Trazo[] = personal.flatMap((p, i) => {
      if ((!completarFirmas && !completarDatosBase) || !p.ref || p.firmaDibujada || !p.nombre.trim()) return [];
      const pg = paginas[p.ref.pagina];
      const f = pg.filas[p.ref.fila];
      const id = idFirmaPersona(p);
      const base = firmasEnUso.find((x) => x.id === id);
      if (!base || base.nombreNorm !== normalize(p.nombre)) return [];
      const celda = { x0: OPC.columnas.valor.x1 + 6, x1: OPC.bordesX[OPC.bordesX.length - 1] - 6, y0: f.y0 + 1, y1: f.y1 - 1 };
      const out: Trazo[] = [];
      if (incluirFirmas && completarFirmas && !f.conFirma && base.firma) out.push({ pagina: pg.n, celda, texto: "", pluma: 8000 + i, imagen: Uint8Array.from(atob(base.firma), (c) => c.charCodeAt(0)), firmaPersonal: true });
      if (completarDatosBase && !f.conCedula && base.cedula) out.push({ pagina: pg.n, celda: { x0: OPC.columnas.cedula.x0 + 2, x1: OPC.columnas.cedula.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 }, texto: base.cedula, pluma: 8000 + i, escala: 0.72 });
      if (completarDatosBase && !f.conTelefono && base.telefono) out.push({ pagina: pg.n, celda: { x0: OPC.columnas.telefono.x0 + 2, x1: OPC.columnas.telefono.x1 - 2, y0: f.y0 + 1, y1: f.y1 - 1 }, texto: base.telefono, pluma: 8000 + i, escala: 0.72 });
      return out;
    });
    return [...trazosHojaOpc(filas, total, enc), ...firmasEnVivo, ...firmasBase];
  }

  /** La hoja firmada completa, en PDF. */
  async function armarHoja(firmasEnUso = basePersonal, incluirFirmas = true): Promise<Uint8Array | null> {
    const trazos = trazosHoja(firmasEnUso, incluirFirmas);
    if (!hoja || !paginas || !fuentes || !trazos) return null;
    const geos: PaginaGeo[] = [];
    paginas.forEach((p) => (geos[p.n] = p.geo));
    const { escribirPdf } = await import("@/lib/general/escribir");
    return escribirPdf(hoja.bytes, trazos, geos, fuentes, semilla);
  }

  /**
   * Word editable: de fondo la hoja firmada; encima, cada dato que escribe la app en su cuadro de texto, y
   * el nombre, la cédula y el teléfono de cada fila en su propio cuadro (con la letra original) para
   * corregirlos o agregar a alguien. La firma queda en el fondo.
   */
  async function descargarWordOpc() {
    if (faltaOpc) return toast.error("Falta un dato", faltaOpc);
    if (!hoja || !paginas || !fuentes)
      return toast.error(
        "Un momento",
        "Se están cargando las letras; intenta de nuevo.",
      );
    setGenerando("word");
    try {
      const firmasEnUso = await firmasParaUso();
      const trazos = trazosHoja(firmasEnUso);
      if (!trazos) throw new Error("No se pudo preparar la hoja.");
      const c = OPC.columnas;
      const m = 1.6; // deja las líneas de la tabla en el fondo
      const recortes = paginas.flatMap((pg) =>
        pg.filas.flatMap((f) =>
          (["nombre", "cedula", "telefono"] as const).map((col) => ({
            pagina: pg.n,
            x: c[col].x0 + m,
            y: f.y0 + m,
            ancho: c[col].x1 - c[col].x0 - 2 * m,
            alto: f.y1 - f.y0 - 2 * m,
          })),
        ),
      );
      // Líneas del encabezado que se corrigen: en el fondo quedan en blanco.
      const tapados = trazos
        .filter((t) => t.tapar)
        .map((t) => ({
          pagina: t.pagina,
          x: t.tapar!.x0,
          y: t.tapar!.y0,
          ancho: t.tapar!.x1 - t.tapar!.x0,
          alto: t.tapar!.y1 - t.tapar!.y0,
        }));
      const [{ paginasComoImagen }, { hojaEditableAWord }] = await Promise.all([
        import("@/lib/general/navegador"),
        import("@/lib/general/word"),
      ]);
      const { fondos, celdas } = await paginasComoImagen(hoja.bytes, [
        ...recortes,
        ...tapados,
      ]);
      const originales = [
        ...recortes.map((r, i) => ({ ...r, jpeg: celdas[i] })),
        // Firma propia: imagen en su cuadro (se puede mover o borrar en Word).
        ...trazos.filter((t) => t.imagen).map((t) => {
          let x = t.celda.x0, y = t.celda.y0, ancho = t.celda.x1 - t.celda.x0, alto = t.celda.y1 - t.celda.y0;
          if (t.firmaPersonal) {
            const bytes = t.imagen!;
            const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            const iw = v.getUint32(16), ih = v.getUint32(20), scale = Math.min(ancho * 0.85 / iw, alto * 0.85 / ih);
            ancho = iw * scale; alto = ih * scale; x += ((t.celda.x1 - t.celda.x0) - ancho) / 2; y += ((t.celda.y1 - t.celda.y0) - alto) / 2;
          }
          return { pagina: t.pagina, x, y, ancho, alto, jpeg: t.imagen!, png: true };
        }),
      ];
      const cajas = trazos
        .filter((t) => !t.imagen)
        .map((t) => ({
          pagina: t.pagina,
          x: t.celda.x0,
          y: t.celda.y0,
          ancho: t.celda.x1 - t.celda.x0,
          alto: t.celda.y1 - t.celda.y0,
          texto: t.texto,
          pluma: t.pluma,
          escala: t.escala,
        }));
      const letras = FUENTES.map((_, i) => ({
        nombre: NOMBRES_FUENTES[i],
        bytes: fuentes[i],
      }));
      saveBlob(
        await hojaEditableAWord(fondos, cajas, letras, semilla, originales),
        `${hoja.nombre} - completa.docx`,
      );
      await registrarFirmasEnWord();
      recordarDependencia();
      avisarFirmasOpc(await registrarOpc());
      toast.success(
        "Word descargado",
        "Toca un nombre, una cédula o un dato para cambiarlo.",
      );
    } catch {
      toast.error("No se pudo armar el Word", "Intenta de nuevo.");
    } finally {
      setGenerando("");
    }
  }

  /** Menú Compartir del iPad/tableta con el PDF listo (Goodnotes, Archivos, WhatsApp…). */
  async function compartirOpc() {
    if (!hoja) return;
    const listoPdf =
      ultimoPdf.current?.clave === clave ? ultimoPdf.current.out : null;
    if (!listoPdf && !completarFirmas && !completarDatosBase)
      return toast.error(
        "Un momento",
        "Se está actualizando la hoja; intenta en un segundo.",
      );
    let archivo: File | null = null;
    try {
      const datos = await firmasParaUso();
      const borrador = completarFirmas || completarDatosBase ? await armarHoja(datos, false) : listoPdf;
      const final = borrador && completarFirmas ? await insertarFirmasPdf(borrador) : borrador;
      if (!final) throw new Error("No se pudo preparar el PDF.");
      archivo = new File([new Uint8Array(final)], `${hoja.nombre} - completa.pdf`, { type: "application/pdf" });
      await navigator.share({ files: [archivo], title: archivo.name });
      avisarFirmasOpc(await registrarOpc());
      recordarDependencia();
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      if (archivo) saveBlob(archivo, archivo.name);
      else toast.error("No se pudo preparar el PDF", (e as Error).message);
    }
  }

  // Vista previa en vivo de la hoja firmada.
  const clave = JSON.stringify([
    hoja?.nombre,
    personal,
    horaCitacion,
    horaFin,
    horaEvento,
    evento,
    fecha,
    dep,
    coordinador,
    valorHora,
    slyaValorHora,
    semilla,
    !!fuentes,
    corregir,
    completarFirmas,
    completarDatosBase,
    firmaPorPersona,
    basePersonal.map((p) => [p.id, p.updatedAt]),
  ]);
  useEffect(() => {
    if (!conHoja || !fuentes || !personal.length) return;
    let vigente = true;
    setActualizando(true);
    const t = window.setTimeout(async () => {
      try {
        const out = await armarHoja();
        if (!out || !vigente) return;
        ultimoPdf.current = { clave, out };
        const { vistaPrevia } = await import("@/lib/general/navegador");
        const imgs = await vistaPrevia(out);
        if (vigente) setPrevia(imgs);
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
  }, [clave, conHoja]);

  /** Guarda en la base solo firmas marcadas con autorización explícita. */
  async function guardarFirmasAutorizadasOpc() {
    type CandidataFirma = { id: number; nombre: string; firma: Uint8Array | null; recorte: { pagina: number; celda: { x0: number; x1: number; y0: number; y1: number }; pxPorPt: number } | null };
    const candidatas: CandidataFirma[] = personal.flatMap((p): CandidataFirma[] => {
      if (!guardarFirmaBase[p.id] || !p.nombre.trim()) return [];
      if (p.firmaDibujada) return [{ id: p.id, nombre: p.nombre.trim(), firma: p.firmaDibujada, recorte: null }];
      if (!p.ref || !paginas) return [];
      const pg = paginas[p.ref.pagina], fila = pg?.filas[p.ref.fila];
      if (!pg || !fila?.conFirma) return [];
      return [{
        id: p.id,
        nombre: p.nombre.trim(),
        firma: null,
        recorte: { pagina: pg.n, celda: { x0: OPC.columnas.valor.x1 + 6, x1: OPC.bordesX[OPC.bordesX.length - 1] - 6, y0: fila.y0 + 1, y1: fila.y1 - 1 }, pxPorPt: pg.geo.pxPorPt },
      }];
    });
    if (!candidatas.length) return { guardadas: 0, yaExistian: 0, errores: [] as string[] };
    try {
      const base = baseCargada ? basePersonal : await cargarBasePersonal();
      const pendientes: typeof candidatas = [];
      const vistos = new Set<string>();
      let yaExistian = 0;
      for (const p of candidatas) {
        const claveNombre = normalize(p.nombre);
        if (!claveNombre || vistos.has(claveNombre)) continue;
        vistos.add(claveNombre);
        if (coincidirNombre(p.nombre, base).estado !== "sin-firma") { yaExistian++; continue; }
        pendientes.push(p);
      }
      const recortadas = pendientes.filter((p) => p.recorte);
      const pngs = recortadas.length
        ? await (await import("@/lib/general/navegador")).extraerFirmas(hoja?.bytes ?? new Uint8Array(), recortadas.map((p) => p.recorte!))
        : [];
      const pngPorId = new Map(recortadas.map((p, i) => [p.id, pngs[i]]));
      let guardadas = 0;
      const errores: string[] = [];
      for (const p of pendientes) {
        const png = p.firma ?? pngPorId.get(p.id) ?? null;
        if (!png?.length) { errores.push(`${p.nombre}: no se pudo recortar la firma.`); continue; }
        if (png.byteLength > FIRMA_MAX_BYTES) { errores.push(`${p.nombre}: la firma supera 150 KB.`); continue; }
        const firma = bytesABase64(png);
        const res = await apiFetch("/api/personal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nombre: p.nombre, firma, consentimiento: { otorgado: true, nota: "Autorización para reutilizar la firma confirmada al guardar la planilla OPC." }, guardarCedula: false, guardarTelefono: false, eventoNombre: evento }),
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

  function avisarFirmasOpc(resultado: Awaited<ReturnType<typeof guardarFirmasAutorizadasOpc>>) {
    if (resultado.guardadas) toast.success("Firmas autorizadas guardadas", resultado.guardadas === 1 ? "1 firma se agregó a Firmas autorizadas." : `${resultado.guardadas} firmas se agregaron a Firmas autorizadas.`);
    if (resultado.yaExistian) toast.info("Firmas ya registradas", resultado.yaExistian === 1 ? "1 firma no se reemplazó porque ya estaba en la base." : `${resultado.yaExistian} firmas no se reemplazaron porque ya estaban en la base.`);
    if (resultado.errores.length) toast.error("Algunas firmas no se guardaron", resultado.errores[0]);
  }

  /** Guarda la OPC en el Historial de hojas (sin cédulas ni teléfonos). */
  async function registrarOpc() {
    guardarEnHistorial({
      tipo: "opc",
      clave: hoja?.nombre ?? `a mano|${evento}|${fecha}`,
      evento: evento || leidos.evento || "",
      fecha,
      dependencia: dep.dependencia,
      centroCostos: dep.centroCostos,
      area: dep.area,
      proyecto: dep.proyecto,
      coordinador,
      personas: personal
        .map((p, i) => ({ p, c: calcPersonal[i] }))
        .filter(({ p }) => p.ref || p.nombre.trim())
        .map(({ p, c }) => ({
          nombre: (
            p.nombre ||
            (p.ref && paginas
              ? `Fila ${paginas[p.ref.pagina].filas[p.ref.fila].n}`
              : "")
          ).slice(0, 80),
          cargo: p.coord ? "C" : "",
          llegada: c.llegada,
          salida: c.salida,
          horas: c.horas,
          valor: c.valor,
        })),
      totalHoras: calcPersonal.reduce((a, c) => a + (c.horas ?? 0), 0),
      totalValor: totalOpc,
    });
    return guardarFirmasAutorizadasOpc();
  }

  /** Guarda la SLYA en el historial: con esto se puede volver a descargar (sin la cédula). */
  function registrarSlya() {
    const validos = eventos
      .map((e, i) => ({ e, c: calcEventos[i] }))
      .filter(({ e }) => e.evento.trim());
    const mes = (validos.find(({ e }) => e.fecha)?.e.fecha ?? "").slice(0, 7);
    guardarEnHistorial({
      tipo: "slya",
      clave: `${normalize(depSlya.dependencia)}|${mes}`,
      evento: validos
        .map(({ e }) => e.evento.trim())
        .join(", ")
        .slice(0, 120),
      fecha: validos.find(({ e }) => e.fecha)?.e.fecha ?? "",
      dependencia: depSlya.dependencia,
      centroCostos: depSlya.centroCostos,
      area: depSlya.area,
      proyecto: depSlya.proyecto,
      cuenta: depSlya.cuenta,
      coordinador: slyaCoordinador,
      eventos: validos.map(({ e, c }) => ({
        evento: e.evento.trim(),
        fecha: e.fecha,
        llegada: c.llegada,
        salida: c.salida,
        horas: c.horas,
        valor: c.valor,
      })),
      totalHoras: validos.reduce((a, { c }) => a + (c.horas ?? 0), 0),
      totalValor: totalSlya,
    });
  }

  /** Recuerda la dependencia (sin datos de personas) para precargarla la próxima vez. */
  function recordarDependencia(d: Dependencia = dep) {
    if (!d.dependencia.trim() || !d.centroCostos.trim()) return;
    void apiFetch("/api/opc/datos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(d),
    }).catch(() => undefined);
    setGuardadas((g) => {
      const antes = g.find(
        (x) => normalize(x.dependencia) === normalize(d.dependencia),
      ) as (Dependencia & { usos?: number }) | undefined;
      return [
        { ...d, usos: (antes?.usos ?? 0) + 1 } as Dependencia,
        ...g.filter(
          (x) => normalize(x.dependencia) !== normalize(d.dependencia),
        ),
      ];
    });
  }

  /** Dependencia de la SLYA: si ya se usó, se precargan sus datos (a la vista y editables). */
  function cambiarDependenciaSlya(nombre: string) {
    const conocida = guardadas.find(
      (g) => normalize(g.dependencia) === normalize(nombre),
    );
    setDepSlya((d) =>
      conocida
        ? { ...conocida, dependencia: nombre }
        : { ...d, dependencia: nombre },
    );
  }

  async function descargarOpc() {
    if (faltaOpc) return toast.error("Falta un dato", faltaOpc);
    setGenerando("opc");
    try {
      if (conHoja) {
        const firmasEnUso = await firmasParaUso();
        let out = completarFirmas || completarDatosBase
          ? await armarHoja(firmasEnUso, false)
          : ultimoPdf.current?.clave === clave ? ultimoPdf.current.out : await armarHoja();
        if (out && completarFirmas) out = await insertarFirmasPdf(out);
        if (!out)
          throw new Error("Se están cargando las letras; intenta de nuevo.");
        saveBlob(
          new Blob([new Uint8Array(out)], { type: "application/pdf" }),
          `${hoja!.nombre} - completa.pdf`,
        );
        recordarDependencia();
      } else {
        await descargarServidor("opc");
      }
      avisarFirmasOpc(await registrarOpc());
      toast.success("Planilla OPC descargada");
    } catch (e) {
      toast.error("No se pudo generar", (e as Error).message);
    } finally {
      setGenerando("");
    }
  }

  // Lo que define la SLYA: si cambia, la vista previa ya no sirve.
  const claveSlya = JSON.stringify([
    depSlya,
    slyaCoordinador,
    cedulaCoordinador,
    eventos,
    slyaValorHora,
    semilla,
  ]);
  const slyaVigente = slyaLista?.clave === claveSlya;

  /** Arma la SLYA en el equipo, sobre la plantilla oficial (la cédula del coordinador no sale del equipo). */
  async function armarSlya(): Promise<{ blob: Blob; nombre: string } | null> {
    if (!fuentes) return null;
    const plantilla = new Uint8Array(
      await (await fetch("/plantillas-opc/Plantilla_SLYA.pdf")).arrayBuffer(),
    );
    const { generarSlya } = await import("@/lib/opc/generar");
    const datos = {
      ...depSlya,
      coordinador: slyaCoordinador.trim(),
      firma: esMiNombre(slyaCoordinador) ? firmaPng : null,
      cedulaCoordinador,
      eventos: eventos
        .map((e, i) => ({ e, c: calcEventos[i] }))
        .filter(({ e }) => e.evento.trim())
        .map(({ e, c }) => ({
          evento: e.evento.trim(),
          fecha: e.fecha,
          llegada: c.llegada,
          salida: c.salida,
          horas: c.horas,
          valor: c.valor,
        })),
    };
    const out = await generarSlya(datos, plantilla, fuentes, semilla + 1);
    const nombre =
      `SLYA ${depSlya.dependencia}`
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim() + ".pdf";
    return {
      blob: new Blob([new Uint8Array(out)], { type: "application/pdf" }),
      nombre,
    };
  }

  // La vista previa de la SLYA siempre a la vista: se rehace sola con cada cambio.
  useEffect(() => {
    if (faltaSlya || !fuentes) return;
    let vigente = true;
    setViendoSlya(true);
    const t = window.setTimeout(async () => {
      try {
        const r = await armarSlya();
        if (!r || !vigente) return;
        const { vistaPrevia } = await import("@/lib/general/navegador");
        const imagenes = await vistaPrevia(
          new Uint8Array(await r.blob.arrayBuffer()),
        );
        if (vigente) setSlyaLista({ clave: claveSlya, ...r, imagenes });
      } catch {
        /* la descarga mostrará el error */
      } finally {
        if (vigente) setViendoSlya(false);
      }
    }, 500);
    return () => {
      vigente = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveSlya, faltaSlya, !!fuentes, semilla]);

  async function descargarSlya() {
    if (faltaSlya) return toast.error("Falta un dato", faltaSlya);
    setGenerando("slya");
    try {
      const r = slyaLista && slyaVigente ? slyaLista : await armarSlya();
      if (!r)
        throw new Error("Se están cargando las letras; intenta de nuevo.");
      saveBlob(r.blob, r.nombre);
      recordarDependencia(depSlya);
      registrarSlya();
      toast.success("Planilla SLYA descargada");
    } catch (e) {
      toast.error("No se pudo generar", (e as Error).message);
    } finally {
      setGenerando("");
    }
  }

  /** OPC desde cero o SLYA: se descarga lo que arma el servidor. */
  async function descargarServidor(documento: "opc" | "slya") {
    const { blob, nombre } = await pedirServidor(documento);
    saveBlob(blob, nombre);
  }

  /** OPC desde cero o SLYA: se arman en el servidor sobre la plantilla en blanco. */
  async function pedirServidor(
    documento: "opc" | "slya",
  ): Promise<{ blob: Blob; nombre: string }> {
    const body = {
      documento,
      comun: dep,
      opc: {
        evento,
        fecha,
        horaCitacion,
        horaEvento,
        horaFin,
        coordinador,
        completarFirmas: documento === "opc" && completarFirmas,
        completarDatosBase: documento === "opc" && completarDatosBase,
        personal: personal
          .map((p, i) => ({ p, c: calcPersonal[i] }))
          .filter(({ p }) => p.nombre.trim())
          .map(({ p, c }) => ({
            nombre: p.nombre,
            cedula: p.cedula,
            telefono: p.telefono,
            llegada: c.llegada,
            salida: c.salida,
            horas: c.horas,
            valor: c.valor,
            ...(documento === "opc" && (completarFirmas || completarDatosBase) && idFirmaPersona(p) ? { firmaPersonaId: idFirmaPersona(p) } : {}),
          })),
      },
      slya: {
        coordinador: slyaCoordinador,
        cedulaCoordinador,
        eventos: eventos
          .map((e, i) => ({ e, c: calcEventos[i] }))
          .filter(({ e }) => e.evento.trim())
          .map(({ e, c }) => ({
            evento: e.evento,
            fecha: e.fecha,
            llegada: c.llegada,
            salida: c.salida,
            horas: c.horas,
            valor: c.valor,
          })),
      },
    };
    const res = await apiFetch("/api/opc/generar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? "No se pudo generar la planilla.");
    }
    const blob = await res.blob();
    setGuardadas((g) => [
      dep,
      ...g.filter(
        (x) => normalize(x.dependencia) !== normalize(dep.dependencia),
      ),
    ]);
    return {
      blob,
      nombre: filenameFrom(res, `${documento.toUpperCase()}.pdf`),
    };
  }

  const cambiarP = (id: number, patch: Partial<Persona>) => {
    setPersonal((l) => l.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    if ("nombre" in patch || "firmaDibujada" in patch) setGuardarFirmaBase((s) => ({ ...s, [id]: false }));
  };
  const cambiarE = (id: number, patch: Partial<EventoSlya>) =>
    setEventos((l) => l.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  const yaEscrito = (c: CampoOpc): ReactNode => {
    if (!conHoja || !escritos.has(c)) return undefined;
    const activo = corregir.includes(c);
    return (
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span>
          {activo
            ? "Se tapa lo escrito y se escribe esto."
            : leidos[c]
              ? `En la hoja: ${leidos[c]}`
              : "Escrito en la hoja, no se pudo leer: cópialo aquí"}
        </span>
        {c !== "firmaCoordinador" && (
          <button
            type="button"
            onClick={() =>
              setCorregir((l) =>
                l.includes(c) ? l.filter((x) => x !== c) : [...l, c],
              )
            }
            className="font-bold text-fg underline underline-offset-2"
          >
            {activo ? "No corregir" : "Corregir en la hoja"}
          </button>
        )}
      </span>
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Planilla OPC"
        title="Operación de evento"
        description="La OPC del personal y la SLYA del coordinador, cada una con sus datos."
      />

      {/* Sugerencias para las dos pestañas (dependencias y números que más se repiten) */}
      <div hidden>
        <datalist id="opc-dependencias">
          {sugerencias.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {(Object.keys(repetidos) as Array<keyof typeof repetidos>).map(
          (campo) => (
            <datalist
              key={campo}
              id={
                {
                  centroCostos: "opc-sug-cc",
                  area: "opc-sug-area",
                  proyecto: "opc-sug-proyecto",
                  cuenta: "opc-sug-cuenta",
                }[campo]
              }
            >
              {repetidos[campo].map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          ),
        )}
      </div>

      {/* Las dos planillas como tarjetas: la abierta en rojo */}
      <div
        role="tablist"
        aria-label="Planilla"
        className="grid grid-cols-2 gap-3 border-b border-border pb-6 sm:max-w-2xl"
      >
        {(
          [
            ["opc", "Planilla OPC", "Personal logístico", totalOpc, IconUsers],
            ["slya", "Planilla SLYA", "Coordinador", totalSlya, IconFile],
          ] as const
        ).map(([id, titulo, sub, total, Icono]) => {
          const activa = vista === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activa}
              onClick={() => setVista(id)}
              className={cx(
                "flex min-w-0 items-center gap-3 rounded-box border px-3 py-3 text-left transition-colors duration-100 sm:px-4",
                activa
                  ? "border-brand bg-brand/[0.05]"
                  : "border-border hover:border-fg/30",
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "hidden h-10 w-10 shrink-0 place-items-center rounded-ctl sm:grid",
                  activa ? "bg-brand text-brand-fg" : "bg-subtle text-muted",
                )}
              >
                <Icono width={18} height={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={cx(
                    "block truncate text-[15px] font-bold",
                    !activa && "text-fg/70",
                  )}
                >
                  {titulo}
                </span>
                <span className="block truncate text-[12px] text-muted">
                  {sub}
                </span>
              </span>
              {total > 0 && (
                <span
                  className={cx(
                    "tabular shrink-0 text-[13px] font-bold",
                    activa ? "text-brand" : "text-muted",
                  )}
                >
                  ${valorOpc(total)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {vista === "opc" && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-10">
          <div className="min-w-0">
            {/* 1 · Hoja firmada */}
            <section className="pb-8 pt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Paso n={1} listo={conHoja || manual}>
                  Planilla OPC firmada
                </Paso>
                <button
                  type="button"
                  onClick={empezarDeNuevo}
                  className="text-[13px] text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  Empezar de nuevo
                </button>
              </div>
              <div className="mt-4">
                <SubidaArchivo
                  titulo={
                    conHoja
                      ? "Planilla OPC firmada"
                      : "Sube la planilla OPC firmada"
                  }
                  ayuda="La que firmó el personal"
                  tipos={["PDF de Goodnotes"]}
                  archivo={conHoja ? hoja!.nombre : null}
                  detalle={
                    conHoja ? `${personal.length} por llenar` : undefined
                  }
                  leyendo={leyendo}
                  accept="application/pdf,.pdf"
                  onFile={subirHoja}
                />
              </div>
              {conHoja && (
                <ul className="mt-3 space-y-1 text-[13px]">
                  <li className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-ok" />
                    {personal.length}{" "}
                    {personal.length === 1
                      ? "persona por llenar"
                      : "personas por llenar"}
                    {paginas!.length > 1 && ` en ${paginas!.length} hojas`}
                  </li>
                  {yaLlenas > 0 && (
                    <li className="flex items-center gap-2 text-muted">
                      <span className="h-1.5 w-1.5 rounded-full bg-border" />
                      {yaLlenas}{" "}
                      {yaLlenas === 1 ? "fila ya trae" : "filas ya traen"}{" "}
                      horas: no se tocan
                    </li>
                  )}
                  {sinFirma.length > 0 && (
                    <li className="flex items-start gap-2">
                      <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                      <span>
                        Sin firma:{" "}
                        {sinFirma
                          .map(
                            (p) =>
                              p.nombre ||
                              `fila ${paginas![p.ref!.pagina].filas[p.ref!.fila].n}`,
                          )
                          .join(", ")}
                      </span>
                    </li>
                  )}
                </ul>
              )}
              {error && (
                <Notice tone="danger" className="mt-3">
                  {error}
                </Notice>
              )}
              {!conHoja && !manual && (
                <button
                  type="button"
                  onClick={() => (
                    setManual(true),
                    setPersonal((l) => (l.length ? l : [nuevaPersona()]))
                  )}
                  className="mt-3 text-[13px] text-muted underline underline-offset-2 hover:text-fg"
                >
                  ¿No tienes la hoja firmada? Llénala desde cero
                </button>
              )}
            </section>

            {/* 2 · Dependencia */}
            <section className="border-t border-border pb-8 pt-6">
              <Paso n={2} listo={!faltaDep}>
                Dependencia
              </Paso>
              <p className="mt-1 text-[13px] text-muted">
                Revisa siempre el centro de costos.
              </p>
              <p className="mt-2 border-l-2 border-brand pl-3 text-[13px]">
                Son las líneas de arriba de la hoja: si están vacías se escriben
                con esto; si ya están escritas, se leen solas.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field
                  label="Dependencia encargada"
                  hint={yaEscrito("dependencia")}
                  className="sm:col-span-2 lg:col-span-3"
                >
                  {(id) => (
                    <>
                      <Input
                        id={id}
                        list="opc-dependencias"
                        value={dep.dependencia}
                        onChange={(e) => cambiarDependencia(e.target.value)}
                        placeholder="Escribe o elige la dependencia"
                        autoComplete="off"
                      />
                    </>
                  )}
                </Field>
                <Field
                  label="Centro de costos *"
                  error={
                    !dep.centroCostos.trim() &&
                    dep.dependencia.trim() &&
                    !escritos.has("centroCostos")
                      ? "Obligatorio"
                      : null
                  }
                  hint={
                    yaEscrito("centroCostos") ??
                    (precargada
                      ? "El que usaste la última vez con esta dependencia: confírmalo."
                      : "Obligatorio")
                  }
                >
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      list="opc-sug-cc"
                      autoComplete="off"
                      value={dep.centroCostos}
                      onChange={(e) =>
                        setDep({ ...dep, centroCostos: e.target.value })
                      }
                      placeholder="Escríbelo cada vez"
                    />
                  )}
                </Field>
                <Field label="Área" hint={yaEscrito("area")}>
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-sug-area"
                      autoComplete="off"
                      value={dep.area}
                      onChange={(e) => setDep({ ...dep, area: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Proyecto" hint={yaEscrito("proyecto")}>
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-sug-proyecto"
                      autoComplete="off"
                      value={dep.proyecto}
                      onChange={(e) =>
                        setDep({ ...dep, proyecto: e.target.value })
                      }
                    />
                  )}
                </Field>
              </div>
            </section>

            {/* 3 · Evento */}
            <section className="border-t border-border pb-8 pt-6">
              <Paso n={3} listo={eventoListo && horarioListo}>
                Evento y horario
              </Paso>
              <p className="mt-1 text-[13px] text-muted">
                Citación es la llegada de todos y finalización, la salida.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field
                  label="Nombre del evento"
                  hint={yaEscrito("evento")}
                  className="sm:col-span-2"
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={evento}
                      onChange={(e) =>
                        setEvento(e.target.value.replace(/_{2,}/g, ""))
                      }
                      placeholder="Como aparece en la hoja"
                    />
                  )}
                </Field>
                <Field label="Fecha" hint={yaEscrito("fecha")}>
                  {(id) => (
                    <Input
                      id={id}
                      type="date"
                      value={fecha}
                      onChange={(e) => setFecha(e.target.value)}
                    />
                  )}
                </Field>
                <Field
                  className="sm:col-span-2"
                  label="Coordinador"
                  hint={yaEscrito("firmaCoordinador") ?? notaFirma(coordinador)}
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={coordinador}
                      onChange={(e) => setCoordinador(e.target.value)}
                    />
                  )}
                </Field>
                <Field
                  label="Hora de citación"
                  hint={
                    yaEscrito("horaCitacion") ??
                    (citacionAuto
                      ? "Igual a la hora del evento"
                      : "Llegada de todos")
                  }
                >
                  {(id) => (
                    <Input
                      id={id}
                      type="time"
                      value={horaCitacion}
                      onChange={(e) => {
                        setHoraCitacion(e.target.value);
                        setCitacionAuto(false);
                      }}
                    />
                  )}
                </Field>
                <Field
                  label="Hora del evento"
                  hint={yaEscrito("horaEvento") ?? "Opcional"}
                >
                  {(id) => (
                    <Input
                      id={id}
                      type="time"
                      value={horaEvento}
                      onChange={(e) => setHoraEvento(e.target.value)}
                    />
                  )}
                </Field>
                <Field
                  label="Hora de finalización"
                  hint={yaEscrito("horaFin") ?? "Salida de todos"}
                >
                  {(id) => (
                    <Input
                      id={id}
                      type="time"
                      value={horaFin}
                      onChange={(e) => setHoraFin(e.target.value)}
                    />
                  )}
                </Field>
                <Field label="Valor por hora">
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={valorHora}
                      onChange={(e) =>
                        setValorHora(formatMiles(e.target.value))
                      }
                    />
                  )}
                </Field>
                <Field
                  label="Valor hora coord."
                  hint="Su fila en la OPC y la SLYA"
                >
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={slyaValorHora}
                      onChange={(e) =>
                        setSlyaValorHora(formatMiles(e.target.value))
                      }
                    />
                  )}
                </Field>
              </div>
            </section>

            {/* 4 · Personal */}
            {(conHoja || manual) && (
              <section className="border-t border-border pb-8 pt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Paso n={4} listo={personasValidas.length > 0 && !sinHoras}>
                    Personal
                  </Paso>
                  <p className="text-[13px] text-muted">
                    {personasValidas.length}{" "}
                    {personasValidas.length === 1 ? "persona" : "personas"} ·
                    Total{" "}
                    <span className="font-bold text-fg">
                      ${valorOpc(totalOpc) || "0"}
                    </span>
                  </p>
                </div>
                <p className="mt-1 text-[13px] text-muted">
                  {conHoja
                    ? "Solo cambia el horario de quien llegó o se fue a otra hora."
                    : "Horas y valor se calculan solos. Marca «Coord.» en tu fila."}
                </p>
                {puede("hojas") && <div className="mt-4 space-y-2 border-l-2 border-brand pl-3">
                  <label className="flex items-center gap-2 text-[13px] font-bold"><input type="checkbox" checked={completarFirmas} onChange={async (e) => {
                    const on = e.target.checked;
                    if (on && !baseCargada) { try { await cargarBasePersonal(); } catch (err) { toast.error("No se pudo cargar la base", (err as Error).message); return; } }
                    setCompletarFirmas(on);
                  }} className="accent-[rgb(var(--brand))]" />Completar firmas desde la base</label>
                  <label className="ml-6 flex items-center gap-2 text-[12px] text-muted"><input type="checkbox" checked={completarDatosBase} onChange={async (e) => {
                    const on = e.target.checked;
                    if (on && !baseCargada) { try { await cargarBasePersonal(); } catch (err) { toast.error("No se pudo cargar la base", (err as Error).message); return; } }
                    setCompletarDatosBase(on);
                  }} className="accent-[rgb(var(--brand))]" />Completar cédula y teléfono faltantes (opcional)</label>
                  <p className="pl-6 text-[12px] text-muted">Solo nombres exactos; si hay duplicados, elige la persona. Las firmas que ya están en la hoja se conservan.</p>
                </div>}
                <div
                  className={cx(
                    "mt-4 hidden gap-2 px-0.5 text-[11px] font-bold uppercase tracking-[0.05em] text-muted lg:grid",
                    conHoja
                      ? "grid-cols-[1.9fr_1.2fr_1.2fr_0.5fr_0.8fr]"
                      : "grid-cols-[1.7fr_1.1fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px]",
                  )}
                >
                  <span>Nombre</span>
                  {!conHoja && <span>Cédula</span>}
                  {!conHoja && <span>Teléfono</span>}
                  <span>Llegada</span>
                  <span>Salida</span>
                  <span>Horas</span>
                  <span>Valor</span>
                  {!conHoja && <span />}
                </div>
                <ul className="mt-2 divide-y divide-border lg:divide-y-0">
                  {personal.map((p, i) => {
                    const c = calcPersonal[i];
                    const matchFirma = completarFirmas ? coincidenciaPersona(p) : null;
                    const firmaElegida = firmaPorPersona[p.id] ?? (matchFirma?.estado === "unica" ? matchFirma.persona.id : "");
                    const filaHoja =
                      p.ref && paginas
                        ? paginas[p.ref.pagina].filas[p.ref.fila]
                        : null;
                    const puedeGuardarFirma = !!p.nombre.trim() && (!!p.firmaDibujada || !!filaHoja?.conFirma);
                    const firmaYaGuardada = baseCargada && p.nombre.trim() ? coincidirNombre(p.nombre, basePersonal).estado !== "sin-firma" : false;
                    return (
                      <li
                        key={p.id}
                        className={cx(
                          "grid grid-cols-2 gap-2 py-3 lg:py-1",
                          conHoja
                            ? "sm:grid-cols-4 lg:grid-cols-[1.9fr_1.2fr_1.2fr_0.5fr_0.8fr]"
                            : "sm:grid-cols-4 lg:grid-cols-[1.7fr_1.1fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px]",
                        )}
                      >
                        <Celda
                          etiqueta="Nombre"
                          className="col-span-2 sm:col-span-4 lg:col-span-1"
                        >
                          <div className="flex min-h-10 items-center gap-2">
                            {filaHoja ? (
                              <span className="min-w-0 flex-1 truncate text-[14px]">
                                <span className="tabular mr-2 text-muted">
                                  {filaHoja.n}.
                                </span>
                                {p.nombre || (
                                  <span className="text-muted">
                                    Persona en la fila {filaHoja.n}
                                  </span>
                                )}
                              </span>
                            ) : (
                              <Input
                                aria-label="Nombre"
                                value={p.nombre}
                                onChange={(e) =>
                                  cambiarP(p.id, { nombre: e.target.value })
                                }
                                placeholder={`Persona ${i + 1}`}
                              />
                            )}
                            {filaHoja && !filaHoja.conFirma && (
                              <button
                                type="button"
                                onClick={() => setFirmando(p.id)}
                                className={cx(
                                  "shrink-0 rounded-ctl px-2 py-1 text-[12px] font-bold transition-colors",
                                  p.firmaDibujada
                                    ? "text-ok hover:underline"
                                    : "border border-warn/50 bg-warn/10 text-warn hover:bg-warn/20",
                                )}
                                title={
                                  p.firmaDibujada
                                    ? "Ya firmó en el equipo: toca para cambiarla"
                                    : "No firmó la hoja: que firme aquí"
                                }
                              >
                                {p.firmaDibujada ? "✓ Firmó" : "Firmar"}
                              </button>
                            )}
                            <label
                              className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold text-muted"
                              title="Coordinador: se paga con el valor hora coordinador"
                            >
                              <input
                                type="checkbox"
                                checked={p.coord}
                                onChange={(e) =>
                                  cambiarP(p.id, { coord: e.target.checked })
                                }
                                className="h-4 w-4 accent-[rgb(var(--brand))]"
                              />
                              Coord.
                            </label>
                          </div>
                          {completarFirmas && !p.firmaDibujada && !filaHoja?.conFirma && <div className="mt-2 max-w-sm text-left">
                            {matchFirma?.estado === "unica" ? <p className="mb-1 text-[11px] text-ok">Coincidencia exacta: {matchFirma.persona.nombre}</p> : matchFirma?.estado === "ambigua" ? <p className="mb-1 text-[11px] text-warn">Nombre repetido: elige la persona correcta.</p> : <p className="mb-1 text-[11px] text-muted">Sin coincidencia exacta; se deja en blanco.</p>}
                            {matchFirma?.estado === "ambigua" && <Select aria-label={`Firma autorizada para ${p.nombre}`} value={firmaElegida} onChange={(e) => setFirmaPorPersona((s) => ({ ...s, [p.id]: e.target.value }))}>
                              <option value="">Sin firma</option>{matchFirma.personas.map((x) => <option key={x.id} value={x.id}>{x.nombre} · {x.id.slice(-4)}</option>)}
                            </Select>}
                          </div>}
                          {puede("hojas") && puedeGuardarFirma && <div className="mt-2 w-full text-left text-[12px]">
                            {firmaYaGuardada ? <p className="text-ok">La firma de {p.nombre} ya está en Firmas autorizadas; se conservará sin cambios.</p> : <label className="flex items-start gap-2 text-muted">
                              <input type="checkbox" checked={!!guardarFirmaBase[p.id]} onChange={async (e) => {
                                const activar = e.target.checked;
                                setGuardarFirmaBase((actual) => ({ ...actual, [p.id]: activar }));
                                if (!activar || baseCargada) return;
                                try {
                                  const base = await cargarBasePersonal();
                                  if (coincidirNombre(p.nombre, base).estado !== "sin-firma") {
                                    setGuardarFirmaBase((actual) => ({ ...actual, [p.id]: false }));
                                    toast.info("La firma ya existe", "No se reemplazará la firma que ya está guardada para este nombre.");
                                  }
                                } catch (err) { toast.error("No se pudo consultar Firmas autorizadas", (err as Error).message); }
                              }} className="mt-0.5 accent-[rgb(var(--brand))]" />
                              <span>Guardar esta firma en Firmas autorizadas. Confirmo que la persona autorizó reutilizarla en otras planillas.<span className="mt-1 block text-[11px]">Se guardará al descargar o compartir la OPC.</span></span>
                            </label>}
                          </div>}
                        </Celda>
                        {!conHoja && (
                          <>
                            <Celda etiqueta="Cédula">
                              <Input
                                aria-label="Cédula"
                                inputMode="numeric"
                                value={p.cedula}
                                onChange={(e) =>
                                  cambiarP(p.id, {
                                    cedula: soloDigitos(e.target.value).slice(
                                      0,
                                      12,
                                    ),
                                  })
                                }
                              />
                            </Celda>
                            <Celda etiqueta="Teléfono">
                              <Input
                                aria-label="Teléfono"
                                inputMode="tel"
                                value={p.telefono}
                                onChange={(e) =>
                                  cambiarP(p.id, {
                                    telefono: soloDigitos(e.target.value).slice(
                                      0,
                                      12,
                                    ),
                                  })
                                }
                              />
                            </Celda>
                          </>
                        )}
                        <Celda etiqueta="Llegada">
                          <Input
                            aria-label="Llegada"
                            type="time"
                            value={p.llegada || horaCitacion}
                            onChange={(e) =>
                              cambiarP(p.id, {
                                llegada:
                                  e.target.value === horaCitacion
                                    ? ""
                                    : e.target.value,
                              })
                            }
                          />
                        </Celda>
                        <Celda etiqueta="Salida">
                          <Input
                            aria-label="Salida"
                            type="time"
                            value={p.salida || horaFin}
                            onChange={(e) =>
                              cambiarP(p.id, {
                                salida:
                                  e.target.value === horaFin
                                    ? ""
                                    : e.target.value,
                              })
                            }
                          />
                        </Celda>
                        <Celda etiqueta="Horas">
                          <Input
                            aria-label="Horas"
                            inputMode="decimal"
                            value={p.horas}
                            placeholder={horasOpc(c.horas) || "—"}
                            onChange={(e) =>
                              cambiarP(p.id, {
                                horas: e.target.value.replace(/[^\d,.]/g, ""),
                              })
                            }
                          />
                        </Celda>
                        <Celda etiqueta="Valor">
                          <Input
                            aria-label="Valor"
                            inputMode="numeric"
                            value={p.valor}
                            placeholder={valorOpc(c.valor) || "—"}
                            onChange={(e) =>
                              cambiarP(p.id, {
                                valor: formatMiles(e.target.value),
                              })
                            }
                          />
                        </Celda>
                        {!conHoja && (
                          <div className="col-span-2 flex items-end justify-end sm:col-span-2 lg:col-span-1 lg:items-center">
                            <button
                              type="button"
                              aria-label={`Quitar a ${p.nombre || `la persona ${i + 1}`}`}
                              onClick={() =>
                                setPersonal((l) =>
                                  l.length > 1
                                    ? l.filter((x) => x.id !== p.id)
                                    : [nuevaPersona()],
                                )
                              }
                              className="grid h-10 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger"
                            >
                              <IconTrash width={16} height={16} />
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {!conHoja && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      icon={<IconPlus width={16} height={16} />}
                      onClick={() => setPersonal((l) => [...l, nuevaPersona()])}
                    >
                      Agregar persona
                    </Button>
                    {!hayCoordinador && (
                      <Button
                        variant="ghost"
                        icon={<IconPlus width={16} height={16} />}
                        onClick={() =>
                          setPersonal((l) => [
                            nuevaPersona({
                              coord: true,
                              nombre: coordinador || slyaCoordinador,
                            }),
                            ...l.filter((x) => x.nombre.trim()),
                          ])
                        }
                      >
                        Agregarme como coordinador
                      </Button>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* 5 · Vista previa y descarga (en computador el botón también está en el panel de la derecha) */}
            <section className="border-t border-border pb-8 pt-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between lg:hidden">
                <div>
                  <Paso n={5} listo={!faltaOpc}>
                    Descargar la planilla OPC
                  </Paso>
                  <p className="mt-1 flex items-center gap-2 text-[13px]">
                    {faltaOpc ? (
                      <>
                        <IconAlert
                          width={14}
                          height={14}
                          className="shrink-0 text-warn"
                        />
                        {faltaOpc}
                      </>
                    ) : (
                      <span className="text-muted">Lista para descargar.</span>
                    )}
                  </p>
                  {conHoja && (
                    <p
                      className={cx(
                        "mt-2 border-l-2 pl-3 text-[12px] leading-relaxed",
                        sinFirma.length
                          ? "border-warn"
                          : "border-border text-muted",
                      )}
                    >
                      {sinFirma.length ? (
                        <>
                          <span className="font-bold">
                            Sin firma:{" "}
                            {sinFirma.length === 1
                              ? "1 persona"
                              : `${sinFirma.length} personas`}
                            .
                          </span>{" "}
                          Descarga el <span className="font-bold">Word</span>{" "}
                          para agregar la firma a mano.
                        </>
                      ) : (
                        <>¿Hay que corregir algo a mano? Descarga el Word.</>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="lg"
                    icon={<IconDownload width={16} height={16} />}
                    loading={generando === "opc"}
                    disabled={!!generando || !!faltaOpc}
                    onClick={descargarOpc}
                  >
                    Descargar OPC
                  </Button>
                  {conHoja && (
                    <>
                      <Button
                        size="lg"
                        className=""
                        icon={<IconFile width={16} height={16} />}
                        loading={generando === "word"}
                        disabled={!!generando || !!faltaOpc}
                        onClick={descargarWordOpc}
                      >
                        Descargar Word
                      </Button>
                      {puedeCompartir && (
                        <Button
                          size="lg"
                          className=""
                          icon={<IconUpload width={16} height={16} />}
                          disabled={!!generando || !!faltaOpc || actualizando}
                          onClick={compartirOpc}
                        >
                          Abrir en Goodnotes
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
              <h2 className="hidden text-[17px] font-bold lg:block">
                Vista previa
              </h2>
              {!(conHoja && personal.length > 0) && (
                <p className="mt-1 hidden text-[13px] text-muted lg:block">
                  Aparece cuando subas la hoja firmada.
                </p>
              )}
              {conHoja && personal.length > 0 && (
                <div className="mt-6 lg:mt-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-[13px] font-bold">
                      {actualizando ? (
                        <span className="text-muted">
                          Actualizando la vista previa…
                        </span>
                      ) : (
                        <>
                          <IconCheck
                            width={15}
                            height={15}
                            className="text-ok"
                          />{" "}
                          Así queda la hoja (se actualiza sola)
                        </>
                      )}
                    </p>
                    <BotonOtraLetra
                      onClick={() =>
                        setSemilla(Math.floor(Math.random() * 2 ** 31))
                      }
                    />
                  </div>
                  {previa ? (
                    <div className="space-y-3">
                      {previa.map((src, i) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={i}
                          src={src}
                          alt={`Vista previa, página ${i + 1}`}
                          className="w-full rounded-box border border-border bg-white"
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="grid h-40 place-items-center rounded-box border border-dashed border-border text-[13px] text-muted">
                      Preparando la vista previa…
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Panel fijo: qué falta, total y descarga */}
          <aside className="hidden lg:block">
            <div className="sticky top-6 border-l border-border pl-6">
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                Planilla OPC
              </p>
              <p className="tabular mt-2 text-[28px] font-bold leading-none">
                ${valorOpc(totalOpc) || "0"}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                {personasValidas.length}{" "}
                {personasValidas.length === 1 ? "persona" : "personas"}
              </p>
              <ul className="mt-5 space-y-2 text-[13px]">
                {pendientes.map(([texto, ok]) => (
                  <li key={texto} className="flex items-center gap-2">
                    <span
                      className={cx(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        ok ? "bg-ok" : "bg-warn",
                      )}
                    />
                    <span className={ok ? "text-muted" : "text-fg"}>
                      {texto}
                    </span>
                  </li>
                ))}
              </ul>
              <Button
                variant="primary"
                size="lg"
                className="mt-6 w-full"
                icon={<IconDownload width={16} height={16} />}
                loading={generando === "opc"}
                disabled={!!generando || !!faltaOpc}
                onClick={descargarOpc}
              >
                Descargar OPC
              </Button>
              {conHoja && (
                <>
                  <Button
                    size="lg"
                    className="mt-2 w-full"
                    icon={<IconFile width={16} height={16} />}
                    loading={generando === "word"}
                    disabled={!!generando || !!faltaOpc}
                    onClick={descargarWordOpc}
                  >
                    Descargar Word
                  </Button>
                  {puedeCompartir && (
                    <Button
                      size="lg"
                      className="mt-2 w-full"
                      icon={<IconUpload width={16} height={16} />}
                      disabled={!!generando || !!faltaOpc || actualizando}
                      onClick={compartirOpc}
                    >
                      Abrir en Goodnotes
                    </Button>
                  )}
                </>
              )}
              {faltaOpc && (
                <p className="mt-2 text-[12px] text-muted">{faltaOpc}</p>
              )}
              {conHoja && (
                <p
                  className={cx(
                    "mt-3 border-l-2 pl-3 text-[12px] leading-relaxed",
                    sinFirma.length
                      ? "border-warn"
                      : "border-border text-muted",
                  )}
                >
                  {sinFirma.length ? (
                    <>
                      <span className="font-bold">
                        Sin firma:{" "}
                        {sinFirma.length === 1
                          ? "1 persona"
                          : `${sinFirma.length} personas`}
                        .
                      </span>{" "}
                      Descarga el <span className="font-bold">Word</span> para
                      agregar la firma a mano.
                    </>
                  ) : (
                    <>¿Hay que corregir algo a mano? Descarga el Word.</>
                  )}
                </p>
              )}
              {conHoja && personal.length > 0 && (
                <BotonOtraLetra
                  onClick={() =>
                    setSemilla(Math.floor(Math.random() * 2 ** 31))
                  }
                  className="mt-3"
                />
              )}
            </div>
          </aside>
        </div>
      )}

      <Modal
        open={firmando !== null}
        onClose={() => setFirmando(null)}
        title="Firma de la persona"
      >
        {firmando !== null && (
          <FirmarAhora
            nombre={personal.find((x) => x.id === firmando)?.nombre ?? ""}
            onListo={(png) => {
              cambiarP(firmando, { firmaDibujada: png ?? undefined });
              setFirmando(null);
            }}
            onCancelar={() => setFirmando(null)}
          />
        )}
      </Modal>
      <Modal
        open={editandoMiFirma}
        onClose={() => setEditandoMiFirma(false)}
        title="Tu firma"
      >
        <FirmaEditor
          onCancel={() => setEditandoMiFirma(false)}
          onSave={async (blob) => {
            await setFirma(user.uid, await blobToBase64(blob));
            setEditandoMiFirma(false);
            toast.success("Firma guardada", "También queda en Ajustes.");
          }}
        />
      </Modal>

      {vista === "slya" && (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-10">
          <div className="min-w-0 pt-4">
            {/* SLYA */}
            <section className="pb-10 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Paso
                  n={1}
                  listo={
                    !!depSlya.dependencia.trim() &&
                    !!depSlya.centroCostos.trim()
                  }
                >
                  Dependencia de la SLYA
                </Paso>
                <button
                  type="button"
                  onClick={() => {
                    setDepSlya(VACIA);
                    setCedulaCoordinador("");
                    setEventos([nuevoEvento()]);
                    setSlyaLista(null);
                  }}
                  className="text-[13px] text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  Empezar una nueva
                </button>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13px] text-muted">
                  Puede ser distinta a la de la OPC.
                </p>
                {(dep.dependencia.trim() || dep.centroCostos.trim()) && (
                  <button
                    type="button"
                    onClick={() =>
                      setDepSlya((d) => ({
                        ...dep,
                        cuenta: d.cuenta || dep.cuenta,
                      }))
                    }
                    className="text-[13px] font-bold text-brand underline-offset-2 hover:underline"
                  >
                    Copiar de la OPC
                  </button>
                )}
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field
                  label="Dependencia encargada"
                  className="sm:col-span-2 lg:col-span-3"
                >
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-dependencias"
                      value={depSlya.dependencia}
                      onChange={(e) => cambiarDependenciaSlya(e.target.value)}
                      placeholder="Escribe o elige la dependencia"
                      autoComplete="off"
                    />
                  )}
                </Field>
                <Field
                  label="Centro de costos *"
                  error={
                    !depSlya.centroCostos.trim() && depSlya.dependencia.trim()
                      ? "Obligatorio"
                      : null
                  }
                  hint="Obligatorio"
                >
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      list="opc-sug-cc"
                      autoComplete="off"
                      value={depSlya.centroCostos}
                      onChange={(e) =>
                        setDepSlya({ ...depSlya, centroCostos: e.target.value })
                      }
                      placeholder="Escríbelo cada vez"
                    />
                  )}
                </Field>
                <Field label="Área">
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-sug-area"
                      autoComplete="off"
                      value={depSlya.area}
                      onChange={(e) =>
                        setDepSlya({ ...depSlya, area: e.target.value })
                      }
                    />
                  )}
                </Field>
                <Field label="Proyecto">
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-sug-proyecto"
                      autoComplete="off"
                      value={depSlya.proyecto}
                      onChange={(e) =>
                        setDepSlya({ ...depSlya, proyecto: e.target.value })
                      }
                    />
                  )}
                </Field>
              </div>

              <div className="mt-8 border-t border-border pt-6">
                <Paso n={2} listo={!!slyaCoordinador.trim()}>
                  Coordinador
                </Paso>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <Field
                  label="Nombre del coordinador"
                  hint={notaFirma(slyaCoordinador)}
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={slyaCoordinador}
                      onChange={(e) => setSlyaCoordinador(e.target.value)}
                    />
                  )}
                </Field>
                <Field label="Cédula del coordinador" hint="No se guarda">
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={cedulaCoordinador}
                      onChange={(e) =>
                        setCedulaCoordinador(
                          soloDigitos(e.target.value).slice(0, 12),
                        )
                      }
                    />
                  )}
                </Field>
                <Field label="Cuenta" hint="Se recuerda con la dependencia">
                  {(id) => (
                    <Input
                      id={id}
                      list="opc-sug-cuenta"
                      autoComplete="off"
                      value={depSlya.cuenta}
                      onChange={(e) =>
                        setDepSlya({ ...depSlya, cuenta: e.target.value })
                      }
                    />
                  )}
                </Field>
              </div>

              <div className="mt-8 border-t border-border pt-6">
                <Paso n={3} listo={eventosValidos.length > 0}>
                  Eventos
                </Paso>
                <p className="mt-1 text-[13px] text-muted">
                  Una fila por evento.
                </p>
              </div>
              <ul className="mt-4 divide-y divide-border border-y border-border">
                {eventos.map((e, i) => {
                  const c = calcEventos[i];
                  return (
                    <li
                      key={e.id}
                      className="grid grid-cols-2 gap-x-2 gap-y-3 py-4 sm:grid-cols-[1.45fr_1.15fr_1.15fr_0.6fr_0.95fr_36px]"
                    >
                      <Celda
                        etiqueta={`Evento ${i + 1}`}
                        siempre
                        className="col-span-2 sm:col-span-6"
                      >
                        <Input
                          aria-label="Nombre del evento"
                          value={e.evento}
                          onChange={(x) =>
                            cambiarE(e.id, { evento: x.target.value })
                          }
                          placeholder={`Evento ${i + 1}`}
                        />
                      </Celda>
                      <Celda
                        etiqueta="Fecha"
                        siempre
                        className="col-span-2 sm:col-span-1"
                      >
                        <Input
                          aria-label="Fecha"
                          type="date"
                          value={e.fecha}
                          onChange={(x) =>
                            cambiarE(e.id, { fecha: x.target.value })
                          }
                        />
                      </Celda>
                      <Celda etiqueta="Llegada" siempre>
                        <Input
                          aria-label="Llegada"
                          type="time"
                          value={e.llegada}
                          onChange={(x) =>
                            cambiarE(e.id, { llegada: x.target.value })
                          }
                        />
                      </Celda>
                      <Celda etiqueta="Salida" siempre>
                        <Input
                          aria-label="Salida"
                          type="time"
                          value={e.salida}
                          onChange={(x) =>
                            cambiarE(e.id, { salida: x.target.value })
                          }
                        />
                      </Celda>
                      <Celda etiqueta="Horas" siempre>
                        <Input
                          aria-label="Horas"
                          inputMode="decimal"
                          value={e.horas}
                          placeholder={horasOpc(c.horas) || "—"}
                          onChange={(x) =>
                            cambiarE(e.id, {
                              horas: x.target.value.replace(/[^\d,.]/g, ""),
                            })
                          }
                        />
                      </Celda>
                      <Celda etiqueta="Valor" siempre>
                        <Input
                          aria-label="Valor"
                          inputMode="numeric"
                          value={e.valor}
                          placeholder={valorOpc(c.valor) || "—"}
                          onChange={(x) =>
                            cambiarE(e.id, {
                              valor: formatMiles(x.target.value),
                            })
                          }
                        />
                      </Celda>
                      <div className="col-span-2 flex items-end justify-end sm:col-span-1">
                        <button
                          type="button"
                          aria-label={`Quitar el evento ${i + 1}`}
                          onClick={() =>
                            setEventos((l) =>
                              l.length > 1
                                ? l.filter((x) => x.id !== e.id)
                                : [nuevoEvento()],
                            )
                          }
                          className="grid h-10 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger"
                        >
                          <IconTrash width={16} height={16} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    icon={<IconPlus width={16} height={16} />}
                    onClick={() =>
                      setEventos((l) => [...l, nuevoEvento({ fecha })])
                    }
                  >
                    Agregar evento
                  </Button>
                  <span className="text-[13px] text-muted">
                    Total SLYA{" "}
                    <span className="font-bold text-fg">
                      ${valorOpc(totalSlya) || "0"}
                    </span>
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="lg"
                    icon={<IconDownload width={16} height={16} />}
                    loading={generando === "slya"}
                    disabled={!!generando || !!faltaSlya}
                    onClick={descargarSlya}
                    title={faltaSlya || undefined}
                  >
                    Descargar SLYA
                  </Button>
                </div>
              </div>
              <div className="mt-5">
                <p className="mb-2 flex items-center gap-1.5 text-[13px] font-bold">
                  {faltaSlya ? (
                    <span className="text-muted">
                      Vista previa: {faltaSlya}
                    </span>
                  ) : viendoSlya || !slyaVigente ? (
                    <span className="text-muted">
                      Actualizando la vista previa…
                    </span>
                  ) : (
                    <>
                      <IconCheck width={15} height={15} className="text-ok" />{" "}
                      Así queda la SLYA (se actualiza sola)
                    </>
                  )}
                </p>
                {!slyaLista && (
                  <div className="grid h-40 place-items-center rounded-box border border-dashed border-border text-[13px] text-muted">
                    {faltaSlya
                      ? "Aparece cuando completes los datos de arriba."
                      : "Preparando la vista previa…"}
                  </div>
                )}
                {slyaLista && (
                  <div>
                    <div
                      className={cx(
                        "space-y-3 transition-opacity",
                        !slyaVigente && "opacity-60",
                      )}
                    >
                      {slyaLista.imagenes.map((src, k) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={k}
                          src={src}
                          alt={`Vista previa de la SLYA, página ${k + 1}`}
                          className="w-full rounded-box border border-border bg-white"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
          <aside className="hidden lg:block">
            <div className="sticky top-6 mt-6 border-l border-border pl-6">
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
                Planilla SLYA
              </p>
              <p className="tabular mt-2 text-[28px] font-bold leading-none">
                ${valorOpc(totalSlya) || "0"}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                {eventosValidos.length}{" "}
                {eventosValidos.length === 1 ? "evento" : "eventos"}
              </p>
              <ul className="mt-5 space-y-2 text-[13px]">
                {(
                  [
                    [
                      "Dependencia y centro de costos",
                      !!depSlya.dependencia.trim() &&
                        !!depSlya.centroCostos.trim(),
                    ],
                    ["Coordinador", !!slyaCoordinador.trim()],
                    ["Eventos", eventosValidos.length > 0],
                  ] as const
                ).map(([texto, ok]) => (
                  <li key={texto} className="flex items-center gap-2">
                    <span
                      className={cx(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        ok ? "bg-ok" : "bg-warn",
                      )}
                    />
                    <span className={ok ? "text-muted" : "text-fg"}>
                      {texto}
                    </span>
                  </li>
                ))}
              </ul>
              <Button
                variant="primary"
                size="lg"
                className="mt-6 w-full"
                icon={<IconDownload width={16} height={16} />}
                loading={generando === "slya"}
                disabled={!!generando || !!faltaSlya}
                onClick={descargarSlya}
              >
                Descargar SLYA
              </Button>
              {faltaSlya && (
                <p className="mt-2 text-[12px] text-muted">{faltaSlya}</p>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

/**
 * La persona firma en el equipo (dedo o lápiz) porque no firmó la hoja. La firma va solo en su casilla
 * de esta planilla y no se guarda en ningún lado.
 */
function FirmarAhora({
  nombre,
  onListo,
  onCancelar,
}: {
  nombre: string;
  onListo: (png: Uint8Array | null) => void;
  onCancelar: () => void;
}) {
  const lienzo = useRef<SignatureCanvasHandle>(null);
  const [vacio, setVacio] = useState(true);
  return (
    <div>
      <p className="text-[13px] text-muted">
        {nombre ? (
          <span className="font-bold text-fg">{nombre}</span>
        ) : (
          "La persona"
        )}{" "}
        firma aquí con el dedo o el lápiz. Solo se reutiliza en otras planillas
        si marcas la autorización explícita para guardarla en Firmas autorizadas.
      </p>
      <div className="mt-3 rounded-box border border-border bg-white">
        <SignatureCanvas
          ref={lienzo}
          height={190}
          onChange={(e) => setVacio(e)}
        />
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2">
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => lienzo.current?.undo()}
          >
            Deshacer
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => lienzo.current?.clear()}
          >
            Borrar
          </Button>
        </div>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onCancelar}>
            Cancelar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={vacio}
            onClick={async () => {
              const blob = await lienzo.current?.toPng();
              onListo(blob ? new Uint8Array(await blob.arrayBuffer()) : null);
            }}
          >
            Usar esta firma
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Celda de la tabla: en celular y tableta lleva su etiqueta encima; en escritorio la da el encabezado. */
function Celda({
  etiqueta,
  siempre,
  className,
  children,
}: {
  etiqueta: string;
  /** mostrar la etiqueta también en computador (filas en dos líneas) */
  siempre?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cx("min-w-0", className)}>
      <span
        className={cx(
          "mb-1 block text-[11px] font-bold uppercase tracking-[0.05em] text-muted",
          !siempre && "lg:hidden",
        )}
      >
        {etiqueta}
      </span>
      {children}
    </div>
  );
}
