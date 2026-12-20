'use strict';

const api = window.moroland;
const $ = (id) => document.getElementById(id);

const estado = {
  config: null,
  info: null,
  auth: { conectado: false, cuenta: null },
  juego: { instalacion: null, modpack: null, ejecutando: false, lanzando: false, actualizador: null },
  java: null,
  lanzando: false,
  jugando: false,
  trabajando: false,
  modoProgreso: '',
  loginCodigo: '',
  loginUrl: 'https://www.microsoft.com/link',
  vistaActual: 'inicio',
  fases: [],
};

const NOMBRES_FASE = {
  preparacion: 'Preparación',
  java: 'Java',
  minecraft: 'Minecraft',
  neoforge: 'NeoForge',
  modpack: 'Modpack',
  instalacion: 'Instalación',
  inicio: 'Inicio',
};

const NOMBRES_GC = { zgc: 'ZGC', g1: 'G1GC', predeterminado: 'GC predeterminado' };

function toast(mensaje, tipo = '') {
  const cont = $('notificaciones');
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.textContent = mensaje;
  cont.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 220ms ease, transform 220ms ease';
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 240);
  }, 4200);
}

function formatoBytes(bytes) {
  if (!bytes || bytes < 0) return '0 B';
  const unidades = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < unidades.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${unidades[i]}`;
}

function avatarUrl(cuenta) {
  if (cuenta && cuenta.uuid) return `https://mc-heads.net/avatar/${cuenta.uuid}/64`;
  return '../../resources_profile_icon.png';
}

function aplicarFondo() {
  const video = $('videoFondo');
  const activo = estado.config?.lanzador?.fondoVideo !== false;
  const opacidad = Number(estado.config?.lanzador?.opacidadFondo ?? 0.55);
  video.style.display = activo ? '' : 'none';
  video.style.opacity = String(activo ? opacidad : 0);
}

function mostrarVista(nombre) {
  estado.vistaActual = nombre;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('activo', b.dataset.vista === nombre));
  document.querySelectorAll('.vista').forEach((v) => v.classList.toggle('activa', v.id === `vista-${nombre}`));
  const titulos = { inicio: 'Inicio', ajustes: 'Ajustes', consola: 'Consola' };
  $('tituloSeccion').textContent = titulos[nombre] || 'Inicio';
  if (nombre === 'ajustes') {
    pintarAjustes();
    pintarEstadoJava();
    pintarActualizador();
  }
  if (nombre === 'consola') {
    const c = $('consola');
    c.scrollTop = c.scrollHeight;
  }
}

/* ================= Cuenta ================= */
function pintarCuenta() {
  const conectado = Boolean(estado.auth.conectado && estado.auth.cuenta);
  const cuenta = estado.auth.cuenta;
  const offline = conectado && cuenta.tipo === 'offline';
  const url = offline ? '../../resources_profile_icon.png' : avatarUrl(conectado ? cuenta : null);
  for (const id of ['avatarImg', 'avatarGrande']) {
    const img = $(id);
    img.src = url;
    img.onerror = () => {
      img.onerror = null;
      img.src = '../../resources_profile_icon.png';
    };
  }
  if (conectado) {
    $('nombreMini').textContent = cuenta.nombre;
    $('cuentaNombre').textContent = cuenta.nombre;
    if (offline) {
      $('estadoMini').textContent = 'Offline · No premium';
      $('cuentaDetalle').textContent = 'Modo offline · solo servidores con online-mode=false';
      $('ayudaCuenta').textContent = `Modo offline como ${cuenta.nombre}. No sirve para servidores premium.`;
      $('etiquetaCuenta').textContent = 'Cuenta offline';
    } else {
      $('estadoMini').textContent = 'Premium · Microsoft';
      $('cuentaDetalle').textContent = `Cuenta premium conectada (${cuenta.uuid || 'sin UUID'})`;
      $('ayudaCuenta').textContent = `Conectado como ${cuenta.nombre}.`;
      $('etiquetaCuenta').textContent = 'Cuenta premium';
    }
    $('btnIniciarSesion').hidden = true;
    $('btnModoOffline').hidden = true;
    $('btnCerrarSesion').hidden = false;
    $('btnAjustesLogin').hidden = true;
    $('btnAjustesOffline').hidden = true;
    $('btnAjustesLogout').hidden = false;
  } else {
    $('nombreMini').textContent = 'Sin iniciar sesión';
    $('estadoMini').textContent = 'Cuenta Microsoft u offline';
    $('cuentaNombre').textContent = 'Invitado';
    $('cuentaDetalle').textContent = 'Iniciá sesión con Microsoft o entrá en modo offline.';
    $('etiquetaCuenta').textContent = 'Premium u offline';
    $('btnIniciarSesion').hidden = false;
    $('btnModoOffline').hidden = false;
    $('btnCerrarSesion').hidden = true;
    $('btnAjustesLogin').hidden = false;
    $('btnAjustesOffline').hidden = false;
    $('btnAjustesLogout').hidden = true;
    $('ayudaCuenta').textContent = 'Cuenta premium de Microsoft o modo offline para servidores con online-mode=false.';
  }
}

