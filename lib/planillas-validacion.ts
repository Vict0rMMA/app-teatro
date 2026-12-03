import { isIsoDate } from "./format";

export interface ValidacionPlanillaInput {
  evento: string;
  fecha: string;
  horaCitacion: string;
  horaEvento: string;
  salida: string;
  baseValida: boolean;
  aforo: string;
  nombres: string[];
  guardarHoras: boolean;
  lugarId: string;
}

export function validarCamposPlanilla(input: ValidacionPlanillaInput): Record<string, string> {
  const errores: Record<string, string> = {};
  if (!input.evento.trim()) errores.evento = "Escribe el nombre del evento.";
  if (!isIsoDate(input.fecha)) errores.fecha = "Elige la fecha.";
  if (!/^\d{2}:\d{2}$/.test(input.horaCitacion)) errores.horaCitacion = "Falta la hora de citación.";
  if (!/^\d{2}:\d{2}$/.test(input.horaEvento)) errores.horaEvento = "Falta la hora del evento.";
  if (!/^\d{2}:\d{2}$/.test(input.salida)) errores.salida = "Falta la hora de salida.";
  if (!input.baseValida) errores.base = "Las horas base deben estar entre 1 y 16.";
  if (!input.aforo.trim()) errores.aforo = "Escribe el aforo.";
  else if (!/^\d+$/.test(input.aforo)) errores.aforo = "El aforo debe ser un número.";
  if (input.nombres.some((nombre) => !nombre.trim())) errores.personas = "Hay filas sin nombre: complétalas o quítalas.";
  if (input.guardarHoras && !input.lugarId) errores.mine = "Elige el lugar de trabajo.";
  return errores;
}
