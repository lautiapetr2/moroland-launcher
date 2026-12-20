'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const {
  asegurarDir,
  existe,
  descargar,
  obtenerJson,
  ejecutarConLimite,
  formatearBytes,
  leerJson,
  escribirJson,
  ejecutarComando,
  hashArchivo,
  tamanoArchivo,
  AGENTE,
} = require('./util');

const MANIFIESTOS_MOJANG = [
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json',
];

function contextoPlataforma() {
  const osNombre = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
  return {
    osNombre,
    osVersion: os.release(),
    arch: process.arch,
  };
}

function reglaCoincide(regla, ctx, features = {}) {
  if (regla.os) {
    if (regla.os.name && regla.os.name !== ctx.osNombre) return false;
    if (regla.os.arch) {
      const esperada = regla.os.arch;
      if (esperada === 'x86' && ctx.arch !== 'ia32') return false;
      if (esperada !== 'x86' && esperada !== ctx.arch) return false;
    }
    if (regla.os.version) {
      try {
        if (!new RegExp(regla.os.version).test(ctx.osVersion)) return false;
      } catch {
        return false;
      }
    }
  }
  if (regla.features) {
    for (const [clave, valor] of Object.entries(regla.features)) {
      if (Boolean(features[clave]) !== Boolean(valor)) return false;
    }
  }
  return true;
}

function permitida(rules, ctx, features) {
  if (!rules || rules.length === 0) return true;
  let permitir = false;
  for (const regla of rules) {
    if (reglaCoincide(regla, ctx, features)) permitir = regla.action === 'allow';
  }
  return permitir;
}

function rutaMaven(nombre) {
  const [coordenadas, extension = 'jar'] = nombre.split('@');
  const partes = coordenadas.split(':');
  const [grupo, artefacto, version, clasificador] = partes;
  const dir = grupo.replace(/\./g, '/');
  const archivo = `${artefacto}-${version}${clasificador ? '-' + clasificador : ''}.${extension}`;
  return { path: `${dir}/${artefacto}/${version}/${archivo}`, archivo, version, clasificador };
}

class Minecraft {
  constructor({ dirDatos, dirJuego, config, emit }) {
    this.dirDatos = dirDatos;
    this.dirJuego = dirJuego;
    this.config = config;
    this.emit = emit;
    this.versionMc = config.get('minecraft.version') || '26.2';
    this.versionNeo = config.get('minecraft.neoForge') || '26.2.0.95';
    this.idNeo = `neoforge-${this.versionNeo}`;
    this.procesos = new Set();
  }

  get dirVersiones() {
    return path.join(this.dirJuego, 'versions');
  }
  get dirBibliotecas() {
    return path.join(this.dirJuego, 'libraries');
  }
  get dirAssets() {
    return path.join(this.dirJuego, 'assets');
  }
  get dirNativos() {
    return path.join(this.dirJuego, 'nativos');
  }
  get rutaJsonMc() {
    return path.join(this.dirVersiones, this.versionMc, `${this.versionMc}.json`);
  }
  get rutaJarMc() {
    return path.join(this.dirVersiones, this.versionMc, `${this.versionMc}.jar`);
  }
  get rutaJsonNeo() {
    return path.join(this.dirVersiones, this.idNeo, `${this.idNeo}.json`);
  }
  get rutaInstaladorNeo() {
    return path.join(this.dirDatos, 'cache', `neoforge-${this.versionNeo}-installer.jar`);
  }

  async progreso(fase, mensaje, porcentaje, base = 0, span = 100) {
    this.emit('progreso', {
      fase,
      mensaje,
      porcentaje: Math.max(0, Math.min(100, Math.round(base + (porcentaje / 100) * span))),
    });
  }

