/**
 * Word (.docx) editable de la hoja completa: de fondo, la hoja ORIGINAL (como la firmó la gente) y,
 * encima, cada dato que pone la app (cargo, llegada, salida, horas, valor y Total) en su propio cuadro
 * de texto, en su celda exacta. El nombre, la cédula y el teléfono de cada fila van aparte (imagen de la
 * letra original dentro de un cuadro de texto) para poder corregirlos; la firma queda en el fondo. Las letras manuscritas van incrustadas en el archivo, para que se vean
 * igual aunque el computador no las tenga. Se arma en el navegador: nada sale del equipo.
 */
import fontkit from "@pdf-lib/fontkit";

export interface PaginaImagen {
  /** JPEG de la página */
  jpeg: Uint8Array;
  /** tamaño visible de la página en puntos */
  anchoPt: number;
  altoPt: number;
}

export interface CajaTexto {
  /** índice de página (el mismo de `fondos`) */
  pagina: number;
  /** celda en puntos desde la esquina superior izquierda de la página */
  x: number;
  y: number;
  ancho: number;
  alto: number;
  texto: string;
  /** misma pluma = misma letra (una por fila) */
  pluma: number;
  /** tamaño de la letra como fracción del alto del cuadro (por defecto 0,55) */
  escala?: number;
}

/**
 * Celda escrita por la gente (nombre, cédula, teléfono) que va en su propio cuadro de texto con la letra
 * original como imagen: si hay un error se borra la imagen y se escribe encima. Vacía = cuadro vacío.
 */
export interface CeldaOriginal {
  pagina: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  jpeg: Uint8Array | null;
  /** la imagen es PNG (p. ej. la firma propia), no JPEG */
  png?: boolean;
}

export interface FuenteWord {
  /** nombre de la familia tal como lo ve Word (p. ej. "Patrick Hand") */
  nombre: string;
  bytes: Uint8Array;
}

