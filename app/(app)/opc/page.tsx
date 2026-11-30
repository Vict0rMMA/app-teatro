"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSession } from "@/components/auth-provider";
import { filenameFrom, saveBlob } from "@/components/hooks";
import { IconCheck, IconDownload, IconPlus, IconTrash, IconUpload } from "@/components/icons";
import { useToast } from "@/components/toast";
import { Button, Field, Input, Notice, PageHeader, cx } from "@/components/ui";
import { borrarBorrador, guardarBorrador, leerBorrador } from "@/lib/borrador";
import { apiFetch } from "@/lib/firebase/client";
import { diffHoras, formatMiles, normalize, titleCase } from "@/lib/format";
import { horasOpc, valorOpc } from "@/lib/opc/formato";
import type { Dependencia } from "@/lib/opc/schema";
import { fromMin, toMin } from "@/lib/registro/calculo";
import { withDefaults } from "@/lib/schemas";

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

/** Lo que se guarda en el equipo (12 h) por si se recarga: nunca cédulas ni teléfonos. */
interface Borrador {
  dep: Dependencia;
  evento: string;
  fecha: string;
  horaCitacion: string;
  horaEvento: string;
  horaFin: string;
  coordinador: string;
  valorHora: string;
  personal: Array<Omit<Persona, "cedula" | "telefono">>;
  slyaCoordinador: string;
  slyaValorHora: string;
  eventos: EventoSlya[];
}

const VACIA: Dependencia = { dependencia: "", centroCostos: "", area: "", proyecto: "", cuenta: "" };
let siguiente = 1;
const nuevaPersona = (p: Partial<Persona> = {}): Persona => ({ id: siguiente++, coord: false, nombre: "", cedula: "", telefono: "", llegada: "", salida: "", horas: "", valor: "", ...p });
const nuevoEvento = (p: Partial<EventoSlya> = {}): EventoSlya => ({ id: siguiente++, evento: "", fecha: "", llegada: "", salida: "", horas: "", valor: "", ...p });

