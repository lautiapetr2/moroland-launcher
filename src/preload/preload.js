'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('moroland', {
  invocar: (canal, ...argumentos) => ipcRenderer.invoke(canal, ...argumentos),
  alEvento: (callback) => {
    const escuchador = (_evento, paquete) => callback(paquete.nombre, paquete.datos);
    ipcRenderer.on('moroland:evento', escuchador);
    return () => ipcRenderer.removeListener('moroland:evento', escuchador);
  },
  plataforma: process.platform,
});
