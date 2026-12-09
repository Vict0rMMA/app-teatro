"use client";

import { TablaDesplazable } from "@/components/tabla-desplazable";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSession } from "@/components/auth-provider";
import { Dropzone } from "@/components/dropzone";
import { FirmaEditor } from "@/components/firma/firma-editor";
import { usePlaces } from "@/components/hooks";
import { IconPencil, IconPlus, IconTrash, IconX } from "@/components/icons";
import { horasDe, nuevaPersona, RegistroTable, type PersonaDraft } from "@/components/registro-table";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, Field, Input, Modal, Notice, PageHeader, Select, Textarea, cx } from "@/components/ui";
import { apiFetch } from "@/lib/firebase/client";
import { getPlanillaParaEditar } from "@/lib/data";
import { diffHoras, duracionCampo, fechaWhatsapp, findBestNameMatch, formatCOP, formatMiles, hora12, isIsoDate, parseDuracion, formatDuracion } from "@/lib/format";
import { calcularRegistro, fromMin, HORAS_BASE, horasBase, mensajeSupuestas, prepararPersonal, salidaSugerida, toMin } from "@/lib/registro/calculo";
import type { Registro, StaffRowRaw } from "@/lib/registro/types";
import { guardarRegistro, leerRegistro, base64ToBlob } from "@/lib/registro-memoria";
import { mergeRegistroRows } from "@/lib/registro/build";
import { validarCamposPlanilla } from "@/lib/planillas-validacion";
import { borrarBorrador, guardarBorrador, leerBorrador } from "@/lib/borrador";
import { withDefaults, type GenerateInput } from "@/lib/schemas";

type LocKey = "lc" | "ll" | "bc" | "bl";
const LOCS: Array<{ key: LocKey; label: string }> = [
  { key: "lc", label: "Luneta centro" },
  { key: "ll", label: "Luneta lateral" },
  { key: "bc", label: "Balcón centro" },
  { key: "bl", label: "Balcón lateral" },
];

interface Draft {
  archivo: File | null;
  evento: string;
  fecha: string;
  horaCitacion: string;
  horaEvento: string;
  salida: string;
  salidaEditada: boolean;
  /** salida escrita en el archivo (la más común), si la había */
  salidaArchivo: string | null;
  /** horas base del evento (las de los acomodadores) */
  base: string;
  aforo: string;
  personas: PersonaDraft[];
  warnings: string[];
  notaLlaves: string;
  reclamos: string;
  aspectosMejorar: string;
  aspectosPermanecer: string;
  sugerencias: string;
  notas: string[];
  localidades: Record<LocKey, { boletas: string; valor: string; observacion: string }>;
  observaciones: string;
  objetosPerdidos: string;
}

interface MyHours {
  guardar: boolean;
  fila: string; // key de la persona, "" = a mano
  placeId: string;
  llegada: string;
  salida: string;
  horas: string;
  valor: string;
}

const emptyLoc = () => ({ boletas: "", valor: "", observacion: "" });
const toInt = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\D/g, "")));

