# Moroland Launcher

Lanzador premium (solo cuentas de Microsoft con Minecraft: Java Edition) para el modpack **Moroland** (Minecraft 26.2 + NeoForge 26.2.0.95). Hecho con Electron, interfaz en español, pensado para amigos y con actualización automática tanto del **lanzador** como del **modpack** usando GitHub.

![Moroland Launcher](build/icon.png)

## Características

- **Interfaz en español** con fondo de video, escudo de Moroland, diseño oscuro/rojo y ventana personalizada.
- **Inicio de sesión premium con Microsoft** (flujo de código de dispositivo: abrís `microsoft.com/link`, pegás el código y listo). No hay modo offline ni cuentas piratas.
- **Instalación automática de Minecraft 26.2 y NeoForge 26.2.0.95**: descarga librerías, recursos y Java 25 (Temurin) si hace falta.
- **Modpack autoactualizable**: sincroniza solo los archivos nuevos o modificados desde el repositorio de GitHub del modpack, con verificación SHA-256.
- **Lanzador autoactualizable**: usa `electron-updater` con GitHub Releases (AppImage en Linux, instalador NSIS en Windows).
- **Muy configurable**: memoria RAM mínima/máxima, recolector de basura (ZGC/G1GC), optimizaciones de JVM, argumentos extra, ruta de Java, resolución, carpeta del juego, comportamiento de la ventana al jugar, repositorio/rama del modpack, video de fondo y opacidad, etc.
- **Consola integrada** con la salida del lanzador y de Minecraft, botón para detener el juego y copiar el registro.
- **Compilado para Linux y Windows** (AppImage, `.deb`, instalador NSIS y versión portable para Windows).
- **Modo portátil opcional**: creá un archivo `portable.txt` junto al ejecutable y todos los datos se guardan en la carpeta `datos` de al lado.

## Uso para jugadores

1. Descargá la última versión desde **Releases** del repositorio del lanzador:
   - Windows: `MorolandLauncher-Setup-x.x.x-x64.exe` (instalador) o `MorolandLauncher-Portable-x.x.x-x64.exe`.
   - Linux: `MorolandLauncher-x.x.x-linux-x86_64.AppImage` (dar permiso de ejecución) o `MorolandLauncher-x.x.x-linux-amd64.deb`.
2. Abrí el lanzador, entrá a **Tu cuenta → Iniciar sesión con Microsoft** y seguí el código que se muestra.
3. Presioná **JUGAR**. La primera vez descarga Minecraft, NeoForge, Java (si falta) y el modpack; las siguientes veces solo actualiza lo que cambió.

El lanzador avisa arriba a la derecha cuando hay una versión nueva. En Windows (NSIS) y Linux (AppImage) se descarga e instala sola; en `.deb` o versión portable se descarga el archivo nuevo desde Releases.

### Dónde se guardan las cosas

| Qué | Linux | Windows |
| --- | --- | --- |
| Configuración, sesión, Java, caché | `~/.config/Moroland Launcher/` | `%APPDATA%\Moroland Launcher\` |
| Minecraft, librerías y modpack | `~/.config/Moroland Launcher/minecraft/` (o la carpeta que elijas en Ajustes) | `%APPDATA%\Moroland Launcher\minecraft\` |

Con `portable.txt` al lado del ejecutable, todo va a `<carpeta del ejecutable>/datos/`. También se puede forzar otra carpeta con la variable de entorno `MOROLAND_DATA`.

## Desarrollo

Requiere Node.js 20 o superior.

```bash
npm install
npm run start          # abre el lanzador en modo desarrollo
```

Nota: si Electron no arranca en Linux por el sandbox, usá `npm run start:sin-sandbox`.

Pruebas de integración del núcleo (sin interfaz):

```bash
node tools/probar-modpack.js    # prueba la sincronización del modpack con un servidor local
node tools/probar-nucleo.js lanzar 60   # descarga/instala y abre Minecraft (usa .tmp-test)
```

## Compilar para Linux y Windows

```bash
npm run dist:linux     # AppImage + .deb  → dist/
npm run dist:win       # NSIS + portable → dist/  (en Linux necesita wine instalado)
npm run dist           # todo junto
```

Los archivos generados quedan en `dist/`. El ícono se genera desde `assets/images/depmoron.png` (`build/icon.png`, `build/icon.ico`, `build/icons/`).

## Actualización automática del lanzador

El `package.json` ya tiene configurado `publish` para GitHub:

```json
"publish": [{ "provider": "github", "owner": "lautiapetr2", "repo": "moroland-launcher" }]
```

1. Creá el repositorio `lautiapetr2/moroland-launcher` en GitHub (puede estar vacío).
2. Iniciá sesión con `gh auth login` (el usuario ya tiene `gh` configurado).
3. Publicá una versión:

   ```bash
   npm version patch --no-git-tag-version   # sube la versión (1.0.0 → 1.0.1)
   GH_TOKEN="$(gh auth token)" npm run publicar
   ```

   `electron-builder` compila Linux y Windows, crea el Release en GitHub, sube los instaladores y los archivos `latest.yml` / `latest-linux.yml` que necesita el actualizador.

4. Los jugadores que ya tienen el lanzador instalado reciben el aviso automáticamente. En Windows el instalador NSIS se actualiza solo; en Linux solo la AppImage (necesita estar ejecutada como AppImage). En `.deb` y portable hay que bajar el archivo nuevo de Releases.

También podés disparar la publicación desde GitHub Actions si más adelante agregás un workflow que ejecute `npm run publicar` con `GH_TOKEN`.

## Actualización automática del modpack (y los mods de más de 100 MB)

GitHub **no acepta archivos de más de 100 MB** en un repositorio normal. El modpack tiene dos mods que pasan ese límite (`cyanspeech-runtime` de ~118 MB y `watermedia_binaries` de ~145 MB). La solución implementada:

- **Archivos de hasta 40 MB** (umbral configurable): van al repositorio `lautiapetr2/moroland-modpack` y se descargan desde `raw.githubusercontent.com`.
- **Archivos de más de 40 MB** (incluidos los dos de más de 100 MB): se suben como **assets de un GitHub Release** (tag `recursos`, límite 2 GB por archivo). No entran en git, así el repositorio queda liviano (~665 MB en vez de superar 1 GB).
- Se genera `manifest.json` con la lista completa de archivos: ruta, tamaño, SHA-256 y URL de descarga. El lanzador lee ese manifiesto y descarga solo lo que falta o cambió.

### Publicar una actualización del modpack

Con el modpack abierto/cerrado en PrismLauncher (no importa si está abierto, pero cerrá Minecraft para evitar archivos a medio escribir):

```bash
node tools/publicar-modpack.mjs \
  --modpack "/home/lautaro/.local/share/PrismLauncher/instances/Moroland" \
  --novedades "Agregué el mod X y corregí configuraciones"
