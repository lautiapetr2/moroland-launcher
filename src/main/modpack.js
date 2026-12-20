'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const {
  existe,
  obtenerJson,
  descargar,
  hashArchivo,
  tamanoArchivo,
  formatearBytes,
  leerJson,
  escribirJson,
  ejecutarConLimite,
  rutaSegura,
} = require('./util');

// Cliente oficial de Minecraft 1.21.1: Ad Astra: Adapted lo usa para leer las
// texturas antiguas de huevos de generación (spawn eggs). Se descarga de Mojang.
const CLIENTE_MC_121 = {
  url: 'https://piston-data.mojang.com/v1/objects/30c73b1c5da787909b2f73340419fdf13b9def88/client.jar',
  sha1: '30c73b1c5da787909b2f73340419fdf13b9def88',
  tamano: 26836906,
  ruta: 'config/ad-astra-adapted/external-assets/minecraft-1.21.1-client.jar',
};

// Mods que se alternan con .disabled según el tipo de mapa elegido.
const GRUPOS_MAPA = {
  diorama: [
    /^diorama-.*\.jar(?:\.disabled)?$/i,
    /^dioramamaps-.*\.jar(?:\.disabled)?$/i,
    /^disasterpiece-.*\.jar(?:\.disabled)?$/i,
  ],
  xaero: [
    /^ping-to-map-xaero-.*\.jar(?:\.disabled)?$/i,
    /^xaerominimap-.*\.jar(?:\.disabled)?$/i,
    /^xaeroworldmap-.*\.jar(?:\.disabled)?$/i,
  ],
};

function normalizarTipoMapa(tipo) {
  return tipo === 'xaero' ? 'xaero' : 'diorama';
}

function grupoModMapa(nombreArchivo) {
  for (const [grupo, patrones] of Object.entries(GRUPOS_MAPA)) {
    if (patrones.some((patron) => patron.test(nombreArchivo))) return grupo;
  }
  return null;
}

class Modpack {
  constructor({ dirDatos, dirJuego, config, emit }) {
    this.dirDatos = dirDatos;
    this.dirJuego = dirJuego;
    this.config = config;
    this.emit = emit;
    this.rutaEstado = path.join(dirDatos, 'modpack-state.json');
    this.sincronizando = false;
  }

  async obtenerManifiesto() {
    const url = this.config.urlManifiesto;
    const separador = url.includes('?') ? '&' : '?';
    const manifiesto = await obtenerJson(`${url}${separador}t=${Date.now()}`);
    if (!manifiesto || !Array.isArray(manifiesto.archivos)) {
      throw new Error('El manifiesto del modpack no es válido.');
    }
    return manifiesto;
  }

  async cargarEstado() {
    return (await leerJson(this.rutaEstado, null)) || { version: '', archivos: {} };
  }

  tipoMapa() {
    return normalizarTipoMapa(this.config.get('modpack.tipoMapa'));
  }

  // Ruta local esperada para un archivo del manifiesto según el tipo de mapa.
  // Los mods de mapa se guardan habilitados o con .disabled según corresponda.
  rutaLocal(ruta, tipo = this.tipoMapa()) {
    const dir = path.posix.dirname(ruta);
    if (dir !== 'mods') return ruta;
    const nombre = path.posix.basename(ruta);
    const grupo = grupoModMapa(nombre);
    if (!grupo) return ruta;
    const sinDisabled = nombre.endsWith('.disabled') ? nombre.slice(0, -'.disabled'.length) : nombre;
    const nombreFinal = grupo === normalizarTipoMapa(tipo) ? sinDisabled : `${sinDisabled}.disabled`;
    return path.posix.join(dir, nombreFinal);
  }

