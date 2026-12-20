#!/usr/bin/env node
'use strict';
/**
 * Publica una actualización del modpack Moroland en GitHub.
 *
 * - Sube al repositorio los archivos chicos (mods, configs, recursos, etc.).
 * - Sube los archivos grandes (por ejemplo mods de más de 100 MB) como
 *   "assets" de un GitHub Release, porque GitHub no acepta archivos > 100 MB
 *   en el repositorio.
 * - Genera manifest.json, que es lo que lee Moroland Launcher para
 *   sincronizar automáticamente el modpack.
 * - Hace commit y push.
 *
 * Uso:
 *   node tools/publicar-modpack.mjs --modpack "/ruta/a/instancias/Moroland" --novedades "Qué cambió"
 *
 * Opciones:
 *   --modpack <ruta>     Carpeta del modpack (instancia de Prism o carpeta minecraft)
 *   --repo <owner/repo>  Repositorio (por defecto lautiapetr2/moroland-modpack)
 *   --rama <rama>        Rama de git (por defecto main)
 *   --umbral <MB>        Tamaño desde el cual un archivo va a Releases (por defecto 40)
 *   --tag <tag>          Tag del Release de archivos grandes (por defecto recursos)
 *   --version <texto>    Versión del manifiesto (por defecto fecha y hora)
 *   --novedades <texto>  Texto de novedades que verán los jugadores
 *   --dry-run            Solo analiza y muestra qué haría; no escribe ni sube nada
 *   --no-push            Hace commit local pero no hace push
 *   --no-git             No toca git (solo sube archivos grandes y muestra el manifiesto)
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const ARGUMENTOS = process.argv.slice(2);
function arg(nombre, defecto = '') {
  const i = ARGUMENTOS.indexOf(`--${nombre}`);
  if (i === -1) return defecto;
  const valor = ARGUMENTOS[i + 1];
  if (!valor || valor.startsWith('--')) return true;
  return valor;
}
function tiene(nombre) {
  return ARGUMENTOS.includes(`--${nombre}`);
}

const MODPACK = path.resolve(
  String(arg('modpack', '/home/lautaro/.local/share/PrismLauncher/instances/Moroland'))
);
const REPO = String(arg('repo', 'lautiapetr2/moroland-modpack'));
const RAMA = String(arg('rama', 'main'));
const UMBRAL_MB = Number(arg('umbral', '40')) || 40;
const UMBRAL_BYTES = UMBRAL_MB * 1024 * 1024;
const TAG = String(arg('tag', 'recursos'));
const DRY_RUN = tiene('dry-run');
const NO_PUSH = tiene('no-push');
const NO_GIT = tiene('no-git');
const NOVEDADES = String(arg('novedades', '') || '');

const CARPETAS_GESTIONADAS = [
  'mods',
  'config',
  'defaultconfigs',
  'resourcepacks',
  'shaderpacks',
  'fancymenu_data',
  'tacz',
  'diorama',
  'dioramamaps',
  'CustomSkinLoader',
  'easy_npc',
  'emotes',
  'upscalepacks',
  'local',
  'schematics',
];
const ARCHIVOS_GESTIONADOS = ['icon.png'];

function ahoraVersion() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
const VERSION = String(arg('version', ahoraVersion()));

function ejecutar(comando, args, opciones = {}) {
  const r = spawnSync(comando, args, {
    encoding: 'utf8',
    stdio: opciones.heredar ? 'inherit' : 'pipe',
    ...opciones,
  });
  if (r.error) throw r.error;
  return r;
}

function sanitizarNombre(nombre) {
  return nombre.replace(/[^A-Za-z0-9._-]/g, '_');
}

async function hashSha256(ruta) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(ruta);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

async function listarArchivos(dir, base = dir) {
  const resultado = [];
  let entradas;
  try {
    entradas = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return resultado;
  }
  for (const entrada of entradas) {
    const completa = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      resultado.push(...(await listarArchivos(completa, base)));
    } else if (entrada.isFile()) {
      resultado.push(path.relative(base, completa).split(path.sep).join('/'));
    }
  }
  return resultado;
}

function log(texto = '') {
  console.log(texto);
}

async function main() {
  if (!fs.existsSync(MODPACK)) throw new Error(`No existe la carpeta del modpack: ${MODPACK}`);
  const tieneSubcarpetaMc = fs.existsSync(path.join(MODPACK, 'minecraft'));
  const prefijo = tieneSubcarpetaMc ? 'minecraft/' : '';
  const dirContenido = tieneSubcarpetaMc ? path.join(MODPACK, 'minecraft') : MODPACK;

  log('═'.repeat(64));
  log(` Moroland · Publicar modpack`);
  log('═'.repeat(64));
  log(`Carpeta:     ${MODPACK}`);
  log(`Contenido:   ${dirContenido}`);
  log(`Repositorio: ${REPO} (rama ${RAMA})`);
  log(`Versión:     ${VERSION}`);
  log(`Umbral:      ${UMBRAL_MB} MB (los más grandes van a Releases › ${TAG})`);
  log('');

  const archivosRelativos = [];
  for (const carpeta of CARPETAS_GESTIONADAS) {
    const completa = path.join(dirContenido, carpeta);
    if (!fs.existsSync(completa)) continue;
    for (const rel of await listarArchivos(completa)) {
      archivosRelativos.push(`${carpeta}/${rel}`);
    }
  }
  for (const archivo of ARCHIVOS_GESTIONADOS) {
    if (fs.existsSync(path.join(dirContenido, archivo))) archivosRelativos.push(archivo);
  }
  archivosRelativos.sort();

  if (archivosRelativos.length === 0) {
    throw new Error('No se encontraron archivos del modpack para publicar.');
  }

  const chicos = [];
  const grandes = [];
  let bytesChicos = 0;
  let bytesGrandes = 0;
  let procesados = 0;
  for (const rutaRel of archivosRelativos) {
    const rutaAbs = path.join(dirContenido, rutaRel);
    const stat = await fsp.stat(rutaAbs);
    if (stat.size === 0) continue;
    const sha256 = await hashSha256(rutaAbs);
    const entrada = { ruta: rutaRel, sha256, tamano: stat.size, rutaAbs };
    if (stat.size > UMBRAL_BYTES) {
      grandes.push(entrada);
      bytesGrandes += stat.size;
    } else {
      chicos.push(entrada);
      bytesChicos += stat.size;
    }
    procesados++;
    if (process.stdout.isTTY && procesados % 50 === 0) {
      process.stdout.write(`\r  Analizando archivos... ${procesados}/${archivosRelativos.length}`);
    }
  }
  if (process.stdout.isTTY && procesados >= 50) process.stdout.write('\r' + ' '.repeat(60) + '\r');

  const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
  log(`Archivos totales:  ${chicos.length + grandes.length}`);
  log(`  En el repositorio: ${chicos.length} (${mb(bytesChicos)})`);
  log(`  En Releases:       ${grandes.length} (${mb(bytesGrandes)})`);
  for (const g of grandes) log(`    - ${g.ruta} (${mb(g.tamano)})`);
  log('');

  if (DRY_RUN) {
    log('Modo --dry-run: no se modifica nada.');
    return;
  }

  // 1. Generar manifest.json (las URLs de los archivos grandes son deterministas)
  for (const g of grandes) {
    const nombreAsset = `${g.sha256.slice(0, 12)}-${sanitizarNombre(path.basename(g.ruta))}`;
    g.nombreAsset = nombreAsset;
    g.url = `https://github.com/${REPO}/releases/download/${TAG}/${encodeURIComponent(nombreAsset)}`;
  }
  const urlRaw = (ruta) =>
    `https://raw.githubusercontent.com/${REPO}/${RAMA}/${prefijo}${ruta.split('/').map(encodeURIComponent).join('/')}`;
  const manifiesto = {
    version: VERSION,
    nombre: 'Moroland',
    fecha: new Date().toISOString(),
    minecraft: '26.2',
    neoForge: '26.2.0.95',
    novedades: NOVEDADES,
    archivos: [
      ...chicos.map((c) => ({ ruta: c.ruta, sha256: c.sha256, tamano: c.tamano, url: urlRaw(c.ruta) })),
      ...grandes.map((g) => ({ ruta: g.ruta, sha256: g.sha256, tamano: g.tamano, url: g.url })),
    ].sort((a, b) => a.ruta.localeCompare(b.ruta)),
  };
  await fsp.writeFile(path.join(MODPACK, 'manifest.json'), JSON.stringify(manifiesto, null, 2), 'utf8');
  log(`Manifiesto escrito: ${path.join(MODPACK, 'manifest.json')} (${manifiesto.archivos.length} archivos)`);

  // 2. .gitignore (protege datos del jugador y archivos grandes)
  const lineasIgnorar = [
    '# Generado por Moroland Launcher: datos locales del jugador',
    '.freebuff/',
    '.tmp-test/',
    `${prefijo}saves/`,
    `${prefijo}logs/`,
    `${prefijo}screenshots/`,
    `${prefijo}crash-reports/`,
    `${prefijo}essential/`,
    `${prefijo}debug/`,
    `${prefijo}xaero/`,
    `${prefijo}XaeroWaypoints_BACKUP*/`,
    `${prefijo}downloads/`,
    `${prefijo}.cache/`,
    `${prefijo}.mixin.out/`,
    `${prefijo}options.txt`,
    `${prefijo}optionsof.txt`,
    `${prefijo}usercache.json`,
    `${prefijo}usernamecache.json`,
    `${prefijo}servers.dat`,
    `${prefijo}servers.dat_old`,
    `${prefijo}servers.essential.dat`,
    `${prefijo}realms_persistence.json`,
    `${prefijo}TrashSlotSaveState.json`,
    `${prefijo}create-startup-debug.log`,
    `${prefijo}debug-profile.json`,
    `${prefijo}command_history.txt`,
    `${prefijo}justzoom_instance_data/`,
    '',
    '# Archivos grandes: van a GitHub Releases (ver manifest.json)',
    ...grandes.map((g) => `/${prefijo}${g.ruta}`),
    '',
  ];
  await fsp.writeFile(path.join(MODPACK, '.gitignore'), lineasIgnorar.join('\n'), 'utf8');
  log('.gitignore actualizado.');

  // 3. Git: preparar el commit local (el push se hace más abajo)
  let listoParaSubir = false;
  if (!NO_GIT) {
    const esRepo = ejecutar('git', ['-C', MODPACK, 'rev-parse', '--is-inside-work-tree']);
    if (esRepo.status !== 0) {
      log('Inicializando repositorio git...');
      ejecutar('git', ['-C', MODPACK, 'init', '-b', RAMA], { heredar: true });
    } else {
      // Asegurar que la rama local se llame igual que la rama de publicación (por ejemplo main)
      ejecutar('git', ['-C', MODPACK, 'branch', '-M', RAMA]);
    }
    const remoto = ejecutar('git', ['-C', MODPACK, 'remote', 'get-url', 'origin']);
    if (remoto.status !== 0) {
      ejecutar('git', ['-C', MODPACK, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`], { heredar: true });
    } else if (remoto.stdout.trim() !== `https://github.com/${REPO}.git`) {
      ejecutar('git', ['-C', MODPACK, 'remote', 'set-url', 'origin', `https://github.com/${REPO}.git`]);
    }
    // Sacar del índice los archivos grandes si estaban rastreados
    if (grandes.length > 0) {
      const rutas = grandes.map((g) => `${prefijo}${g.ruta}`);
      ejecutar('git', ['-C', MODPACK, 'rm', '--cached', '--ignore-unmatch', '-r', '--', ...rutas]);
    }
    // Preparar solo lo que corresponde al modpack
    const agregar = ['.gitignore', 'manifest.json'];
    for (const carpeta of CARPETAS_GESTIONADAS) {
      if (fs.existsSync(path.join(dirContenido, carpeta))) agregar.push(`${prefijo}${carpeta}`);
    }
    for (const archivo of ARCHIVOS_GESTIONADOS) {
      if (fs.existsSync(path.join(dirContenido, archivo))) agregar.push(`${prefijo}${archivo}`);
    }
    const add = ejecutar('git', ['-C', MODPACK, 'add', '-A', '--', ...agregar]);
    if (add.status !== 0) {
      // Algunos archivos grandes ignorados pueden hacer fallar add -A; agregar carpeta por carpeta
      for (const ruta of agregar) ejecutar('git', ['-C', MODPACK, 'add', '-A', '--', ruta]);
    }
    // Verificar que TODOS los archivos chicos del manifiesto quedaron en el índice.
    // Si un .gitignore (global o dentro de una subcarpeta) los excluyó, forzarlos.
    const leerIndice = () =>
      new Set(
        ejecutar('git', ['-C', MODPACK, 'ls-files', '-z'])
          .stdout.split('\0')
          .filter(Boolean)
      );
    const esperados = ['manifest.json', '.gitignore', ...chicos.map((c) => `${prefijo}${c.ruta}`)];
    const enIndice = leerIndice();
    const faltantes = esperados.filter((r) => !enIndice.has(r));
    if (faltantes.length > 0) {
      log(`Forzando ${faltantes.length} archivos que un .gitignore excluía...`);
      for (let i = 0; i < faltantes.length; i += 200) {
        const lote = faltantes.slice(i, i + 200);
        const forzado = ejecutar('git', ['-C', MODPACK, 'add', '-f', '--', ...lote]);
        if (forzado.status !== 0) {
          throw new Error(`No se pudieron agregar ${lote.length} archivos al repositorio.`);
        }
      }
      const despues = leerIndice();
      const aunFaltan = faltantes.filter((r) => !despues.has(r));
      if (aunFaltan.length > 0) {
        throw new Error(
          `Faltan ${aunFaltan.length} archivos del modpack en git (por ejemplo: ${aunFaltan.slice(0, 5).join(', ')}).`
        );
      }
    }
    // Los archivos grandes nunca deben quedar rastreados en git.
    const rastreados = leerIndice();
    const grandesRastreados = grandes
      .map((g) => `${prefijo}${g.ruta}`)
      .filter((r) => rastreados.has(r));
    if (grandesRastreados.length > 0) {
      throw new Error(`Hay archivos grandes rastreados en git: ${grandesRastreados.join(', ')}`);
    }
    const estado = ejecutar('git', ['-C', MODPACK, 'status', '--porcelain']);
    const hayCambios = estado.stdout.trim().length > 0;
    if (hayCambios) {
      const commit = ejecutar('git', [
        '-C', MODPACK, 'commit', '-m', `Moroland ${VERSION}: actualizar modpack${NOVEDADES ? ` - ${NOVEDADES}` : ''}`,
      ], { heredar: true });
      if (commit.status !== 0) throw new Error('Falló el commit de git.');
    } else {
      log('No hay cambios para commitear.');
    }
    listoParaSubir = true;
  } else {
    log('Modo --no-git: no se hace commit ni push.');
  }

  const subir = () => {
    log(`Subiendo a GitHub (${REPO}, rama ${RAMA})...`);
    const push = ejecutar('git', ['-C', MODPACK, 'push', '-u', 'origin', RAMA, '--follow-tags'], { heredar: true });
    if (push.status !== 0) {
      const push2 = ejecutar('git', ['-C', MODPACK, 'push', '-u', 'origin', `HEAD:${RAMA}`], { heredar: true });
      if (push2.status !== 0) throw new Error('Falló el push a GitHub. Revisá permisos o el remoto.');
    }
  };
  const repositorioVacio = () => {
    const r = ejecutar('git', ['-C', MODPACK, 'ls-remote', '--heads', 'origin']);
    return r.status === 0 && r.stdout.trim().length === 0;
  };

  // 4. Subir archivos grandes como assets del Release.
  // GitHub no permite crear Releases en un repositorio vacío, así que si hace
  // falta se sube primero el commit con el contenido del repositorio.
  let yaSubido = false;
  if (grandes.length > 0) {
    if (listoParaSubir && !NO_PUSH && repositorioVacio()) {
      log(`El repositorio ${REPO} está vacío; subiendo primero el contenido...`);
      subir();
      yaSubido = true;
      log('');
    }
    log(`Verificando Release "${TAG}"...`);
    const vista = ejecutar('gh', ['release', 'view', TAG, '-R', REPO]);
    if (vista.status !== 0) {
      log(`Creando Release "${TAG}"...`);
      const creacion = ejecutar('gh', [
        'release', 'create', TAG, '-R', REPO,
        '--title', 'Recursos del modpack',
        '--notes', 'Archivos grandes del modpack Moroland (se descargan automáticamente desde el lanzador).',
      ], { heredar: true });
      if (creacion.status !== 0) throw new Error(`No se pudo crear el Release "${TAG}". Revisá "gh auth status".`);
    }
    const temporal = await fsp.mkdtemp(path.join(os.tmpdir(), 'moroland-assets-'));
    for (const g of grandes) {
      const copia = path.join(temporal, g.nombreAsset);
      try {
        await fsp.link(g.rutaAbs, copia).catch(async () => fsp.copyFile(g.rutaAbs, copia));
      } catch {
        await fsp.copyFile(g.rutaAbs, copia);
      }
      log(`Subiendo a Releases: ${g.ruta} → ${g.nombreAsset} (${mb(g.tamano)})...`);
      const subida = ejecutar('gh', ['release', 'upload', TAG, copia, '-R', REPO, '--clobber'], { heredar: true });
      if (subida.status !== 0) throw new Error(`Falló la subida de ${g.ruta}`);
      await fsp.rm(copia, { force: true });
    }
    await fsp.rm(temporal, { recursive: true, force: true }).catch(() => {});
    log('Archivos grandes subidos.');
    log('');
  }

  // 5. Push final del commit (si todavía no se subió)
  if (listoParaSubir && !NO_PUSH && !yaSubido) {
    subir();
    yaSubido = true;
  }
  if (listoParaSubir) {
    if (yaSubido) {
      log('');
      log('✔ Modpack publicado. Los jugadores recibirán la actualización al abrir el lanzador.');
    } else {
      log('Modo --no-push: commit local hecho, sin push.');
    }
  }
}

main().catch((error) => {
  console.error('\nERROR:', error.message || error);
  process.exit(1);
});
