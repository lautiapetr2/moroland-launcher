'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { leerJson, escribirJson, asegurarDir } = require('./util');

const NOMBRE_OFFLINE_RE = /^[A-Za-z0-9_]{3,16}$/;

// UUID que usa Minecraft para jugadores offline (UUID v3 de "OfflinePlayer:<nombre>").
function uuidOffline(nombre) {
  const bytes = crypto.createHash('md5').update(`OfflinePlayer:${nombre}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Cliente público de PrismLauncher (aplicación registrada en Microsoft Entra).
// Se puede sobreescribir con la variable de entorno MOROLAND_MS_CLIENT_ID.
const CLIENTE_ID = process.env.MOROLAND_MS_CLIENT_ID || 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb';
const SCOPE = 'XboxLive.SignIn XboxLive.offline_access';
const URL_DISPOSITIVO = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const URL_TOKEN = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';

const ERRORES_XSTS = {
  2148916227: 'Xbox bloqueó esta cuenta por incumplir las normas de la comunidad.',
  2148916229: 'Esta cuenta está restringida por control parental.',
  2148916233: 'Esta cuenta de Microsoft no tiene un perfil de Xbox. Creá uno en https://signup.live.com/signup',
  2148916234: 'Esta cuenta no aceptó los términos de servicio de Xbox.',
  2148916235: 'Xbox no está disponible en la región de esta cuenta.',
  2148916236: 'Esta cuenta necesita verificación de edad.',
  2148916237: 'Esta cuenta alcanzó el límite de tiempo de juego.',
  2148916238: 'Esta cuenta es de un menor y necesita aprobación familiar.',
};

async function pedirToken(datos) {
  const respuesta = await fetch(URL_TOKEN, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams({ client_id: CLIENTE_ID, ...datos }).toString(),
  });
  const cuerpo = await respuesta.json().catch(() => ({}));
  return { ok: respuesta.ok, cuerpo };
}

class Autenticacion {
  constructor({ dirDatos, emit, safeStorage }) {
    this.rutaCuenta = path.join(dirDatos, 'cuenta.json');
    this.emit = emit;
    this.safeStorage = safeStorage || null;
    this.cuenta = null;
    this.refreshToken = '';
    this.accessTokenMsa = '';
    this.expiraMsa = 0;
    this.intentoActual = 0;
    this.cancelado = false;
    this.iniciando = false;
  }

  cifrar(texto) {
    try {
      if (this.safeStorage && this.safeStorage.isEncryptionAvailable() && texto) {
        return 'cifrado:' + this.safeStorage.encryptString(texto).toString('base64');
      }
    } catch {
      // Si falla el cifrado, se guarda en texto plano.
    }
    return texto || '';
  }

  descifrar(texto) {
    if (!texto) return '';
    if (texto.startsWith('cifrado:')) {
      try {
        return this.safeStorage.decryptString(Buffer.from(texto.slice(8), 'base64'));
      } catch {
        return '';
      }
    }
    return texto;
  }

  async cargar() {
    const guardado = await leerJson(this.rutaCuenta, null);
    if (!guardado) return { conectado: false };
    this.refreshToken = this.descifrar(guardado.refreshToken);
    this.cuenta = guardado.cuenta || null;
    this.expiraMsa = guardado.expiraMsa || 0;
    this.accessTokenMsa = this.descifrar(guardado.accessTokenMsa);
    return this.estado();
  }

  estado() {
    return {
      conectado: Boolean(this.cuenta && this.cuenta.uuid),
      cuenta: this.cuenta,
      iniciando: this.iniciando,
    };
  }

  async guardar() {
    await asegurarDir(path.dirname(this.rutaCuenta));
    await escribirJson(this.rutaCuenta, {
      refreshToken: this.cifrar(this.refreshToken),
      accessTokenMsa: this.cifrar(this.accessTokenMsa),
      expiraMsa: this.expiraMsa,
      cuenta: this.cuenta,
    });
  }

  async limpiar() {
    this.cuenta = null;
    this.refreshToken = '';
    this.accessTokenMsa = '';
    this.expiraMsa = 0;
    await fsp.rm(this.rutaCuenta, { force: true }).catch(() => {});
  }

  cancelarInicio() {
    this.cancelado = true;
    this.iniciando = false;
  }

  async cerrarSesion() {
    this.cancelarInicio();
    await this.limpiar();
    this.emit('auth:estado', this.estado());
  }

  /**
   * Inicia el flujo de código de dispositivo. Devuelve el código para mostrar
   * y sigue consultando el estado en segundo plano.
   */
  /**
   * Inicia sesión en modo offline con un nombre local (sin cuenta premium).
   * Sirve para jugar el modpack y entrar a servidores con online-mode=false.
   */
  async iniciarSesionOffline(nombreCrudo) {
    const nombre = String(nombreCrudo || '').trim();
    if (!NOMBRE_OFFLINE_RE.test(nombre)) {
      throw new Error('El nombre debe tener entre 3 y 16 caracteres: letras, números y guion bajo (_).');
    }
    this.cancelarInicio();
    this.cancelado = false;
    this.iniciando = false;
    this.refreshToken = '';
    this.accessTokenMsa = '';
    this.expiraMsa = 0;
    this.cuenta = {
      nombre,
      uuid: uuidOffline(nombre),
      skinUrl: '',
      xuid: '',
      accessTokenMc: '0',
      tipo: 'offline',
    };
    await this.guardar();
    this.emit('auth:estado', this.estado());
    return this.cuenta;
  }

  async iniciarSesion() {
    this.cancelarInicio();
    this.cancelado = false;
    this.iniciando = true;
    const intento = ++this.intentoActual;

    const respuesta = await fetch(URL_DISPOSITIVO, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({ client_id: CLIENTE_ID, scope: SCOPE }).toString(),
    });
    const cuerpo = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok || !cuerpo.user_code) {
      this.iniciando = false;
      throw new Error(
        cuerpo.error_description || 'No se pudo iniciar el inicio de sesión con Microsoft.'
      );
    }
    const info = {
      codigoUsuario: cuerpo.user_code,
      urlVerificacion: cuerpo.verification_uri || 'https://www.microsoft.com/link',
      expiraEn: cuerpo.expires_in || 900,
      intervalo: cuerpo.interval || 5,
      mensaje: cuerpo.message || '',
    };
    this.emit('auth:codigo', info);
    this.emit('auth:estado', this.estado());
    this.consultarToken(cuerpo.device_code, info.intervalo, info.expiraEn, intento).catch(
      (error) => {
        if (intento !== this.intentoActual) return;
        this.iniciando = false;
        this.emit('auth:error', error.message || String(error));
        this.emit('auth:estado', this.estado());
      }
    );
    return info;
  }

  async consultarToken(deviceCode, intervalo, expiraEn, intento) {
    const limite = Date.now() + expiraEn * 1000;
    let espera = Math.max(1, intervalo) * 1000;
    while (!this.cancelado && intento === this.intentoActual && Date.now() < limite) {
      await new Promise((r) => setTimeout(r, espera));
      if (this.cancelado || intento !== this.intentoActual) return;
      const { ok, cuerpo } = await pedirToken({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
      });
      if (ok && cuerpo.access_token) {
        if (intento !== this.intentoActual) return;
        await this.completarConMsa(cuerpo.access_token, cuerpo.refresh_token, cuerpo.expires_in);
        return;
      }
      const error = cuerpo.error;
      if (error === 'authorization_pending') continue;
      if (error === 'slow_down') {
        espera += 5000;
        continue;
      }
      if (error === 'expired_token') {
        throw new Error('El código expiró. Pedí uno nuevo.');
      }
      if (error === 'authorization_declined') {
        throw new Error('Cancelaste el inicio de sesión en Microsoft.');
      }
      throw new Error(cuerpo.error_description || error || 'Error de autenticación.');
    }
    if (!this.cancelado && Date.now() >= limite) {
      throw new Error('El código expiró. Pedí uno nuevo.');
    }
  }

  async completarConMsa(accessTokenMsa, refreshToken, expiresIn = 3600) {
    this.emit('auth:paso', 'Verificando cuenta de Xbox Live...');
    const perfil = await this.cadenaXbox(accessTokenMsa);
    this.accessTokenMsa = accessTokenMsa;
    this.expiraMsa = Date.now() + expiresIn * 1000 - 60000;
    if (refreshToken) this.refreshToken = refreshToken;
    this.cuenta = {
      id: perfil.id,
      nombre: perfil.name,
      uuid: perfil.id,
      skinUrl: perfil.skins?.[0]?.url || '',
      xuid: perfil.xuid || '',
      accessTokenMc: perfil.accessToken,
      tipo: 'msa',
    };
    this.iniciando = false;
    await this.guardar();
    this.emit('auth:listo', this.cuenta);
    this.emit('auth:estado', this.estado());
    return this.cuenta;
  }

  async cadenaXbox(accessTokenMsa) {
    // 1. Xbox Live
    let r = await fetch('https://user.auth.xboxlive.com/user/authenticate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        Properties: {
          AuthMethod: 'RPS',
          SiteName: 'user.auth.xboxlive.com',
          RpsTicket: `d=${accessTokenMsa}`,
        },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT',
      }),
    });
    if (!r.ok) throw new Error('Microsoft rechazó el token de Xbox Live. Intentá de nuevo.');
    const xbl = await r.json();

    // 2. XSTS
    r = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT',
      }),
    });
    if (r.status === 401) {
      const cuerpo = await r.json().catch(() => ({}));
      const mensaje = ERRORES_XSTS[String(cuerpo.XErr)] || `Error de Xbox (${cuerpo.XErr || 'desconocido'}).`;
      throw new Error(mensaje);
    }
    if (!r.ok) throw new Error('No se pudo autorizar con Xbox Live.');
    const xsts = await r.json();
    const uhs = xbl.DisplayClaims?.xui?.[0]?.uhs;
    if (!uhs) throw new Error('Respuesta inesperada de Xbox Live.');

    // 3. Minecraft Services
    r = await fetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identityToken: `XBL3.0 x=${uhs};${xsts.Token}` }),
    });
    if (!r.ok) throw new Error('Minecraft rechazó el inicio de sesión.');
    const minecraft = await r.json();
    const accessTokenMc = minecraft.access_token;
    const autorizacion = { Authorization: `Bearer ${accessTokenMc}`, Accept: 'application/json' };

    // 4. Verificar que la cuenta es premium (tiene el juego)
    r = await fetch('https://api.minecraftservices.com/entitlements/mcstore', { headers: autorizacion });
    if (r.ok) {
      const licencias = await r.json();
      const items = licencias.items || [];
      if (items.length === 0) {
        throw new Error('Esta cuenta de Microsoft no tiene Minecraft: Java Edition (premium).');
      }
    }

    // 5. Perfil
    r = await fetch('https://api.minecraftservices.com/minecraft/profile', { headers: autorizacion });
    if (r.status === 404) {
      throw new Error('Esta cuenta no tiene un perfil de Minecraft. Entrá a minecraft.net para crearlo.');
    }
    if (!r.ok) throw new Error('No se pudo obtener el perfil de Minecraft.');
    const perfil = await r.json();
    const xuid = xsts.DisplayClaims?.xui?.[0]?.xid || '';
    return { ...perfil, accessToken: accessTokenMc, xuid };
  }

  async refrescar() {
    if (!this.refreshToken) throw Object.assign(new Error('Necesitás iniciar sesión.'), { requiereLogin: true });
    const { ok, cuerpo } = await pedirToken({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
      scope: SCOPE,
    });
    if (!ok || !cuerpo.access_token) {
      await this.limpiar();
      this.emit('auth:estado', this.estado());
      throw Object.assign(new Error('Tu sesión de Microsoft expiró. Iniciá sesión de nuevo.'), {
        requiereLogin: true,
      });
    }
    // Renovar cadena Xbox/Minecraft con el token nuevo de MSA
    const perfil = await this.cadenaXbox(cuerpo.access_token);
    this.accessTokenMsa = cuerpo.access_token;
    this.refreshToken = cuerpo.refresh_token || this.refreshToken;
    this.expiraMsa = Date.now() + (cuerpo.expires_in || 3600) * 1000 - 60000;
    this.cuenta = {
      ...(this.cuenta || {}),
      id: perfil.id,
      nombre: perfil.name,
      uuid: perfil.id,
      skinUrl: perfil.skins?.[0]?.url || '',
      xuid: perfil.xuid || '',
      accessTokenMc: perfil.accessToken,
      tipo: 'msa',
    };
    await this.guardar();
    this.emit('auth:estado', this.estado());
    return this.cuenta;
  }

  async asegurarSesion() {
    if (!this.cuenta && this.refreshToken) await this.cargar();
    if (this.cuenta?.tipo === 'offline' && this.cuenta.uuid) return this.cuenta;
    if (this.cuenta?.accessTokenMc) {
      // Verificar que el token de Minecraft siga siendo válido
      if (this.expiraMsa > Date.now() + 120000) return this.cuenta;
    }
    if (!this.refreshToken) {
      throw Object.assign(
        new Error('Iniciá sesión con tu cuenta de Microsoft o entrá en modo offline para jugar.'),
        { requiereLogin: true }
      );
    }
    try {
      return await this.refrescar();
    } catch (error) {
      throw Object.assign(new Error(error.message || 'Sesión vencida.'), { requiereLogin: true });
    }
  }
}

module.exports = { Autenticacion, CLIENTE_ID, uuidOffline, NOMBRE_OFFLINE_RE };