  // Aplica el tipo de mapa en la carpeta mods: habilita los mods del grupo
  // elegido y deshabilita los del otro grupo renombrando con .disabled.
  async aplicarTipoMapa(tipo = null) {
    const tipoMapa = normalizarTipoMapa(tipo ?? this.tipoMapa());
    const dirMods = path.join(this.dirJuego, 'mods');
    const resultado = { ok: true, tipoMapa, cambios: 0, archivos: [], sinModpack: false };
    if (!fs.existsSync(dirMods)) {
      resultado.sinModpack = true;
      return resultado;
    }

    const porBase = new Map();
    for (const entrada of fs.readdirSync(dirMods, { withFileTypes: true })) {
      if (!entrada.isFile()) continue;
      const grupo = grupoModMapa(entrada.name);
      if (!grupo) continue;
      const habilitado = !entrada.name.endsWith('.disabled');
      const base = habilitado ? entrada.name : entrada.name.slice(0, -'.disabled'.length);
      const info = porBase.get(base) || { grupo, habilitado: null, deshabilitado: null };
      if (habilitado) info.habilitado = entrada.name;
      else info.deshabilitado = entrada.name;
      porBase.set(base, info);
    }

    if (porBase.size === 0) {
      resultado.sinModpack = true;
      return resultado;
    }

    for (const [base, info] of porBase) {
      const rutaHabilitada = path.join(dirMods, base);
      const rutaDeshabilitada = path.join(dirMods, `${base}.disabled`);
      const debeEstarHabilitado = info.grupo === tipoMapa;

      if (debeEstarHabilitado) {
        if (info.habilitado && info.deshabilitado) {
          await fsp.rm(rutaDeshabilitada, { force: true });
          resultado.cambios++;
          resultado.archivos.push(base);
        } else if (!info.habilitado && info.deshabilitado) {
          await fsp.rename(rutaDeshabilitada, rutaHabilitada);
          resultado.cambios++;
          resultado.archivos.push(base);
        }
      } else {
        if (info.habilitado && info.deshabilitado) {
          await fsp.rm(rutaHabilitada, { force: true });
          resultado.cambios++;
          resultado.archivos.push(`${base}.disabled`);
        } else if (info.habilitado && !info.deshabilitado) {
          await fsp.rename(rutaHabilitada, rutaDeshabilitada);
          resultado.cambios++;
          resultado.archivos.push(`${base}.disabled`);
        }
      }
    }

    return resultado;
  }

  // Descarga el cliente oficial de Minecraft 1.21.1 desde Mojang si falta o
  // está dañado. No falla la actualización si no hay conexión con Mojang.
  async asegurarClienteMinecraft121() {
    const destino = rutaSegura(this.dirJuego, CLIENTE_MC_121.ruta);
    try {
      if (
        (await existe(destino)) &&
        (await tamanoArchivo(destino)) === CLIENTE_MC_121.tamano &&
        (await hashArchivo(destino, 'sha1')) === CLIENTE_MC_121.sha1
      ) {
        return { ok: true, ruta: destino, descargado: false };
      }
      this.emit('log', '[Modpack] Descargando cliente de Minecraft 1.21.1 para los recursos de Ad Astra...\n');
      let ultimo = 0;
      this.emit('progreso', {
        fase: 'modpack',
        mensaje: 'Descargando recursos de Ad Astra (Minecraft 1.21.1)...',
        porcentaje: 0,
        detalle: formatearBytes(CLIENTE_MC_121.tamano),
      });
      await descargar(CLIENTE_MC_121.url, destino, {
        sha1: CLIENTE_MC_121.sha1,
        tamano: CLIENTE_MC_121.tamano,
        intentos: 4,
        verificarSiExiste: false,
        onProgress: (recibido, total) => {
          const ahora = Date.now();
          const tamano = total || CLIENTE_MC_121.tamano;
          if (ahora - ultimo < 200 && recibido < tamano) return;
          ultimo = ahora;
          this.emit('progreso', {
            fase: 'modpack',
            mensaje: 'Descargando recursos de Ad Astra (Minecraft 1.21.1)...',
            porcentaje: Math.min(100, Math.round((recibido / tamano) * 100)),
            detalle: `${formatearBytes(recibido)} / ${formatearBytes(tamano)}`,
          });
        },
      });
      return { ok: true, ruta: destino, descargado: true };
    } catch (error) {
      this.emit(
        'log',
        `[Modpack] No se pudo descargar el cliente de Minecraft 1.21.1 para Ad Astra: ${error.message}\n`
      );
      return { ok: false, ruta: destino, error: error.message || String(error) };
    }
  }