  async estadoInstalacion() {
    const [jsonMcOk, jarMc, jsonNeo] = await Promise.all([
      existe(this.rutaJsonMc),
      existe(this.rutaJarMc),
      existe(this.rutaJsonNeo),
    ]);
    let assetsListos = false;
    if (jsonMcOk) {
      const jsonMc = await leerJson(this.rutaJsonMc, null);
      const idIndice = jsonMc?.assetIndex?.id || jsonMc?.assets;
      if (idIndice) {
        const idx = await leerJson(path.join(this.dirAssets, 'indexes', `${idIndice}.json`), null);
        assetsListos = Boolean(idx) && Object.keys(idx.objects || {}).length > 0;
      }
    }
    const jsonMc = jsonMcOk;
    return {
      base: jsonMc && jarMc,
      neoforge: jsonNeo,
      assets: assetsListos,
      lista: jsonMc && jarMc && jsonNeo && assetsListos,
      versionMc: this.versionMc,
      versionNeo: this.versionNeo,
    };
  }

  async obtenerVersionMojang() {
    let ultimoError;
    for (const url of MANIFIESTOS_MOJANG) {
      try {
        const manifiesto = await obtenerJson(url);
        const version = manifiesto.versions.find((v) => v.id === this.versionMc);
        if (!version) throw new Error(`La versión ${this.versionMc} no existe en Mojang.`);
        return version;
      } catch (error) {
        ultimoError = error;
      }
    }
    throw ultimoError || new Error('No se pudo consultar el manifiesto de Mojang.');
  }

