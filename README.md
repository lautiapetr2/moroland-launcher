# Moroland Launcher

Lanzador para el modpack **Moroland** (Minecraft 26.2 + NeoForge 26.2.0.95), con cuentas premium de Microsoft y modo offline para usuarios no premium. Hecho con Electron, interfaz en español, pensado para amigos y con actualización automática tanto del **lanzador** como del **modpack** usando GitHub.

![Moroland Launcher](build/icon.png)

## Características

- **Interfaz en español** con fondo de video, escudo de Moroland, diseño oscuro/rojo y ventana personalizada.
- **Inicio de sesión premium con Microsoft** (flujo de código de dispositivo: abrís `microsoft.com/link`, pegás el código y listo).
- **Modo offline (no premium)**: jugá con un nombre de usuario local sin cuenta de Microsoft. Sirve para servidores con `online-mode=false`; no sirve para servidores premium.
- **Instalación automática de Minecraft 26.2 y NeoForge 26.2.0.95**: descarga librerías, recursos y Java 25 (Temurin) si hace falta.
- **Modpack autoactualizable**: sincroniza solo los archivos nuevos o modificados desde el repositorio de GitHub del modpack, con verificación SHA-256.
- **Tipo de mapa configurable**: en **Ajustes → Modpack** elegís entre **Diorama** y **Xaero**. El lanzador alterna los mods correspondientes con `.disabled` al instante y mantiene la elección después de cada actualización del modpack.
- **Recursos de Ad Astra automáticos**: el lanzador descarga el cliente oficial de Minecraft 1.21.1 desde Mojang en `config/ad-astra-adapted/external-assets/` para que Ad Astra: Adapted muestre las texturas de huevos de generación.
- **Lanzador autoactualizable**: usa `electron-updater` con GitHub Releases (AppImage en Linux, instalador NSIS en Windows).
- **Muy configurable**: memoria RAM mínima/máxima, recolector de basura (ZGC/G1GC), optimizaciones de JVM, argumentos extra, ruta de Java, resolución, carpeta del juego, comportamiento de la ventana al jugar, repositorio/rama del modpack, video de fondo y opacidad, etc.
- **Consola integrada** con la salida del lanzador y de Minecraft, botón para detener el juego y copiar el registro.
- **Compilado para Linux y Windows** (AppImage, `.deb`, instalador NSIS y versión portable para Windows).
- **Modo portátil opcional**: creá un archivo `portable.txt` junto al ejecutable y todos los datos se guardan en la carpeta `datos` de al lado.

## Uso para jugadores

1. Descargá la última versión desde **Releases** del repositorio del lanzador:
   - Windows: `MorolandLauncher-Setup-x.x.x-x64.exe` (instalador) o `MorolandLauncher-Portable-x.x.x-x64.exe`.
   - Linux: `MorolandLauncher-x.x.x-linux-x86_64.AppImage` (dar permiso de ejecución) o `MorolandLauncher-x.x.x-linux-amd64.deb`.
2. Abrí el lanzador y elegí tu cuenta:
   - **Premium**: entrá a **Tu cuenta → Iniciar sesión con Microsoft** y seguí el código que se muestra.
   - **No premium (offline)**: entrá a **Tu cuenta → Entrar en modo offline**, escribí un nombre de 3 a 16 caracteres (letras, números y `_`) y confirmá. Sirve para jugar el modpack y entrar a servidores con `online-mode=false`.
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

## Publicar versiones

Acá está el paso a paso para publicar una versión nueva del lanzador o del modpack. Los jugadores reciben las dos actualizaciones desde GitHub.

### Antes de empezar (una sola vez)

1. Tené instalados `git` y `gh` (GitHub CLI).
2. Iniciá sesión en GitHub desde la terminal:

   ```bash
   gh auth login
   ```

3. Comprobá la sesión:

   ```bash
   gh auth status
   ```

   Tiene que decir `Logged in to github.com account lautiapetr2`. Si el token venció, `gh auth login` lo renueva.

### Publicar una versión nueva del lanzador

Cada versión del lanzador es un Release en `lautiapetr2/moroland-launcher`. El número de versión sale de `package.json`.

1. Abrí una terminal en la carpeta del proyecto:

   ```bash
   cd /mnt/hdd/moroland-launcher
   ```

2. Revisá que la sesión de GitHub siga activa:

   ```bash
   gh auth status
   ```

3. Probá el lanzador antes de publicar (opcional, pero recomendado):

   ```bash
   npm run start
   ```

