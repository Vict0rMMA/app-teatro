# Revisión cruzada: rama `claude/optimizacion`

Rama creada desde `main` (28a5830). Sin PR todavía. Cada commit es un tema y se puede revisar por separado.

## Commits y archivos

| Commit | Archivos | Qué cambió y por qué | Riesgo |
|---|---|---|---|
| Pruebas de caracterización | `tests/caracterizacion.test.ts`, `tests/__snapshots__/caracterizacion.test.ts.snap` | Fija la salida de LLAVES, COLILLAS, EVALUACIÓN, REGISTRO (samples), OPC/SLYA en blanco, OPC sobre la hoja firmada y exportaciones del consolidado. Solo guarda sha256, nunca el contenido. | Bajo |
| API: encabezado privado | `lib/api.ts`, `app/api/{parse,generate,cuenta-cobro}/route.ts`, `app/api/consolidado/{config,personas}/route.ts` | `PRIVADO` (`private, no-store`) en un solo lugar. `parse`, `generate` y `cuenta-cobro` devolvían cédulas/teléfonos sin `no-store`. | Bajo |
| Cuenta de cobro: borrador sin cédula; jszip bajo demanda | `lib/cuenta-cobro.ts`, `components/CuentaCobro.tsx`, `tests/cuenta-cobro.test.ts` | El borrador en IndexedDB guardaba la cédula (texto pegado y lectura). `sinCedulaParaBorrador` la quita al guardar; al volver se toma la del perfil y se revalida. `jszip` pasa a `import()` dinámico: /cuenta-cobro baja de 43,3 kB a 15,6 kB. | Medio |
| Un solo formateador de pesos | `components/consolidado/armar.tsx`, `lib/consolidado/{opc-hoja,validar}.ts` | Tres copias de `"$" + Math.round(n).toLocaleString("es-CO")` usan `formatCOP`. | Bajo |
| OPC: vista previa grande | `components/visor-planilla.tsx` (nuevo), `lib/general/navegador.ts` (`paginaEnAlta`), `app/(app)/opc/page.tsx` | Visor con zoom, Ajustar, 100 %, pantalla completa, páginas, pellizcar y alta resolución bajo demanda. Conteos del paso Personal sin contradicciones; miniatura fija en el panel; "Corregir" lleva a la sección pendiente. | Medio |

## Debe quedar idéntico

- La salida de todos los generadores: lo verifica `npx vitest run tests/caracterizacion.test.ts` (12 huellas).
- El PDF que se descarga en OPC (el visor solo muestra; no cambia `armarHoja` ni `trazosHoja`).
- La lectura de cuentas de cobro y la validación (`validar`) para los mismos datos.
- Permisos: ninguna ruta cambió su `requireUser` / `requireSeccion`.

## Cómo probar

1. `npm run typecheck && npm run lint && npm test && npm run build`.
2. OPC: subir una hoja ya llena. Debe decir "N personas leídas de la hoja · Total $X" y "0 filas nuevas por llenar". Luego "Corregir filas", cambiar una salida y ver que la vista previa la tapa y la reescribe. Probar zoom, pantalla completa (Esc cierra) y pellizcar en celular.
3. Cuenta de cobro: pegar un consolidado y recargar la página. Se recupera el avance; la cédula sale del perfil (o se pide). En DevTools → Application → IndexedDB no debe aparecer la cédula.

## Prompt sugerido (Copilot en el PR o Codex en la terminal)

> Revisa el diff de `claude/optimizacion` contra `main` buscando solo: (1) seguridad y privacidad: cédulas o teléfonos en logs, cachés, IndexedDB/localStorage o respuestas sin `no-store`; rutas sin `requireUser`/`requireSeccion`; (2) concurrencia: efectos sin limpieza, promesas que escriben estado después de desmontar, carreras en `paginaAlta` / la vista previa; (3) regresiones: cualquier cambio en lo que generan los PDF, Word o Excel (las huellas de `tests/caracterizacion.test.ts` no deben cambiar). Cita archivo:línea y propone la corrección mínima.
