'use strict';

const fsp = require('fs').promises;
const path = require('path');
const {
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

  async archivoAlDia(archivo, cache) {
    const destino = rutaSegura(this.dirJuego, archivo.ruta);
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
          const destino = rutaSegura(this.dirJuego, archivo.ruta);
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
            const destino = rutaSegura(this.dirJuego, ruta);
            await fsp.rm(destino, { force: true });
            eliminados++;
            this.emit('log', `[Modpack] Archivo eliminado: ${ruta}\n`);
          } catch {
            // ignorar errores de borrado
          }
        }
      }

      const nuevoCache = {};
      for (const archivo of manifiesto.archivos) {
        const destino = rutaSegura(this.dirJuego, archivo.ruta);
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