4. Guardá en git los cambios de código que quieras publicar. Si no hay cambios, saltá al paso 5:

   ```bash
   git status
   git add -A
   git commit -m "Descripción de los cambios"
   git push origin main
   ```

   `git status` muestra qué archivos cambiaron. `dist/` y `node_modules/` están ignorados por `.gitignore`.

5. Subí el número de versión:

   ```bash
   npm version patch --no-git-tag-version
   ```

   Por ejemplo, `1.0.1` pasa a `1.0.2`. Usá `patch` para cambios chicos (1.0.x), `minor` para funciones nuevas (1.x.0) y `major` para cambios grandes (x.0.0).

6. Guardá el cambio de versión en GitHub:

   ```bash
   git add package.json package-lock.json
   git commit -m "Versión 1.0.2"
   git push origin main
   ```

   Cambiá `1.0.2` por la versión que mostró el comando del paso 5.

7. Compilá para Linux y Windows, creá el Release y subí los archivos:

   ```bash
   GH_TOKEN="$(gh auth token)" npm run publicar
   ```

   Este paso tarda varios minutos porque genera la AppImage, el `.deb`, el instalador NSIS y el portable. Al terminar, el Release de GitHub tiene que tener:
   - `MorolandLauncher-x.x.x-linux-x86_64.AppImage`
   - `MorolandLauncher-x.x.x-linux-amd64.deb`
   - `MorolandLauncher-Setup-x.x.x-x64.exe` y `MorolandLauncher-Setup-x.x.x-x64.exe.blockmap`
   - `MorolandLauncher-Portable-x.x.x-x64.exe`
   - `latest.yml` y `latest-linux.yml` (los usa el actualizador automático)

   Si `gh auth token` falla porque el token venció, ejecutá `gh auth login` y repetí este paso.

8. Verificá el Release:

   ```bash
   gh release view v1.0.2 -R lautiapetr2/moroland-launcher
   ```

   Tiene que mostrar el tag `v1.0.2` y todos los archivos del paso 7. El tag siempre lleva una `v` adelante de la versión de `package.json`.

9. Los jugadores reciben el aviso al abrir el lanzador. En Windows el instalador NSIS se actualiza solo. En Linux solo se actualiza sola la AppImage (ejecutada como AppImage); en `.deb` y portable hay que descargar el archivo nuevo desde Releases.

Notas:

- El repositorio tiene que tener al menos un commit antes de crear el Release, porque GitHub no permite Releases en repositorios vacíos. Si aparece `Repository is empty`, subí primero el código con `git push origin main` y repetí el paso 7.
- No ejecutes `npm run publicar` dos veces para la misma versión. Si necesitás corregir algo, subí la versión otra vez con el paso 5.
- Si venís de otro repo o el remoto no existe, configuralo una sola vez:

  ```bash
  git remote add origin https://github.com/lautiapetr2/moroland-launcher.git
  git push -u origin main
  ```

### Publicar una versión nueva del modpack

El modpack vive en `lautiapetr2/moroland-modpack`. Los jugadores reciben los cambios desde `manifest.json`.

GitHub **no acepta archivos de más de 100 MB** en un repositorio normal. El modpack tiene dos mods que pasan ese límite (`cyanspeech-runtime` de ~118 MB y `watermedia_binaries` de ~145 MB). La solución implementada:

- **Archivos de hasta 40 MB** (umbral configurable): van al repositorio `lautiapetr2/moroland-modpack` y se descargan desde `raw.githubusercontent.com`.
- **Archivos de más de 40 MB** (incluidos los dos de más de 100 MB): se suben como **assets de un GitHub Release** (tag `recursos`, límite 2 GB por archivo). No entran en git, así el repositorio queda liviano (~665 MB en vez de superar 1 GB).
- Se genera `manifest.json` con la lista completa de archivos: ruta, tamaño, SHA-256 y URL de descarga. El lanzador lee ese manifiesto y descarga solo lo que falta o cambió.

1. Abrí Minecraft desde PrismLauncher, probá los cambios y cerralo. Cerrá el juego antes de publicar para evitar archivos a medio escribir.

2. Abrí una terminal en la carpeta del proyecto:

   ```bash
   cd /mnt/hdd/moroland-launcher
   ```

3. Comprobá la sesión de GitHub:

   ```bash
   gh auth status
   ```

   Si no hay sesión, ejecutá `gh auth login`.

4. Opcional: mirá qué se publicaría sin subir ni modificar nada:

   ```bash
   node tools/publicar-modpack.mjs \
     --modpack "/home/lautaro/.local/share/PrismLauncher/instances/Moroland" \
     --novedades "Descripción de los cambios" \
     --dry-run
   ```

   Muestra cuántos archivos van al repositorio, cuáles van al Release `recursos` y cuánto pesan.

