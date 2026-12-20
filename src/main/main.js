'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu, safeStorage, clipboard, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Config } = require('./config');
const { Autenticacion } = require('./auth');
const { asegurarJava, estadoJava } = require('./java');
const { Minecraft } = require('./minecraft');
const { Modpack } = require('./modpack');
const { Actualizador } = require('./updater');

const NOMBRE_APP = 'Moroland Launcher';
app.setName(NOMBRE_APP);

// Evita múltiples instancias del lanzador
const bloqueo = app.requestSingleInstanceLock();
if (!bloqueo) {
  app.quit();
}

let ventana = null;
let config = null;
let auth = null;
let mc = null;
let modpack = null;
let actualizador = null;
let lanzando = false;
let juegoEnEjecucion = false;
let dirDatos = '';
const consola = [];
const MAX_CONSOLA = 4000;

function resolverDirDatos() {
  if (process.env.MOROLAND_DATA) return path.resolve(process.env.MOROLAND_DATA);
  if (app.isPackaged) {
    const dirEjecutable = process.env.APPIMAGE
      ? path.dirname(process.env.APPIMAGE)
      : path.dirname(process.execPath);
    try {
      if (fs.existsSync(path.join(dirEjecutable, 'portable.txt'))) {
        return path.join(dirEjecutable, 'datos');
      }
    } catch {
      // sin modo portátil
    }
  }
  return app.getPath('userData');
}

function emitir(nombre, datos) {
  if (nombre === 'log') {
    consola.push(datos);
    if (consola.length > MAX_CONSOLA) consola.splice(0, consola.length - MAX_CONSOLA);
  }
  if (ventana && !ventana.isDestroyed()) {
    ventana.webContents.send('moroland:evento', { nombre, datos });
  }
}

function crearServicios() {
  if (!config) config = new Config();
  if (!config.dirDatos) config.inicializar(dirDatos);
  auth = new Autenticacion({ dirDatos, emit: emitir, safeStorage });
  mc = new Minecraft({ dirDatos, dirJuego: config.dirJuego, config, emit: emitir });
  modpack = new Modpack({ dirDatos, dirJuego: config.dirJuego, config, emit: emitir });
}

function recrearServiciosJuego() {
  mc = new Minecraft({ dirDatos, dirJuego: config.dirJuego, config, emit: emitir });
  modpack = new Modpack({ dirDatos, dirJuego: config.dirJuego, config, emit: emitir });
}

