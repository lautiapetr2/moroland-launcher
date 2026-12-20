'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const tar = require('tar');
const { asegurarDir, existe, descargar, ejecutarComando, leerJson, escribirJson, formatearBytes } = require('./util');

function nombreArchivoJava() {
  return process.platform === 'win32' ? 'java.exe' : 'java';
}

function versionJavaValida(texto) {
  const coincidencia = texto.match(/version "(\d+)(?:\.(\d+))?/i) || texto.match(/openjdk (\d+)/i);
  if (!coincidencia) return 0;
  const mayor = Number(coincidencia[1]);
  if (mayor === 1) return Number(coincidencia[2]) || 0;
  return mayor;
}

async function obtenerVersionJava(rutaJava) {
  try {
    const { salida, errores } = await ejecutarComando(rutaJava, ['-version'], { nombre: 'java' });
    return versionJavaValida(`${salida}\n${errores}`);
  } catch {
    return 0;
  }
}

async function buscarJavaEnCarpeta(carpeta, profundidad = 0) {
  if (profundidad > 6) return null;
  let entradas;
  try {
    entradas = await fsp.readdir(carpeta, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entrada of entradas) {
    const completa = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) {
      const encontrada = await buscarJavaEnCarpeta(completa, profundidad + 1);
      if (encontrada) return encontrada;
    } else if (entrada.name === nombreArchivoJava() && path.basename(path.dirname(completa)) === 'bin') {
      return completa;
    }
  }
  return null;
}

async function buscarEnSistema(versionMinima) {
  const candidatos = [];
  const nombre = nombreArchivoJava();
  if (process.env.JAVA_HOME) candidatos.push(path.join(process.env.JAVA_HOME, 'bin', nombre));
  if (process.env.MOROLAND_JAVA) candidatos.push(process.env.MOROLAND_JAVA);
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (!base) continue;
      for (const fabricante of ['Eclipse Adoptium', 'Java', 'Microsoft', 'BellSoft', 'Zulu']) {
        const dir = path.join(base, fabricante);
        if (await existe(dir)) {
          const encontrada = await buscarJavaEnCarpeta(dir, 3);
          if (encontrada) candidatos.push(encontrada);
        }
      }
    }
  } else {
    candidatos.push('/usr/lib/jvm/java-25-openjdk/bin/java');
    candidatos.push('/usr/lib/jvm/java-25-openjdk-amd64/bin/java');
    try {
      const jvms = await fsp.readdir('/usr/lib/jvm');
      for (const jvm of jvms) candidatos.push(`/usr/lib/jvm/${jvm}/bin/java`);
    } catch {
      // sin /usr/lib/jvm
    }
  }
  const rutaPath = (process.env.PATH || '').split(path.delimiter).map((p) => path.join(p, nombre));
  candidatos.push(...rutaPath);

  for (const candidato of candidatos) {
    if (!(await existe(candidato))) continue;
    const version = await obtenerVersionJava(candidato);
    if (version >= versionMinima) return { ruta: candidato, version };
  }
  return null;
}

/**
 * Encuentra o descarga un Java (Temurin JRE) con la versión requerida.
 */