5. Publicá el modpack. Cambiá el texto de `--novedades` por lo que verán los jugadores en el lanzador:

   ```bash
   node tools/publicar-modpack.mjs \
     --modpack "/home/lautaro/.local/share/PrismLauncher/instances/Moroland" \
     --novedades "Agregué el mod X y corregí configuraciones"
   ```

   También se puede escribir en una sola línea:

   ```bash
   node tools/publicar-modpack.mjs --modpack "/home/lautaro/.local/share/PrismLauncher/instances/Moroland" --novedades "Agregué el mod X y corregí configuraciones"
   ```

   Las `\` del final solo sirven para partir el comando en varias líneas.

6. Esperá a que termine. El resultado final tiene que decir:

   `✔ Modpack publicado. Los jugadores recibirán la actualización al abrir el lanzador.`

   Qué hace el script (`tools/publicar-modpack.mjs`), en orden:
   1. Recorre `mods`, `config`, `defaultconfigs`, `resourcepacks`, `shaderpacks`, `fancymenu_data`, `tacz`, `diorama`, `dioramamaps`, `CustomSkinLoader`, `easy_npc`, `emotes`, `upscalepacks`, `local`, `schematics` e `icon.png`.
   2. Los archivos de más de 40 MB los sube con `gh release upload` al Release `recursos` (lo crea si no existe).
   3. Genera `manifest.json` y actualiza `.gitignore` (protege saves, logs, screenshots, options.txt, etc. y los archivos grandes).
   4. Prepara git y verifica que todos los archivos chicos del manifiesto estén en el índice. Si algún `.gitignore` excluyó alguno, lo agrega con `git add -f`. Si falta uno o hay un archivo grande rastreado, corta con error y no publica.
   5. Hace `git commit` y `git push` a la rama `main`. Si el repositorio está vacío, primero sube el commit y después crea el Release.

7. Verificá la publicación:

   ```bash
   gh release view recursos -R lautiapetr2/moroland-modpack
   gh api repos/lautiapetr2/moroland-modpack/commits/main --jq '.commit.message'
   ```

   El primer comando muestra los mods grandes del Release. El segundo muestra el último commit del modpack.

8. Los jugadores reciben la actualización al abrir el lanzador (o al presionar **JUGAR**, porque se sincroniza automáticamente antes de iniciar). Los archivos que ya no estén en el manifiesto se eliminan si está activada la opción **Eliminar archivos viejos del modpack**.

Opciones útiles:

- `--umbral 40` — tamaño en MB a partir del cual un archivo va a Releases.
- `--version 1.2.0` — versión del manifiesto (por defecto usa fecha y hora).
- `--novedades "texto"` — texto que ven los jugadores.
- `--dry-run` — muestra qué haría sin subir ni escribir nada.
- `--no-push` — hace el commit local pero no sube a GitHub. No usar con un repositorio vacío.
- `--no-git` — no hace commit ni push; solo sube los archivos grandes y genera `manifest.json`.
- `--repo usuario/repo`, `--rama main`, `--tag recursos`.

Requisitos: `git` y `gh` con sesión iniciada (`gh auth status`) y permisos de escritura en el repositorio. El script configura el remoto `origin` automáticamente. Si el remoto ya apunta a otro repositorio, cambialo con:

```bash
cd "/home/lautaro/.local/share/PrismLauncher/instances/Moroland"
git remote set-url origin https://github.com/lautiapetr2/moroland-modpack.git
```

Si aparece `No se pudo crear el Release "recursos"`, revisá `gh auth status` y, si el repositorio está vacío, publicá sin `--no-push`.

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
- **Sesión offline**: el nombre se guarda en `cuenta.json` con `tipo: offline`. El UUID se calcula como en Minecraft (`OfflinePlayer:<nombre>`), así el servidor con `online-mode=false` reconoce al jugador. Se lanza con `--accessToken 0`.
- **Seguridad**: la sesión se guarda en `cuenta.json`; si el sistema ofrece `safeStorage`, los tokens se cifran.
- **Verificación**: el lanzador comprueba SHA-1 de Minecraft/librerías y SHA-256 de todos los archivos del modpack.

## Créditos

- Escudo, título y video: recursos aportados por el creador del modpack.
- Minecraft es una marca de Mojang Studios / Microsoft. Este proyecto no está afiliado a Mojang ni a Microsoft.