function crearVentana() {
  const icono = path.join(__dirname, '..', '..', 'assets', 'images', 'depmoron.png');
  ventana = new BrowserWindow({
    width: 1200,
    height: 760,
    minWidth: 1000,
    minHeight: 660,
    frame: false,
    backgroundColor: '#0a0507',
    icon: icono,
    show: false,
    title: NOMBRE_APP,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  ventana.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  ventana.once('ready-to-show', () => {
    ventana.show();
  });
  ventana.on('closed', () => {
    ventana = null;
  });
  // Enlaces externos siempre en el navegador
  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function estadoInicial() {
  return {
    config: config.get(),
    version: app.getVersion(),
    plataforma: process.platform,
    arquitectura: process.arch,
    dirDatos,
    dirJuego: config.dirJuego,
    empaquetado: app.isPackaged,
    sistema: {
      ramTotalMB: Math.round(os.totalmem() / 1048576),
      ramLibreMB: Math.round(os.freemem() / 1048576),
      cpu: os.cpus()?.[0]?.model || 'CPU',
      nucleos: os.cpus()?.length || 1,
    },
  };
}

function registrarIpc() {
  ipcMain.handle('config:obtener', () => estadoInicial());

  ipcMain.handle('config:actualizar', async (_e, parcial) => {
    const antesDir = config.dirJuego;
    config.actualizar(parcial || {});
    if (config.dirJuego !== antesDir) recrearServiciosJuego();
    return estadoInicial();
  });

  ipcMain.handle('config:restablecer', async () => {
    const { POR_DEFECTO } = require('./config');
    const anterior = config.get();
    config.datos = JSON.parse(JSON.stringify(POR_DEFECTO));
    config.set('java', anterior.java);
    const cuenta = anterior.cuenta;
    config.set('cuenta', cuenta);
    config.guardar();
    recrearServiciosJuego();
    try {
      await modpack.aplicarTipoMapa('diorama');
    } catch {
      // se aplicará al iniciar o sincronizar el modpack
    }
    return estadoInicial();
  });

  ipcMain.handle('sistema:elegir-carpeta', async (_e, titulo) => {
    const resultado = await dialog.showOpenDialog(ventana, {
      title: titulo || 'Elegir carpeta',
      properties: ['openDirectory', 'createDirectory'],
    });
    return resultado.canceled ? '' : resultado.filePaths[0];
  });

  ipcMain.handle('sistema:elegir-archivo', async (_e, opciones = {}) => {
    const resultado = await dialog.showOpenDialog(ventana, {
      title: opciones.titulo || 'Elegir archivo',
      properties: ['openFile'],
      filters: opciones.filtros || [{ name: 'Todos los archivos', extensions: ['*'] }],
    });
    return resultado.canceled ? '' : resultado.filePaths[0];
  });

  ipcMain.handle('sistema:abrir-enlace', async (_e, url) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  });

  ipcMain.handle('sistema:copiar', (_e, texto) => {
    clipboard.writeText(String(texto || ''));
  });

  ipcMain.handle('juego:abrir-carpeta', async (_e, cual) => {
    const destino =
      cual === 'logs'
        ? path.join(config.dirJuego, 'logs')
        : cual === 'datos'
          ? dirDatos
          : config.dirJuego;
    if (!fs.existsSync(destino)) fs.mkdirSync(destino, { recursive: true });
    await shell.openPath(destino);
  });

  // Autenticación
  ipcMain.handle('auth:estado', async () => auth.cargar());
  ipcMain.handle('auth:iniciar', async () => {
    try {
      return { ok: true, ...(await auth.iniciarSesion()) };
    } catch (error) {
      emitir('auth:error', error.message || String(error));
      return { ok: false, error: error.message || String(error) };
    }
  });
  ipcMain.handle('auth:offline', async (_e, nombre) => {
    try {
      const cuenta = await auth.iniciarSesionOffline(nombre);
      return { ok: true, cuenta };
    } catch (error) {
      return { ok: false, error: error.message || String(error) };
    }
  });
  ipcMain.handle('auth:cancelar', () => {
    auth.cancelarInicio();
    emitir('auth:estado', auth.estado());
    return { ok: true };
  });
  ipcMain.handle('auth:cerrar', async () => {
    await auth.cerrarSesion();
    juegoEnEjecucion = false;
    return { ok: true };
  });

  // Java e instalación
  ipcMain.handle('java:estado', async () => {
    try {
      return await estadoJava({ dirDatos, config });
    } catch (error) {
      return { ruta: '', version: 0, valido: false, origen: 'error', error: error.message };
    }
  });

  ipcMain.handle('juego:estado', async () => {
    const [instalacion, modpackEstado] = await Promise.all([
      mc.estadoInstalacion(),
      modpack.verificar(),
    ]);
    return {
      instalacion,
      modpack: modpackEstado,
      ejecutando: juegoEnEjecucion,
      lanzando,
      actualizador: actualizador ? actualizador.getEstado() : null,
    };
  });

  ipcMain.handle('juego:instalar', async (_e, opciones = {}) => {
    if (lanzando) return { ok: false, error: 'Ya hay una tarea en curso.' };
    lanzando = true;
    try {
      emitir('progreso', { fase: 'preparacion', mensaje: 'Preparando Java...', porcentaje: 0 });
      const java = await asegurarJava({ dirDatos, config, emit: emitir });
      emitir('log', `[Java] Usando Java ${java.version} (${java.origen}): ${java.ruta}\n`);
      await mc.asegurarInstalacion({ java: java.ruta, forzarNeo: Boolean(opciones.forzarNeo) });
      emitir('progreso', { fase: 'instalacion', mensaje: 'Instalación completa.', porcentaje: 100 });
      return { ok: true, instalacion: await mc.estadoInstalacion() };
    } catch (error) {
      emitir('error', { mensaje: error.message || String(error) });
      return { ok: false, error: error.message || String(error) };
    } finally {
      lanzando = false;
    }
  });

  ipcMain.handle('modpack:verificar', async () => modpack.verificar());

  ipcMain.handle('modpack:cambiar-mapa', async (_e, tipoSolicitado) => {
    if (lanzando || juegoEnEjecucion) {
      return { ok: false, error: 'Cerrá el juego antes de cambiar el tipo de mapa.' };
    }
    const tipo = tipoSolicitado === 'xaero' ? 'xaero' : 'diorama';
    const anterior = config.get('modpack.tipoMapa');
    config.set('modpack.tipoMapa', tipo);
    try {
      const resultado = await modpack.aplicarTipoMapa(tipo);
      if (resultado.cambios > 0) {
        emitir(
          'log',
          `[Modpack] Tipo de mapa cambiado a ${tipo === 'xaero' ? 'Xaero' : 'Diorama'}: ${resultado.cambios} mods ajustados.\n`
        );
      }
      return { ok: true, ...resultado };
    } catch (error) {
      config.set('modpack.tipoMapa', anterior);
      return { ok: false, error: error.message || String(error) };
    }
  });

  ipcMain.handle('modpack:actualizar', async () => {
    if (lanzando) return { ok: false, error: 'Ya hay una tarea en curso.' };
    lanzando = true;
    try {
      const resultado = await modpack.sincronizar();
      return resultado;
    } catch (error) {
      emitir('error', { mensaje: error.message || String(error) });
      return { ok: false, error: error.message || String(error) };
    } finally {
      lanzando = false;
    }
  });

  // Lanzar juego
  ipcMain.handle('juego:lanzar', async (_e, opciones = {}) => {
    if (lanzando) return { ok: false, error: 'Ya hay una tarea en curso.' };
    if (juegoEnEjecucion) return { ok: false, error: 'El juego ya está abierto.' };
    lanzando = true;
    try {
      const cuenta = await auth.asegurarSesion();
      emitir('auth:estado', auth.estado());
      if (cuenta.tipo === 'offline') {
        emitir(
          'log',
          `[Cuenta] Sesión offline como ${cuenta.nombre} (solo sirve para servidores con online-mode=false).\n`
        );
      }

      emitir('progreso', { fase: 'preparacion', mensaje: 'Comprobando Java...', porcentaje: 1 });
      const java = await asegurarJava({ dirDatos, config, emit: emitir });
      emitir('log', `[Java] Java ${java.version} (${java.origen}): ${java.ruta}\n`);

      const estado = await mc.estadoInstalacion();
      if (!estado.lista) {
        await mc.asegurarInstalacion({ java: java.ruta });
      } else if (!opciones.sinVerificar) {
        const revision = await mc.verificarArchivosFaltantes();
        if (revision.faltan) {
          emitir('log', `[Launcher] Faltan archivos (${revision.detalle}). Reparando...\n`);
          await mc.asegurarInstalacion({ java: java.ruta });
        }
      }

      if (config.get('modpack.actualizarAlIniciar')) {
        emitir('progreso', { fase: 'modpack', mensaje: 'Buscando actualizaciones del modpack...', porcentaje: 0 });
        try {
          const revision = await modpack.analizar();
          if (revision.porDescargar > 0 || revision.obsoletos.length > 0 || !revision.actualizado) {
            const resultado = await modpack.sincronizar({ analisis: revision });
            emitir('log', `[Modpack] ${resultado.actualizados} archivos actualizados.\n`);
          } else {
            emitir('progreso', { fase: 'modpack', mensaje: 'Modpack al día.', porcentaje: 100 });
          }
        } catch (error) {
          emitir('log', `[Modpack] No se pudo verificar la actualización: ${error.message}\n`);
          emitir('progreso', {
            fase: 'modpack',
            mensaje: 'No se pudo consultar el modpack. Se continúa con los archivos locales.',
            porcentaje: 100,
          });
        }
      }

      try {
        const mapa = await modpack.aplicarTipoMapa(config.get('modpack.tipoMapa'));
        if (mapa.cambios > 0) {
          emitir(
            'log',
            `[Modpack] Tipo de mapa ${mapa.tipoMapa === 'xaero' ? 'Xaero' : 'Diorama'}: ${mapa.cambios} mods ajustados.\n`
          );
        }
      } catch (error) {
        emitir('log', `[Modpack] No se pudo aplicar el tipo de mapa: ${error.message}\n`);
      }

      await modpack.asegurarClienteMinecraft121();

      emitir('progreso', { fase: 'inicio', mensaje: 'Iniciando Minecraft...', porcentaje: 100 });
      mc.emit = (nombre, datos) => {
        if (nombre === 'juego:ventana') {
          juegoEnEjecucion = true;
          lanzando = false;
          emitir(nombre, datos);
          if (config.get('juego.cerrarAlJugar')) {
            setTimeout(() => app.quit(), 600);
          } else if (config.get('juego.minimizarAlJugar') && ventana) {
            ventana.minimize();
          }
          return;
        }
        if (nombre === 'juego:fin') {
          juegoEnEjecucion = false;
          lanzando = false;
          emitir(nombre, datos);
          if (ventana && !ventana.isDestroyed()) {
            if (ventana.isMinimized()) ventana.restore();
            ventana.show();
          }
          return;
        }
        if (nombre === 'juego:error') {
          juegoEnEjecucion = false;
          lanzando = false;
        }
        emitir(nombre, datos);
      };
      juegoEnEjecucion = true;
      await mc.lanzar({ java: java.ruta, cuenta });
      lanzando = false;
      return { ok: true };
    } catch (error) {
      lanzando = false;
      juegoEnEjecucion = false;
      const mensaje = error.message || String(error);
      if (error.requiereLogin) emitir('auth:requiere-login', { mensaje });
      emitir('error', { mensaje });
      return { ok: false, error: mensaje, requiereLogin: Boolean(error.requiereLogin) };
    }
  });

  ipcMain.handle('juego:detener', () => {
    mc.detenerJuego();
    return { ok: true };
  });

  // Actualizador del lanzador
  ipcMain.handle('actualizador:estado', () => actualizador.getEstado());
  ipcMain.handle('actualizador:buscar', async () => actualizador.buscar());
  ipcMain.handle('actualizador:descargar', async () => actualizador.descargar());
  ipcMain.handle('actualizador:instalar', () => {
    actualizador.instalar();
    return { ok: true };
  });
  ipcMain.handle('actualizador:abrir', () => {
    actualizador.abrirPagina();
    return { ok: true };
  });

  // Ventana
  ipcMain.handle('ventana:minimizar', () => ventana?.minimize());
  ipcMain.handle('ventana:maximizar', () => {
    if (!ventana) return;
    if (ventana.isMaximized()) ventana.unmaximize();
    else ventana.maximize();
  });
  ipcMain.handle('ventana:cerrar', () => ventana?.close());
  ipcMain.handle('consola:historial', () => consola.join(''));
}

app.on('second-instance', () => {
  if (ventana) {
    if (ventana.isMinimized()) ventana.restore();
    ventana.show();
    ventana.focus();
  }
});

app.whenReady().then(async () => {
  dirDatos = resolverDirDatos();
  fs.mkdirSync(dirDatos, { recursive: true });
  crearServicios();
  registrarIpc();
  crearVentana();
  await auth.cargar().catch(() => {});
  actualizador = new Actualizador({ emit: emitir, config });

  if (app.isPackaged && config.get('lanzador.buscarActualizaciones')) {
    setTimeout(() => actualizador.buscar().catch(() => {}), 4000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) crearVentana();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