export default function NuevaPlanillaPage() {
  const { profile, user } = useSession();
  const defaults = withDefaults(profile.defaults);
  const extras = { ac: defaults.extraAC, c: defaults.extraC };
  const { places, teatroId } = usePlaces(user.uid);
  const toast = useToast();
  const router = useRouter();

  const [parsing, setParsing] = useState(false);
  const [manualReason, setManualReason] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mine, setMine] = useState<MyHours | null>(null);
  const [firmaEvento, setFirmaEvento] = useState<Blob | null>(null);
  const [firmaEventoUrl, setFirmaEventoUrl] = useState<string | null>(null);
  const [firmando, setFirmando] = useState(false);
  const [showLocs, setShowLocs] = useState(false);
  const [mostrarAvisoSeguidor, setMostrarAvisoSeguidor] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [generating, setGenerating] = useState(false);
  // Bloqueo inmediato (el estado tarda un render): un doble toque o Enter + clic no envía dos veces.
  const enviando = useRef(false);
  // Editando una planilla del historial: al generar, la reemplaza (con sus horas).
  const [editando, setEditando] = useState<{ id: string; nombre: string } | null>(null);
  const [errorRecuperacionDatos, setErrorRecuperacionDatos] = useState(false);
  // Ya existe una planilla del mismo evento y fecha: se pregunta qué hacer.
  const [existe, setExiste] = useState<{ nombre: string } | null>(null);
  const formTop = useRef<HTMLDivElement>(null);
  const registroOriginalInput = useRef<HTMLInputElement>(null);

  // ---- Borrador: lo que se está llenando sobrevive a recargar o cerrar la pestaña ----
  const claveBorrador = `nueva-planilla:${user.uid}`;
  const [restaurado, setRestaurado] = useState(false);
  useEffect(() => {
    let vivo = true;
    leerBorrador<{ draft: Draft; mine: MyHours; manualReason: string | null; firmaEvento: Blob | null; showLocs: boolean; editando?: { id: string; nombre: string } | null }>(claveBorrador).then(async (b) => {
      if (!vivo) return;
      let draftRestaurado = b?.draft;
      if (b && draftRestaurado && b.editando?.id) {
        try {
          // Con tope: sin conexión, Firestore puede tardar mucho y la pantalla se quedaba en blanco.
          const planilla = await Promise.race([
            getPlanillaParaEditar(b.editando.id, user.uid),
            new Promise<never>((_, no) => setTimeout(() => no(new Error("No hubo respuesta: revisa la conexión.")), 8000)),
          ]);
          if (!planilla) throw new Error("No se encontró la planilla original.");
          const staff = planilla.staff.map((s, i) => ({
            ...s,
            n: i + 1,
            cedula: s.cedula ?? "",
            telefono: s.telefono ?? "",
            ubi: s.ubi ?? "",
            cc: "",
            observacion: s.observacion ?? "",
          }));
          draftRestaurado = {
            ...draftRestaurado,
            personas: mergeRegistroRows(draftRestaurado.personas, staff),
          };
          setErrorRecuperacionDatos(false);
        } catch (err) {
          setErrorRecuperacionDatos(true);
          toast.error("No se pudieron recuperar las cédulas y celulares guardados", (err as Error).message);
        }
      }
      if (!vivo) return;
      if (b && draftRestaurado) {
        // Borradores de versiones anteriores no traen los campos nuevos: se completan vacíos.
        setDraft({ ...draftRestaurado, personas: draftRestaurado.personas.map((p) => ({ ...nuevaPersona(), ...p, salida: p.salida ?? "", cedula: p.cedula ?? "", telefono: p.telefono ?? "" })) });
        setMine(b.mine);
        setManualReason(b.manualReason);
        setFirmaEvento(b.firmaEvento);
        setShowLocs(b.showLocs);
        setEditando(b.editando ?? null);
        toast.info("Seguimos donde ibas", "Recuperamos la planilla que estabas llenando.");
        // El borrador no guarda cédulas ni celulares: se vuelven a leer del archivo original.
        const arch = draftRestaurado.archivo;
        if (arch instanceof Blob && draftRestaurado.personas.some((p) => p.delArchivo && !p.cedula && !p.telefono)) {
          void recuperarDatosDelArchivo(arch as File);
        }
      }
      setRestaurado(true);
    });
    return () => {
      vivo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveBorrador]);
  useEffect(() => {
    if (!restaurado) return; // no pisar el borrador antes de leerlo
    const t = window.setTimeout(() => {
      // El borrador nunca guarda cédulas ni celulares.
      const sinDatos = draft && { ...draft, personas: draft.personas.map((p) => ({ ...p, cedula: "", telefono: "" })) };
      if (sinDatos && mine) void guardarBorrador(claveBorrador, { draft: sinDatos, mine, manualReason, firmaEvento, showLocs, editando });
      else void borrarBorrador(claveBorrador);
    }, 400);
    return () => window.clearTimeout(t);
  }, [restaurado, claveBorrador, draft, mine, manualReason, firmaEvento, showLocs, editando]);

  // Editar desde el Historial (/?editar=<id>): se abre la planilla con todos sus datos.
  useEffect(() => {
    if (!restaurado) return;
    const id = new URLSearchParams(window.location.search).get("editar");
    if (!id) return;
    window.history.replaceState(null, "", "/");
    void abrirParaEditar(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurado]);

  async function abrirParaEditar(id: string) {
    const p = await getPlanillaParaEditar(id, user.uid).catch(() => null);
    if (!p) return toast.error("No se pudo abrir la planilla", "Puede que ya no exista. Revisa el Historial.");
    const ev = p.evento;

    let personas: PersonaDraft[] = p.staff.map((s) => ({
      ...nuevaPersona(),
      nombre: s.nombre,
      cargo: s.cargo,
      horas: s.horas != null ? duracionCampo(s.horas) : "",
      cedula: s.cedula ?? "",
      telefono: s.telefono ?? "",
      auto: false,
      pp: s.pp || "5",
      desempeno: s.desempeno || "5",
      observacion: s.observacion ?? "",
      ubi: s.ubi ?? "",
      delArchivo: true,
      // Solo quien salió a otra hora conserva su salida propia.
      salida: s.salida && s.salida !== ev.salida ? s.salida : "",
    }));
    const tieneDatosGuardados = p.staff.some((s) => s.cedula || s.telefono);
    const registroPrevio = tieneDatosGuardados ? null : leerRegistro(id);
    if (registroPrevio) {
      try {
        const body = new FormData();
        body.append("file", new File([registroPrevio.blob], registroPrevio.name, { type: registroPrevio.blob.type }));
        const res = await apiFetch("/api/parse", { method: "POST", body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "No se pudo recuperar el registro completo.");
        const staff = (data as Registro<StaffRowRaw>).staff;
        if (staff.some((s) => s.cedula || s.telefono)) personas = mergeRegistroRows(personas, staff);
      } catch (err) {
        toast.error("No se pudieron recuperar las cédulas y celulares", (err as Error).message);
      }
    }
    const loc = (k: LocKey) => {
      const l = ev.localidades?.[k];
      return l ? { boletas: l.boletas != null ? String(l.boletas) : "", valor: l.valor != null ? formatMiles(l.valor) : "", observacion: l.observacion ?? "" } : emptyLoc();
    };
    const base = horasBase(p.staff.map((s) => ({ cargo: s.cargo, llegada: s.llegada, salida: s.salida, horas: s.horas, pp: s.pp, desempeno: s.desempeno })));
    start(
      {
        archivo: null,
        evento: ev.evento,
        fecha: ev.fecha,
        horaEvento: ev.horaEvento,
        salida: ev.salida,
        salidaEditada: true,
        base: String(base),
        aforo: ev.aforo != null ? String(ev.aforo) : "",
        notaLlaves: ev.notaLlaves ?? "",
        reclamos: ev.evaluacion?.reclamos ?? "",
        aspectosMejorar: ev.evaluacion?.aspectosMejorar ?? "",
        aspectosPermanecer: ev.evaluacion?.aspectosPermanecer ?? "",
        sugerencias: ev.evaluacion?.sugerencias ?? "",
        notas: ev.evaluacion?.notas ?? [],
        localidades: { lc: loc("lc"), ll: loc("ll"), bc: loc("bc"), bl: loc("bl") },
        observaciones: ev.observaciones ?? "",
        objetosPerdidos: ev.objetosPerdidos ?? "",
      },
      personas,
      ev.horaCitacion,
      ev.salida,
    );
    // Mis horas: igual que antes (si tenía horas guardadas, se vuelven a guardar en el mismo lugar).
    const idx = findBestNameMatch(profile.nombre, personas);
    setMine({
      guardar: !!p.workLog,
      fila: idx >= 0 ? personas[idx].key : "",
      placeId: p.workLog?.placeId || teatroId,
      llegada: "",
      salida: "",
      horas: "",
      valor: "",
    });
    setShowLocs(Object.values(ev.localidades ?? {}).length > 0);
    setFirmaEvento(ev.firmaEvento ? base64ToBlob(ev.firmaEvento, "image/png") : null);
    setEditando({ id, nombre: ev.nombre });
  }
  // Paso visible en pantalla, para el stepper.
  const [paso, setPaso] = useState<string>("paso-archivo");
  const hayDraft = !!draft;
  useEffect(() => {
    if (!hayDraft) return;
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setPaso(vis[0].target.id);
      },
      { rootMargin: "-30% 0px -60% 0px" },
    );
    document.querySelectorAll("section[id^='paso-']").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [hayDraft]);

  useEffect(() => {
    if (!firmaEvento) return setFirmaEventoUrl(null);
    const u = URL.createObjectURL(firmaEvento);
    setFirmaEventoUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [firmaEvento]);

  function start(base: Partial<Draft>, personas: PersonaDraft[], horaCitacion: string, salida: string | null) {
    const d: Draft = {
      archivo: null,
      evento: "",
      fecha: "",
      horaCitacion,
      horaEvento: "",
      salida: salida ?? "",
      salidaEditada: false,
      salidaArchivo: null,
      base: String(HORAS_BASE),
      aforo: "",
      personas,
      warnings: [],
      notaLlaves: defaults.nota,
      reclamos: defaults.reclamos,
      aspectosMejorar: "",
      aspectosPermanecer: "",
      sugerencias: defaults.sugerencias,
      notas: defaults.nota ? [defaults.nota] : [],
      localidades: { lc: emptyLoc(), ll: emptyLoc(), bc: emptyLoc(), bl: emptyLoc() },
      observaciones: defaults.observaciones,
      objetosPerdidos: defaults.objetosPerdidos,
      ...base,
    };
    const idx = findBestNameMatch(profile.nombre, personas);
    setDraft(d);
    setMostrarAvisoSeguidor(true);
    setMine({ guardar: true, fila: idx >= 0 ? personas[idx].key : "", placeId: teatroId, llegada: "", salida: "", horas: "", valor: "" });
    setErrors({});
    setTimeout(() => formTop.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  useEffect(() => {
    if (mine && !mine.placeId && teatroId) {
      setMine({ ...mine, placeId: teatroId });
      setErrors((previous) => {
        if (!previous.mine) return previous;
        const next = { ...previous };
        delete next.mine;
        return next;
      });
    }
  }, [mine, teatroId]);

  async function onFile(file: File) {
    setParsing(true);
    setManualReason(null);
    const body = new FormData();
    body.append("file", file);
    try {
      const res = await apiFetch("/api/parse", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (res.status === 422) {
        // Formato no reconocido o PDF escaneado: formulario manual completo.
        setManualReason(data.error ?? "No se reconoció el formato.");
        start({ archivo: file }, [nuevaPersona()], "", null);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? "No se pudo leer el archivo.");
      const r = data as Registro<StaffRowRaw>;
      const prep = prepararPersonal(r.staff, r.horaCitacion, extras);
      const personas: PersonaDraft[] = prep.rows.map((s) => ({
        key: Math.random().toString(36).slice(2),
        nombre: s.nombre,
        cargo: s.cargo,
        horas: s.auto ? "" : String(s.horas),
        pp: s.pp,
        desempeno: s.desempeno,
        observacion: s.observacion,
        ubi: s.ubi,
        cc: s.cc,
        salida: "",
        cedula: s.cedula,
        telefono: s.telefono,
        delArchivo: true,
        auto: s.auto,
      }));
      start(
        {
          archivo: file,
          evento: r.evento,
          fecha: r.fecha ?? "",
          horaEvento: r.horaEvento ?? "",
          warnings: r.warnings,
          base: String(prep.base),
          salidaArchivo: salidaSugerida(r.staff, null, prep.base),
        },
        personas,
        r.horaCitacion ?? "",
        prep.salida,
      );
    } catch (err) {
      toast.error("No se pudo leer el archivo", (err as Error).message);
    } finally {
      setParsing(false);
    }
  }

  function reset() {
    setEditando(null);
    setDraft(null);
    setMine(null);
    setManualReason(null);
    setFirmaEvento(null);
    setMostrarAvisoSeguidor(true);
  }

  function clearError(key: string) {
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => (d ? { ...d, [k]: v } : d));
    clearError(k);
  };
  const setM = (patch: Partial<MyHours>) => {
    setMine((m) => (m ? { ...m, ...patch } : m));
    clearError("mine");
  };
  /**
   * Horas base nuevas: todos vuelven a la regla (A = base, AC y S = base + 1, C = base + 2), también quien traía
   * horas escritas. La salida propia de quien se fue a otra hora se respeta (su llegada se recalcula).
   */
  function cambiarBase(valor: string) {
    const n = parseDuracion(valor);
    const valida = n != null && n >= 1 && n <= 16;
    setDraft((d) => (d ? { ...d, base: valor, personas: valida ? d.personas.map((p) => ({ ...p, auto: true, horas: "" })) : d.personas } : d));
    clearError("base");
  }
  /** Vuelve a leer el registro (en memoria) y completa cédula y celular de quien no los tenga. */
  async function recuperarDatosDelArchivo(file: File) {
    try {
      const body = new FormData();
      body.append("file", file, file.name || "registro");
      const res = await apiFetch("/api/parse", { method: "POST", body });
      if (!res.ok) return;
      const registro = (await res.json()) as Registro<StaffRowRaw>;
      setDraft((d) => (d ? { ...d, personas: mergeRegistroRows(d.personas, registro.staff) } : d));
    } catch {
      /* sin conexión: al generar, el servidor los completa desde el mismo archivo */
    }
  }
  async function adjuntarRegistroOriginal(file?: File) {
    if (!file) return;
    if (!/\.(docx|pdf)$/i.test(file.name)) return toast.error("Archivo no válido", "Elige el registro original en formato .docx o .pdf.");
    if (!file.size || file.size > 10 * 1024 * 1024) return toast.error("Archivo no válido", "El registro debe pesar entre 1 byte y 10 MB.");
    setParsing(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await apiFetch("/api/parse", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo leer el registro original.");
      const registro = data as Registro<StaffRowRaw>;
      const draftActual = draft;
      if (!draftActual) return;
      const personas = mergeRegistroRows(draftActual.personas, registro.staff);
      const encontradas = personas.filter((p) => p.cedula || p.telefono).length;
      if (!encontradas) throw new Error("No se encontraron cédulas o celulares para las personas de esta planilla. Verifica el archivo.");
      setDraft((d) => (d ? { ...d, archivo: file, personas: mergeRegistroRows(d.personas, registro.staff) } : d));
      toast.success("Registro original leído", `Se recuperaron cédulas o celulares de ${encontradas} ${encontradas === 1 ? "persona" : "personas"}.`);
    } catch (err) {
      toast.error("No se pudieron recuperar las cédulas y celulares", (err as Error).message);
    } finally {
      setParsing(false);
    }
  }

  // Horas base: las filas en automático siguen A = base, AC = base + 1, C = base + 2.
  const baseNum = draft ? parseDuracion(draft.base) ?? 0 : HORAS_BASE;
  const baseValida = baseNum > 0 && baseNum <= 16;
  const base = baseValida ? baseNum : HORAS_BASE;
  const personasCalc = useMemo(
    () => (draft?.personas ?? []).map((p) => ({ nombre: p.nombre, horas: horasDe(p, base, extras), salida: p.salida || null })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft?.personas, base, extras.ac, extras.c],
  );
  // La salida sugerida (escrita en el archivo, o citación + base) se usa mientras el coordinador no la cambie.
  const sugerida = draft ? (draft.salidaArchivo ?? (draft.horaCitacion ? fromMin(toMin(draft.horaCitacion) + base * 60) : null)) : null;
  const salida = draft ? (draft.salidaEditada ? draft.salida : sugerida ?? draft.salida) : "";
  const calc = useMemo(
    () => calcularRegistro(personasCalc, { salida: salida || null, horaCitacion: draft?.horaCitacion || null, valorHora: defaults.valorHora }),
    [personasCalc, salida, draft?.horaCitacion, defaults.valorHora],
  );
  const filaIdx = draft && mine ? draft.personas.findIndex((p) => p.key === mine.fila) : -1;

  function validate(d: Draft): Record<string, string> {
    return validarCamposPlanilla({
      evento: d.evento,
      fecha: d.fecha,
      horaCitacion: d.horaCitacion,
      horaEvento: d.horaEvento,
      salida,
      baseValida,
      aforo: d.aforo,
      nombres: d.personas.map((p) => p.nombre),
      guardarHoras: !!mine?.guardar,
      lugarId: mine?.placeId ?? "",
    });
  }

  function irAlPrimerCampoPendiente(issues: Record<string, string>) {
    const first = Object.keys(issues)[0];
    if (!first) return;
    setErrors(issues);
    const emptyName = first === "personas"
      ? Array.from(document.querySelectorAll<HTMLInputElement>('[data-pending-field="persona-nombre"]')).find((input) => !input.value.trim())
      : null;
    const ids: Record<string, string> = {
      evento: "field-evento",
      fecha: "field-fecha",
      horaCitacion: "field-hora-citacion",
      horaEvento: "field-hora-evento",
      salida: "field-salida",
      base: "field-horas-base",
      aforo: "field-aforo",
      personas: "field-personas",
      mine: "field-lugar-trabajo",
    };
    const target = emptyName ?? document.getElementById(ids[first]);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  }

  async function submit(ev?: FormEvent, siExiste: "preguntar" | "reemplazar" | "otra" = "preguntar") {
    ev?.preventDefault();
    if (!draft || !mine || enviando.current) return;
    if (editando && errorRecuperacionDatos) {
      return toast.error("No se puede guardar esta edición todavía", "Vuelve al Historial y abre la planilla cuando haya conexión para recuperar sus datos.");
    }
    const e = validate(draft);
    setErrors(e);
    if (Object.keys(e).length) {
      irAlPrimerCampoPendiente(e);
      return toast.error("Revisa el formulario", Object.values(e)[0]);
    }

    const localidades: GenerateInput["localidades"] = {};
    for (const { key } of LOCS) {
      const l = draft.localidades[key];
      if (l.boletas || l.valor || l.observacion.trim()) localidades[key] = { boletas: toInt(l.boletas), valor: toInt(l.valor), observacion: l.observacion.trim() };
    }
    const payload: GenerateInput = {
      evento: draft.evento.trim(),
      fecha: draft.fecha,
      horaCitacion: draft.horaCitacion,
      horaEvento: draft.horaEvento,
      salida,
      aforo: draft.aforo === "" ? null : Number(draft.aforo),
      notaLlaves: draft.notaLlaves.trim(),
      evaluacion: {
        reclamos: draft.reclamos.trim(),
        aspectosMejorar: draft.aspectosMejorar.trim(),
        aspectosPermanecer: draft.aspectosPermanecer.trim(),
        sugerencias: draft.sugerencias.trim(),
        notas: draft.notas.map((n) => n.trim()).filter(Boolean),
      },
      localidades,
      observaciones: draft.observaciones.trim(),
      objetosPerdidos: draft.objetosPerdidos.trim(),
      personal: draft.personas.map((p) => ({
        nombre: p.nombre.trim(),
        cargo: p.cargo,
        horas: horasDe(p, base, extras),
        pp: p.pp.trim(),
        desempeno: p.desempeno.trim(),
        observacion: p.observacion.trim(),
        ubi: p.ubi,
        cc: p.cc,
        salida: p.salida || null,
        // Se guardan con el personal para regenerar el REGISTRO desde el historial.
        cedula: p.cedula,
        telefono: p.telefono,
      })),
      workLog: mine.guardar
        ? filaIdx >= 0
          ? { placeId: mine.placeId, fila: filaIdx, llegada: null, salida: null, horas: null, valor: null }
          : {
              placeId: mine.placeId,
              fila: null,
              llegada: mine.llegada || null,
              salida: mine.salida || null,
              horas: mine.horas === "" ? diffHoras(mine.llegada || null, mine.salida || null) : parseDuracion(mine.horas),
              valor: toInt(mine.valor),
            }
        : null,
      siExiste,
      reemplazaId: editando?.id ?? null,
    };

    const body = new FormData();
    body.append("payload", JSON.stringify(payload));
    if (draft.archivo) body.append("registro", draft.archivo);
    if (firmaEvento) body.append("firma", firmaEvento, "firma.png");

    enviando.current = true;
    setGenerating(true);
    try {
      const res = await apiFetch("/api/generate", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      // Si el servidor no respondió con su mensaje (p. ej. el archivo pasa el límite de envío), se dice por qué.
      if (!res.ok && !data.error)
        throw new Error(
          res.status === 413
            ? "El registro es muy pesado para enviarlo (máximo 4 MB). Guárdalo de nuevo como .docx o un PDF más liviano."
            : `El servidor respondió con el código ${res.status}. Intenta de nuevo; si sigue, usa "Reportar un problema".`,
        );
      if (res.status === 409 && data.code === "PLANILLA_EXISTE") {
        setExiste({ nombre: data.nombre ?? draft.evento });
        enviando.current = false;
        setGenerating(false);
        return;
      }
      if (!res.ok) throw new Error(data.error ?? "Error al generar.");
      guardarRegistro(data.eventId, {
        name: data.registro.name,
        blob: base64ToBlob(data.registro.base64, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        alertas: data.alertas ?? [],
        sinFirma: !!data.sinFirma,
      });
      await borrarBorrador(claveBorrador);
      toast.success(
        editando ? "Planilla actualizada" : "Planillas generadas",
        editando ? "Se reemplazó la anterior." : mine.guardar ? "Tus horas quedaron guardadas en Mis horas." : undefined,
      );
      setEditando(null);
      router.push(`/planillas/${data.eventId}`);
    } catch (err) {
      toast.error("No se pudieron generar", (err as Error).message);
      enviando.current = false;
      setGenerating(false);
    }
  }

  if (!restaurado) {
    return (
      <div role="status" aria-label="Cargando" className="grid min-h-[50vh] place-items-center">
        <span className="block h-[3px] w-32 overflow-hidden rounded-full bg-border">
          <span className="block h-full w-1/3 animate-barra rounded-full bg-brand" />
        </span>
      </div>
    );
  }

  if (!draft || !mine) {
    return (
      <>
        <PageHeader eyebrow="Nueva planilla" title="Sube el registro del evento" description={hoyLargo()} />
        <Dropzone onFile={onFile} onError={(m) => toast.error(m)} busy={parsing} busyLabel="Leyendo el registro…" />
        <div className="mt-5 flex flex-col gap-3 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-md">El archivo original se lee en memoria y no se guarda. Al generar, las cédulas y celulares se guardan con el personal de tu historial para que puedas editar sin volver a subirlo; solo tu cuenta puede verlos.</p>
          <Button variant="secondary" className="shrink-0 self-start sm:self-auto" onClick={() => start({}, [nuevaPersona()], "", null)}>
            Llenar los datos a mano
          </Button>
        </div>
        <p className="mt-10 border-t border-border pt-5 text-[13px] text-muted">
          Después revisas el evento, el personal y el cierre, y descargas REGISTRO, LLAVES, COLILLAS y EVALUACIÓN.
        </p>
      </>
    );
  }

  const autoDelArchivo = draft.personas.filter((p) => p.auto && p.delArchivo).length;
  const tieneDatosDelPersonal = draft.personas.some((p) => p.cedula || p.telefono);
  const supuestas = mensajeSupuestas(autoDelArchivo, base, extras);
  const alertas = [...(supuestas ? [supuestas] : []), ...calc.alertas];
  const camposPendientes = validate(draft);
  const nPendientes = Object.keys(camposPendientes).length;
  // Con el registro ya subido, lo obligatorio que falta se marca en rojo de una vez (no solo al generar).
  const errorDe = (k: string): string | undefined => errors[k] ?? (draft.personas.some((p) => p.delArchivo) ? camposPendientes[k] : undefined);
  const hechos = [
    true,
    !!draft.evento.trim() && isIsoDate(draft.fecha) && /^\d{2}:\d{2}$/.test(draft.horaCitacion) && /^\d{2}:\d{2}$/.test(draft.horaEvento) && !!draft.aforo.trim() && /^\d+$/.test(draft.aforo),
    draft.personas.length > 0 && draft.personas.every((p) => p.nombre.trim()) && /^\d{2}:\d{2}$/.test(salida) && baseValida,
    !!(firmaEvento || profile.firma),
  ];

  const resumen = (
    <dl className="space-y-4">
      <div>
        <dt className="eyebrow">Personal</dt>
        <dd className="tabular mt-0.5 text-sm">
          {draft.personas.length} {draft.personas.length === 1 ? "persona" : "personas"}
        </dd>
      </div>
      <div>
        <dt className="eyebrow">Horas</dt>
        <dd className="tabular mt-0.5 font-bold tracking-tight text-2xl">{formatDuracion(calc.totalHoras)}</dd>
      </div>
      <div>
        <dt className="eyebrow">Total a pagar</dt>
        <dd className="tabular mt-0.5 font-bold tracking-tight text-2xl">{formatCOP(calc.totalValor)}</dd>
      </div>
      <div>
        <dt className="eyebrow">Campos pendientes</dt>
        <dd className="mt-1">
          {nPendientes ? (
            <button type="button" onClick={() => irAlPrimerCampoPendiente(camposPendientes)} aria-label={`Ir al primer campo pendiente. Hay ${nPendientes}.`}>
              <Badge tone="warn">{nPendientes === 1 ? "1 campo pendiente" : `${nPendientes} campos pendientes`}</Badge>
            </button>
          ) : (
            <Badge tone="ok">Sin campos pendientes</Badge>
          )}
        </dd>
      </div>
    </dl>
  );

  return (
    <form onSubmit={submit} noValidate>
      {mostrarAvisoSeguidor && (
        <aside
          className="fixed bottom-24 right-4 z-[60] flex w-[min(420px,calc(100vw-2rem))] items-start gap-3 rounded-box border border-brand/25 bg-surface px-4 py-3 shadow-lg sm:bottom-6 sm:right-6"
          aria-label="Recordatorio sobre seguidores"
          role="status"
          aria-live="polite"
        >
          <span className="animate-aviso-luz mt-0.5 grid h-10 w-[112px] shrink-0 place-items-center rounded-ctl bg-white px-2 py-1.5">
            <Image src="/logo-teatro-udem.png" alt="Teatro Universidad de Medellín" width={200} height={60} className="h-auto w-full" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">¿Este evento tuvo seguidor?</p>
            <p className="mt-0.5 text-[13px] text-muted">Recuerda poner la 1 hora de más.</p>
          </div>
          <button
            type="button"
            onClick={() => setMostrarAvisoSeguidor(false)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-muted transition-colors hover:bg-subtle hover:text-fg"
            aria-label="Cerrar aviso"
            title="Cerrar aviso"
          >
            <IconX width={16} height={16} />
          </button>
        </aside>
      )}
      <div ref={formTop} className="scroll-mt-28" />
      {errorRecuperacionDatos && (
        <Notice className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>No se pudieron recuperar los datos personales guardados. Esta edición está bloqueada para evitar que se pierdan.</p>
            <Button type="button" size="sm" onClick={() => router.back()} className="shrink-0">
              Volver al Historial
            </Button>
          </div>
        </Notice>
      )}
      {editando && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-box border border-brand/30 bg-brand-soft/40 px-4 py-2.5 text-[13px]">
          <p className="font-bold">Editando «{editando.nombre}»</p>
          <Button type="button" size="sm" onClick={reset} className="shrink-0">
            Cancelar edición
          </Button>
        </div>
      )}
      <PageHeader
        eyebrow={editando ? "Editar planilla" : "Nueva planilla"}
        title={draft.evento.trim() || "Evento sin nombre"}
        description={draft.fecha ? `${fechaWhatsapp(draft.fecha)} de ${draft.fecha.slice(0, 4)}` : "Completa los datos y genera las cuatro planillas."}
        action={
          <Button type="button" onClick={reset}>
            Empezar de nuevo
          </Button>
        }
      />

      {/* Stepper */}
      <nav aria-label="Pasos" className="sticky top-14 z-20 -mx-4 mb-8 border-b border-border bg-bg/95 px-4 backdrop-blur sm:-mx-8 sm:px-8 md:top-0">
        <ol className="flex gap-6 overflow-x-auto overflow-y-hidden sm:gap-10">
          {PASOS.map((p, i) => (
            <li key={p.id} className="shrink-0">
              <a
                href={`#${p.id}`}
                aria-current={paso === p.id ? "step" : undefined}
                className={cx(
                  "relative flex h-12 items-center gap-2 text-[13px] transition-colors duration-100",
                  paso === p.id ? "text-fg" : "text-muted hover:text-fg",
                )}
              >
                <span className={cx("tabular font-bold tracking-tight text-[15px]", hechos[i] ? "text-ok" : paso === p.id ? "text-brand" : "text-faint")}>{i + 1}</span>
                <span className={paso === p.id ? "font-medium" : undefined}>{p.label}</span>
                {paso === p.id && <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-brand" />}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid gap-10 2xl:grid-cols-[minmax(0,1fr)_220px]">
        <div className="min-w-0">
          {/* 1 · Archivo */}
          <Paso id="paso-archivo" n={1} title="Archivo">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <p className="text-sm">
                {draft.archivo ? (
                  <>
                    <span className="font-medium">{draft.archivo.name}</span>
                    <span className="text-muted"> · leído en memoria</span>
                  </>
                ) : (
                  <span className="text-muted">{editando ? "Datos recuperados del historial." : "Entrada manual, sin archivo."}</span>
                )}
              </p>
              <button type="button" onClick={reset} className="text-[13px] text-muted underline underline-offset-2 hover:text-fg">
                Cambiar archivo
              </button>
            </div>
            {editando && !tieneDatosDelPersonal && (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px]">
                <input
                  ref={registroOriginalInput}
                  type="file"
                  accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className="hidden"
                  onChange={(e) => {
                    adjuntarRegistroOriginal(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => registroOriginalInput.current?.click()}
                  className="font-medium text-brand underline underline-offset-2"
                >
                  {parsing ? "Leyendo registro original…" : "Adjuntar registro original"}
                </button>
                <span className="text-muted">Solo hace falta en planillas antiguas que no tienen estos datos guardados.</span>
              </div>
            )}
            {editando && !tieneDatosDelPersonal && (
              <Notice className="mt-4">
                <p>Esta planilla antigua no tiene cédulas ni celulares guardados. Adjunta el registro original una sola vez para recuperarlos.</p>
                <p className="text-muted">Después quedarán guardados con el personal de esta planilla; el archivo original no se almacena.</p>
              </Notice>
            )}
            {manualReason && (
              <Notice className="mt-4">
                <p className="font-medium">No se pudo leer el archivo automáticamente.</p>
                <p className="text-muted">{manualReason} Completa los datos a mano; el resultado es el mismo.</p>
              </Notice>
            )}
            {!manualReason && draft.warnings.length > 0 && (
              <Notice className="mt-4">
                {draft.warnings.map((w) => (
                  <p key={w}>{w} Complétalo abajo.</p>
                ))}
              </Notice>
            )}
          </Paso>

          {/* 2 · Evento */}
          <Paso id="paso-evento" n={2} title="Evento" description="Sale en el encabezado de las cuatro planillas.">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field id="field-evento" label="Nombre del evento" error={errorDe("evento")} className="sm:col-span-2 lg:col-span-4">
                {(id) => <Input id={id} value={draft.evento} onChange={(e) => set("evento", e.target.value)} placeholder="RED DE ESCUELAS" />}
              </Field>
              <Field id="field-fecha" label="Fecha" error={errorDe("fecha")}>
                {(id) => <Input id={id} type="date" value={draft.fecha} onChange={(e) => set("fecha", e.target.value)} />}
              </Field>
              <Field id="field-hora-citacion" label="Citación" error={errorDe("horaCitacion")}>
                {(id) => <Input id={id} type="time" value={draft.horaCitacion} onChange={(e) => set("horaCitacion", e.target.value)} />}
              </Field>
              <Field id="field-hora-evento" label="Hora del evento" error={errorDe("horaEvento")}>
                {(id) => <Input id={id} type="time" value={draft.horaEvento} onChange={(e) => set("horaEvento", e.target.value)} />}
              </Field>
              <Field id="field-aforo" label="Aforo" hint="Obligatorio; escribe 0 si no hubo público" error={errorDe("aforo")}>
                {(id) => <Input id={id} inputMode="numeric" required aria-invalid={!!errorDe("aforo")} value={formatMiles(draft.aforo)} onChange={(e) => set("aforo", e.target.value.replace(/\D/g, ""))} placeholder="1.600" />}
              </Field>
            </div>
          </Paso>

          {/* 3 · Personal */}
          <Paso
            id="paso-personal"
            n={3}
            title="Personal"
            description={`Escribe la llegada o las horas de cada persona; lo demás se calcula. A = base · AC = base + ${extras.ac} · S (seguidor) = base + 1 · C = base + ${extras.c} · ${formatCOP(defaults.valorHora)} la hora.`}
          >
            <div className="mb-4 flex flex-wrap items-start gap-4">
              <Field id="field-horas-base" className="w-28" label="Horas base" hint={baseValida ? `AC +${extras.ac} · S +1 · C +${extras.c} · cambia a todos` : undefined} error={errors.base ?? (baseValida ? null : "Entre 1 y 16")}>
                {(id) => (
                  <Input id={id} inputMode="decimal" className="tabular" value={draft.base} onChange={(e) => cambiarBase(e.target.value.replace(/[^\d.,:hm ]/gi, ""))} placeholder="4" />
                )}
              </Field>
              <Field id="field-salida" className="w-36" label="Salida de todos" error={errorDe("salida")}>
                {(id) => (
                  <Input
                    id={id}
                    type="time"
                    value={salida}
                    onChange={(e) => {
                      setDraft((d) => (d ? { ...d, salida: e.target.value, salidaEditada: true } : d));
                      clearError("salida");
                    }}
                  />
                )}
              </Field>
              {draft.salidaEditada && sugerida && sugerida !== salida && (
                <p className="max-w-xs pt-6 text-xs text-muted">
                  Sugerida: {hora12(sugerida)} ({draft.salidaArchivo ? "la del registro" : `citación + ${base} h`}).{" "}
                  <button
                    type="button"
                    className="font-medium text-fg underline underline-offset-2"
                    onClick={() => {
                      setDraft((d) => (d ? { ...d, salidaEditada: false } : d));
                      clearError("salida");
                    }}
                  >
                    Usar la sugerida
                  </button>
                </p>
              )}
            </div>
            {alertas.length > 0 && (
              <Notice className="mb-4">
                {alertas.map((a) => (
                  <p key={a}>{a}</p>
                ))}
              </Notice>
            )}
            <div id="field-personas" tabIndex={-1} className="scroll-mt-24">
              <Card className="px-0 py-1 sm:px-2">
                <RegistroTable
                  rows={draft.personas}
                  filas={calc.filas}
                  totals={{ horas: calc.totalHoras, valor: calc.totalValor }}
                  onChange={(rows) => set("personas", rows)}
                  highlight={mine.fila}
                  base={base}
                  extras={extras}
                  ubicaciones={defaults.ubicaciones}
                  salida={salida || null}
                />
              </Card>
            </div>
            {errors.personas && <p className="mt-2 text-xs text-danger">{errors.personas}</p>}
          </Paso>

          {/* 4 · Cierre */}
          <Paso id="paso-cierre" n={4} title="Cierre" description="Llaves, evaluación, colillas, firma y tus horas. Vienen con los valores de Ajustes.">
            <div className="divide-y divide-border">
              <Sub title="Llaves">
                <Field label="Nota" hint="Va en la línea NOTA: de LLAVES.">
                  {(id) => <Textarea id={id} rows={2} value={draft.notaLlaves} onChange={(e) => set("notaLlaves", e.target.value)} />}
                </Field>
              </Sub>

              <Sub title="Evaluación del evento">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Reclamos y sugerencias del público">
                    {(id) => <Textarea id={id} rows={2} value={draft.reclamos} onChange={(e) => set("reclamos", e.target.value)} />}
                  </Field>
                  <Field label="Sugerencias del coordinador">
                    {(id) => <Textarea id={id} rows={2} value={draft.sugerencias} onChange={(e) => set("sugerencias", e.target.value)} />}
                  </Field>
                  <Field label="Aspectos a mejorar" hint="Vacío = línea para llenar a mano.">
                    {(id) => <Textarea id={id} rows={2} value={draft.aspectosMejorar} onChange={(e) => set("aspectosMejorar", e.target.value)} />}
                  </Field>
                  <Field label="Aspectos que deben permanecer" hint="Vacío = línea para llenar a mano.">
                    {(id) => <Textarea id={id} rows={2} value={draft.aspectosPermanecer} onChange={(e) => set("aspectosPermanecer", e.target.value)} />}
                  </Field>
                </div>
                <div className="mt-5 space-y-2">
                  <p className="text-[12px] font-medium uppercase tracking-[0.05em] text-muted">Notas</p>
                  {draft.notas.map((n, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="tabular w-4 text-right text-[13px] text-faint">{i + 1}</span>
                      <Input value={n} onChange={(e) => set("notas", draft.notas.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Nota ${i + 1}`} />
                      <button
                        type="button"
                        onClick={() => set("notas", draft.notas.filter((_, j) => j !== i))}
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-ctl text-faint hover:bg-subtle hover:text-danger"
                        aria-label={`Quitar nota ${i + 1}`}
                      >
                        <IconTrash width={14} height={14} />
                      </button>
                    </div>
                  ))}
                  <Button type="button" size="sm" variant="ghost" icon={<IconPlus />} onClick={() => set("notas", [...draft.notas, ""])}>
                    Agregar nota
                  </Button>
                </div>
              </Sub>

              <Sub title="Colillas">
                {!showLocs ? (
                  <button type="button" className="text-[13px] text-brand underline decoration-brand/40 underline-offset-4" onClick={() => setShowLocs(true)}>
                    Agregar boletas y valor por localidad (opcional)
                  </button>
                ) : (
                  <TablaDesplazable className="-mx-4 sm:mx-0">
                    <table className="w-full min-w-[560px] text-[13px]">
                      <thead>
                        <tr className="border-b border-border text-left">
                          <th className="th pl-4 font-medium sm:pl-0">Localidad</th>
                          <th className="th w-28 font-medium">Boletas</th>
                          <th className="th w-32 font-medium">Valor</th>
                          <th className="th w-32 text-right font-medium">Total</th>
                          <th className="th pl-3 font-medium">Observaciones</th>
                        </tr>
                      </thead>
                      <tbody>
                        {LOCS.map(({ key, label }) => {
                          const l = draft.localidades[key];
                          const b = toInt(l.boletas);
                          const v = toInt(l.valor);
                          const setL = (patch: Partial<typeof l>) => set("localidades", { ...draft.localidades, [key]: { ...l, ...patch } });
                          return (
                            <tr key={key} className="border-b border-border/60">
                              <td className="py-1.5 pl-4 sm:pl-0">{label}</td>
                              <td className="py-1.5 pr-2">
                                <Input inputMode="numeric" className="tabular h-8 sm:h-8" value={formatMiles(l.boletas)} onChange={(e) => setL({ boletas: e.target.value.replace(/\D/g, "") })} aria-label={`Boletas ${label}`} />
                              </td>
                              <td className="py-1.5 pr-2">
                                <Input inputMode="numeric" className="tabular h-8 sm:h-8" value={l.valor} onChange={(e) => setL({ valor: formatMiles(e.target.value) })} placeholder="$" aria-label={`Valor ${label}`} />
                              </td>
                              <td className="tabular py-1.5 text-right">{b != null && v != null ? formatCOP(b * v) : "—"}</td>
                              <td className="py-1.5 pl-3">
                                <Input className="h-8 sm:h-8" value={l.observacion} maxLength={120} onChange={(e) => setL({ observacion: e.target.value })} aria-label={`Observaciones ${label}`} />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TablaDesplazable>
                )}
              </Sub>

              <Sub title="WhatsApp">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Observaciones">{(id) => <Textarea id={id} rows={2} value={draft.observaciones} onChange={(e) => set("observaciones", e.target.value)} />}</Field>
                  <Field label="Objetos perdidos" hint="Si no hubo, deja “ninguno”.">{(id) => <Textarea id={id} rows={2} value={draft.objetosPerdidos} onChange={(e) => set("objetosPerdidos", e.target.value)} />}</Field>
                </div>
              </Sub>

              <Sub title="Firma">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="grid h-20 w-44 shrink-0 place-items-center rounded-ctl border border-border bg-white">
                    {firmaEventoUrl || profile.firma ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={firmaEventoUrl ?? `data:image/png;base64,${profile.firma}`} alt="Firma para este evento" className="max-h-16 max-w-[160px] object-contain" />
                    ) : (
                      <span className="text-[12px] text-stone-500">Sin firma</span>
                    )}
                  </div>
                  <div className="flex-1 text-[13px]">
                    {firmaEventoUrl ? (
                      <p>Esta firma se usa solo en este evento.</p>
                    ) : profile.firma ? (
                      <p className="text-muted">Se usa la firma de tu perfil.</p>
                    ) : (
                      <p className="text-warn">
                        No tienes firma: las planillas salen con el espacio en blanco.{" "}
                        <Link href="/ajustes" className="font-medium underline underline-offset-2">
                          Agrégala en Ajustes
                        </Link>
                        .
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button type="button" size="sm" icon={<IconPencil />} onClick={() => setFirmando(true)}>
                        Firmar este evento
                      </Button>
                      {firmaEvento && (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setFirmaEvento(null)}>
                          Usar la de mi perfil
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </Sub>

              <Sub
                title="Mis horas"
                action={
                  <label
                    className={cx(
                      "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full border px-4 text-[14px] font-bold transition-colors duration-150",
                      mine.guardar ? "border-brand/50 bg-brand-soft/60 text-fg" : "border-border bg-surface text-muted hover:border-fg/30 hover:text-fg",
                    )}
                  >
                    <input type="checkbox" checked={mine.guardar} onChange={(e) => setM({ guardar: e.target.checked })} className="h-5 w-5 accent-[rgb(var(--brand))]" />
                    {mine.guardar ? "Se guarda en Mis horas" : "Guardar en Mis horas"}
                  </label>
                }
              >
                <p className="mb-4 text-[13px] text-muted">
                  {filaIdx >= 0 ? (
                    <>
                      Tu fila: <span className="font-medium text-fg">{draft.personas[filaIdx].nombre}</span>
                    </>
                  ) : draft.personas.length ? (
                    "No encontramos tu nombre en la tabla. Elige tu fila o escribe tus horas."
                  ) : (
                    "Registra tus horas de este evento."
                  )}
                </p>
                {mine.guardar && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {draft.personas.length > 0 && (
                      <Field label="Tu fila en el registro">
                        {(id) => (
                          <Select id={id} value={mine.fila} onChange={(e) => setM({ fila: e.target.value })}>
                            <option value="">— Ninguna (escribir a mano) —</option>
                            {draft.personas.map((p, i) => (
                              <option key={p.key} value={p.key}>
                                {i + 1}. {p.nombre || "(sin nombre)"} {p.cargo ? `· ${p.cargo}` : ""}
                              </option>
                            ))}
                          </Select>
                        )}
                      </Field>
                    )}
                    <Field id="field-lugar-trabajo" label="Lugar de trabajo" error={errors.mine}>
                      {(id) => (
                        <Select id={id} value={mine.placeId} onChange={(e) => setM({ placeId: e.target.value })} disabled={!places}>
                          {!places && <option>Cargando…</option>}
                          {places?.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nombre}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    {filaIdx >= 0 ? (
                      <p className="tabular break-words text-[13px] text-muted sm:col-span-2">
                        {calc.filas[filaIdx]?.llegada ? `${hora12(calc.filas[filaIdx].llegada, true)} – ${hora12(calc.filas[filaIdx].salida, true)} · ` : ""}
                        {formatDuracion(calc.filas[filaIdx]?.horas)} · {formatCOP(calc.filas[filaIdx]?.valor)} (sale de tu fila)
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4">
                        <Field label="Llegada">{(id) => <Input id={id} type="time" value={mine.llegada} onChange={(e) => setM({ llegada: e.target.value })} />}</Field>
                        <Field label="Salida">{(id) => <Input id={id} type="time" value={mine.salida} onChange={(e) => setM({ salida: e.target.value })} />}</Field>
                        <Field label="Horas">
                          {(id) => <Input id={id} inputMode="decimal" value={mine.horas} placeholder={String(diffHoras(mine.llegada || null, mine.salida || null) ?? "")} onChange={(e) => setM({ horas: e.target.value })} />}
                        </Field>
                        <Field label="Valor">{(id) => <Input id={id} inputMode="numeric" value={mine.valor} placeholder="10.000" onChange={(e) => setM({ valor: formatMiles(e.target.value) })} />}</Field>
                      </div>
                    )}
                  </div>
                )}
              </Sub>
            </div>
          </Paso>
        </div>

        {/* Resumen (escritorio) */}
        <aside className="hidden 2xl:block">
          <div className="sticky top-20 space-y-6 border-l border-border pl-6">
            {resumen}
            <div className="border-t border-border pt-5">
              <Button type="submit" variant="primary" size="lg" loading={generating} className="w-full">
                {generating ? "Generando…" : "Generar planillas"}
              </Button>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">REGISTRO · LLAVES · COLILLAS · EVALUACIÓN</p>
            </div>
          </div>
        </aside>
      </div>

      {/* Barra de generar (móvil y pantallas medianas) */}
      <div className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-20 border-t border-border bg-bg/95 px-4 py-3 backdrop-blur md:bottom-0 md:left-[208px] 2xl:hidden">
        <div className="mx-auto flex max-w-[1080px] items-center justify-between gap-4 sm:px-4">
          <div className="min-w-0">
            <p className="tabular truncate font-bold tracking-tight text-lg leading-tight">{formatCOP(calc.totalValor)}</p>
            <p className="tabular truncate text-[12px] text-muted">
              {formatDuracion(calc.totalHoras)} · {draft.personas.length} personas{nPendientes ? ` · ${nPendientes} ${nPendientes === 1 ? "campo pendiente" : "campos pendientes"}` : ""}
            </p>
            {nPendientes > 0 && (
              <button type="button" className="mt-1 text-[12px] font-medium text-warn underline underline-offset-2" onClick={() => irAlPrimerCampoPendiente(camposPendientes)}>
                Ir al primer pendiente
              </button>
            )}
          </div>
          <Button type="submit" variant="primary" size="lg" loading={generating} className="shrink-0">
            {generating ? "Generando…" : "Generar planillas"}
          </Button>
        </div>
      </div>
      <div className="h-24 2xl:hidden" aria-hidden />

      <Modal
        open={!!existe}
        onClose={() => setExiste(null)}
        title="Esta planilla ya existe"
        footer={
          <>
            <Button onClick={() => setExiste(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                setExiste(null);
                void submit(undefined, "otra");
              }}
            >
              Crear otra aparte
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setExiste(null);
                void submit(undefined, "reemplazar");
              }}
            >
              Reemplazar la anterior
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed">
          Ya hiciste la planilla de <span className="font-bold">{existe?.nombre}</span> el {draft?.fecha ? fechaLegible(draft.fecha) : "mismo día"}.
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          Si la estás corrigiendo, <span className="font-medium text-fg">reemplázala</span>: la anterior se borra con sus horas y queda solo esta, sin horas dobles en Mis horas. Crea otra aparte
          solo si de verdad fueron dos funciones distintas con el mismo nombre.
        </p>
      </Modal>

      <Modal open={firmando} onClose={() => setFirmando(false)} title="Firmar este evento">
        {firmando && (
          <FirmaEditor
            saveLabel="Usar en este evento"
            onCancel={() => setFirmando(false)}
            onSave={(png) => {
              setFirmaEvento(png);
              setFirmando(false);
            }}
          />
        )}
      </Modal>
    </form>
  );
}

const PASOS = [
  { id: "paso-archivo", label: "Archivo" },
  { id: "paso-evento", label: "Evento" },
  { id: "paso-personal", label: "Personal" },
  { id: "paso-cierre", label: "Cierre" },
] as const;

/** "2026-11-20" → "viernes 20 de noviembre". */
function fechaLegible(iso: string) {
  const [a, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" }).format(new Date(a, m - 1, d));
}

function hoyLargo() {
  const s = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Paso numerado: número en serif, título y contenido sin caja. */
function Paso({ id, n, title, description, children }: { id: string; n: number; title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className={cx("scroll-mt-32 pb-10", n > 1 && "border-t border-border pt-8")}>
      <div className="mb-5 flex gap-4">
        <span className="tabular w-6 shrink-0 pt-0.5 font-bold tracking-tight text-[22px] leading-none text-brand">{n}</span>
        <div className="min-w-0">
          <h2 className="font-bold tracking-tight text-[22px] leading-none">{title}</h2>
          {description && <p className="mt-2 max-w-prose text-[13px] text-muted">{description}</p>}
        </div>
      </div>
      <div className="sm:pl-10">{children}</div>
    </section>
  );
}

function Sub({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="py-5 first:pt-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[16px] font-bold tracking-tight text-fg sm:text-[17px]">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}
