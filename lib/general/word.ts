/**
 * Word (.docx) de la hoja completa: cada página como imagen de página entera, del mismo tamaño que la
 * original, para poder agregarle cosas encima en Word. Se arma en el navegador (nada sale del equipo).
 */

export interface PaginaImagen {
  /** JPEG de la página */
  jpeg: Uint8Array;
  /** tamaño de la página en puntos PDF */
  anchoPt: number;
  altoPt: number;
}

const EMU_POR_PT = 12700;
const TWIPS_POR_PT = 20;

function seccion(p: PaginaImagen) {
  const w = Math.round(p.anchoPt * TWIPS_POR_PT);
  const h = Math.round(p.altoPt * TWIPS_POR_PT);
  const orient = w > h ? ' w:orient="landscape"' : "";
  return `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"${orient}/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

function imagen(p: PaginaImagen, n: number) {
  // Un pelo más pequeña que la página para que Word no la pase a una hoja nueva.
  const cx = Math.round(p.anchoPt * 0.995 * EMU_POR_PT);
  const cy = Math.round(p.altoPt * 0.995 * EMU_POR_PT);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Pagina ${n}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="pagina${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdP${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

export async function paginasAWord(paginas: PaginaImagen[]): Promise<Blob> {
  const { default: PizZip } = await import("pizzip");
  const zip = new PizZip();
  const espaciado = '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="center"/>';
  const cuerpo = paginas
    .map((p, i) => {
      const n = i + 1;
      // Cada página es su propia sección (por si las páginas tienen tamaños distintos); la última va al final del cuerpo.
      const ppr = i < paginas.length - 1 ? `<w:pPr>${espaciado}${seccion(p)}</w:pPr>` : `<w:pPr>${espaciado}</w:pPr>`;
      return `<w:p>${ppr}${imagen(p, n)}</w:p>`;
    })
    .join("");
  const ultima = paginas[paginas.length - 1];
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${cuerpo}${seccion(ultima)}</w:body></w:document>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${paginas
      .map((_, i) => `<Relationship Id="rIdP${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/pagina${i + 1}.jpeg"/>`)
      .join("")}</Relationships>`,
  );
  paginas.forEach((p, i) => zip.file(`word/media/pagina${i + 1}.jpeg`, p.jpeg));
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  return zip.generate({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }) as Blob;
}