/* ================= Login ================= */
function ocultarModalLogin() {
  $('modalLogin').classList.add('oculto');
}

function mostrarLoginInicio() {
  $('loginInicioZona').hidden = false;
  $('loginCargando').hidden = true;
  $('loginCodigoZona').hidden = true;
  $('loginErrorZona').hidden = true;
  $('offlineError').hidden = true;
}

function mostrarLoginError(mensaje) {
  $('loginInicioZona').hidden = true;
  $('loginCargando').hidden = true;
  $('loginCodigoZona').hidden = true;
  $('loginErrorZona').hidden = false;
  $('loginErrorTexto').textContent = mensaje || 'No se pudo iniciar sesión.';
}

function mostrarLoginCodigo(info) {
  estado.loginCodigo = info.codigoUsuario || '';
  estado.loginUrl = info.urlVerificacion || 'https://www.microsoft.com/link';
  $('loginInicioZona').hidden = true;
  $('loginCargando').hidden = true;
  $('loginErrorZona').hidden = true;
  $('loginCodigoZona').hidden = false;
  $('codigoUsuario').textContent = estado.loginCodigo;
  $('loginPaso').textContent = 'Esperando autorización en Microsoft...';
  api.invocar('sistema:copiar', estado.loginCodigo);
  api.invocar('sistema:abrir-enlace', estado.loginUrl);
}

function abrirLogin(enfoqueOffline = false) {
  $('modalLogin').classList.remove('oculto');
  mostrarLoginInicio();
  const cuenta = estado.auth?.cuenta;
  if (cuenta?.tipo === 'offline') $('nombreOffline').value = cuenta.nombre;
  if (enfoqueOffline) setTimeout(() => $('nombreOffline').focus(), 60);
}

async function iniciarMicrosoft() {
  $('loginInicioZona').hidden = true;
  $('loginErrorZona').hidden = true;
  $('loginCodigoZona').hidden = true;
  $('loginCargando').hidden = false;
  const r = await api.invocar('auth:iniciar');
  if (!r.ok) mostrarLoginError(r.error);
  else if (r.codigoUsuario) mostrarLoginCodigo(r);
}

async function entrarOffline() {
  const error = $('offlineError');
  error.hidden = true;
  const r = await api.invocar('auth:offline', $('nombreOffline').value.trim());
  if (!r.ok) {
    error.textContent = r.error || 'No se pudo entrar en modo offline.';
    error.hidden = false;
    return;
  }
  estado.auth = { conectado: true, cuenta: r.cuenta };
  ocultarModalLogin();
  pintarCuenta();
  toast(`Modo offline: ${r.cuenta.nombre}. Sirve para servidores con online-mode=false.`, 'exito');
}

async function cerrarSesion() {
  await api.invocar('auth:cerrar');
  estado.auth = { conectado: false, cuenta: null };
  pintarCuenta();
  toast('Sesión cerrada.');
}

/* ================= Estado ================= */
async function refrescarEstado() {
  try {
    estado.juego = await api.invocar('juego:estado');
    estado.actualizador = estado.juego.actualizador;
    pintarInicio();
    pintarActualizador();
  } catch (error) {
    console.error(error);
  }
}

