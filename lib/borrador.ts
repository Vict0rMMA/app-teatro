"use client";

/**
 * Borradores en el propio equipo (IndexedDB), para no perder lo que se está llenando si se
 * recarga o se cierra la pestaña. Nunca van al servidor. Caducan a las 12 horas y se borran al
 * terminar (generar) o al empezar de nuevo. IndexedDB guarda File/Blob tal cual (el registro
 * subido y la firma del evento), cosa que localStorage no puede.
 */

const DB = "planillas-teatro";
const STORE = "borradores";
const CADUCA_MS = 12 * 60 * 60 * 1000;
/**
 * Tope para abrir o leer el almacenamiento. Algunos navegadores (Safari, Edge con protecciones o con otra
 * pestaña abierta en una versión vieja) a veces no responden nunca: sin tope, la pantalla que espera el
 * borrador se quedaba en blanco.
 */
const TOPE_MS = 3000;

function conTope<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("El almacenamiento del navegador no respondió.")), TOPE_MS);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function abrir(): Promise<IDBDatabase> {
  return conTope(
    new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return reject(new Error("Sin almacenamiento"));
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => {
        const db = req.result;
        // Si otra pestaña necesita actualizarla, se suelta en vez de bloquearla.
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("Almacenamiento bloqueado por otra pestaña"));
    }),
  );
}

async function tx<T>(modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await abrir();
  try {
    return await conTope(
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, modo);
        const r = fn(t.objectStore(STORE));
        r.onsuccess = () => resolve(r.result as T);
        r.onerror = () => reject(r.error);
      }),
    );
  } finally {
    db.close();
  }
}

type Guardado<T> = { guardadoEn: number; datos: T };

export async function guardarBorrador<T>(clave: string, datos: T): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put({ guardadoEn: Date.now(), datos } satisfies Guardado<T>, clave));
  } catch {
    /* modo privado o sin espacio: simplemente no se guarda */
  }
}

export async function leerBorrador<T>(clave: string): Promise<T | null> {
  try {
    const g = await tx<Guardado<T> | undefined>("readonly", (s) => s.get(clave));
    if (!g) return null;
    if (Date.now() - g.guardadoEn > CADUCA_MS) {
      await borrarBorrador(clave);
      return null;
    }
    return g.datos;
  } catch {
    return null;
  }
}

export async function borrarBorrador(clave: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(clave));
  } catch {
    /* nada que borrar */
  }
}