  async archivoAlDia(archivo, cache) {
    const destino = rutaSegura(this.dirJuego, this.rutaLocal(archivo.ruta));
    let stat;
    try {
      stat = await fsp.stat(destino);
    } catch {
      return { alDia: false };
    }
    if (stat.size !== archivo.tamano) return { alDia: false };
    const info = cache[archivo.ruta];
    if (info && info.sha256 === archivo.sha256 && info.tamano === archivo.tamano && info.mtimeMs === stat.mtimeMs) {
      return { alDia: true, info };
    }
    const hash = await hashArchivo(destino, 'sha256');
    if (hash === archivo.sha256) {
      return {
        alDia: true,
        info: { tamano: archivo.tamano, mtimeMs: stat.mtimeMs, sha256: archivo.sha256 },
      };
    }
    return { alDia: false };
  }

  async analizar() {
    const manifiesto = await this.obtenerManifiesto();
    const estado = await this.cargarEstado();
    const cache = { ...(estado.archivos || {}) };
    const pendientes = [];
    let bytesPendientes = 0;
    let bytesTotales = 0;
    let alDia = 0;
    const rutasManifiesto = new Set();

    // Verificar en paralelo para acelerar el arranque con modpacks grandes
    const revisiones = new Array(manifiesto.archivos.length);
    let indiceRevision = 0;
    await ejecutarConLimite(
      manifiesto.archivos.map((archivo) => async () => {
        const i = indiceRevision++;
        revisiones[i] = await this.archivoAlDia(archivo, cache);
      }),
      8
    );
    for (let i = 0; i < manifiesto.archivos.length; i++) {
      const archivo = manifiesto.archivos[i];
      rutasManifiesto.add(archivo.ruta);
      bytesTotales += archivo.tamano || 0;
      const revision = revisiones[i];
      if (revision && revision.alDia) {
        cache[archivo.ruta] = revision.info;
        alDia++;
      } else {
        pendientes.push(archivo);
        bytesPendientes += archivo.tamano || 0;
      }
    }

    const obsoletos = Object.keys(cache).filter((ruta) => !rutasManifiesto.has(ruta));
    return {
      disponible: true,
      version: manifiesto.version || 'sin versión',
      versionLocal: estado.version || '',
      novedades: manifiesto.novedades || '',
      fecha: manifiesto.fecha || '',
      totalArchivos: manifiesto.archivos.length,
      alDia,
      porDescargar: pendientes.length,
      bytesPendientes,
      bytesTotales,
      obsoletos,
      actualizado: pendientes.length === 0 && estado.version === (manifiesto.version || ''),
      manifiesto,
      pendientes,
      cache,
    };
  }

  async verificar() {
    try {
      const resultado = await this.analizar();
      const { manifiesto, pendientes, cache, ...publico } = resultado;
      return publico;
    } catch (error) {
      return {
        disponible: false,
        error: error.message || String(error),
        version: '',
        versionLocal: '',
        porDescargar: 0,
        bytesPendientes: 0,
        actualizado: false,
      };
    }
  }