function pintarInicio() {
  const modpack = estado.juego.modpack;
  const config = estado.config;
  if (config) {
    $('textoRendimiento').textContent = `${(config.rendimiento.ramMaximaMB / 1024).toFixed(1).replace('.0', '')} GB · ${NOMBRES_GC[config.rendimiento.recolector] || config.rendimiento.recolector} · ${config.rendimiento.optimizarJvm ? 'Optimización activada' : 'Optimización desactivada'}`;
    $('versionMini').textContent = `v${estado.info?.version || '1.0.0'} · MC ${config.minecraft.version} · NeoForge ${config.minecraft.neoForge}`;
  }
  if (!modpack) return;
  if (!modpack.disponible) {
    $('etiquetaVersionModpack').textContent = 'Modpack sin conexión';
    $('estadoModpackLinea').textContent = `No se pudo consultar el repositorio del modpack: ${modpack.error || 'error de red'}`;
    $('textoModpack').textContent = 'No se pudo consultar GitHub. Se usarán los archivos locales.';
    $('textoNovedades').textContent = 'Sin novedades disponibles.';
    $('panelNovedades').hidden = true;
    $('btnActualizarModpack').disabled = true;
    return;
  }
  $('btnActualizarModpack').disabled = false;
  $('etiquetaVersionModpack').textContent = `Modpack ${modpack.version}`;
  if (modpack.actualizado) {
    $('estadoModpackLinea').textContent = `✔ Modpack actualizado · versión ${modpack.version} · ${modpack.totalArchivos} archivos verificados`;
    $('textoModpack').textContent = `Estás en la versión ${modpack.version}. Todos los archivos están al día.`;
    $('btnActualizarModpack').innerHTML = '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.12A6 6 0 1 1 12 6a5.9 5.9 0 0 1 4.22 1.78L13 11h7V4z"/></svg> Verificar de nuevo';
  } else {
    const detalle = modpack.porDescargar
      ? `${modpack.porDescargar} archivos nuevos (${formatoBytes(modpack.bytesPendientes)})`
      : 'archivos listos';
    $('estadoModpackLinea').textContent = `Actualización disponible: versión ${modpack.version} · ${detalle}`;
    $('textoModpack').textContent = `Hay una versión nueva publicada (${modpack.version}). Se actualizará automáticamente al jugar.`;
    $('btnActualizarModpack').innerHTML = '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.12A6 6 0 1 1 12 6a5.9 5.9 0 0 1 4.22 1.78L13 11h7V4z"/></svg> Actualizar modpack';
  }
  if (modpack.novedades) {
    $('textoNovedades').textContent = modpack.novedades.length > 150 ? `${modpack.novedades.slice(0, 150)}…` : modpack.novedades;
    $('panelNovedades').hidden = false;
    $('novedadesTexto').textContent = `Versión ${modpack.version}${modpack.fecha ? ` · ${new Date(modpack.fecha).toLocaleDateString('es-AR')}` : ''}\n\n${modpack.novedades}`;
  } else {
    $('textoNovedades').textContent = 'No hay novedades escritas para esta versión.';
    $('panelNovedades').hidden = true;
  }
  $('estadoModpackAjustes').textContent = modpack.actualizado
    ? `Al día · versión ${modpack.version}`
    : `Actualización disponible · versión ${modpack.version} · ${modpack.porDescargar} archivos por descargar (${formatoBytes(modpack.bytesPendientes)})`;
}

async function pintarEstadoJava() {
  try {
    estado.java = await api.invocar('java:estado');
    const j = estado.java;
    const origenes = { personalizado: 'ruta personalizada', lanzador: 'descargado por el lanzador', sistema: 'del sistema', ninguno: 'no encontrado' };
    $('estadoJava').textContent = j.valido
      ? `Java ${j.version} listo · ${origenes[j.origen] || j.origen}${j.ruta ? ` · ${j.ruta}` : ''}`
      : `Java ${j.versionMinima || 25} no encontrado. Se descargará automáticamente al jugar.`;
  } catch {
    $('estadoJava').textContent = 'No se pudo comprobar Java.';
  }
}

function pintarActualizador() {
  const a = estado.actualizador || estado.juego.actualizador;
  if (!a) return;
  const caja = $('estadoActualizador');
  if (caja) {
    caja.textContent = `${a.mensaje || 'Sin novedades.'}${a.detalle ? `\n${a.detalle}` : ''}${a.notas ? `\n\n${a.notas}` : ''}`;
  }
  const mini = $('btnActualizacionMini');
  const mostrarMini = ['disponible', 'descargando', 'lista'].includes(a.estado);
  if (mini) {
    mini.hidden = !mostrarMini;
    if (a.estado === 'descargando') mini.innerHTML = `<span class="punto-rojo"></span> Descargando ${a.porcentaje || 0}%`;
    else if (a.estado === 'lista') mini.innerHTML = '<span class="punto-rojo"></span> Reiniciar para actualizar';
    else mini.innerHTML = '<span class="punto-rojo"></span> Actualización disponible';
  }
  const bDescargar = $('btnDescargarActualizacion');
  const bInstalar = $('btnInstalarActualizacion');
  if (bDescargar) {
    bDescargar.hidden = a.estado !== 'disponible';
    bDescargar.disabled = false;
  }
  if (bInstalar) bInstalar.hidden = a.estado !== 'lista';
  const bBuscar = $('btnBuscarActualizacion');
  if (bBuscar) {
    bBuscar.disabled = a.estado === 'buscando' || a.estado === 'descargando';
    bBuscar.textContent = a.estado === 'buscando' ? 'Buscando...' : 'Buscar actualización';
  }
  if (bDescargar && a.estado === 'descargando') {
    bDescargar.hidden = false;
    bDescargar.disabled = true;
    bDescargar.textContent = `Descargando ${a.porcentaje || 0}%`;
  } else if (bDescargar) {
    bDescargar.textContent = 'Descargar actualización';
  }
}

