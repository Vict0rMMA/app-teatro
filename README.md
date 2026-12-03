# Planillas Teatro

Genera el **REGISTRO** completado y las planillas **LLAVES**, **COLILLAS** y **EVALUACIÓN** a partir del registro de personal (.docx o .pdf), y lleva el control de horas de cada coordinador del Teatro Universidad de Medellín.

Next.js 14 (App Router) · TypeScript · Tailwind · Firebase Auth + Firestore (plan **Spark**, costo cero) · docxtemplater · Vercel.

- Producción: https://app-teatro-zeta.vercel.app
- Firebase: proyecto `forma-ai-victor` (nombre visible "Planillas Teatro")

## Desarrollo

```bash
npm install
cp .env.example .env.local   # completar variables
npm run dev                  # http://localhost:3000
npm test                     # parsers, cálculo y generación de planillas
```

## Costo cero (Spark)

- No se usa Firebase Storage. La firma se guarda como PNG en base64 en `users/{uid}.firma` (máx. 150 KB, recortada y comprimida en el navegador).
- El perfil puede guardar opcionalmente la cédula del coordinador en `users/{uid}.cedula`; solo el titular puede leerla y no se incluye en las planillas.
- Los .docx no se guardan: el evento guarda sus datos (aforo, horas, notas, evaluación y personal, incluidas cédula y teléfono) y los archivos se regeneran al descargar.
- El archivo original del REGISTRO no se conserva. Cédulas y teléfonos se guardan en el personal de cada evento para poder editarlo y regenerar el REGISTRO desde el historial; solo el titular de la cuenta puede leerlos.
- Login: Google y correo/contraseña. Sin SMS.

## Firebase

