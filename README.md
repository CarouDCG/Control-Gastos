# Control Gastos

App de gastos y ahorro para instalar en tu propio servidor. Un solo servidor sirve a toda la familia: cada persona entra con su usuario y solo ve sus cuentas y sus movimientos.

- **Apuntar rápido:** teclado de importe, categoría y cuenta en tres toques. Lo pensado para apuntar a mano es el efectivo.
- **Importar extractos** de Abanca (cuenta y tarjeta), Santander (.xlsx), Trade Republic y PayPal, o de cualquier banco cuyo CSV tenga fecha, concepto e importe. No duplica: puedes mandar meses repetidos.
- **Cuentas para gastar y de ahorro, separadas**, con traspasos entre ellas.
- **Hoy puedes gastar:** lo que queda en tus cuentas hasta la próxima nómina, quitando fijos, ahorro y gastos anuales, repartido entre los días que faltan.
- **Pagos fijos** (recibos, suscripciones, préstamo) con su estado del mes, y lo que sale el mes que viene.
- **Hucha de gastos anuales:** seguros, ITV o impuestos repartidos en doce meses.
- **Devoluciones:** lo que te devuelven resta del gasto original.
- **Te deben:** apuntas quién y cuánto, y se queda ahí hasta que lo cobres, entero o en parte. Lo que te pagan cada mes o cada año (una suscripción a medias) se renueva solo. Si son de un pago fijo, no cuentan ni como gasto ni como ingreso: solo cuenta tu parte.
- **Gastos compartidos:** "lo pagué por más gente" y una lista de lo que te deben.
- **Límites** por categoría, opcionales. La app los propone a partir de tu media y cada mes te hace un repaso sin paños calientes (se puede quitar en Ajustes).
- **Resumen** por mes, trimestre, 6 meses o año: cuánto ahorras, en qué se va y cómo cuadra tu dinero.
- **Mi plan:** los límites juntos en Inicio, con lo que te queda y en qué te estás pasando.
- **Tarjeta de crédito:** cada cargo cuenta solo las compras hasta el día de cierre. La app lo deduce de los cargos anteriores y se puede cambiar en Ajustes.
- **Tickets y garantías:** una foto del ticket con la fecha y la garantía. Con servidor se guardan en el volumen de datos; sin él, en el aparato. No van en la copia normal: se descargan aparte.
- **Taller** (opcional): pedidos de lo que haces para vender (impresión 3D, manualidades…), con coste, precio recomendado y beneficio.
- **Trabajo** (opcional): extras de la nómina (km, dietas, peajes…) que restan del gasto correspondiente, y compras pagadas con dietas.
- **Instalable en el móvil** como app (PWA).

Sin base de datos externa ni servicios de terceros: Node.js y archivos JSON en un volumen.

---

## Instalación con Docker

Necesitas Docker con el plugin `compose`.

```bash
git clone https://github.com/CarouDCG/control-gastos.git
cd control-gastos
docker compose up -d --build
```

Abre `http://IP-DE-TU-SERVIDOR:8095`. Si ese puerto ya lo usas, define la variable `PUERTO` (en Portainer, en *Environment variables* del stack; o en un archivo `.env` junto al compose).

### Primer uso

1. La primera vez la app te pide **crear el usuario administrador**. Es un usuario normal con sus propias finanzas que, además, puede gestionar cuentas.
2. Entra y sigue el asistente: tus cuentas y su saldo de hoy, tus categorías (quita las que no uses o añade otras), si cobras extras de trabajo en la nómina y, si quieres, límites de gasto. Todo se puede cambiar después en **Ajustes**.
3. Para el resto de la familia: **Ajustes → Usuario y contraseña → Administrar usuarios → Crear usuario**. La app propone una contraseña temporal; pásasela y al entrar por primera vez tendrá que poner la suya.

### Si alguien olvida la contraseña

El administrador entra en **Administrar usuarios**, pulsa **Contraseña temporal** en ese usuario y se la pasa. Al entrar, esa persona elige una nueva. Sus datos no se tocan y sus sesiones abiertas se cierran.

### Qué puede ver el administrador

En la app, el panel de administración **solo gestiona cuentas**: crear, poner contraseña temporal, dar o quitar permiso de administrador y borrar. No hay ninguna pantalla ni ruta para ver los movimientos, saldos o ajustes de otra persona.

Ten en cuenta una cosa: quien tenga acceso al disco del servidor (por ejemplo, por SSH) podría abrir los archivos de datos, porque se guardan sin cifrar. Cifrarlos con la contraseña de cada persona haría imposible recuperar los datos si alguien la olvida. En una familia eso suele ser peor.

---

## Datos y copias de seguridad

- Todo se guarda en el volumen `cg-datos` (`/data` dentro del contenedor). Las contraseñas se guardan cifradas con scrypt y las sesiones como hash, nunca en claro.
- Cada persona puede **descargar una copia** de sus datos en **Ajustes → Copia y datos**, y **cargarla** en otro momento o en otro servidor.
- **Cargar copia o datos…** también acepta un archivo de datos de partida (`{"tipo":"base","base":{…}}`) para traer el historial de movimientos. Lo que ya hayas apuntado en la app se mantiene, y los movimientos de banco que ya vengan en el archivo no se duplican.
- Copia de todo el servidor:

  ```bash
  docker run --rm -v control-gastos_cg-datos:/data -v "$PWD":/copia alpine tar czf /copia/control-gastos-$(date +%F).tgz -C /data .
  ```

