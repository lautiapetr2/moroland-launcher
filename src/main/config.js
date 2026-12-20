'use strict';

const fs = require('fs');
const path = require('path');
const { leerJson, escribirJson, asegurarDir, existe } = require('./util');

const POR_DEFECTO = {
  // Cuenta
  cuenta: {
    nombre: '',
    uuid: '',
    skinUrl: '',
  },
  // Rendimiento
  rendimiento: {
    ramMinimaMB: 1024,
    ramMaximaMB: 6144,
    recolector: 'zgc', // zgc | g1 | predeterminado
    optimizarJvm: true,
    argumentosJvmExtra: '',
  },
  // Java
  java: {
    rutaPersonalizada: '',
  },
  // Pantalla
  pantalla: {
    resolucionPersonalizada: false,
    ancho: 1280,
    alto: 720,
  },
  // Juego
  juego: {
    directorio: '', // vacío = carpeta de datos del lanzador / minecraft
    cerrarAlJugar: false,
    minimizarAlJugar: true,
    mantenerConsolaAbierta: true,
  },
  // Modpack
  modpack: {
    repositorio: 'lautiapetr2/moroland-modpack',
    rama: 'main',
    urlManifiesto: '',
    actualizarAlIniciar: true,
    eliminarArchivosObsoletos: true,
    tipoMapa: 'diorama', // diorama | xaero
  },
  // Minecraft / NeoForge
  minecraft: {
    version: '26.2',
    neoForge: '26.2.0.95',
    javaMayor: 25,
  },
  // Lanzador
  lanzador: {
    repositorio: 'lautiapetr2/moroland-launcher',
    buscarActualizaciones: true,
    descargarAutomaticamente: false,
    fondoVideo: true,
    opacidadFondo: 0.55,
    idioma: 'es',
  },
};

function combinar(base, extra) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) {
    return extra === undefined ? base : extra;
  }
  const resultado = { ...base };
  if (extra && typeof extra === 'object') {
    for (const clave of Object.keys(extra)) {
      if (clave in base) resultado[clave] = combinar(base[clave], extra[clave]);
    }
  }
  return resultado;
}

function obtenerValor(objeto, ruta) {
  return ruta.split('.').reduce((actual, parte) => (actual == null ? actual : actual[parte]), objeto);
}

function asignarValor(objeto, ruta, valor) {
  const partes = ruta.split('.');
  let actual = objeto;
  for (let i = 0; i < partes.length - 1; i++) {
    if (typeof actual[partes[i]] !== 'object' || actual[partes[i]] === null) {
      actual[partes[i]] = {};
    }
    actual = actual[partes[i]];
  }
  actual[partes[partes.length - 1]] = valor;
}

class Config {
  constructor() {
    this.dirDatos = null;
    this.rutaConfig = null;
    this.datos = null;
  }

  inicializar(dirDatos) {
    this.dirDatos = dirDatos;
    this.rutaConfig = path.join(dirDatos, 'config.json');
    const guardado = fs.existsSync(this.rutaConfig)
      ? JSON.parse(fs.readFileSync(this.rutaConfig, 'utf8'))
      : {};
    this.datos = combinar(POR_DEFECTO, guardado);
    // Validaciones básicas
    this.datos.rendimiento.ramMaximaMB = Math.max(
      this.datos.rendimiento.ramMinimaMB,
      Number(this.datos.rendimiento.ramMaximaMB) || 2048
    );
    this.datos.rendimiento.ramMinimaMB = Math.max(512, Number(this.datos.rendimiento.ramMinimaMB) || 1024);
    this.datos.lanzador.opacidadFondo = Math.min(1, Math.max(0, Number(this.datos.lanzador.opacidadFondo)));
    this.guardar();
  }

  get(ruta) {
    return ruta ? obtenerValor(this.datos, ruta) : this.datos;
  }

  set(ruta, valor) {
    asignarValor(this.datos, ruta, valor);
    this.guardar();
    return this.datos;
  }

  actualizar(parcial) {
    this.datos = combinar(this.datos, parcial);
    this.guardar();
    return this.datos;
  }

  get dirJuego() {
    const personalizado = (this.datos.juego.directorio || '').trim();
    return personalizado ? path.resolve(personalizado) : path.join(this.dirDatos, 'minecraft');
  }

  get urlManifiesto() {
    const personalizada = (this.datos.modpack.urlManifiesto || '').trim();
    if (personalizada) return personalizada;
    const repo = this.datos.modpack.repositorio;
    const rama = this.datos.modpack.rama || 'main';
    return `https://raw.githubusercontent.com/${repo}/${rama}/manifest.json`;
  }

  guardar() {
    if (!this.rutaConfig) return;
    fs.mkdirSync(path.dirname(this.rutaConfig), { recursive: true });
    fs.writeFileSync(this.rutaConfig, JSON.stringify(this.datos, null, 2), 'utf8');
  }
}

module.exports = { Config, POR_DEFECTO };