const numero = (s: string) => {
  const t = s.replace(/\./g, "").replace(",", ".").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const soloDigitos = (s: string) => s.replace(/\D/g, "");

/** Horas y valor efectivos de una fila: lo escrito o, si está vacío, lo calculado. */
function efectivos(f: { llegada: string; salida: string; horas: string; valor: string }, llegadaComun: string, salidaComun: string, valorHora: number) {
  const llegada = f.llegada || llegadaComun;
  const salida = f.salida || salidaComun;
  const horas = numero(f.horas) ?? diffHoras(llegada || null, salida || null);
  const valor = numero(f.valor) ?? (horas != null && valorHora > 0 ? Math.round(horas * valorHora) : null);
  return { llegada, salida, horas, valor };
}

export default function PlanillaOpcPage() {
  const { profile, user } = useSession();
  const toast = useToast();
  const defaults = withDefaults(profile.defaults);

  const [guardadas, setGuardadas] = useState<Dependencia[]>([]);
  const [dep, setDep] = useState<Dependencia>(VACIA);
  const [precargada, setPrecargada] = useState(false);
  const [evento, setEvento] = useState("");
  const [fecha, setFecha] = useState("");
  const [horaCitacion, setHoraCitacion] = useState("");
  const [horaEvento, setHoraEvento] = useState("");
  const [horaFin, setHoraFin] = useState("");
  const [coordinador, setCoordinador] = useState(profile.nombre ?? "");
  const [valorHora, setValorHora] = useState(formatMiles(defaults.valorHora));
  const [personal, setPersonal] = useState<Persona[]>([nuevaPersona()]);
  const [slyaCoordinador, setSlyaCoordinador] = useState(profile.nombre ?? "");
  const [cedulaCoordinador, setCedulaCoordinador] = useState("");
  // Valor por hora del coordinador: su fila en la OPC y la SLYA (en los formatos llenos: 2 h = 22.000).
  const [slyaValorHora, setSlyaValorHora] = useState("11.000");
  const [eventos, setEventos] = useState<EventoSlya[]>([nuevoEvento()]);
  const [leyendo, setLeyendo] = useState(false);
  const [registroNombre, setRegistroNombre] = useState("");
  const [generando, setGenerando] = useState<"" | "opc" | "slya" | "ambos">("");
  const [error, setError] = useState("");
  const [restaurado, setRestaurado] = useState(false);

  // Dependencias ya usadas (centro de costos, área, proyecto, cuenta).
  useEffect(() => {
    void apiFetch("/api/opc/datos")
      .then((r) => (r.ok ? r.json() : { dependencias: [] }))
      .then((d) => setGuardadas(d.dependencias ?? []))
      .catch(() => undefined);
  }, []);

  // ---- Borrador en el equipo ----
  const claveBorrador = `opc:${user.uid}`;
  useEffect(() => {
    void leerBorrador<Borrador>(claveBorrador)
      .then((b) => {
        if (!b) return;
        setDep(b.dep);
        setEvento(b.evento);
        setFecha(b.fecha);
        setHoraCitacion(b.horaCitacion);
        setHoraEvento(b.horaEvento);
        setHoraFin(b.horaFin);
        setCoordinador(b.coordinador);
        setValorHora(b.valorHora);
        if (b.personal.length) setPersonal(b.personal.map((p) => nuevaPersona({ ...p, cedula: "", telefono: "" })));
        setSlyaCoordinador(b.slyaCoordinador);
        setSlyaValorHora(b.slyaValorHora);
        if (b.eventos.length) setEventos(b.eventos.map((e) => nuevoEvento(e)));
      })
      .finally(() => setRestaurado(true));
  }, [claveBorrador]);
  useEffect(() => {
    if (!restaurado) return;
    const t = window.setTimeout(() => {
      void guardarBorrador<Borrador>(claveBorrador, {
        dep,
        evento,
        fecha,
        horaCitacion,
        horaEvento,
        horaFin,
        coordinador,
        valorHora,
        personal: personal.map(({ cedula: _c, telefono: _t, ...resto }) => resto),
        slyaCoordinador,
        slyaValorHora,
        eventos,
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [restaurado, claveBorrador, dep, evento, fecha, horaCitacion, horaEvento, horaFin, coordinador, valorHora, personal, slyaCoordinador, slyaValorHora, eventos]);

  function empezarDeNuevo() {
    setDep(VACIA);
    setPrecargada(false);
    setEvento("");
    setFecha("");
    setHoraCitacion("");
    setHoraEvento("");
    setHoraFin("");
    setPersonal([nuevaPersona()]);
    setEventos([nuevoEvento()]);
    setRegistroNombre("");
    setError("");
    void borrarBorrador(claveBorrador);
  }

  /** Al escribir una dependencia conocida se precargan sus datos (a la vista y editables). */
  function cambiarDependencia(nombre: string) {
    const conocida = guardadas.find((g) => normalize(g.dependencia) === normalize(nombre));
    if (conocida) {
      setDep({ ...conocida, dependencia: nombre });
      setPrecargada(true);
    } else {
      setDep((d) => ({ ...d, dependencia: nombre }));
      setPrecargada(false);
    }
  }

  async function subirRegistro(f: File | null | undefined) {
    if (!f) return;
    setError("");
    if (!/\.(docx|pdf)$/i.test(f.name)) return setError("El registro debe ser Word (.docx) o PDF.");
    if (f.size > 10 * 1024 * 1024) return setError("El archivo supera 10 MB.");
    setLeyendo(true);
    try {
      const body = new FormData();
      body.append("file", f);
      const res = await apiFetch("/api/opc/leer", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "No se pudo leer el registro.");
      if (data.evento) setEvento(titleCase(String(data.evento)));
      if (data.fecha) setFecha(String(data.fecha));
      if (data.horaCitacion) setHoraCitacion(String(data.horaCitacion));
      if (data.horaEvento) setHoraEvento(String(data.horaEvento));
      if (data.salida) setHoraFin(String(data.salida));
      const filas = (data.personal as Array<{ nombre: string; cedula: string; telefono: string; cargo: string; llegada: string | null; salida: string | null; horas: number | null }>)
        .filter((p) => p.nombre?.trim())
        .map((p) => {
          // Quien trae horas distintas: su llegada sale de su salida menos sus horas.
          const salida = p.salida ?? "";
          const fin = salida || data.salida || "";
          const llegada = p.llegada ?? (p.horas && fin ? fromMin(toMin(fin) - p.horas * 60) : "");
          return nuevaPersona({
            coord: p.cargo === "C",
            nombre: titleCase(p.nombre),
            cedula: soloDigitos(p.cedula ?? ""),
            telefono: soloDigitos(p.telefono ?? ""),
            llegada: llegada === data.horaCitacion ? "" : llegada,
            salida: salida === data.salida ? "" : salida,
          });
        });
      if (!filas.length) throw new Error("El registro no trae personal.");
      // El coordinador va primero, como en los formatos llenos.
      setPersonal([...filas.filter((x) => x.coord), ...filas.filter((x) => !x.coord)]);
      setRegistroNombre(`${f.name} · ${filas.length} personas`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLeyendo(false);
    }
  }

  const vh = Number(soloDigitos(valorHora)) || 0;
  const vhSlya = Number(soloDigitos(slyaValorHora)) || 0;
  const calcPersonal = personal.map((p) => efectivos(p, horaCitacion, horaFin, p.coord ? vhSlya : vh));
  const hayCoordinador = personal.some((p) => p.coord);
  const calcEventos = eventos.map((e) => efectivos(e, "", "", vhSlya));
  const totalOpc = calcPersonal.reduce((a, f) => a + (f.valor ?? 0), 0);
  const totalSlya = calcEventos.reduce((a, f) => a + (f.valor ?? 0), 0);

  const faltaDep = !dep.dependencia.trim() ? "Escribe la dependencia encargada." : !dep.centroCostos.trim() ? "Falta el centro de costos (cada dependencia tiene uno distinto)." : "";
  const personasValidas = personal.filter((p) => p.nombre.trim());
  const eventosValidos = eventos.filter((e) => e.evento.trim());
  const faltaOpc = faltaDep || (!evento.trim() ? "Escribe el nombre del evento." : !personasValidas.length ? "Agrega al menos una persona." : "");
  const faltaSlya = faltaDep || (!slyaCoordinador.trim() ? "Escribe el nombre del coordinador." : !eventosValidos.length ? "Agrega al menos un evento a la SLYA." : "");

  const sugerencias = useMemo(() => guardadas.map((g) => g.dependencia), [guardadas]);

  async function descargar(documento: "opc" | "slya" | "ambos") {
    const falta = documento === "opc" ? faltaOpc : documento === "slya" ? faltaSlya : faltaOpc || faltaSlya;
    if (falta) return toast.error("Falta un dato", falta);
    setGenerando(documento);
    try {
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
          personal: personal
            .map((p, i) => ({ p, c: calcPersonal[i] }))
            .filter(({ p }) => p.nombre.trim())
            .map(({ p, c }) => ({ nombre: p.nombre, cedula: p.cedula, telefono: p.telefono, llegada: c.llegada, salida: c.salida, horas: c.horas, valor: c.valor })),
        },
        slya: {
          coordinador: slyaCoordinador,
          cedulaCoordinador,
          eventos: eventos
            .map((e, i) => ({ e, c: calcEventos[i] }))
            .filter(({ e }) => e.evento.trim())
            .map(({ e, c }) => ({ evento: e.evento, fecha: e.fecha, llegada: c.llegada, salida: c.salida, horas: c.horas, valor: c.valor })),
        },
      };
      const res = await apiFetch("/api/opc/generar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "No se pudo generar la planilla.");
      }
      const blob = await res.blob();
      saveBlob(blob, filenameFrom(res, documento === "ambos" ? "Planillas OPC.zip" : `${documento.toUpperCase()}.pdf`));
      toast.success("Descargada", documento === "ambos" ? "Van la OPC y la SLYA en un .zip." : undefined);
      // La dependencia quedó guardada: se suma a las sugerencias.
      setGuardadas((g) => [dep, ...g.filter((x) => normalize(x.dependencia) !== normalize(dep.dependencia))]);
    } catch (e) {
      toast.error("No se pudo generar", (e as Error).message);
    } finally {
      setGenerando("");
    }
  }

  const cambiarP = (id: number, patch: Partial<Persona>) => setPersonal((l) => l.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const cambiarE = (id: number, patch: Partial<EventoSlya>) => setEventos((l) => l.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  return (
    <>
      <PageHeader
        eyebrow="Planilla OPC"
        title="Operación de evento"
        description="Llena a mano, sobre los formatos oficiales, la planilla OPC del personal logístico y la SLYA del coordinador. Las cédulas y teléfonos no se guardan; lo demás queda en este equipo por 12 horas por si se recarga la página."
      />

      {/* 1 · Dependencia */}
      <section className="border-t border-border pb-8 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-bold">1. Dependencia</h2>
          <button type="button" onClick={empezarDeNuevo} className="text-[13px] text-muted underline-offset-2 hover:text-fg hover:underline">
            Empezar de nuevo
          </button>
        </div>
        <p className="mt-1 text-[13px] text-muted">Va en las dos planillas. Cada dependencia tiene su propio centro de costos: revísalo siempre.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Dependencia encargada" className="sm:col-span-2 lg:col-span-1">
            {(id) => (
              <>
                <Input id={id} list="opc-dependencias" value={dep.dependencia} onChange={(e) => cambiarDependencia(e.target.value)} placeholder="Escribe o elige la dependencia" autoComplete="off" />
                <datalist id="opc-dependencias">
                  {sugerencias.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field
            label="Centro de costos *"
            error={!dep.centroCostos.trim() && dep.dependencia.trim() ? "Obligatorio" : null}
            hint={precargada ? "El que usaste la última vez con esta dependencia: confírmalo." : "Obligatorio"}
          >
            {(id) => <Input id={id} inputMode="numeric" value={dep.centroCostos} onChange={(e) => setDep({ ...dep, centroCostos: e.target.value })} placeholder="Escríbelo cada vez" />}
          </Field>
          <Field label="Área">{(id) => <Input id={id} value={dep.area} onChange={(e) => setDep({ ...dep, area: e.target.value })} />}</Field>
          <Field label="Proyecto">{(id) => <Input id={id} value={dep.proyecto} onChange={(e) => setDep({ ...dep, proyecto: e.target.value })} />}</Field>
          <Field label="Cuenta" hint="Solo va en la SLYA">
            {(id) => <Input id={id} value={dep.cuenta} onChange={(e) => setDep({ ...dep, cuenta: e.target.value })} />}
          </Field>
        </div>
      </section>

      {/* 2 · Evento (OPC) */}
      <section className="border-t border-border pb-8 pt-6">
        <h2 className="text-[17px] font-bold">2. Evento · planilla OPC</h2>
        <p className="mt-1 text-[13px] text-muted">Sube el registro del evento para traer el personal, o escríbelo abajo.</p>
        <label
          className={cx(
            "mt-4 flex cursor-pointer items-center gap-3 rounded-box border border-dashed px-4 py-4 transition-colors duration-100 hover:border-fg/30",
            registroNombre ? "border-ok/50 bg-ok/5" : "border-border",
            leyendo && "pointer-events-none opacity-60",
          )}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void subirRegistro(e.dataTransfer.files?.[0]);
          }}
        >
          {registroNombre ? <IconCheck width={18} height={18} className="shrink-0 text-ok" /> : <IconUpload width={18} height={18} className="shrink-0 text-muted" />}
          <span className="min-w-0">
            <span className="block text-[14px] font-bold">{leyendo ? "Leyendo…" : registroNombre ? "Cambiar registro" : "Subir registro (.docx o .pdf)"}</span>
            <span className="block truncate text-[12px] text-muted">{registroNombre || "Opcional · hasta 10 MB · no se guarda"}</span>
          </span>
          <input
            type="file"
            accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="sr-only"
            onChange={(e) => void subirRegistro(e.target.files?.[0]).finally(() => (e.target.value = ""))}
          />
        </label>
        {error && (
          <Notice tone="danger" className="mt-3">
            {error}
          </Notice>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Nombre del evento" className="sm:col-span-2">
            {(id) => <Input id={id} value={evento} onChange={(e) => setEvento(e.target.value)} placeholder="Como aparece en el registro" />}
          </Field>
          <Field label="Fecha">{(id) => <Input id={id} type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />}</Field>
          <Field label="Coordinador del evento" hint="Se escribe en la firma">
            {(id) => <Input id={id} value={coordinador} onChange={(e) => setCoordinador(e.target.value)} />}
          </Field>
          <Field label="Hora de citación" hint="Llegada de todos">
            {(id) => <Input id={id} type="time" value={horaCitacion} onChange={(e) => setHoraCitacion(e.target.value)} />}
          </Field>
          <Field label="Hora del evento">{(id) => <Input id={id} type="time" value={horaEvento} onChange={(e) => setHoraEvento(e.target.value)} />}</Field>
          <Field label="Hora de finalización" hint="Salida de todos">
            {(id) => <Input id={id} type="time" value={horaFin} onChange={(e) => setHoraFin(e.target.value)} />}
          </Field>
          <Field label="Valor por hora">
            {(id) => <Input id={id} inputMode="numeric" value={valorHora} onChange={(e) => setValorHora(formatMiles(e.target.value))} />}
          </Field>
          <Field label="Valor hora coordinador" hint="Tu fila en la OPC y la SLYA">
            {(id) => <Input id={id} inputMode="numeric" value={slyaValorHora} onChange={(e) => setSlyaValorHora(formatMiles(e.target.value))} />}
          </Field>
        </div>
      </section>

      {/* 3 · Personal */}
      <section className="border-t border-border pb-8 pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-bold">3. Personal</h2>
          <p className="text-[13px] text-muted">
            {personasValidas.length} {personasValidas.length === 1 ? "persona" : "personas"} · Total <span className="font-bold text-fg">${valorOpc(totalOpc) || "0"}</span>
            {personasValidas.length > 10 && ` · ${Math.ceil(personasValidas.length / 10)} hojas`}
          </p>
        </div>
        <p className="mt-1 text-[13px] text-muted">Llegada y salida salen del evento; horas y valor se calculan solos. Cambia cualquiera si alguien tuvo otro horario. Marca «Coord.» en tu fila para pagarla con el valor hora coordinador. Hasta 10 personas por hoja; la firma queda en blanco.</p>
        <div className="mt-4 hidden grid-cols-[1.7fr_1.1fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px] gap-2 px-0.5 text-[11px] font-bold uppercase tracking-[0.05em] text-muted lg:grid">
          <span>Nombre</span>
          <span>Cédula</span>
          <span>Teléfono</span>
          <span>Llegada</span>
          <span>Salida</span>
          <span>Horas</span>
          <span>Valor</span>
          <span />
        </div>
        <ul className="mt-2 divide-y divide-border lg:divide-y-0">
          {personal.map((p, i) => {
            const c = calcPersonal[i];
            return (
              <li key={p.id} className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-4 lg:grid-cols-[1.7fr_1.1fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px] lg:py-1">
                <Celda etiqueta="Nombre" className="col-span-2 sm:col-span-4 lg:col-span-1">
                  <div className="flex items-center gap-2">
                    <Input aria-label="Nombre" value={p.nombre} onChange={(e) => cambiarP(p.id, { nombre: e.target.value })} placeholder={`Persona ${i + 1}`} />
                    <label className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold text-muted" title="Coordinador: se paga con el valor hora coordinador">
                      <input type="checkbox" checked={p.coord} onChange={(e) => cambiarP(p.id, { coord: e.target.checked })} className="h-4 w-4 accent-[rgb(var(--brand))]" />
                      Coord.
                    </label>
                  </div>
                </Celda>
                <Celda etiqueta="Cédula">
                  <Input aria-label="Cédula" inputMode="numeric" value={p.cedula} onChange={(e) => cambiarP(p.id, { cedula: soloDigitos(e.target.value).slice(0, 12) })} />
                </Celda>
                <Celda etiqueta="Teléfono">
                  <Input aria-label="Teléfono" inputMode="tel" value={p.telefono} onChange={(e) => cambiarP(p.id, { telefono: soloDigitos(e.target.value).slice(0, 12) })} />
                </Celda>
                <Celda etiqueta="Llegada">
                  <Input aria-label="Llegada" type="time" value={p.llegada || horaCitacion} onChange={(e) => cambiarP(p.id, { llegada: e.target.value === horaCitacion ? "" : e.target.value })} />
                </Celda>
                <Celda etiqueta="Salida">
                  <Input aria-label="Salida" type="time" value={p.salida || horaFin} onChange={(e) => cambiarP(p.id, { salida: e.target.value === horaFin ? "" : e.target.value })} />
                </Celda>
                <Celda etiqueta="Horas">
                  <Input aria-label="Horas" inputMode="decimal" value={p.horas} placeholder={horasOpc(c.horas) || "—"} onChange={(e) => cambiarP(p.id, { horas: e.target.value.replace(/[^\d,.]/g, "") })} />
                </Celda>
                <Celda etiqueta="Valor">
                  <Input aria-label="Valor" inputMode="numeric" value={p.valor} placeholder={valorOpc(c.valor) || "—"} onChange={(e) => cambiarP(p.id, { valor: formatMiles(e.target.value) })} />
                </Celda>
                <div className="col-span-2 flex items-end justify-end lg:col-span-1 lg:items-center">
                  <button
                    type="button"
                    aria-label={`Quitar a ${p.nombre || `la persona ${i + 1}`}`}
                    onClick={() => setPersonal((l) => (l.length > 1 ? l.filter((x) => x.id !== p.id) : [nuevaPersona()]))}
                    className="grid h-10 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger"
                  >
                    <IconTrash width={16} height={16} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button icon={<IconPlus width={16} height={16} />} onClick={() => setPersonal((l) => [...l, nuevaPersona()])}>
            Agregar persona
          </Button>
          {!hayCoordinador && (
            <Button
              variant="ghost"
              icon={<IconPlus width={16} height={16} />}
              onClick={() => setPersonal((l) => [nuevaPersona({ coord: true, nombre: coordinador || slyaCoordinador }), ...l.filter((x) => x.nombre.trim())])}
            >
              Agregarme como coordinador
            </Button>
          )}
        </div>
      </section>

      {/* 4 · SLYA */}
      <section className="border-t border-border pb-8 pt-6">
        <h2 className="text-[17px] font-bold">4. Coordinador · planilla SLYA</h2>
        <p className="mt-1 text-[13px] text-muted">Una fila por evento que hiciste en esta dependencia (hasta 12 por hoja). Usa la dependencia, el centro de costos y la cuenta del paso 1, y el valor hora coordinador del paso 2.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Nombre del coordinador">{(id) => <Input id={id} value={slyaCoordinador} onChange={(e) => setSlyaCoordinador(e.target.value)} />}</Field>
          <Field label="Cédula del coordinador" hint="No se guarda">
            {(id) => <Input id={id} inputMode="numeric" value={cedulaCoordinador} onChange={(e) => setCedulaCoordinador(soloDigitos(e.target.value).slice(0, 12))} />}
          </Field>
        </div>
        <div className="mt-5 hidden grid-cols-[2.2fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px] gap-2 px-0.5 text-[11px] font-bold uppercase tracking-[0.05em] text-muted lg:grid">
          <span>Nombre del evento</span>
          <span>Fecha</span>
          <span>Llegada</span>
          <span>Salida</span>
          <span>Horas</span>
          <span>Valor</span>
          <span />
        </div>
        <ul className="mt-2 divide-y divide-border lg:divide-y-0">
          {eventos.map((e, i) => {
            const c = calcEventos[i];
            return (
              <li key={e.id} className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-4 lg:grid-cols-[2.2fr_1.1fr_0.95fr_0.95fr_0.6fr_0.9fr_36px] lg:py-1">
                <Celda etiqueta="Nombre del evento" className="col-span-2 sm:col-span-4 lg:col-span-1">
                  <Input aria-label="Nombre del evento" value={e.evento} onChange={(x) => cambiarE(e.id, { evento: x.target.value })} placeholder={`Evento ${i + 1}`} />
                </Celda>
                <Celda etiqueta="Fecha" className="col-span-2 sm:col-span-1">
                  <Input aria-label="Fecha" type="date" value={e.fecha} onChange={(x) => cambiarE(e.id, { fecha: x.target.value })} />
                </Celda>
                <Celda etiqueta="Llegada">
                  <Input aria-label="Llegada" type="time" value={e.llegada} onChange={(x) => cambiarE(e.id, { llegada: x.target.value })} />
                </Celda>
                <Celda etiqueta="Salida">
                  <Input aria-label="Salida" type="time" value={e.salida} onChange={(x) => cambiarE(e.id, { salida: x.target.value })} />
                </Celda>
                <Celda etiqueta="Horas">
                  <Input aria-label="Horas" inputMode="decimal" value={e.horas} placeholder={horasOpc(c.horas) || "—"} onChange={(x) => cambiarE(e.id, { horas: x.target.value.replace(/[^\d,.]/g, "") })} />
                </Celda>
                <Celda etiqueta="Valor">
                  <Input aria-label="Valor" inputMode="numeric" value={e.valor} placeholder={valorOpc(c.valor) || "—"} onChange={(x) => cambiarE(e.id, { valor: formatMiles(x.target.value) })} />
                </Celda>
                <div className="col-span-2 flex items-end justify-end sm:col-span-3 lg:col-span-1 lg:items-center">
                  <button
                    type="button"
                    aria-label={`Quitar el evento ${i + 1}`}
                    onClick={() => setEventos((l) => (l.length > 1 ? l.filter((x) => x.id !== e.id) : [nuevoEvento()]))}
                    className="grid h-10 w-9 place-items-center rounded-ctl text-muted hover:bg-subtle hover:text-danger"
                  >
                    <IconTrash width={16} height={16} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button icon={<IconPlus width={16} height={16} />} onClick={() => setEventos((l) => [...l, nuevoEvento({ fecha })])}>
            Agregar evento
          </Button>
          <span className="text-[13px] text-muted">
            Total SLYA <span className="font-bold text-fg">${valorOpc(totalSlya) || "0"}</span>
          </span>
        </div>
      </section>

      {/* 5 · Descargar */}
      <section className="border-t border-border pb-10 pt-6">
        <h2 className="text-[17px] font-bold">5. Descargar</h2>
        <p className="mt-1 text-[13px] text-muted">Cada descarga sale con una letra un poco distinta, como escrita a mano. La dependencia y su centro de costos quedan recordados para la próxima.</p>
        {(faltaOpc || faltaSlya) && (
          <ul className="mt-3 space-y-1 text-[13px]">
            {faltaOpc && (
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-warn" /> OPC: {faltaOpc}
              </li>
            )}
            {faltaSlya && faltaSlya !== faltaOpc && (
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-warn" /> SLYA: {faltaSlya}
              </li>
            )}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" size="lg" icon={<IconDownload width={16} height={16} />} loading={generando === "opc"} disabled={!!generando || !!faltaOpc} onClick={() => descargar("opc")}>
            Planilla OPC
          </Button>
          <Button size="lg" icon={<IconDownload width={16} height={16} />} loading={generando === "slya"} disabled={!!generando || !!faltaSlya} onClick={() => descargar("slya")}>
            Planilla SLYA
          </Button>
          <Button size="lg" loading={generando === "ambos"} disabled={!!generando || !!faltaOpc || !!faltaSlya} onClick={() => descargar("ambos")}>
            Las dos (.zip)
          </Button>
        </div>
      </section>
    </>
  );
}

/** Celda de la tabla: en celular y tableta lleva su etiqueta encima; en escritorio la da el encabezado. */
function Celda({ etiqueta, className, children }: { etiqueta: string; className?: string; children: ReactNode }) {
  return (
    <div className={cx("min-w-0", className)}>
      <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.05em] text-muted lg:hidden">{etiqueta}</span>
      {children}
    </div>
  );
}