Si prefieres los datos en una carpeta tuya, mira el comentario en `docker-compose.yml`.

## Usarlo desde el móvil y desde fuera de casa

Para **instalarla como app en el móvil**, el navegador exige **HTTPS** (o `localhost`). Hay dos opciones sencillas:

- **VPN de casa** (Tailscale, WireGuard). Con Tailscale, `tailscale serve` te da HTTPS sin abrir puertos. Es la opción recomendada.
- **Proxy inverso con certificado** (Nginx Proxy Manager, Caddy, Traefik). En ese caso pon `TRUST_PROXY=1` en `docker-compose.yml` para que la app vea la IP real y sepa que va por HTTPS.

No recomendamos exponer el puerto de la app directamente a internet.

## Actualizar

```bash
git pull
docker compose up -d --build
```

Los datos están en el volumen, así que no se pierden al actualizar.

## Configuración

| Variable | Por defecto | Para qué |
|---|---|---|
| `PUERTO` | `8095` | Puerto del servidor donde se abre la app (docker-compose) |
| `PORT` | `3000` | Puerto dentro del contenedor |
| `DATA_DIR` | `/data` | Dónde se guardan los datos |
| `TRUST_PROXY` | `0` | `1` si está detrás de un proxy inverso |
| `COOKIE_SECURE` | automático | `1` fuerza cookie `Secure`, `0` la quita |
| `SESSION_DAYS` | `60` | Días que dura una sesión sin entrar |

## Sin Docker

Con Node.js 20 o superior:

```bash
npm install
DATA_DIR=./data npm start
```

---

## Versiones sin servidor: Android y Windows

Para quien no quiera montar un servidor, la misma app viene empaquetada:

- **Android:** un `.apk` que se instala directamente (sin Play Store).
- **Windows:** un instalador (`Setup`) o una versión `portable` que se abre sin instalar.

Se descargan desde **Releases** en GitHub. En estas versiones **los datos se guardan solo en ese aparato**, así que conviene descargar una copia de vez en cuando (Ajustes → Copia y datos) y guardarla en otro sitio. Con esa copia puedes pasar tus datos de un aparato a otro o al servidor.

### Widgets

- **Android:** mantén pulsada la pantalla de inicio → Widgets → Control Gastos. Hay dos: «Hoy puedes gastar» (pequeño) y «Mes y cuentas».
- **Windows:** Ajustes → Widget en el escritorio → Mostrar el widget. Es una ventanita siempre visible que puedes mover; desde el icono junto al reloj se puede quitar o hacer que salga al encender el ordenador.
- **En el navegador**, con servidor: `http://IP-DE-TU-SERVIDOR:8095/mini`.

Funcionan con servidor y sin él. Con servidor usan la misma sesión con la que has entrado en la app.

En iPhone, lo práctico es usar la versión de servidor y añadirla a la pantalla de inicio desde Safari.

### Actualizaciones

Desde la 1.6.0, las apps miran si hay una versión nueva en **Releases** y avisan:

- **Windows (instalador):** la baja sola y se instala al aceptar o al cerrar la app. La versión portable solo avisa y abre la descarga.
- **Android:** la baja y abre el instalador. La primera vez hay que permitir a la app instalar aplicaciones; Android pide confirmación siempre.

Para que funcione, el repositorio (o al menos sus Releases) tiene que ser **público**: con uno privado haría falta meter una clave dentro de la app, y cualquiera podría sacarla.

El servidor se puede actualizar solo desde Portainer: en el stack, activa **GitOps updates → Polling**.

### Cómo se compilan

Las compila GitHub Actions (`.github/workflows/apps.yml`) cada vez que se publica una etiqueta `v*` (por ejemplo `v1.0.0`), y también se pueden lanzar a mano desde la pestaña **Actions**.

El APK se firma siempre con la misma clave, para que el móvil acepte las actualizaciones sin desinstalar. La clave va en dos secretos del repositorio (**Settings → Secrets and variables → Actions**):

| Secreto | Contenido |
|---|---|
| `ANDROID_KEYSTORE_B64` | el archivo de firma (`.p12`) en base64 |
| `ANDROID_KEYSTORE_PASS` | su contraseña (alias `controlgastos`) |

Para crear tu propia clave:

```bash
keytool -genkeypair -alias controlgastos -keyalg RSA -keysize 2048 -validity 10000 \
  -storetype PKCS12 -keystore firma.p12 -dname "CN=Control Gastos"
base64 -w0 firma.p12   # esto va en ANDROID_KEYSTORE_B64
```

Guárdala fuera del repositorio: si la pierdes, las nuevas versiones no se podrán instalar encima de las antiguas.

Para compilar en tu ordenador:

```bash
npm install                      # lector de Excel
cd escritorio && npm install && npm run dist      # Windows → escritorio/release
cd movil && npm install && npm run web && npx cap add android && npx cap open android   # Android Studio
```

## Estructura

```
server/server.js        servidor: sesiones, usuarios, administración y datos de cada usuario
app/index.template.html la app (una sola página)
app/base-vacia.json     categorías por defecto de un usuario nuevo
public/                 manifiesto, service worker e iconos de la PWA
scripts/                genera la versión sin servidor (dist/index.html)
movil/                  Android (Capacitor)
escritorio/             Windows (Electron)
.github/workflows/      compilación automática de las apps
```

La app también funciona como archivo suelto: si se abre sin servidor, guarda los datos en el propio navegador.