/* ================= Progreso ================= */
function mostrarProgreso(titulo) {
  $('superposicionProgreso').classList.remove('oculto');
  $('progresoTitulo').textContent = titulo;
  $('progresoMensaje').textContent = 'Preparando...';
  $('progresoRelleno').style.width = '0%';
  $('progresoPorcentaje').textContent = '0%';
  $('progresoDetalle').textContent = '';
  estado.fases = [];
  $('progresoFases').innerHTML = '';
}

function ocultarProgreso() {
  $('superposicionProgreso').classList.add('oculto');
}

function actualizarProgreso(datos) {
  if ($('superposicionProgreso').classList.contains('oculto')) mostrarProgreso(estado.modoProgreso === 'modpack' ? 'Actualizando modpack' : 'Preparando Moroland');
  const porcentaje = Math.max(0, Math.min(100, Number(datos.porcentaje) || 0));
  $('progresoMensaje').textContent = datos.mensaje || 'Trabajando...';
  $('progresoRelleno').style.width = `${porcentaje}%`;
  $('progresoPorcentaje').textContent = `${porcentaje}%`;
  $('progresoDetalle').textContent = datos.detalle || '';
  const fase = datos.fase;
  if (fase && NOMBRES_FASE[fase]) {
    const indice = estado.fases.indexOf(fase);
    if (indice === -1) estado.fases.push(fase);
    const cont = $('progresoFases');
    const actual = estado.fases[estado.fases.length - 1];
    const enModpack = estado.modoProgreso === 'modpack';
    const orden = enModpack ? ['modpack'] : ['preparacion', 'java', 'minecraft', 'neoforge', 'modpack', 'inicio'];
    cont.innerHTML = orden
      .filter((f) => estado.fases.includes(f) || f === actual)
      .map((f) => {
        const clase = f === actual ? 'activa' : estado.fases.indexOf(f) < estado.fases.indexOf(actual) ? 'lista' : '';
        return `<span class="fase-punto ${clase}">${NOMBRES_FASE[f]}</span>`;
      })
      .join('');
  }
}

/* ================= Consola ================= */
function agregarConsola(texto) {
  const c = $('consola');
  const cercaDelFinal = c.scrollHeight - c.scrollTop - c.clientHeight < 80;
  c.textContent += texto;
  if (c.textContent.length > 250000) c.textContent = c.textContent.slice(-180000);
  if (cercaDelFinal) c.scrollTop = c.scrollHeight;
}

/* ================= Acciones ================= */
async function jugar() {
  if (estado.lanzando || estado.jugando) return;
  if (!estado.auth.conectado) {
    toast('Iniciá sesión con Microsoft o entrá en modo offline para jugar.');
    abrirLogin();
    return;
  }
  estado.lanzando = true;
  estado.modoProgreso = 'juego';
  mostrarProgreso('Preparando Moroland');
  $('btnJugar').disabled = true;
  const r = await api.invocar('juego:lanzar');
  if (!r.ok) {
    estado.lanzando = false;
    ocultarProgreso();
    $('btnJugar').disabled = false;
    if (!r.requiereLogin) toast(r.error || 'No se pudo iniciar el juego.', 'error');
  }
}

async function actualizarModpack() {
  if (estado.trabajando || estado.lanzando) return;
  estado.trabajando = true;
  estado.modoProgreso = 'modpack';
  mostrarProgreso('Actualizando modpack');
  const r = await api.invocar('modpack:actualizar');
  estado.trabajando = false;
  ocultarProgreso();
  if (r.ok) {
    toast(r.actualizados > 0 ? `Modpack actualizado a la versión ${r.version} (${r.actualizados} archivos).` : 'El modpack ya está al día.', 'exito');
  } else {
    toast(r.error || 'No se pudo actualizar el modpack.', 'error');
  }
  await refrescarEstado();
}

