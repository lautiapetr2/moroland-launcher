'use strict';
/* Prueba de integración del núcleo sin interfaz (solo para desarrollo). */
const path = require('path');
const { Config } = require('../src/main/config');
const { Minecraft } = require('../src/main/minecraft');
const { Modpack } = require('../src/main/modpack');
const { asegurarJava } = require('../src/main/java');

const dirDatos = path.resolve(__dirname, '..', '.tmp-test', 'datos');
const config = new Config();
config.inicializar(dirDatos);
config.set('juego.directorio', path.resolve(__dirname, '..', '.tmp-test', 'cliente'));
config.set('rendimiento.ramMaximaMB', 2048);
config.set('rendimiento.ramMinimaMB', 1024);
// Si querés usar un Java específico en la prueba: config.set('java.rutaPersonalizada', '/ruta/a/bin/java');

const emit = (nombre, datos) => {
  if (nombre === 'log') process.stdout.write(datos);
  else if (nombre === 'progreso') {
    if (!emit.ultimo || emit.ultimo !== `${datos.fase}:${datos.porcentaje}:${datos.mensaje}`) {
      if (!emit.tiempo || Date.now() - emit.tiempo > 1000 || datos.porcentaje === 100) {
        console.log(`[${datos.fase}] ${datos.porcentaje}% ${datos.mensaje} ${datos.detalle || ''}`);
        emit.tiempo = Date.now();
      }
    }
  } else if (nombre === 'juego:ventana') console.log('>>> VENTANA DEL JUEGO DETECTADA:', datos.linea);
  else if (nombre === 'juego:fin') console.log('>>> JUEGO TERMINÓ:', datos);
  else console.log(`[evento ${nombre}]`, JSON.stringify(datos).slice(0, 300));
};

(async () => {
  const modo = process.argv[2] || 'lanzar';
  try {
    const java = await asegurarJava({ dirDatos, config, emit });
    console.log('Java:', java);
    const mc = new Minecraft({ dirDatos, dirJuego: config.dirJuego, config, emit });
    if (modo === 'instalar') {
      await mc.asegurarInstalacion({ java: java.ruta });
      console.log('Instalación completa:', await mc.estadoInstalacion());
      return;
    }
    if (modo === 'modpack') {
      const modpack = new Modpack({ dirDatos, dirJuego: config.dirJuego, config, emit });
      console.log(await modpack.verificar());
      console.log(await modpack.sincronizar());
      return;
    }
    const cuenta = {
      nombre: 'Prueba',
      uuid: '00000000000000000000000000000000',
      accessTokenMc: '0',
      xuid: '0',
    };
    const lanzamiento = await mc.construirLanzamiento({ cuenta });
    console.log('Clase:', lanzamiento.clasePrincipal, 'Libs:', lanzamiento.classpath.length);
    console.log('Args:', lanzamiento.args.join(' ').slice(0, 1200));
    await mc.lanzar({ java: java.ruta, cuenta });
    const limite = Number(process.argv[3] || 75) * 1000;
    let visto = false;
    const escuchar = (nombre, datos) => {
      if (nombre === 'juego:ventana' && !visto) {
        visto = true;
        console.log('>>> La ventana del juego se abrió:', datos.linea);
      }
      if (nombre === 'juego:fin') {
        console.log('>>> Proceso del juego terminado', datos);
        process.exit(datos.codigo === 0 || visto ? 0 : 1);
      }
    };
    // Reenganchar eventos
    mc.emit = (nombre, datos) => {
      emit(nombre, datos);
      escuchar(nombre, datos);
    };
    setTimeout(() => {
      console.log(visto ? '>>> RESULTADO: juego iniciado correctamente' : '>>> RESULTADO: no se detectó la ventana');
      mc.detenerJuego();
      setTimeout(() => process.exit(visto ? 0 : 1), 1500);
    }, limite);
  } catch (error) {
    console.error('ERROR:', error);
    process.exit(1);
  }
})();
