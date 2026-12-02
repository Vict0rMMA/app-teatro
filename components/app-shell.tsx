"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/firebase/client";
import { rutaInicial, type Seccion } from "@/lib/permisos";
import { PRESENCIA_CADA_MS } from "@/lib/presencia";
import { useSession } from "./auth-provider";
import { usePermisos } from "./permisos";
import { IconClock, IconFile, IconHistory, IconLogout, IconPlus, IconReceipt, IconSettings, IconTable, IconUsers } from "./icons";
import { ReportarProblema } from "./reportar";
import { ThemeToggle } from "./theme";
import { cx } from "./ui";

const NAV: Array<{ href: string; label: string; icon: typeof IconClock; seccion?: Seccion; admin?: boolean; algunas?: Seccion[] }> = [
  { href: "/planillas", label: "Historial", icon: IconHistory, seccion: "planillas" },
  { href: "/horas", label: "Mis horas", icon: IconClock, seccion: "horas" },
  { href: "/cuenta-cobro", label: "Cuenta de cobro", icon: IconReceipt, seccion: "cobro" },
  { href: "/general", label: "Planilla Teatro", icon: IconFile, seccion: "general" },
  { href: "/opc", label: "Planilla OPC", icon: IconFile, seccion: "opc" },
  { href: "/consolidado", label: "Consolidado", icon: IconTable, seccion: "consolidado" },
  { href: "/ajustes", label: "Ajustes", icon: IconSettings, seccion: "ajustes" },
  { href: "/admin", label: "Administración", icon: IconUsers, admin: true },
];

/** "Víctor Manuel Monsalve Aguilar" → "Víctor Monsalve" (nombre y primer apellido). */
function nombreCorto(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  if (p.length >= 4) return `${p[0]} ${p[2]}`;
  return p.slice(0, 2).join(" ");
}

function iniciales(nombre: string) {
  return nombreCorto(nombre)
    .split(" ")
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
}

const ICONO_MOVIL = "grid h-10 w-10 place-items-center rounded-ctl text-muted transition-colors duration-100 active:bg-subtle hover:bg-subtle hover:text-fg";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}

function Logo({ className }: { className?: string }) {
  return (
    <Image
      src="/logo-teatro-udem.png"
      alt="Teatro Universidad de Medellín"
      width={151}
      height={48}
      priority
      className={cx("w-auto dark:rounded-ctl dark:bg-white dark:px-1.5 dark:py-1", className)}
    />
  );
}

function OfflineBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="border-b border-warn/30 bg-warn/10 px-4 py-1.5 text-center text-xs text-warn">
      Sin conexión. Mis horas sigue funcionando y se sincroniza al volver.
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { profile, user, signOut } = useSession();
  const { esAdmin: isAdmin, puede, secciones } = usePermisos();
  // Presencia: avisa en qué sección está (solo el nombre de la sección) al entrar y cada 2 min con la app a la vista.
  useEffect(() => {
    const avisar = () => {
      if (document.visibilityState !== "visible") return;
      void apiFetch("/api/presencia", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ruta: pathname }) }).catch(() => undefined);
    };
    avisar();
    const t = window.setInterval(avisar, PRESENCIA_CADA_MS);
    document.addEventListener("visibilitychange", avisar);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", avisar);
    };
  }, [pathname]);
  // Solo las secciones habilitadas para esta cuenta (la administradora ve todo).
  const nav = NAV.filter((n) => (n.admin ? isAdmin : n.algunas ? n.algunas.some((x) => puede(x)) : !n.seccion || puede(n.seccion)));
  const inicio = rutaInicial(secciones) ?? "/";
  // Administración vive dentro de Ajustes en el celular: la pestaña Ajustes queda activa también ahí.
  const ajustesActivo = ["/ajustes", "/admin"].some((h) => isActive(pathname, h));
  const todas: Array<{ href: string; label: string; icon: typeof IconClock; seccion: Seccion } | "nueva"> = [
    { href: "/planillas", label: "Historial", icon: IconHistory, seccion: "planillas" },
    { href: "/horas", label: "Horas", icon: IconClock, seccion: "horas" },
    "nueva",
    { href: "/cuenta-cobro", label: "Cobro", icon: IconReceipt, seccion: "cobro" },
    { href: "/general", label: "Teatro", icon: IconFile, seccion: "general" },
    { href: "/opc", label: "OPC", icon: IconUsers, seccion: "opc" },
  ];
  const pestanas = todas.filter((t) => puede(t === "nueva" ? "planillas" : t.seccion));

  return (
    <div className="min-h-dvh md:pl-[208px]">
      {/* Barra lateral (escritorio) */}
      <aside className="fixed inset-y-0 left-0 hidden w-[208px] flex-col border-r border-border bg-bg md:flex">
        <div className="px-5 pb-7 pt-7">
          <Link href={inicio} aria-label="Inicio">
            <Logo className="h-9" />
          </Link>
        </div>
        <div className={cx("px-3 pb-6", !puede("planillas") && "hidden")}>
          <Link
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            className={cx(
              "flex h-10 w-full items-center justify-center gap-2 rounded-ctl text-[13px] font-bold text-brand-fg transition-colors duration-100",
              pathname === "/" ? "bg-brand-hover" : "bg-brand hover:bg-brand-hover",
            )}
          >
            <IconPlus width={15} height={15} /> Nueva planilla
          </Link>
        </div>
        <nav className="flex-1 px-3" aria-label="Secciones">
          <p className="mb-2 px-3 text-[11px] font-bold uppercase tracking-[0.1em] text-faint">Menú</p>
          <ul className="space-y-0.5">
            {nav.map(({ href, label, icon: Icon, admin }) => {
              const active = isActive(pathname, href);
              return (
                <li key={href} className={cx(admin && "mt-3 border-t border-border pt-3")}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "relative flex h-9 items-center gap-3 rounded-ctl px-3 text-[14px] transition-colors duration-100",
                      active ? "bg-subtle font-bold text-fg" : "font-bold text-fg/70 hover:bg-subtle/60 hover:text-fg",
                    )}
                  >
                    {active && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-brand" />}
                    <Icon width={17} height={17} strokeWidth={1.9} className={active ? "text-brand" : ""} />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        {/* Ayuda: discreta, fuera del bloque de la cuenta */}
        <div className="px-3 pb-2">
          <ReportarProblema className="w-full" />
        </div>
        {/* Cuenta: una sola fila (iniciales, nombre y correo; tema y salir como íconos) */}
        <div className="border-t border-border px-3 py-3">
          <div className="flex items-center gap-1.5 pl-0.5">
            {/* Tocar la cuenta lleva a Ajustes */}
            <Link
              href="/ajustes"
              title={`${profile.nombre} · ${user.email ?? ""} · Ajustes`}
              aria-label="Ajustes de mi cuenta"
              className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-ctl px-1.5 py-1 transition-colors duration-100 hover:bg-subtle"
            >
              <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-subtle text-[12px] font-bold text-fg transition-colors group-hover:bg-brand group-hover:text-brand-fg">
                {iniciales(profile.nombre)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold leading-tight">{nombreCorto(profile.nombre)}</span>
                <span className="block truncate text-[11px] leading-tight text-faint">{user.email}</span>
              </span>
            </Link>
            <ThemeToggle />
            <button
              onClick={signOut}
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
              className="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-muted transition-colors duration-100 hover:bg-subtle hover:text-fg"
            >
              <IconLogout width={16} height={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Encabezado (móvil) */}
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
        <div className="flex h-14 items-center justify-between pl-4 pr-2">
          <Link href={inicio} aria-label="Inicio">
            <Logo className="h-7" />
          </Link>
          {/* Íconos del mismo tamaño (40 px, cómodos para el dedo): reportar, tema y salir. */}
          <div className="flex items-center">
            <ReportarProblema compacto />
            <ThemeToggle className={ICONO_MOVIL} />
            {puede("ajustes") && <Link href="/ajustes" aria-current={ajustesActivo ? "page" : undefined} aria-label="Ajustes" title="Ajustes" className={cx(ICONO_MOVIL, ajustesActivo && "text-brand")}>
              <IconSettings width={18} height={18} />
            </Link>}
            <button onClick={signOut} aria-label="Cerrar sesión" title="Cerrar sesión" className={ICONO_MOVIL}>
              <IconLogout width={18} height={18} />
            </button>
          </div>
        </div>
      </header>

      <OfflineBanner />
      <main className="mx-auto w-full max-w-[1080px] px-4 pb-32 pt-7 sm:px-8 md:pb-16 md:pt-12">{children}</main>

      {/* Pestañas (móvil): solo las secciones habilitadas; el + central si tiene Planillas. */}
      <nav
        aria-label="Secciones"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        {/* El + va siempre al centro; las demás secciones se reparten mitad a cada lado. */}
        {(() => {
          const tabs = pestanas.filter((t): t is Exclude<(typeof pestanas)[number], "nueva"> => t !== "nueva");
          const conNueva = pestanas.includes("nueva");
          const tab = (t: (typeof tabs)[number]) => <Tab key={t.href} {...t} active={t.href === "/ajustes" ? ajustesActivo : isActive(pathname, t.href)} />;
          const grupo = (lista: typeof tabs) => (
            <div className="grid min-w-0 flex-1" style={{ gridTemplateColumns: `repeat(${Math.max(lista.length, 1)}, minmax(0, 1fr))` }}>
              {lista.map(tab)}
            </div>
          );
          if (!conNueva) return grupo(tabs);
          const mitad = Math.ceil(tabs.length / 2);
          return (
            <>
              {grupo(tabs.slice(0, mitad))}
              <div className="grid w-[72px] shrink-0 place-items-center">
                <Link
                  href="/"
                  aria-label="Nueva planilla"
                  className={cx(
                    "-mt-5 grid h-14 w-14 place-items-center rounded-full border-4 border-bg text-brand-fg shadow-sm transition-colors duration-100",
                    pathname === "/" ? "bg-brand-hover" : "bg-brand",
                  )}
                >
                  <IconPlus width={22} height={22} />
                </Link>
              </div>
              {grupo(tabs.slice(mitad))}
            </>
          );
        })()}
      </nav>
    </div>
  );
}

function Tab({ href, label, icon: Icon, active }: { href: string; label: string; icon: typeof IconClock; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cx("relative flex h-[60px] min-w-0 flex-col items-center justify-center gap-1 px-1 text-[11px] active:bg-subtle", active ? "font-medium text-fg" : "text-muted")}
    >
      {active && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 bg-brand" />}
      <Icon width={20} height={20} />
      {label}
    </Link>
  );
}