  async asegurarDescargaBase({ java, onMensaje } = {}) {
    const emitir = onMensaje || ((m, p) => this.progreso('minecraft', m, p, 0, 45));

    // 1. Versión de Mojang
    emitir('Consultando versión de Minecraft...', 2);
    await asegurarDir(path.dirname(this.rutaJsonMc));
    let jsonMc = await leerJson(this.rutaJsonMc, null);
    if (!jsonMc || jsonMc.id !== this.versionMc) {
      const version = await this.obtenerVersionMojang();
      const datos = await obtenerJson(version.url);
      await escribirJson(this.rutaJsonMc, datos);
      jsonMc = datos;
    }

    const descargaCliente = jsonMc.downloads?.client;
    if (!descargaCliente) throw new Error('El JSON de Minecraft no tiene descarga de cliente.');
    emitir('Descargando Minecraft...', 8);
    await descargar(descargaCliente.url, this.rutaJarMc, {
      sha1: descargaCliente.sha1,
      tamano: descargaCliente.size,
      onProgress: (r, t) =>
        emitir(`Descargando Minecraft (${formatearBytes(r)} / ${formatearBytes(t || descargaCliente.size)})...`, 8 + (t ? (r / t) * 7 : 0)),
    });

    // 2. Bibliotecas de Minecraft
    const ctx = contextoPlataforma();
    const libs = (jsonMc.libraries || []).filter((l) => permitida(l.rules, ctx, {}));
    const tareasLibs = [];
    let totalLibsBytes = 0;
    for (const lib of libs) {
      let artefacto = lib.downloads?.artifact;
      let rutaRel;
      let url;
      let sha1;
      let tamano;
      if (artefacto?.url) {
        rutaRel = artefacto.path;
        url = artefacto.url;
        sha1 = artefacto.sha1;
        tamano = artefacto.size;
      } else {
        const maven = rutaMaven(lib.name);
        rutaRel = maven.path;
        url = `${(lib.url || 'https://libraries.minecraft.net/').replace(/\/?$/, '/')}${rutaRel}`;
      }
      if (!rutaRel || !url) continue;
      const destino = path.join(this.dirBibliotecas, rutaRel);
      tareasLibs.push({ url, destino, sha1, tamano });
      totalLibsBytes += tamano || 0;
    }
    let libsHechas = 0;
    let bytesLibs = 0;
    let ultimoEmit = 0;
    emitir('Descargando bibliotecas de Minecraft...', 16);
    await ejecutarConLimite(
      tareasLibs.map((t) => async () => {
        let anterior = 0;
        await descargar(t.url, t.destino, {
          sha1: t.sha1,
          tamano: t.tamano,
          confiarEnExistente: !t.sha1,
          onProgress: (r, total) => {
            bytesLibs += Math.max(0, r - anterior);
            anterior = r;
            const ahora = Date.now();
            if (ahora - ultimoEmit > 200) {
              ultimoEmit = ahora;
              const fraccion = totalLibsBytes ? Math.min(1, bytesLibs / totalLibsBytes) : libsHechas / Math.max(1, tareasLibs.length);
              emitir(
                `Descargando bibliotecas (${libsHechas + 1}/${tareasLibs.length})...`,
                16 + fraccion * 12
              );
            }
          },
        });
        libsHechas++;
      }),
      Math.min(12, Math.max(4, os.cpus().length))
    );

    // 3. Assets
    const indice = jsonMc.assetIndex;
    if (indice) {
      emitir('Descargando índice de recursos...', 29);
      const rutaIndice = path.join(this.dirAssets, 'indexes', `${indice.id}.json`);
      await descargar(indice.url, rutaIndice, { sha1: indice.sha1, tamano: indice.size });
      const datosIndice = await leerJson(rutaIndice, null);
      if (!datosIndice) throw new Error('No se pudo leer el índice de recursos.');
      const objetos = Object.values(datosIndice.objects || {});
      const pendientes = [];
      let totalPendiente = 0;
      for (const obj of objetos) {
        const destino = path.join(this.dirAssets, 'objects', obj.hash.slice(0, 2), obj.hash);
        const actual = await tamanoArchivo(destino);
        if (actual === obj.size) continue;
        pendientes.push({ obj, destino });
        totalPendiente += obj.size || 0;
      }
      let completado = 0;
      let bytesAssets = 0;
      let ultimoEmitA = 0;
      emitir(
        pendientes.length
          ? `Descargando recursos (${pendientes.length} archivos, ${formatearBytes(totalPendiente)})...`
          : 'Recursos de Minecraft al día.',
        30
      );
      await ejecutarConLimite(
        pendientes.map(({ obj, destino }) => async () => {
          const url = `https://resources.download.minecraft.net/${obj.hash.slice(0, 2)}/${obj.hash}`;
          let anterior = 0;
          await descargar(url, destino, {
            sha1: obj.hash,
            tamano: obj.size,
            onProgress: (r) => {
              bytesAssets += Math.max(0, r - anterior);
              anterior = r;
              const ahora = Date.now();
              if (ahora - ultimoEmitA > 250) {
                ultimoEmitA = ahora;
                const fraccion = totalPendiente ? Math.min(1, bytesAssets / totalPendiente) : completado / Math.max(1, pendientes.length);
                emitir(`Recursos de Minecraft (${formatearBytes(bytesAssets)} / ${formatearBytes(totalPendiente)})...`, 30 + fraccion * 12);
              }
            },
          });
          completado++;
        }),
        Math.min(24, Math.max(8, os.cpus().length * 2))
      );
    }

    // 4. Configuración de registro (log4j)
    const archivoLog = jsonMc.logging?.client?.file;
    if (archivoLog?.url) {
      const rutaLog = path.join(this.dirAssets, 'log_configs', archivoLog.id);
      await descargar(archivoLog.url, rutaLog, { sha1: archivoLog.sha1, tamano: archivoLog.size });
    }

    return jsonMc;
  }

