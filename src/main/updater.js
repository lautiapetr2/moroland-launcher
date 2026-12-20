'use strict';

const { app, shell } = require('electron');

class Actualizador {
  constructor({ emit, config }) {
    this.emit = emit;
    this.config = config;
    this.autoUpdater = null;
    this.estado = {
      estado: 'inactivo', // inactivo | buscando | disponible | descargando | lista | error | al-dia
      version: '',
      notas: '',
      porcentaje: 0,
      mensaje: '',
      url: `https://github.com/${config.get('lanzador.repositorio')}/releases/latest`,
    };
    this.preparar();
  }

  preparar() {
    if (!app.isPackaged) return;
    try {
      const { autoUpdater } = require('electron-updater');
      this.autoUpdater = autoUpdater;
      autoUpdater.autoDownload = Boolean(this.config.get('lanzador.descargarAutomaticamente'));
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.allowPrerelease = false;

      autoUpdater.on('checking-for-update', () => {
        this.cambiar({ estado: 'buscando', mensaje: 'Buscando actualizaciones...' });
      });
      autoUpdater.on('update-available', (info) => {
        this.cambiar({
          estado: 'disponible',
          version: info.version,
          notas: this.limpiarNotas(info.releaseNotes),
          mensaje: `Nueva versión ${info.version} disponible.`,
        });
      });
      autoUpdater.on('update-not-available', () => {
        this.cambiar({
          estado: 'al-dia',
          version: app.getVersion(),
          mensaje: `Tenés la última versión (${app.getVersion()}).`,
        });
      });
      autoUpdater.on('download-progress', (progreso) => {
        this.cambiar({
          estado: 'descargando',
          porcentaje: Math.round(progreso.percent || 0),
          mensaje: `Descargando actualización (${Math.round(progreso.percent || 0)}%)...`,
        });
      });
      autoUpdater.on('update-downloaded', (info) => {
        this.cambiar({
          estado: 'lista',
          version: info.version,
          porcentaje: 100,
          notas: this.limpiarNotas(info.releaseNotes),
          mensaje: `La versión ${info.version} está lista. Reiniciá para instalarla.`,
        });
      });
      autoUpdater.on('error', (error) => {
        this.cambiar({
          estado: 'error',
          mensaje: 'No se pudo comprobar o descargar la actualización.',
          detalle: error?.message || String(error),
        });
      });
    } catch (error) {
      this.emit('log', `[Actualizador] ${error.message}\n`);
    }
  }

  limpiarNotas(notas) {
    if (!notas) return '';
    if (Array.isArray(notas)) return notas.map((n) => n.note || '').join('\n');
    return String(notas).replace(/<[^>]+>/g, '').trim();
  }

  cambiar(cambios) {
    this.estado = { ...this.estado, ...cambios };
    this.emit('actualizador:estado', this.estado);
  }

  getEstado() {
    return this.estado;
  }

  async buscar() {
    if (!app.isPackaged) {
      this.cambiar({
        estado: 'al-dia',
        version: app.getVersion(),
        mensaje: 'Estás ejecutando el lanzador en modo desarrollo (sin actualizaciones automáticas).',
      });
      return this.estado;
    }
    if (!this.autoUpdater) {
      this.cambiar({ estado: 'error', mensaje: 'El actualizador no está disponible.' });
      return this.estado;
    }
    try {
      this.cambiar({ estado: 'buscando', mensaje: 'Buscando actualizaciones...' });
      await this.autoUpdater.checkForUpdates();
    } catch (error) {
      this.cambiar({
        estado: 'error',
        mensaje: 'No se pudo comprobar la actualización.',
        detalle: error?.message || String(error),
      });
    }
    return this.estado;
  }

  async descargar() {
    if (!app.isPackaged || !this.autoUpdater) return this.estado;
    try {
      this.cambiar({ estado: 'descargando', porcentaje: 0, mensaje: 'Descargando actualización...' });
      await this.autoUpdater.downloadUpdate();
    } catch (error) {
      this.cambiar({
        estado: 'error',
        mensaje: 'No se pudo descargar la actualización.',
        detalle: error?.message || String(error),
      });
    }
    return this.estado;
  }

  instalar() {
    if (!this.autoUpdater) return;
    try {
      this.autoUpdater.quitAndInstall(false, true);
    } catch (error) {
      this.abrirPagina();
    }
  }

  abrirPagina() {
    shell.openExternal(`https://github.com/${this.config.get('lanzador.repositorio')}/releases/latest`).catch(() => {});
  }
}

module.exports = { Actualizador };
