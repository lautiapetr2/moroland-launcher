'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { spawn } = require('child_process');

const AGENTE = 'MorolandLauncher/1.0 (+https://github.com/lautiapetr2/moroland-launcher)';

async function asegurarDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function existe(ruta) {
  try {
    await fsp.access(ruta);
    return true;
  } catch {
    return false;
  }
}

async function leerJson(ruta, valorPorDefecto = null) {
  try {
    const texto = await fsp.readFile(ruta, 'utf8');
    return JSON.parse(texto);
  } catch {
    return valorPorDefecto;
  }
}

async function escribirJson(ruta, datos) {
  await asegurarDir(path.dirname(ruta));
  const temporal = ruta + '.tmp';
  await fsp.writeFile(temporal, JSON.stringify(datos, null, 2), 'utf8');
  await fsp.rename(temporal, ruta);
}

async function hashArchivo(ruta, algoritmo = 'sha256') {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algoritmo);
    const flujo = fs.createReadStream(ruta);
    flujo.on('error', reject);
    flujo.on('data', (trozo) => hash.update(trozo));
    flujo.on('end', () => resolve(hash.digest('hex')));
  });
}

async function tamanoArchivo(ruta) {
  try {
    const st = await fsp.stat(ruta);
    return st.size;
  } catch {
    return -1;
  }
}

async function obtenerJson(url, opciones = {}) {
  const respuesta = await fetch(url, {
    ...opciones,
    headers: {
      'User-Agent': AGENTE,
      Accept: 'application/json',
      ...(opciones.headers || {}),
    },
  });
  if (!respuesta.ok) {
    const error = new Error(`HTTP ${respuesta.status} al consultar ${url}`);
    error.status = respuesta.status;
    throw error;
  }
  return respuesta.json();
}

/**
 * Descarga un archivo con verificación de hash, reintentos y progreso.
 * opciones: { sha1, sha256, tamano, onProgress, intentos, verificarSiExiste }
 */
async function descargar(url, destino, opciones = {}) {
  const {
    sha1,
    sha256,
    tamano,
    onProgress,
    intentos = 3,
    verificarSiExiste = true,
  } = opciones;

  await asegurarDir(path.dirname(destino));

  if (verificarSiExiste && (await existe(destino))) {
    const actual = await tamanoArchivo(destino);
    if (tamano == null || actual === tamano) {
      if (sha1) {
        if ((await hashArchivo(destino, 'sha1')) === sha1.toLowerCase()) return destino;
      } else if (sha256) {
        if ((await hashArchivo(destino, 'sha256')) === sha256.toLowerCase()) return destino;
      } else if (tamano != null || opciones.confiarEnExistente) {
        return destino;
      }
    }
  }

  const temporal = `${destino}.part`;
  let ultimoError;
  for (let intento = 1; intento <= intentos; intento++) {
    try {
      const respuesta = await fetch(url, {
        headers: { 'User-Agent': AGENTE },
        redirect: 'follow',
      });
      if (!respuesta.ok || !respuesta.body) {
        throw new Error(`HTTP ${respuesta.status}`);
      }
      const total = Number(respuesta.headers.get('content-length')) || tamano || 0;
      let recibido = 0;
      const hash = sha1
        ? crypto.createHash('sha1')
        : sha256
          ? crypto.createHash('sha256')
          : null;

      const contador = new Transform({
        transform(trozo, _enc, cb) {
          recibido += trozo.length;
          if (hash) hash.update(trozo);
          if (onProgress) onProgress(recibido, total);
          cb(null, trozo);
        },
      });

      await pipeline(Readable.fromWeb(respuesta.body), contador, fs.createWriteStream(temporal));

      if (tamano != null && recibido !== tamano) {
        throw new Error(`Tamaño incorrecto (${recibido} en vez de ${tamano})`);
      }
      if (sha1 && hash.digest('hex') !== sha1.toLowerCase()) {
        throw new Error('Hash SHA-1 incorrecto');
      }
      if (sha256) {
        const calculado = hash.digest('hex');
        if (calculado !== sha256.toLowerCase()) {
          throw new Error('Hash SHA-256 incorrecto');
        }
      }
      await fsp.rename(temporal, destino);
      return destino;
    } catch (error) {
      ultimoError = error;
      await fsp.rm(temporal, { force: true }).catch(() => {});
      if (intento < intentos) {
        await new Promise((r) => setTimeout(r, 1200 * intento));
      }
    }
  }
  throw new Error(`No se pudo descargar ${path.basename(destino)}: ${ultimoError?.message || ultimoError}`);
}

/**
 * Ejecuta tareas asíncronas con un límite de concurrencia.
 * tareas: array de funciones que devuelven promesas.
 */
async function ejecutarConLimite(tareas, limite = 8) {
  let indice = 0;
  const errores = [];
  async function trabajador() {
    while (true) {
      const actual = indice++;
      if (actual >= tareas.length) return;
      try {
        await tareas[actual]();
      } catch (error) {
        errores.push(error);
      }
    }
  }
  const cantidad = Math.min(Math.max(limite, 1), tareas.length || 1);
  await Promise.all(Array.from({ length: cantidad }, trabajador));
  if (errores.length) throw errores[0];
}

function formatearBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const unidades = ['B', 'KB', 'MB', 'GB'];
  let valor = bytes;
  let i = 0;
  while (valor >= 1024 && i < unidades.length - 1) {
    valor /= 1024;
    i++;
  }
  return `${valor.toFixed(valor >= 10 || i === 0 ? 0 : 1)} ${unidades[i]}`;
}

function ejecutarComando(comando, args, opciones = {}) {
  return new Promise((resolve, reject) => {
    const proceso = spawn(comando, args, {
      cwd: opciones.cwd,
      env: { ...process.env, ...(opciones.env || {}) },
      windowsHide: true,
    });
    let salida = '';
    let errores = '';
    proceso.stdout?.on('data', (d) => {
      const texto = d.toString();
      salida += texto;
      if (opciones.onSalida) opciones.onSalida(texto);
    });
    proceso.stderr?.on('data', (d) => {
      const texto = d.toString();
      errores += texto;
      if (opciones.onSalida) opciones.onSalida(texto);
    });
    proceso.on('error', reject);
    proceso.on('close', (codigo) => {
      if (codigo === 0 || opciones.aceptarCodigo) {
        resolve({ codigo, salida, errores });
      } else {
        const error = new Error(
          `${opciones.nombre || path.basename(comando)} terminó con código ${codigo}: ${(errores || salida).slice(-500)}`
        );
        error.codigo = codigo;
        error.salida = salida;
        error.errores = errores;
        reject(error);
      }
    });
  });
}

function rutaSegura(dentroDe, rutaRelativa) {
  const base = path.resolve(dentroDe);
  const completa = path.resolve(base, rutaRelativa);
  if (completa !== base && !completa.startsWith(base + path.sep)) {
    throw new Error(`Ruta no permitida: ${rutaRelativa}`);
  }
  return completa;
}

module.exports = {
  AGENTE,
  asegurarDir,
  existe,
  leerJson,
  escribirJson,
  hashArchivo,
  tamanoArchivo,
  obtenerJson,
  descargar,
  ejecutarConLimite,
  formatearBytes,
  ejecutarComando,
  rutaSegura,
};