  async asegurarNeoForge({ java, onMensaje } = {}) {
    const emitir = onMensaje || ((m, p) => this.progreso('neoforge', m, p, 45, 45));
    if (await existe(this.rutaJsonNeo)) {
      emitir('NeoForge ya está instalado.', 100);
      return;
    }
    emitir(`Descargando instalador de NeoForge ${this.versionNeo}...`, 2);
    const url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${this.versionNeo}/neoforge-${this.versionNeo}-installer.jar`;
    await asegurarDir(path.dirname(this.rutaInstaladorNeo));
    if (!(await existe(this.rutaInstaladorNeo))) {
      await descargar(url, this.rutaInstaladorNeo, {
        onProgress: (r, t) =>
          emitir(`Descargando instalador de NeoForge (${formatearBytes(r)}${t ? ` / ${formatearBytes(t)}` : ''})...`, 2 + (t ? (r / t) * 8 : 0)),
      });
    }

    await asegurarDir(this.dirJuego);
    const perfiles = path.join(this.dirJuego, 'launcher_profiles.json');
    if (!(await existe(perfiles))) {
      await escribirJson(perfiles, { profiles: {} });
    }

    emitir('Instalando NeoForge (puede tardar unos minutos)...', 15);
    let acumulado = '';
    let ultimoLog = Date.now();
    await ejecutarComando(java, ['-jar', this.rutaInstaladorNeo, '--installClient', this.dirJuego], {
      cwd: this.dirJuego,
      nombre: 'Instalador de NeoForge',
      onSalida: (texto) => {
        acumulado += texto;
        if (acumulado.includes('\n')) {
          const lineas = acumulado.split('\n');
          acumulado = lineas.pop() || '';
          for (const linea of lineas) {
            if (linea.trim()) this.emit('log', `[NeoForge] ${linea}\n`);
          }
        }
        if (Date.now() - ultimoLog > 800) {
          ultimoLog = Date.now();
          emitir('Instalando NeoForge (extrayendo y aplicando parches)...', 60);
        }
      },
    });
    if (acumulado.trim()) this.emit('log', `[NeoForge] ${acumulado.trim()}\n`);
    if (!(await existe(this.rutaJsonNeo))) {
      throw new Error('NeoForge no generó el archivo de versión. Revisá la consola.');
    }
    emitir('NeoForge instalado.', 100);
  }

  async asegurarInstalacion({ java, forzarNeo = false } = {}) {
    if (forzarNeo) await fsp.rm(this.rutaJsonNeo, { force: true }).catch(() => {});
    const jsonMc = await this.asegurarDescargaBase({ java });
    await this.asegurarNeoForge({ java });
    return jsonMc;
  }

  evaluarArgumentos(lista, ctx, features, reemplazos) {
    const resultado = [];
    const sustituir = (valor) =>
      String(valor).replace(/\$\{([^}]+)\}/g, (original, clave) =>
        clave in reemplazos ? reemplazos[clave] : original
      );
    for (const entrada of lista || []) {
      if (typeof entrada === 'string') {
        resultado.push(sustituir(entrada));
      } else if (entrada && typeof entrada === 'object') {
        if (!permitida(entrada.rules, ctx, features)) continue;
        const valores = Array.isArray(entrada.value) ? entrada.value : [entrada.value];
        for (const v of valores) if (v != null) resultado.push(sustituir(v));
      }
    }
    return resultado;
  }

  recopilarBibliotecas(jsonMc, jsonNeo, ctx) {
    const mapa = new Map();
    for (const lib of [...(jsonMc.libraries || []), ...(jsonNeo.libraries || [])]) {
      if (!permitida(lib.rules, ctx, {})) continue;
      let rutaRel;
      let url;
      let sha1;
      let tamano;
      const artefacto = lib.downloads?.artifact;
      if (artefacto?.url) {
        rutaRel = artefacto.path;
        url = artefacto.url;
        sha1 = artefacto.sha1;
        tamano = artefacto.size;
      } else {
        const maven = rutaMaven(lib.name);
        rutaRel = maven.path;
        url = `${(lib.url || 'https://libraries.minecraft.net/').replace(/\/?$/, '/')}${rutaRel}`;
      }
      if (!rutaRel) continue;
      mapa.set(rutaRel, { ...lib, rutaRel, url, sha1, tamano });
    }
    // Nota: el cliente parcheado y el universal de NeoForge NO van en el classpath de la JVM.
    // FancyModLoader los descubre en libraryDirectory y los carga en su propia capa.
    return [...mapa.values()];
  }

  async construirLanzamiento({ cuenta }) {
    const jsonMc = await leerJson(this.rutaJsonMc, null);
    const jsonNeo = await leerJson(this.rutaJsonNeo, null);
    if (!jsonMc || !jsonNeo) throw new Error('Minecraft o NeoForge no están instalados.');
    const ctx = contextoPlataforma();

    const resolucionActiva = Boolean(this.config.get('pantalla.resolucionPersonalizada'));
    const features = {
      is_demo_user: false,
      has_custom_resolution: resolucionActiva,
      has_quick_plays_support: false,
      is_quick_play_singleplayer: false,
      is_quick_play_multiplayer: false,
      is_quick_play_realms: false,
    };

    const libs = this.recopilarBibliotecas(jsonMc, jsonNeo, ctx);
    const classpath = [...libs.map((l) => path.join(this.dirBibliotecas, l.rutaRel)), this.rutaJarMc];
    for (const ruta of classpath) {
      if (!fs.existsSync(ruta)) {
        throw new Error(`Falta una biblioteca: ${path.basename(ruta)}. Volvé a instalar desde Ajustes.`);
      }
    }

    const archivoLog = jsonMc.logging?.client?.file;
    const rutaLog = archivoLog ? path.join(this.dirAssets, 'log_configs', archivoLog.id) : '';
    const ancho = Number(this.config.get('pantalla.ancho')) || 1280;
    const alto = Number(this.config.get('pantalla.alto')) || 720;

    const esOffline = cuenta.tipo === 'offline';
    const reemplazos = {
      auth_player_name: cuenta.nombre,
      version_name: this.idNeo,
      game_directory: this.dirJuego,
      assets_root: this.dirAssets,
      assets_index_name: jsonMc.assetIndex?.id || jsonMc.assets || '32',
      auth_uuid: (cuenta.uuid || '').replace(/-/g, ''),
      auth_access_token: cuenta.accessTokenMc || (esOffline ? '0' : ''),
      clientid: 'moroland-launcher',
      auth_xuid: cuenta.xuid || '0',
      user_type: esOffline ? 'legacy' : 'msa',
      version_type: 'Moroland',
      natives_directory: this.dirNativos,
      launcher_name: 'MorolandLauncher',
      launcher_version: '1.0.0',
      classpath: classpath.join(path.delimiter),
      library_directory: this.dirBibliotecas,
      classpath_separator: path.delimiter,
      resolution_width: String(ancho),
      resolution_height: String(alto),
    };
    if (archivoLog && rutaLog) {
      reemplazos.game_assets_root = this.dirAssets;
    }

    const argsJvmBase = jsonMc.arguments?.jvm || [];
    const argsJvmNeo = jsonNeo.arguments?.jvm || [];
    const argsJuegoBase = jsonMc.arguments?.game || [];
    const argsJuegoNeo = jsonNeo.arguments?.game || [];

    const jvmNeo = this.evaluarArgumentos(argsJvmNeo, ctx, features, reemplazos);
    const jvmBase = this.evaluarArgumentos(argsJvmBase, ctx, features, reemplazos);
    const juego = [
      ...this.evaluarArgumentos(argsJuegoBase, ctx, features, reemplazos),
      ...this.evaluarArgumentos(argsJuegoNeo, ctx, features, reemplazos),
    ];

    const memoriaMin = Number(this.config.get('rendimiento.ramMinimaMB')) || 1024;
    const memoriaMax = Math.max(memoriaMin, Number(this.config.get('rendimiento.ramMaximaMB')) || 4096);
    const propios = [`-Xms${memoriaMin}M`, `-Xmx${memoriaMax}M`];
    const recolector = this.config.get('rendimiento.recolector') || 'zgc';
    if (recolector === 'zgc') propios.push('-XX:+UseZGC');
    else if (recolector === 'g1') {
      propios.push(
        '-XX:+UseG1GC',
        '-XX:G1NewSizePercent=20',
        '-XX:G1ReservePercent=20',
        '-XX:MaxGCPauseMillis=50',
        '-XX:G1HeapRegionSize=32M'
      );
    }
    if (this.config.get('rendimiento.optimizarJvm')) {
      propios.push('-XX:+AlwaysPreTouch', '-XX:+UseStringDeduplication');
      if (!propios.includes('-XX:+UseCompactObjectHeaders')) propios.push('-XX:+UseCompactObjectHeaders');
    }
    const extra = String(this.config.get('rendimiento.argumentosJvmExtra') || '').trim();
    if (extra) {
      const partes = extra.match(/"[^"]*"|\S+/g) || [];
      for (const parte of partes) propios.push(parte.replace(/^"|"$/g, ''));
    }

    const args = [
      ...propios,
      ...jvmNeo,
      ...jvmBase,
      jsonNeo.mainClass || jsonMc.mainClass,
      ...juego,
    ];

    // Asegurar carpetas de nativos que usan los argumentos de LWJGL/JNA
    for (const sub of ['java', 'jna', 'lwjgl', 'netty']) {
      await asegurarDir(path.join(this.dirNativos, sub));
    }

    return {
      args,
      clasePrincipal: jsonNeo.mainClass || jsonMc.mainClass,
      classpath,
      rutaLog,
      jsonMc,
      jsonNeo,
    };
  }

  async lanzar({ java, cuenta }) {
    const lanzamiento = await this.construirLanzamiento({ cuenta });
    const args = [...lanzamiento.args];
    if (lanzamiento.rutaLog && fs.existsSync(lanzamiento.rutaLog)) {
      args.unshift(`-Dlog4j.configurationFile=${lanzamiento.rutaLog}`);
    }
    args.unshift('-Dminecraft.launcher.brand=MorolandLauncher', '-Dminecraft.launcher.version=1.0.0');

    this.emit('juego:iniciando', {
      comando: `"${java}" ${args.map((a) => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`,
      directorio: this.dirJuego,
    });

    const proceso = spawn(java, args, {
      cwd: this.dirJuego,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    this.procesos.add(proceso);

    const enviarLineas = (texto, flujo) => {
      this.emit('log', texto);
      this.emit('juego:salida', { texto, flujo });
    };
    let restanteOut = '';
    proceso.stdout.on('data', (d) => {
      const texto = d.toString();
      enviarLineas(texto, 'stdout');
      restanteOut += texto;
      const lineas = restanteOut.split('\n');
      restanteOut = lineas.pop() || '';
      for (const linea of lineas) this.analizarLinea(linea);
    });
    let restanteErr = '';
    proceso.stderr.on('data', (d) => {
      const texto = d.toString();
      enviarLineas(texto, 'stderr');
      restanteErr += texto;
      const lineas = restanteErr.split('\n');
      restanteErr = lineas.pop() || '';
      for (const linea of lineas) this.analizarLinea(linea);
    });
    proceso.on('error', (error) => {
      this.procesos.delete(proceso);
      this.emit('juego:error', { mensaje: `No se pudo iniciar el juego: ${error.message}` });
    });
    proceso.on('close', (codigo, senal) => {
      this.procesos.delete(proceso);
      this.emit('juego:fin', { codigo, senal });
    });
    return { pid: proceso.pid };
  }

  analizarLinea(linea) {
    // Detecta el momento en que la ventana del juego ya está abierta
    if (/Setting user:|Created: .*minecraft:textures|LWJGL Version|Backend library|Sound engine started|OpenAL initialized|Narrator library/i.test(linea)) {
      this.emit('juego:ventana', { linea });
    }
  }

  detenerJuego() {
    for (const proceso of this.procesos) {
      try {
        proceso.kill();
      } catch {
        // ignorar
      }
    }
  }

  async verificarArchivosFaltantes() {
    const jsonMc = await leerJson(this.rutaJsonMc, null);
    const jsonNeo = await leerJson(this.rutaJsonNeo, null);
    if (!jsonMc || !jsonNeo) return { faltan: true, detalle: 'Instalación base incompleta' };
    const ctx = contextoPlataforma();
    const libs = this.recopilarBibliotecas(jsonMc, jsonNeo, ctx);
    const faltantes = [];
    for (const lib of libs) {
      if (!(await existe(path.join(this.dirBibliotecas, lib.rutaRel)))) faltantes.push(lib.rutaRel);
    }
    if (!(await existe(this.rutaJarMc))) faltantes.push(`${this.versionMc}.jar`);
    return { faltan: faltantes.length > 0, detalle: faltantes.slice(0, 5).join(', '), cantidad: faltantes.length };
  }
}

module.exports = { Minecraft, contextoPlataforma, permitida };