async function repararInstalacion() {
  if (estado.trabajando || estado.lanzando) return;
  estado.trabajando = true;
  estado.modoProgreso = 'juego';
  mostrarProgreso('Reparando instalación');
  const r = await api.invocar('juego:instalar', { forzarNeo: true });
  estado.trabajando = false;
  ocultarProgreso();
  if (r.ok) toast('Instalación de Minecraft y NeoForge completada.', 'exito');
  else toast(r.error || 'Falló la reparación.', 'error');
  await refrescarEstado();
}

async function elegirActualizacion() {
  const a = estado.actualizador;
  if (a && a.estado === 'lista') {
    api.invocar('actualizador:instalar');
  } else {
    await api.invocar('actualizador:descargar');
  }
}

/* ================= Ajustes ================= */
function valorCheck(id) {
  return $(id).checked;
}

async function guardar(seccion, clave, valor) {
  const parcial = { [seccion]: { [clave]: valor } };
  const res = await api.invocar('config:actualizar', parcial);
  estado.info = res;
  estado.config = res.config;
  aplicarFondo();
  pintarInicio();
  $('acercaDirJuego').textContent = res.dirJuego;
}

function guardarRam() {
  let min = Number($('ramMinima').value);
  let max = Number($('ramMaxima').value);
  if (min > max) {
    min = max;
    $('ramMinima').value = min;
  }
  $('valorRamMin').textContent = `${min} MB`;
  $('valorRam').textContent = `${max} MB`;
  guardar('rendimiento', 'ramMinimaMB', min);
  guardar('rendimiento', 'ramMaximaMB', max);
}

function pintarAjustes() {
  const c = estado.config;
  if (!c) return;
  const info = estado.info;
  $('acercaVersion').textContent = `v${info.version}`;
  $('acercaDirDatos').textContent = info.dirDatos;
  $('acercaDirJuego').textContent = info.dirJuego;
  $('acercaPlataforma').textContent = `${info.plataforma} ${info.arquitectura}`;

  const ramTotal = info.sistema.ramTotalMB;
  const ramMaxInput = $('ramMaxima');
  const tope = Math.max(2048, Math.floor((ramTotal * 0.75) / 512) * 512);
  ramMaxInput.max = Math.max(tope, Number(c.rendimiento.ramMaximaMB));
  ramMaxInput.value = c.rendimiento.ramMaximaMB;
  $('valorRam').textContent = `${c.rendimiento.ramMaximaMB} MB`;
  $('ayudaRam').textContent = `Memoria total de la PC: ${(ramTotal / 1024).toFixed(1)} GB. Dejá libre memoria para el sistema.`;
  $('ramMinima').max = Math.max(2048, c.rendimiento.ramMaximaMB);
  $('ramMinima').value = c.rendimiento.ramMinimaMB;
  $('valorRamMin').textContent = `${c.rendimiento.ramMinimaMB} MB`;

  $('recolector').value = c.rendimiento.recolector;
  $('optimizarJvm').checked = Boolean(c.rendimiento.optimizarJvm);
  $('argumentosJvm').value = c.rendimiento.argumentosJvmExtra || '';
  $('rutaJava').value = c.java.rutaPersonalizada || '';
  $('resolucionPersonalizada').checked = Boolean(c.pantalla.resolucionPersonalizada);
  $('ancho').value = c.pantalla.ancho;
  $('alto').value = c.pantalla.alto;
  $('camposResolucion').style.opacity = c.pantalla.resolucionPersonalizada ? '1' : '0.55';
  $('directorioJuego').value = c.juego.directorio || '';
  $('cerrarAlJugar').checked = Boolean(c.juego.cerrarAlJugar);
  $('minimizarAlJugar').checked = Boolean(c.juego.minimizarAlJugar);
  $('repoModpack').value = c.modpack.repositorio;
  $('ramaModpack').value = c.modpack.rama;
  $('urlManifiesto').value = c.modpack.urlManifiesto || '';
  $('tipoMapa').value = c.modpack.tipoMapa === 'xaero' ? 'xaero' : 'diorama';
  $('actualizarAlIniciar').checked = Boolean(c.modpack.actualizarAlIniciar);
  $('eliminarObsoletos').checked = Boolean(c.modpack.eliminarArchivosObsoletos);
  $('buscarActualizaciones').checked = Boolean(c.lanzador.buscarActualizaciones);
  $('descargarAutomaticamente').checked = Boolean(c.lanzador.descargarAutomaticamente);
  $('repoLanzador').value = c.lanzador.repositorio;
  $('fondoVideo').checked = Boolean(c.lanzador.fondoVideo);
  $('opacidadFondo').value = Math.round((c.lanzador.opacidadFondo ?? 0.55) * 100);
  $('valorOpacidad').textContent = `${Math.round((c.lanzador.opacidadFondo ?? 0.55) * 100)}%`;
  pintarCuenta();
  pintarInicio();
}