async function asegurarJava({ dirDatos, config, emit }) {
  const versionMinima = Number(config.get('minecraft.javaMayor')) || 25;
  const personalizada = (config.get('java').rutaPersonalizada || '').trim();
  if (personalizada) {
    const version = await obtenerVersionJava(personalizada);
    if (version >= versionMinima) return { ruta: personalizada, version, origen: 'personalizado' };
    emit('log', `[Java] La ruta personalizada no es compatible (Java ${version || '?'}, se necesita ${versionMinima}).\n`);
  }

  // Java descargado por el lanzador
  const dirRuntime = path.join(dirDatos, 'runtime');
  const registro = await leerJson(path.join(dirRuntime, 'java.json'), null);
  if (registro?.ruta && (await existe(registro.ruta))) {
    const version = await obtenerVersionJava(registro.ruta);
    if (version >= versionMinima) return { ruta: registro.ruta, version, origen: 'lanzador' };
  } else if (await existe(dirRuntime)) {
    const encontrada = await buscarJavaEnCarpeta(dirRuntime, 0);
    if (encontrada) {
      const version = await obtenerVersionJava(encontrada);
      if (version >= versionMinima) {
        await escribirJson(path.join(dirRuntime, 'java.json'), { ruta: encontrada, version });
        return { ruta: encontrada, version, origen: 'lanzador' };
      }
    }
  }

  // Java del sistema
  const sistema = await buscarEnSistema(versionMinima);
  if (sistema) return { ...sistema, origen: 'sistema' };

  // Descargar Temurin
  emit('progreso', { fase: 'java', mensaje: `Descargando Java ${versionMinima}...`, porcentaje: 0 });
  const sistemaOperativo = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const arquitectura = process.arch === 'arm64' ? 'aarch64' : process.arch === 'ia32' ? 'x86' : 'x64';
  if (process.platform === 'darwin') {
    throw new Error(`No se encontró Java ${versionMinima}. Instalalo manualmente y elegí la ruta en Ajustes.`);
  }
  const url = `https://api.adoptium.net/v3/binary/latest/${versionMinima}/ga/${sistemaOperativo}/${arquitectura}/jre/hotspot/normal/eclipse`;
  await asegurarDir(dirRuntime);
  const archivo = path.join(
    dirRuntime,
    process.platform === 'win32' ? `temurin-${versionMinima}-jre.zip` : `temurin-${versionMinima}-jre.tar.gz`
  );
  let ultimoPorcentaje = -1;
  await descargar(url, archivo, {
    intentos: 3,
    onProgress: (recibido, total) => {
      const porcentaje = total ? Math.round((recibido / total) * 100) : 0;
      if (porcentaje !== ultimoPorcentaje) {
        ultimoPorcentaje = porcentaje;
        emit('progreso', {
          fase: 'java',
          mensaje: `Descargando Java ${versionMinima} (${formatearBytes(recibido)}${total ? ` / ${formatearBytes(total)}` : ''})...`,
          porcentaje: total ? Math.round(porcentaje * 0.9) : 0,
        });
      }
    },
  });

  emit('progreso', { fase: 'java', mensaje: 'Extrayendo Java...', porcentaje: 92 });
  const dirExtraccion = path.join(dirRuntime, `jre-${versionMinima}`);
  await asegurarDir(dirExtraccion);
  if (archivo.endsWith('.zip')) {
    const zip = new AdmZip(archivo);
    zip.extractAllTo(dirExtraccion, true);
  } else {
    await tar.x({ file: archivo, cwd: dirExtraccion, strict: false });
  }
  const java = await buscarJavaEnCarpeta(dirExtraccion, 0);
  if (!java) throw new Error('No se pudo encontrar el ejecutable de Java después de extraerlo.');
  if (process.platform !== 'win32') {
    await fsp.chmod(java, 0o755).catch(() => {});
  }
  const version = await obtenerVersionJava(java);
  await escribirJson(path.join(dirRuntime, 'java.json'), { ruta: java, version });
  await fsp.rm(archivo, { force: true }).catch(() => {});
  emit('progreso', { fase: 'java', mensaje: `Java ${version} listo.`, porcentaje: 100 });
  return { ruta: java, version, origen: 'lanzador' };
}

async function estadoJava({ dirDatos, config }) {
  const versionMinima = Number(config.get('minecraft.javaMayor')) || 25;
  const personalizada = (config.get('java').rutaPersonalizada || '').trim();
  if (personalizada && (await existe(personalizada))) {
    const version = await obtenerVersionJava(personalizada);
    return { ruta: personalizada, version, valido: version >= versionMinima, origen: 'personalizado', versionMinima };
  }
  const dirRuntime = path.join(dirDatos, 'runtime');
  const registro = await leerJson(path.join(dirRuntime, 'java.json'), null);
  if (registro?.ruta && (await existe(registro.ruta))) {
    const version = await obtenerVersionJava(registro.ruta);
    if (version >= versionMinima) return { ruta: registro.ruta, version, valido: true, origen: 'lanzador', versionMinima };
  }
  const sistema = await buscarEnSistema(versionMinima);
  if (sistema) return { ...sistema, valido: true, origen: 'sistema', versionMinima };
  return { ruta: '', version: 0, valido: false, origen: 'ninguno', versionMinima };
}

module.exports = { asegurarJava, estadoJava };