const EMU_POR_PT = 12700;
const TWIPS_POR_PT = 20;
const TINTA = "1C1C24";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function azar(semilla: number) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seccion(p: PaginaImagen) {
  const w = Math.round(p.anchoPt * TWIPS_POR_PT);
  const h = Math.round(p.altoPt * TWIPS_POR_PT);
  const orient = w > h ? ' w:orient="landscape"' : "";
  return `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${orient}/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

/** Objeto flotante anclado a la página (posición en puntos). */
function ancla(id: number, x: number, y: number, ancho: number, alto: number, detras: boolean, contenido: string) {
  const e = (v: number) => Math.round(v * EMU_POR_PT);
  const abre = detras ? "<w:r><w:drawing>" : '<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>';
  const cierra = detras ? "</w:drawing></w:r>" : "</w:drawing></mc:Choice></mc:AlternateContent></w:r>";
  return `${abre}<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${detras ? 1 : 100 + id}" behindDoc="${detras ? 1 : 0}" locked="${detras ? 1 : 0}" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${e(x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${e(y)}</wp:posOffset></wp:positionV><wp:extent cx="${e(ancho)}" cy="${e(alto)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="${detras ? "Hoja" : "Dato"} ${id}"/><wp:cNvGraphicFramePr/>${contenido.replace(/\{CX\}/g, String(e(ancho))).replace(/\{CY\}/g, String(e(alto)))}</wp:anchor>${cierra}`;
}

function fondo(n: number) {
  return `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="hoja${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdP${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{CX}" cy="{CY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
}

function cuadro(runs: string, marca = "") {
  return `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{CX}" cy="{CY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>${marca}</w:pPr>${runs}</w:p></w:txbxContent></wps:txbx><wps:bodyPr rot="0" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`;
}

/** Imagen dentro del texto (en línea): la letra original de una celda. */
function enLinea(id: number, rel: string, ancho: number, alto: number) {
  const cx = Math.round(ancho * EMU_POR_PT);
  const cy = Math.round(alto * EMU_POR_PT);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="Letra ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="letra${id}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** Fuente incrustada en Word: se "ofusca" con la clave GUID (ECMA-376), como hace Word al guardar. */
function ofuscar(bytes: Uint8Array, guid: string): Uint8Array {
  const hex = guid.replace(/[{}-]/g, "");
  const clave = Array.from({ length: 16 }, (_, i) => parseInt(hex.substr(30 - i * 2, 2), 16));
  const out = new Uint8Array(bytes);
  for (let i = 0; i < 32 && i < out.length; i++) out[i] ^= clave[i % 16];
  return out;
}

function guidAzar(rnd: () => number) {
  const h = () => Math.floor(rnd() * 16).toString(16).toUpperCase();
  const g = (n: number) => Array.from({ length: n }, h).join("");
  return `{${g(8)}-${g(4)}-${g(4)}-${g(4)}-${g(12)}}`;
}

export async function hojaEditableAWord(fondos: PaginaImagen[], cajas: CajaTexto[], fuentes: FuenteWord[], semilla: number, originales: CeldaOriginal[] = []): Promise<Blob> {
  const { default: PizZip } = await import("pizzip");
  const rnd = azar(semilla);
  const u = (a: number, b: number) => a + (b - a) * rnd();
  const medidas = fuentes.map((f) => fontkit.create(f.bytes as unknown as Buffer));
  const ancho = (fi: number, texto: string, pt: number) => (medidas[fi].layout(texto).advanceWidth / medidas[fi].unitsPerEm) * pt;
  const plumas = new Map<number, number>();
  const pluma = (n: number) => {
    if (!plumas.has(n)) plumas.set(n, Math.floor(rnd() * fuentes.length));
    return plumas.get(n)!;
  };

  let id = 1;
  const cuerpo = fondos
    .map((p, i) => {
      const n = i + 1;
      const objetos = [ancla(id++, 0, 0, p.anchoPt, p.altoPt, true, fondo(n))];
      // Lo que escribió la gente: cada celda en su cuadro, con la letra original como imagen.
      originales.forEach((c, k) => {
        if (c.pagina !== i) return;
        const nombre = fuentes[0].nombre;
        const medios = Math.max(8, Math.round(c.alto * 0.55 * 2));
        const marca = `<w:rPr><w:rFonts w:ascii="${nombre}" w:hAnsi="${nombre}" w:cs="${nombre}"/><w:color w:val="${TINTA}"/><w:sz w:val="${medios}"/><w:szCs w:val="${medios}"/></w:rPr>`;
        const imagen = c.jpeg ? enLinea(id++, `rIdC${k + 1}`, c.ancho, c.alto) : "";
        objetos.push(ancla(id++, c.x, c.y, c.ancho, c.alto, false, cuadro(imagen, marca)));
      });
      for (const c of cajas.filter((x) => x.pagina === i && x.texto)) {
        const fi = pluma(c.pluma);
        // Tamaño ≈ 55 % del alto de la fila, sin pasar del 84 % del ancho de la celda.
        let pt = c.alto * (c.escala ?? 0.55);
        if (ancho(fi, c.texto, pt) > c.ancho * 0.84) pt *= (c.ancho * 0.84) / ancho(fi, c.texto, pt);
        // Cada letra un poco distinta (tamaño y altura), como escrita a mano; sigue siendo texto editable.
        const runs = [...c.texto]
          .map((ch) => {
            const medios = Math.max(2, Math.round(pt * u(0.94, 1.06) * 2));
            const sube = Math.round(u(-0.08, 0.08) * pt * 2);
            return `<w:r><w:rPr><w:rFonts w:ascii="${fuentes[fi].nombre}" w:hAnsi="${fuentes[fi].nombre}" w:cs="${fuentes[fi].nombre}"/><w:color w:val="${TINTA}"/><w:sz w:val="${medios}"/><w:szCs w:val="${medios}"/><w:position w:val="${sube}"/></w:rPr><w:t xml:space="preserve">${esc(ch)}</w:t></w:r>`;
          })
          .join("");
        objetos.push(ancla(id++, c.x, c.y, c.ancho, c.alto, false, cuadro(runs)));
      }
      const pPr = `<w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>${i < fondos.length - 1 ? seccion(p) : ""}</w:pPr>`;
      return `<w:p>${pPr}${objetos.join("")}</w:p>`;
    })
    .join("");

  const zip = new PizZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" mc:Ignorable="wp14"><w:body>${cuerpo}${seccion(fondos[fondos.length - 1])}</w:body></w:document>`,
  );

  // Letras incrustadas.
  const claves = fuentes.map(() => guidAzar(rnd));
  fuentes.forEach((f, i) => zip.file(`word/fonts/font${i + 1}.odttf`, ofuscar(f.bytes, claves[i])));
  zip.file(
    "word/fontTable.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${fuentes
      .map((f, i) => `<w:font w:name="${f.nombre}"><w:charset w:val="00"/><w:family w:val="script"/><w:pitch w:val="variable"/><w:embedRegular r:id="rIdF${i + 1}" w:fontKey="${claves[i]}"/></w:font>`)
      .join("")}</w:fonts>`,
  );
  zip.file(
    "word/_rels/fontTable.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fuentes
      .map((_, i) => `<Relationship Id="rIdF${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font${i + 1}.odttf"/>`)
      .join("")}</Relationships>`,
  );
  zip.file(
    "word/settings.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:embedTrueTypeFonts/></w:settings>',
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fondos
      .map((_, i) => `<Relationship Id="rIdP${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/hoja${i + 1}.jpeg"/>`)
      .join("")}${originales
      .map((c, k) => (c.jpeg ? `<Relationship Id="rIdC${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/celda${k + 1}.${c.png ? "png" : "jpeg"}"/>` : ""))
      .join("")}<Relationship Id="rIdFT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/><Relationship Id="rIdST" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`,
  );
  fondos.forEach((p, i) => zip.file(`word/media/hoja${i + 1}.jpeg`, p.jpeg));
  originales.forEach((c, k) => c.jpeg && zip.file(`word/media/celda${k + 1}.${c.png ? "png" : "jpeg"}`, c.jpeg));
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  return zip.generate({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }) as Blob;
}