1. **Authentication → Método de acceso**: Correo/contraseña y Google (ambos activos).
2. **Authentication → Configuración → Dominios autorizados**: `app-teatro-zeta.vercel.app` y `localhost` (ya agregados).
3. Reglas e índices:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes --project forma-ai-victor
   ```
4. (Opcional) **App Check** con reCAPTCHA v3: poner la clave en `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` y, cuando funcione, `APP_CHECK_ENFORCE=true`.

## Variables de entorno (Vercel → Settings → Environment Variables)

| Variable | Dónde se obtiene |
| --- | --- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` `…_AUTH_DOMAIN` `…_PROJECT_ID` `…_MESSAGING_SENDER_ID` `…_APP_ID` | App web de Firebase |
| `FIREBASE_PROJECT_ID` `FIREBASE_CLIENT_EMAIL` `FIREBASE_PRIVATE_KEY` | Clave de la cuenta de servicio (`FIREBASE_PRIVATE_KEY` completa, con los `\n`) |
| `ADMIN_EMAIL` `NEXT_PUBLIC_ADMIN_EMAIL` | Correo verificado de Victor. El primero protege el endpoint en el servidor; el segundo solo muestra el enlace de administración en la interfaz. |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` `APP_CHECK_ENFORCE` | App Check (opcional) |
| `NEXT_PUBLIC_CONTACT_EMAIL` | Contacto del aviso de privacidad |

## Deploy

Vercel está conectado al repo: cada push a `main` despliega. El build corre `npm test && npm run build` (`vercel.json`), así que **si una prueba falla no se publica**. GitHub Actions corre lint, tipos y pruebas en cada push.

Manual: `vercel --prod`.

## Plantillas

`templates/*.docx` son las plantillas del Teatro con marcadores de docxtemplater (`{{evento}}`, `{{fecha}}`, `{{horaEvento}}`, `{{horaCitacion}}`, `{{coordinador}}`, `{{nota}}`, `{{aforo}}`, `{{%firma}}`, `{{#notas}}`, `{{#personal}}`…). Para regenerarlas desde los originales:

```bash
node scripts/build-templates.mjs ruta/a/originales   # LLAVES, COLILLAS, EVALUACION y REGISTRO .docx
```

`samples/` contiene solo datos ficticios. `samples/real/` está en `.gitignore`.

## Reglas del registro

- Cargos: **A** = acomodador, **AC** = apoyo, **S** = seguidor, **C** = coordinador.
- **Horas base** = horas de los acomodadores (las más repetidas en el archivo; si no hay, 4). Editable arriba de la tabla.
- AC = base + 1 y C = base + 2 (configurables en Ajustes); S (seguidor) = base + 1. Ej.: base 4 → 4 / 5 / 5 / 6; base 6 → 6 / 7 / 7 / 8.
- La regla solo aplica a quien no trae horas en el archivo. Si se escriben horas a mano en una fila, se respetan.
- SALIDA igual para todos = la escrita en el registro o citación + horas base (editable). LLEGADA = SALIDA − horas.
- VALOR = horas × valor por hora (Ajustes, por defecto $10.000). P.P y DESEMP = 5 por defecto.
- UBI: letra → ubicación en Ajustes (por ejemplo, UBI S = Seguidores). Solo informa; no cambia horas ni pagos. No confundir la UBI S con el cargo S de seguidor, que suma una hora.
- Nombre, UBI y cargo del archivo no se modifican. Puedes completar la cédula y el teléfono para el REGISTRO descargado; esos datos no se guardan en la app.

## Pruebas manuales del lienzo de firma

Marcar cada combinación antes de publicar cambios en `components/firma/`:

| Dispositivo | Navegador | Entrada | Verificar |
| --- | --- | --- | --- |
| iPad | Safari, Chrome | dedo, Apple Pencil | no hace scroll al firmar; la palma no pinta con el lápiz; grosor varía con la presión |
| iPhone | Safari, Chrome | dedo | sin zoom por doble toque; sin menú al mantener pulsado |
| Mac | Safari, Chrome, Firefox | mouse, trackpad | trazo suave; deshacer y borrar |
| Tablet Android (Samsung, Xiaomi, Lenovo, Huawei) | Chrome, Samsung Internet, Firefox | dedo, S Pen | palma ignorada con S Pen; presión del S Pen |
| Celular Android | Chrome, Samsung Internet | dedo | girar la pantalla no borra el trazo |
| Tablet Windows / Chromebook | Chrome, Edge | lápiz, táctil, mouse | presión con lápiz; redimensionar ventana conserva el trazo |

En todos: la vista previa sale con fondo transparente y recortada; "Subir imagen" quita el fondo con el control deslizante; "Tomar foto" abre la cámara en el celular; el PNG guardado pesa menos de 150 KB.

## Privacidad

El archivo subido se procesa en memoria y no se guarda. Al generar una planilla, las cédulas y teléfonos del personal se almacenan en los documentos de personal de ese evento en Firestore, para regenerar el REGISTRO y permitir editar desde el historial sin volver a subir el archivo. Solo el titular puede leerlos; al eliminar el evento o la cuenta se eliminan con el resto de sus datos. Los borradores locales no guardan cédulas ni teléfonos.
En **Consolidado** (`/consolidado`, permiso explícito) los Excel y CSV se leen en el navegador y los REGISTRO en memoria del servidor
(`/api/consolidado/importar`); las cédulas solo viven en la pantalla y en los archivos descargados. En Firestore solo queda
`consolidado/{uid}` (tarifas, evento → dependencia y formato de copia) y `consolidadoCompartido/dependencias`
(catálogo común), que solo lee y escribe el servidor. Con el directorio activado (consentimiento en la pestaña Personas) se
guardan nombre, cédula y, si se escribe, celular en `consolidadoCompartido/personas/lista`, común a las cuentas con
Consolidado (solo servidor; nunca firmas; la administradora puede borrarlo todo). Cada usuario puede exportar todos sus datos (JSON) o eliminar su cuenta desde Ajustes (Ley 1581 de 2012).
