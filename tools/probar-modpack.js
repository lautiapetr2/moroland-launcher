'use strict';
/* Prueba local de la sincronización del modpack (servidor HTTP temporario). */
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Config } = require('../src/main/config');
const { Modpack } = require('../src/main/modpack');

const raiz = path.resolve(__dirname, '..', '.tmp-test');
const dirServidor = path.join(raiz, 'servidor-modpack');
const dirDatos = path.join(raiz, 'datos-modpack');
const dirJuego = path.join(raiz, 'juego-modpack');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function main() {
  await fsp.rm(dirServidor, { recursive: true, force: true });
  await fsp.rm(dirDatos, { recursive: true, force: true });
  await fsp.rm(dirJuego, { recursive: true, force: true });
  await fsp.mkdir(path.join(dirServidor, 'mods'), { recursive: true });

  const archivoA = Buffer.from('contenido del mod A v1\n'.repeat(100));
  const archivoB = Buffer.alloc(300000, 7);
  await fsp.writeFile(path.join(dirServidor, 'mods', 'mod-a.jar'), archivoA);
  await fsp.writeFile(path.join(dirServidor, 'mods', 'mod-b.jar'), archivoB);
  await fsp.writeFile(path.join(dirServidor, 'config.txt'), Buffer.from('config v1'));

  let manifiesto = {
    version: '1.0.0',
    novedades: 'Primera versión',
    fecha: new Date().toISOString(),
    archivos: [],
  };
  function construirManifiesto(archivos) {
    return {
      ...manifiesto,
      archivos: Object.entries(archivos).map(([ruta, buf]) => ({
        ruta,
        sha256: sha256(buf),
        tamano: buf.length,
        url: `http://127.0.0.1:${puerto}/${encodeURIComponent(ruta)}`,
      })),
    };
  }
  let mapa = {
    'mods/mod-a.jar': archivoA,
    'mods/mod-b.jar': archivoB,
    'config.txt': Buffer.from('config v1'),
  };

  const servidor = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(construirManifiesto(mapa)));
      return;
    }
    const clave = url.slice(1);
    const buf = mapa[clave];
    if (!buf) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length });
    res.end(buf);
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;

  const config = new Config();
  config.inicializar(dirDatos);
  config.set('juego.directorio', dirJuego);
  config.set('modpack.urlManifiesto', `http://127.0.0.1:${puerto}/manifest.json`);
  const eventos = [];
  const emit = (nombre, datos) => {
    if (nombre === 'log') process.stdout.write(datos);
    eventos.push({ nombre, datos });
  };
  const modpack = new Modpack({ dirDatos, dirJuego, config, emit });

  console.log('1) Verificación inicial:', await modpack.verificar());
  console.log('2) Primera sincronización:', await modpack.sincronizar());
  const aLocal = await fsp.readFile(path.join(dirJuego, 'mods', 'mod-a.jar'));
  if (!aLocal.equals(archivoA)) throw new Error('mod-a no coincide');

  console.log('3) Verificación tras sincronizar:', await modpack.verificar());

  // Actualizar mod-a y agregar mod-c, mantener versión
  const archivoAv2 = Buffer.from('contenido del mod A v2 CORREGIDO\n'.repeat(120));
  mapa['mods/mod-a.jar'] = archivoAv2;
  manifiesto.version = '1.1.0';
  const r2 = await modpack.sincronizar();
  console.log('4) Segunda sincronización:', r2);
  if (r2.actualizados !== 1) throw new Error(`Se esperaba 1 archivo actualizado, fue ${r2.actualizados}`);

  // Eliminar mod-b del manifiesto
  delete mapa['mods/mod-b.jar'];
  manifiesto.version = '1.2.0';
  const r3 = await modpack.sincronizar();
  console.log('5) Tercera sincronización (elimina obsoleto):', r3);
  if (fs.existsSync(path.join(dirJuego, 'mods', 'mod-b.jar'))) throw new Error('mod-b no se eliminó');
  if (r3.eliminados !== 1) throw new Error('No se contó el archivo eliminado');

  // Verificar que los eventos de progreso no excedan 100%
  const progresos = eventos.filter((e) => e.nombre === 'progreso').map((e) => e.datos.porcentaje);
  if (progresos.some((p) => p < 0 || p > 100)) throw new Error('Porcentaje fuera de rango');
  console.log('PRUEBA MODPACK OK');
  servidor.close();
}

main().catch((error) => {
  console.error('ERROR:', error);
  process.exit(1);
});
