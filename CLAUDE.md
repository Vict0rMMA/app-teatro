# Planillas Teatro — contexto para Claude

App para coordinadores del Teatro Universidad de Medellín: sube el registro de personal (.docx/.pdf) y genera REGISTRO, LLAVES, COLILLAS y EVALUACIÓN (.docx), más el control de horas.

- Producción: https://app-teatro-zeta.vercel.app (Vercel, proyecto `app-teatro`, conectado a GitHub: push a `main` = deploy; el build corre `npm test` antes).
- Repo: https://github.com/Vict0rMMA/app-teatro. `gh` no tiene sesión; el push se hace con `git push`.
- Firebase: proyecto `forma-ai-victor` (nombre visible "Planillas Teatro"; se reutilizó el de FORMA AI). Plan **Spark**: sin Storage.
- Usuario: Víctor, coordinador (cargo C). Habla en español. Diseño: el original mejorado, nada que parezca hecho con IA. **Solo Arial** (títulos en negrita, sin serif), rojo UdeM #C8201A plano y grises neutros, sin brillos ni degradados ni tonos crema. Pocas cajas (secciones con filetes), estados como texto + punto. El login es un escenario: el telón se desliza a los lados en un solo movimiento suave y queda quieto, el foco se enciende con un fundido y solo flota polvo en el haz. Nada de inclinarse, encogerse, mecerse ni parpadear: le pareció "movimiento raro". Tokens en `app/globals.css`, piezas en `components/ui.tsx`.

## Cuenta de cobro

- `/cuenta-cobro` (`components/CuentaCobro.tsx`). Gemini (`@google/genai`; `GEMINI_API_KEY`, `GEMINI_MODEL`, por defecto `gemini-3.5-flash-lite` con respaldo a 3.1-flash-lite y 3.5-flash si hay 503/429/demora; el 3.8-flash pasaba saturado y tardaba minutos; lo pidió con Gemini, no con Claude) solo EXTRAE las filas del consolidado (foto, captura o texto) con el prompt de `lib/prompt.ts`. Todas las validaciones las hace el código en `lib/cuenta-cobro.ts`; el Word se llena sobre `plantilla/cuenta_cobro_base.docx`.
- Mis horas (`workLogs`) solo se COMPARA con el consolidado (`lib/registros.ts`, `comparar()`); nunca va a la IA ni cambia filas, horas, valores ni códigos. En Mis horas se pueden guardar más de 8 h por día: se avisa con `mensajeDia()` y el calendario lo pinta con `estadoDia()`/`COLOR_DIA`.
- Celdas pegadas de Excel se leen SIN IA en `lib/consolidado-texto.ts` (instantáneo; Gemini solo para fotos/capturas, con presupuesto de 52 s compartido entre modelos). Si se pega la fila de TOTAL del Excel, `validar()` cruza la suma.
- Fecha, consecutivo y período vienen del FORMATO del mes (se puede subir el DOCX; si no, `plantilla/` = octubre 2026) y no se cambian: `leerFormato()`/`revisarFormato()` bloquean usar un formato de otro mes. En reenvío el consecutivo lo arma el servidor (formato + "A").
- PDF: `lib/gotenberg.ts` (LibreOffice). Apagado hasta configurar `GOTENBERG_URL`, usuario/clave y `NEXT_PUBLIC_PDF_CONVERTER_ENABLED=true` (ver `docs/cuenta-cobro/convertidor-pdf.md`); sin eso, Word → Guardar como PDF.
- La pantalla guarda borrador en el equipo (IndexedDB, 12 h, sin el celular) y recuerda dirección y ciudad.
- No se guardan cédula, celular ni dirección de la cuenta. El consolidado real de prueba va en `samples/real/` (gitignored); `tests/cuenta-cobro.test.ts` lo usa si existe.

## Comandos

```bash
npm run dev        # local (usa .env.local, ya configurado)
npm test           # vitest: parsers, cálculo, plantillas
npm run typecheck && npm run lint
firebase deploy --only firestore:rules,firestore:indexes --project forma-ai-victor
node scripts/build-templates.mjs   # regenera templates/ desde samples/real/plantillas-originales (gitignored)
```

Si cambias campos que el cliente escribe en Firestore (p. ej. `workLogs`), **actualiza `firestore.rules` y despliégalas antes** del código; si no, la escritura falla.

## Reglas del negocio

- Cargos: A = acomodador, AC = apoyo, C = coordinador.
- Horas base = horas de los A (moda en el archivo; si no hay, 4). AC = base + extraAC (1), C = base + extraC (2), configurables en Ajustes.
- Solo se aplica la regla a quien no trae horas; las horas escritas en el archivo o a mano se respetan.
- SALIDA común = la del registro o citación + base. LLEGADA = SALIDA − horas. En la tabla se puede escribir la llegada y las horas salen solas (1:30 a 5:30 = 4 h).
- VALOR = horas × valor por hora (Ajustes, $10.000). P.P y DESEMP = 5 por defecto.
- UBI: letra → ubicación en Ajustes (S = Seguidores); solo informa.
- Nunca se guardan cédulas ni teléfonos. El REGISTRO completo se entrega una sola vez al generar; en el historial se regenera sin esos datos.
- Los .docx no se guardan: se regeneran al descargar desde los datos del evento (`lib/planillas-evento.ts`).
- Borrar una planilla borra su personal y sus horas en Mis horas.
- Firma: PNG base64 en `users/{uid}.firma` (≤150 KB), dibujada (signature_pad) o subida; "Firmar este evento" la guarda solo en el evento.
- Login: Google y correo/contraseña (Microsoft se descartó: la universidad no deja registrar apps en Azure).

## Archivos clave

- `lib/registro/` — lectura docx/pdf (`docx.ts`, `pdf.ts`, `build.ts`), reglas de horas (`calculo.ts`), llenado del registro original (`fillRegistroDocx`).
- `lib/docx/planillas.ts` — docxtemplater + firma (`docxtemplater-image-module-free`).
- `app/api/` — `parse`, `generate`, `planillas/[eventId]/[file]`, `account` (todas verifican el ID token).
- `app/(app)/page.tsx` — flujo "Nueva planilla" (pasos 1–5).
- `samples/` solo datos ficticios; `samples/real/` está en `.gitignore`.

## Cuidado

- `firebase-admin` debe quedarse en **v13**: la v14 usa `jose` ESM y las funciones de Vercel fallan con ERR_REQUIRE_ESM.
- Node 22 en Vercel (`engines`).
- En Windows, los heredocs de bash con comillas mezcladas fallan: escribe scripts a archivo y ejecútalos.