function conectarAjustes() {
  $('ramMaxima').addEventListener('input', () => {
    $('valorRam').textContent = `${$('ramMaxima').value} MB`;
  });
  $('ramMaxima').addEventListener('change', guardarRam);
  $('ramMinima').addEventListener('input', () => {
    $('valorRamMin').textContent = `${$('ramMinima').value} MB`;
  });
  $('ramMinima').addEventListener('change', guardarRam);
  $('recolector').addEventListener('change', () => guardar('rendimiento', 'recolector', $('recolector').value));
  $('optimizarJvm').addEventListener('change', () => guardar('rendimiento', 'optimizarJvm', valorCheck('optimizarJvm')));
  $('argumentosJvm').addEventListener('change', () => guardar('rendimiento', 'argumentosJvmExtra', $('argumentosJvm').value.trim()));
  $('rutaJava').addEventListener('change', async () => {
    await guardar('java', 'rutaPersonalizada', $('rutaJava').value.trim());
    pintarEstadoJava();
  });
  $('btnElegirJava').addEventListener('click', async () => {
    const ruta = await api.invocar('sistema:elegir-archivo', { titulo: 'Elegir ejecutable de Java' });
    if (!ruta) return;
    $('rutaJava').value = ruta;
    await guardar('java', 'rutaPersonalizada', ruta);
    pintarEstadoJava();
  });
  $('resolucionPersonalizada').addEventListener('change', () => {
    $('camposResolucion').style.opacity = $('resolucionPersonalizada').checked ? '1' : '0.55';
    guardar('pantalla', 'resolucionPersonalizada', valorCheck('resolucionPersonalizada'));
  });
  $('ancho').addEventListener('change', () => guardar('pantalla', 'ancho', Math.max(640, Number($('ancho').value) || 1280)));
  $('alto').addEventListener('change', () => guardar('pantalla', 'alto', Math.max(480, Number($('alto').value) || 720)));
  $('directorioJuego').addEventListener('change', async () => {
    await guardar('juego', 'directorio', $('directorioJuego').value.trim());
    await refrescarEstado();
    pintarAjustes();
  });
  $('btnElegirCarpeta').addEventListener('click', async () => {
    const ruta = await api.invocar('sistema:elegir-carpeta', 'Elegir carpeta del juego');
    if (!ruta) return;
    $('directorioJuego').value = ruta;
    await guardar('juego', 'directorio', ruta);
    await refrescarEstado();
    pintarAjustes();
  });
  $('btnRestablecerCarpeta').addEventListener('click', async () => {
    $('directorioJuego').value = '';
    await guardar('juego', 'directorio', '');
    await refrescarEstado();
    pintarAjustes();
  });
  $('cerrarAlJugar').addEventListener('change', () => guardar('juego', 'cerrarAlJugar', valorCheck('cerrarAlJugar')));
  $('minimizarAlJugar').addEventListener('change', () => guardar('juego', 'minimizarAlJugar', valorCheck('minimizarAlJugar')));
  $('btnAbrirCarpetaJuego').addEventListener('click', () => api.invocar('juego:abrir-carpeta', 'juego'));
  $('btnAbrirLogs').addEventListener('click', () => api.invocar('juego:abrir-carpeta', 'logs'));
  $('btnReparar').addEventListener('click', repararInstalacion);

  for (const [id, clave] of [
    ['repoModpack', 'repositorio'],
    ['ramaModpack', 'rama'],
    ['urlManifiesto', 'urlManifiesto'],
  ]) {
    $(id).addEventListener('change', async () => {
      await guardar('modpack', clave, $(id).value.trim());
      await refrescarEstado();
    });
  }
  $('tipoMapa').addEventListener('change', async () => {
    const tipo = $('tipoMapa').value === 'xaero' ? 'xaero' : 'diorama';
    const r = await api.invocar('modpack:cambiar-mapa', tipo);
    if (!r.ok) {
      $('tipoMapa').value = estado.config?.modpack?.tipoMapa === 'xaero' ? 'xaero' : 'diorama';
      toast(r.error || 'No se pudo cambiar el tipo de mapa.', 'error');
      return;
    }
    if (estado.config?.modpack) estado.config.modpack.tipoMapa = r.tipoMapa;
    const nombre = r.tipoMapa === 'xaero' ? 'Xaero' : 'Diorama';
    if (r.sinModpack) {
      toast(`Tipo de mapa guardado: ${nombre}. Se aplicará cuando se descargue el modpack.`);
    } else if (r.cambios > 0) {
      toast(`Tipo de mapa cambiado a ${nombre} (${r.cambios} mods actualizados).`, 'exito');
    } else {
      toast(`Tipo de mapa: ${nombre}.`);
    }
  });
  $('actualizarAlIniciar').addEventListener('change', () => guardar('modpack', 'actualizarAlIniciar', valorCheck('actualizarAlIniciar')));
  $('eliminarObsoletos').addEventListener('change', () => guardar('modpack', 'eliminarArchivosObsoletos', valorCheck('eliminarObsoletos')));
  $('btnVerificarModpack').addEventListener('click', async () => {
    $('estadoModpackAjustes').textContent = 'Verificando archivos del modpack...';
    await refrescarEstado();
    pintarInicio();
    toast(estado.juego.modpack?.actualizado ? 'El modpack está al día.' : 'Hay una actualización disponible del modpack.');
  });
  $('btnActualizarModpackAjustes').addEventListener('click', actualizarModpack);

  $('buscarActualizaciones').addEventListener('change', () => guardar('lanzador', 'buscarActualizaciones', valorCheck('buscarActualizaciones')));
  $('descargarAutomaticamente').addEventListener('change', () => guardar('lanzador', 'descargarAutomaticamente', valorCheck('descargarAutomaticamente')));
  $('repoLanzador').addEventListener('change', () => guardar('lanzador', 'repositorio', $('repoLanzador').value.trim()));
  $('fondoVideo').addEventListener('change', () => guardar('lanzador', 'fondoVideo', valorCheck('fondoVideo')));
  $('opacidadFondo').addEventListener('input', () => {
    $('valorOpacidad').textContent = `${$('opacidadFondo').value}%`;
    const video = $('videoFondo');
    video.style.opacity = String(Number($('opacidadFondo').value) / 100);
  });
  $('opacidadFondo').addEventListener('change', () => guardar('lanzador', 'opacidadFondo', Number($('opacidadFondo').value) / 100));
  $('btnBuscarActualizacion').addEventListener('click', () => api.invocar('actualizador:buscar'));
  $('btnDescargarActualizacion').addEventListener('click', elegirActualizacion);
  $('btnInstalarActualizacion').addEventListener('click', () => api.invocar('actualizador:instalar'));
  $('btnAbrirReleases').addEventListener('click', () => {
    const repo = estado.config?.lanzador?.repositorio || 'lautiapetr2/moroland-launcher';
    api.invocar('sistema:abrir-enlace', `https://github.com/${repo}/releases/latest`);
  });
  $('btnActualizacionMini').addEventListener('click', async () => {
    mostrarVista('ajustes');
    const a = estado.actualizador;
    if (a && a.estado === 'disponible') await api.invocar('actualizador:descargar');
    else if (a && a.estado === 'lista') await api.invocar('actualizador:instalar');
  });
  $('btnRestablecerAjustes').addEventListener('click', async () => {
    const res = await api.invocar('config:restablecer');
    estado.info = res;
    estado.config = res.config;
    aplicarFondo();
    pintarAjustes();
    await refrescarEstado();
    pintarEstadoJava();
    toast('Ajustes restablecidos.');
  });
}

