import { GoogleGenAI, type Part } from "@google/genai";
import { NextResponse } from "next/server";
import { handleError, HttpError, rateLimit, requireSeccion, requireUser } from "@/lib/api";
import { normalizarLectura, PROMPT_HOJA } from "@/lib/consolidado/lectura";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Lee con Gemini una planilla OPC o SLYA escrita a mano (imagen de cada página). Gemini solo transcribe;
 * la app aplica las reglas. Nada se guarda ni se registra (las cédulas no van a los logs). Si Gemini no
 * responde, la pantalla sigue con lo que reconoció Goodnotes, sin mostrar error.
 */
// Solo modelos rápidos: una planilla se lee en ~4 s; el modelo grande tarda hasta 80 s y no lee mejor la letra.
const MODELOS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const PRESUPUESTO_MS = 36_000;
const POR_MODELO_MS = 18_000;
const MINIMO_MS = 6_000;
const MAX_IMAGEN_B64 = 3_000_000; // ~2,2 MB por página
const MAX_PAGINAS = 2;

export async function POST(req: Request) {
  const inicio = Date.now();
  try {
    const user = await requireUser(req);
    await Promise.all([requireSeccion(user, "consolidado"), rateLimit(user.uid, "consolidado-leer-hoja", 120, 60 * 60 * 1000)]);
    const body = (await req.json().catch(() => null)) as { paginas?: Array<{ base64?: unknown; mediaType?: unknown }> } | null;
    const paginas = Array.isArray(body?.paginas) ? body!.paginas.slice(0, MAX_PAGINAS) : [];
    if (!paginas.length) throw new HttpError(400, "No llegó la imagen de la planilla.", "SIN_IMAGEN");
    const parts: Part[] = [];
    for (const p of paginas) {
      if (typeof p.base64 !== "string" || !p.base64 || p.base64.length > MAX_IMAGEN_B64) throw new HttpError(413, "La imagen de la planilla es muy grande.", "MUY_GRANDE");
      if (p.mediaType !== "image/jpeg" && p.mediaType !== "image/png") throw new HttpError(415, "Formato de imagen no soportado.", "TIPO");
      parts.push({ inlineData: { mimeType: p.mediaType, data: p.base64 } });
    }
    parts.push({ text: "Transcribe esta planilla." });

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new HttpError(503, "Lectura con IA no disponible.", "SIN_IA");
    const ai = new GoogleGenAI({ apiKey });
    for (const model of MODELOS) {
      const queda = Math.min(POR_MODELO_MS, PRESUPUESTO_MS - (Date.now() - inicio));
      if (queda < MINIMO_MS) break;
      try {
        const res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: PROMPT_HOJA,
            responseMimeType: "application/json",
            temperature: 0,
            abortSignal: AbortSignal.timeout(queda),
            httpOptions: { timeout: queda },
          },
        });
        const lectura = normalizarLectura(res.text ?? "");
        if (lectura) return NextResponse.json({ lectura }, { headers: { "Cache-Control": "private, no-store" } });
      } catch (e) {
        // Sin datos de la planilla en el log: solo el modelo y el código.
        console.error("[leer-hoja]", model, (e as { status?: number }).status ?? (e as Error).name);
      }
    }
    throw new HttpError(503, "La lectura con IA no respondió.", "IA");
  } catch (err) {
    return handleError(err, new URL(req.url).pathname);
  }
}