  async sincronizar({ silencioso = false, analisis: analisisPrevio = null } = {}) {
    if (this.sincronizando) {
      throw new Error('Ya hay una actualización del modpack en curso.');
    }
    this.sincronizando = true;
    try {
      const analisis = analisisPrevio || (await this.analizar());
      const { manifiesto, pendientes } = analisis;
      const total = pendientes.reduce((s, a) => s + (a.tamano || 0), 0);
      let completado = 0;
      let bytesHechos = 0;
      let ultimoEmit = 0;

      const emitirProgreso = (mensaje, forzar = false) => {
        const ahora = Date.now();
        if (!forzar && ahora - ultimoEmit < 150) return;
        ultimoEmit = ahora;
        const porcentaje = total ? Math.min(100, Math.round((bytesHechos / total) * 100)) : 100;
        this.emit('progreso', {
          fase: 'modpack',
          mensaje,
          porcentaje,
          detalle: `${completado}/${pendientes.length} archivos`,
        });
      };

      if (!silencioso || pendientes.length > 0) {
        this.emit(
          'log',
          `[Modpack] Versión ${manifiesto.version || '?'}: ${pendientes.length} archivos por actualizar.\n`
        );
        emitirProgreso(
          pendientes.length
            ? `Actualizando modpack (0/${pendientes.length})...`
            : 'Modpack al día.',
          true
        );
      }

      await ejecutarConLimite(
        pendientes.map((archivo) => async () => {
          const destino = rutaSegura(this.dirJuego, this.rutaLocal(archivo.ruta));
          let anterior = 0;
          await descargar(archivo.url, destino, {
            sha256: archivo.sha256,
            tamano: archivo.tamano,
            intentos: 4,
            verificarSiExiste: false,
            onProgress: (recibido) => {
              bytesHechos += Math.max(0, recibido - anterior);
              anterior = recibido;
              emitirProgreso(`Actualizando modpack: ${path.basename(archivo.ruta)}`);
            },
          });
          completado++;
          emitirProgreso(`Actualizando modpack (${completado}/${pendientes.length})...`, true);
        }),
        4
      );

      bytesHechos = total;
      emitirProgreso('Aplicando cambios...', true);

      const rutasManifiesto = new Set(manifiesto.archivos.map((a) => a.ruta));
      const obsoletos = Object.keys(analisis.cache).filter((r) => !rutasManifiesto.has(r));
      let eliminados = 0;
      if (this.config.get('modpack.eliminarArchivosObsoletos')) {
        for (const ruta of obsoletos) {
          try {
            const candidatas = new Set([ruta, this.rutaLocal(ruta)]);
            let borrado = false;
            for (const relativa of candidatas) {
              const destino = rutaSegura(this.dirJuego, relativa);
              const stat = await fsp.stat(destino).catch(() => null);
              if (!stat) continue;
              await fsp.rm(destino, { force: true });
              borrado = true;
            }
            if (borrado) {
              eliminados++;
              this.emit('log', `[Modpack] Archivo eliminado: ${ruta}\n`);
            }
          } catch {
            // ignorar errores de borrado
          }
        }
      }

      const mapa = await this.aplicarTipoMapa();
      if (mapa.cambios > 0) {
        this.emit(
          'log',
          `[Modpack] Tipo de mapa ${mapa.tipoMapa === 'xaero' ? 'Xaero' : 'Diorama'}: ${mapa.cambios} mods ajustados.\n`
        );
      }

      await this.asegurarClienteMinecraft121();

      const nuevoCache = {};
      for (const archivo of manifiesto.archivos) {
        const destino = rutaSegura(this.dirJuego, this.rutaLocal(archivo.ruta));
        const stat = await fsp.stat(destino).catch(() => null);
        if (stat) {
          nuevoCache[archivo.ruta] = {
            tamano: archivo.tamano,
            mtimeMs: stat.mtimeMs,
            sha256: archivo.sha256,
          };
        }
      }
      await escribirJson(this.rutaEstado, {
        version: manifiesto.version || '',
        fecha: manifiesto.fecha || '',
        archivos: nuevoCache,
        ultimaSincronizacion: new Date().toISOString(),
      });

      const resultado = {
        ok: true,
        version: manifiesto.version || '',
        novedades: manifiesto.novedades || '',
        actualizados: pendientes.length,
        eliminados,
        bytesDescargados: total,
      };
      this.emit('progreso', {
        fase: 'modpack',
        mensaje: pendientes.length
          ? `Modpack actualizado a ${manifiesto.version || 'la última versión'}.`
          : 'El modpack ya está al día.',
        porcentaje: 100,
        detalle: formatearBytes(total),
      });
      this.emit('modpack:estado', await this.verificar());
      return resultado;
    } finally {
      this.sincronizando = false;
    }
  }
}

module.exports = { Modpack };