/* ================= Eventos del proceso principal ================= */
function manejarEvento(nombre, datos) {
  switch (nombre) {
    case 'progreso':
      actualizarProgreso(datos);
      break;
    case 'log':
      agregarConsola(datos);
      break;
    case 'juego:iniciando':
      agregarConsola(`\n[Launcher] Iniciando juego...\n`);
      break;
    case 'juego:ventana':
      estado.lanzando = false;
      estado.jugando = true;
      $('btnJugar').disabled = false;
      setTimeout(() => {
        ocultarProgreso();
        toast('Minecraft iniciado. ¡Que lo disfrutes!', 'exito');
      }, 350);
      break;
    case 'juego:fin':
      estado.jugando = false;
      estado.lanzando = false;
      $('btnJugar').disabled = false;
      ocultarProgreso();
      if (datos?.codigo === 0) toast('Cerraste el juego.');
      else toast(`El juego se cerró (código ${datos?.codigo ?? 'desconocido'}). Revisá la consola si hubo un error.`, 'error');
      refrescarEstado();
      break;
    case 'juego:error':
      estado.jugando = false;
      estado.lanzando = false;
      $('btnJugar').disabled = false;
      ocultarProgreso();
      toast(datos?.mensaje || 'Error del juego.', 'error');
      break;
    case 'error':
      ocultarProgreso();
      estado.trabajando = false;
      toast(datos?.mensaje || 'Ocurrió un error.', 'error');
      break;
    case 'auth:codigo':
      mostrarLoginCodigo(datos);
      break;
    case 'auth:paso':
      $('loginPaso').textContent = datos;
      break;
    case 'auth:listo':
      estado.auth = { conectado: true, cuenta: datos };
      ocultarModalLogin();
      pintarCuenta();
      toast(`Sesión iniciada como ${datos.nombre}.`, 'exito');
      break;
    case 'auth:estado':
      estado.auth = datos;
      pintarCuenta();
      break;
    case 'auth:error':
      mostrarLoginError(datos);
      break;
    case 'auth:requiere-login':
      estado.auth = { conectado: false, cuenta: null };
      pintarCuenta();
      toast(datos?.mensaje || 'Necesitás iniciar sesión de nuevo.');
      abrirLogin();
      break;
    case 'modpack:estado':
      if (estado.juego) estado.juego.modpack = datos;
      pintarInicio();
      break;
    case 'actualizador:estado':
      estado.actualizador = datos;
      pintarActualizador();
      break;
    default:
      break;
  }
}

