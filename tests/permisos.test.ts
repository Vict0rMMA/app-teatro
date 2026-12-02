import { describe, expect, it } from "vitest";
import { cuentaAnterior, esAdminEmail, POR_DEFECTO, rutaInicial, sanearSecciones, seccionDeRuta, TODAS } from "@/lib/permisos";

describe("permisos por sección", () => {
  it("cada ruta pertenece a su sección", () => {
    expect(seccionDeRuta("/")).toBe("planillas");
    expect(seccionDeRuta("/planillas")).toBe("planillas");
    expect(seccionDeRuta("/planillas/abc123")).toBe("planillas");
    expect(seccionDeRuta("/horas")).toBe("horas");
    expect(seccionDeRuta("/cuenta-cobro")).toBe("cobro");
    expect(seccionDeRuta("/ajustes")).toBe("ajustes");
    expect(seccionDeRuta("/admin")).toBeNull();
    // No confundir rutas parecidas
    expect(seccionDeRuta("/horasextra")).toBeNull();
    expect(seccionDeRuta("/planillas-x")).toBeNull();
  });

  it("redirige a la primera sección habilitada", () => {
    expect(rutaInicial(TODAS)).toBe("/planillas");
    expect(rutaInicial(["cobro", "horas"])).toBe("/horas");
    expect(rutaInicial(["ajustes"])).toBe("/ajustes");
    expect(rutaInicial([])).toBeNull();
  });

  it("limpia lo que llega: solo secciones válidas, sin repetir, en orden", () => {
    expect(sanearSecciones(["cobro", "horas", "cobro", "admin", 3, null])).toEqual(["horas", "cobro"]);
    expect(sanearSecciones("planillas")).toEqual([]);
    expect(sanearSecciones(undefined)).toEqual([]);
  });

  it("cuentas anteriores a los permisos conservan acceso; las nuevas no", () => {
    expect(cuentaAnterior("Tue, 24 Nov 2026 20:00:00 GMT")).toBe(true);
    expect(cuentaAnterior("Thu, 26 Nov 2026 10:00:00 GMT")).toBe(false);
    expect(cuentaAnterior(undefined)).toBe(false);
    expect(cuentaAnterior("no es fecha")).toBe(false);
  });

  it("Coordinación general solo con permiso explícito", () => {
    expect(seccionDeRuta("/general")).toBe("general");
    expect(TODAS).toContain("general");
    expect(POR_DEFECTO).not.toContain("general");
    expect(POR_DEFECTO).not.toContain("opc");
    expect(seccionDeRuta("/opc")).toBe("opc");
    expect(POR_DEFECTO).toEqual(["planillas", "horas", "cobro", "ajustes"]);
    expect(sanearSecciones(["general", "horas"])).toEqual(["horas", "general"]);
    expect(rutaInicial(["general"])).toBe("/general");
  });

  it("Consolidado: nadie lo tiene por defecto y \"Dar todo\" no lo activa", () => {
    expect(seccionDeRuta("/consolidado")).toBe("consolidado");
    expect(TODAS).toContain("consolidado");
    expect(POR_DEFECTO).not.toContain("consolidado");
    // "Dar todo" en Administración = POR_DEFECTO + lo que ya tenía
    const darTodo = (actuales: string[]) => TODAS.filter((s) => POR_DEFECTO.includes(s) || actuales.includes(s));
    expect(darTodo(["horas"])).not.toContain("consolidado");
    expect(darTodo(["consolidado"])).toContain("consolidado");
  });

  it("reconoce a la administradora sin importar mayúsculas", () => {
    expect(esAdminEmail("Admin@Ejemplo.com", "admin@ejemplo.com ")).toBe(true);
    expect(esAdminEmail("otra@ejemplo.com", "admin@ejemplo.com")).toBe(false);
    expect(esAdminEmail("admin@ejemplo.com", undefined)).toBe(false);
  });
});

describe("presencia (Administración)", () => {
  it("traduce cada ruta al nombre de su sección y no inventa otras", async () => {
    const { seccionVisible } = await import("@/lib/presencia");
    expect(seccionVisible("/")).toBe("Nueva planilla");
    expect(seccionVisible("/opc")).toBe("Planilla OPC");
    expect(seccionVisible("/consolidado")).toBe("Consolidado");
    expect(seccionVisible("/general")).toBe("Planilla Teatro");
    expect(seccionVisible("/planillas/abc123")).toBe("Detalle de una planilla");
    expect(seccionVisible("/login")).toBe(null);
  });
});