```

Qué hace el script (`tools/publicar-modpack.mjs`):

1. Recorre `mods`, `config`, `defaultconfigs`, `resourcepacks`, `shaderpacks`, `fancymenu_data`, `tacz`, `diorama`, `dioramamaps`, `CustomSkinLoader`, `easy_npc`, `emotes`, `upscalepacks`, `local`, `schematics` e `icon.png`.
2. Los archivos grandes los sube con `gh release upload` al Release `recursos` (lo crea si no existe).
3. Genera `manifest.json` y actualiza `.gitignore` (protege saves, logs, screenshots, options.txt, etc. y los archivos grandes).
4. Hace `git add`, `git commit` y `git push` al repositorio `lautiapetr2/moroland-modpack` (rama `main`).

Opciones útiles:

- `--umbral 40` — tamaño en MB a partir del cual un archivo va a Releases.
- `--version 1.2.0` — versión del manifiesto (por defecto usa fecha y hora).
- `--dry-run` — muestra qué haría sin subir ni escribir nada.
- `--no-push` — hace el commit local pero no sube a GitHub.
- `--repo usuario/repo`, `--rama main`, `--tag recursos`.

Requisitos: `git` y `gh` con sesión iniciada (`gh auth status`) y permisos de escritura en el repositorio. Si el repositorio está vacío, el script configura el remoto `origin` automáticamente; si el remoto ya existe con otro repositorio, cambialo con `git remote set-url origin https://github.com/lautiapetr2/moroland-modpack.git`.

Cada vez que publiques, los jugadores verán la actualización al abrir el lanzador (o al presionar **JUGAR**, porque se sincroniza automáticamente antes de iniciar). Los archivos que ya no estén en el manifiesto se eliminan si está activada la opción **Eliminar archivos viejos del modpack**.

### Probar el modpack sin publicar

En **Ajustes → Modpack** podés cambiar el repositorio, la rama o poner una URL de manifiesto propia. El botón **Verificar modpack** compara sin descargar y **Actualizar modpack ahora** sincroniza en el momento.

## Estructura del proyecto

```
src/main/        Proceso principal (config, auth, java, minecraft, modpack, updater, main)
src/preload/     Puente seguro entre la interfaz y el proceso principal
src/renderer/    Interfaz (HTML, CSS y JS en español)
assets/          Imágenes del club, video de fondo
tools/           Publicador del modpack y pruebas de integración
build/           Íconos para electron-builder
```

## Notas técnicas

- **Java**: se busca Java 25 en el sistema (ruta personalizada, `JAVA_HOME`, `PATH`, carpetas habituales). Si no está, se descarga Temurin 25 desde la API de Adoptium y se guarda en la carpeta de datos del lanzador.
- **Inicio de sesión**: se usa el cliente público de PrismLauncher (`c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb`) con permisos `XboxLive.SignIn XboxLive.offline_access`. Si preferís usar tu propia aplicación de Microsoft Entra, definí la variable de entorno `MOROLAND_MS_CLIENT_ID` antes de abrir el lanzador.
- **NeoForge**: el lanzador descarga el instalador oficial y ejecuta `--installClient`. El cliente parcheado y el universal de NeoForge no se agregan al classpath de la JVM: FancyModLoader los encuentra mediante `-DlibraryDirectory`.
- **Seguridad**: la sesión se guarda en `cuenta.json`; si el sistema ofrece `safeStorage`, los tokens se cifran.
- **Verificación**: el lanzador comprueba SHA-1 de Minecraft/librerías y SHA-256 de todos los archivos del modpack.

## Créditos

- Escudo, título y video: recursos aportados por el creador del modpack.
- Minecraft es una marca de Mojang Studios / Microsoft. Este proyecto no está afiliado a Mojang ni a Microsoft.