/* ================= Inicio ================= */
async function iniciar() {
  estado.info = await api.invocar('config:obtener');
  estado.config = estado.info.config;
  aplicarFondo();
  pintarAjustes();
  conectarAjustes();

  estado.auth = await api.invocar('auth:estado');
  pintarCuenta();
  $('consola').textContent = await api.invocar('consola:historial');

  api.alEvento(manejarEvento);

  // Navegación
  document.querySelectorAll('.nav-item').forEach((boton) => {
    boton.addEventListener('click', () => mostrarVista(boton.dataset.vista));
  });

  // Controles de ventana
  $('btnMinimizar').addEventListener('click', () => api.invocar('ventana:minimizar'));
  $('btnMaximizar').addEventListener('click', () => api.invocar('ventana:maximizar'));
  $('btnCerrar').addEventListener('click', () => api.invocar('ventana:cerrar'));

  // Inicio
  $('btnJugar').addEventListener('click', jugar);
  $('btnActualizarModpack').addEventListener('click', actualizarModpack);
  $('btnIniciarSesion').addEventListener('click', () => abrirLogin());
  $('btnModoOffline').addEventListener('click', () => abrirLogin(true));
  $('btnCerrarSesion').addEventListener('click', cerrarSesion);
  $('btnAjustesLogin').addEventListener('click', () => abrirLogin());
  $('btnAjustesOffline').addEventListener('click', () => abrirLogin(true));
  $('btnAjustesLogout').addEventListener('click', cerrarSesion);
  $('cuentaMini').addEventListener('click', () => {
    if (estado.auth.conectado) mostrarVista('ajustes');
    else abrirLogin();
  });

  // Modal login
  $('btnCerrarModalLogin').addEventListener('click', () => {
    api.invocar('auth:cancelar');
    ocultarModalLogin();
  });
  $('btnLoginMicrosoft').addEventListener('click', iniciarMicrosoft);
  $('btnEntrarOffline').addEventListener('click', entrarOffline);
  $('nombreOffline').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') entrarOffline();
  });
  $('btnVolverLogin').addEventListener('click', mostrarLoginInicio);
  $('btnCopiarCodigo').addEventListener('click', () => {
    api.invocar('sistema:copiar', estado.loginCodigo);
    toast('Código copiado.');
  });
  $('btnAbrirMicrosoft').addEventListener('click', () => api.invocar('sistema:abrir-enlace', estado.loginUrl));
  $('btnReintentarLogin').addEventListener('click', iniciarMicrosoft);

  // Consola
  $('btnLimpiarConsola').addEventListener('click', () => {
    $('consola').textContent = '';
  });
  $('btnCopiarConsola').addEventListener('click', () => {
    api.invocar('sistema:copiar', $('consola').textContent);
    toast('Consola copiada.');
  });
  $('btnDetenerJuego').addEventListener('click', async () => {
    await api.invocar('juego:detener');
    toast('Deteniendo el juego...');
  });

  refrescarEstado();
  pintarEstadoJava();
  pintarActualizador();
}

iniciar().catch((error) => {
  console.error(error);
  toast(`Error al iniciar la interfaz: ${error.message || error}`, 'error');
});
