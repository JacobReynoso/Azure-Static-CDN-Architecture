# Azure Static CDN Architecture

Dashboard estático de **StreamMetrics** desplegado en Microsoft Azure. El frontend se aloja en Blob Storage con la función *Static Website* (`$web`), las imágenes viven en un contenedor privado (`media`) y todo el tráfico de usuarios entra por **Azure Front Door Standard** con HTTPS.

> **Nota sobre la CDN:** la guía de la práctica menciona *Azure CDN Standard Microsoft / Akamai* con dominio `*.azureedge.net`. Azure CDN de Akamai y Edgio ya fueron retirados y *Azure CDN Standard from Microsoft (classic)* dejó de permitir la creación de perfiles nuevos el 15 de agosto de 2025. Microsoft indica usar **Azure Front Door Standard/Premium**, que es la CDN actual de Azure; por eso el punto de entrada usa el dominio `*.azurefd.net`.

## Estructura del repositorio

```
/
├── index.html   # Estructura semántica del dashboard
├── styles.css   # Layout con CSS Grid y componentes con Flexbox
├── script.js    # querySelector + textContent (sin innerHTML ni document.write)
└── README.md
```

Las imágenes (`logo.png`, `trafico.png`, `topologia.png`) **no** están en el repositorio: se alojan en el contenedor privado `media` de Azure Blob Storage.

## Diagrama de arquitectura

```mermaid
flowchart LR
    C[Cliente / Navegador] -- HTTPS --> AFD[Azure Front Door Standard<br/>streammetrics-jr-*.azurefd.net]
    AFD -- HTTPS --> WEB[(stfrontendjr2026<br/>contenedor $web)]
    C -- HTTPS + token SAS de solo lectura --> MEDIA[(stmediajr2026<br/>contenedor media - privado)]
```

```
Cliente ──HTTPS──► Azure Front Door (CDN) ──HTTPS──► Storage frontend ($web)
   │
   └──HTTPS + SAS (solo lectura, con expiración)──► Storage media (privado)
```

## Recursos desplegados

| Recurso | Nombre | Configuración clave |
|---|---|---|
| Grupo de recursos | `rg-practica6-cdn` | Región `centralus` |
| Cuenta multimedia | `stmediajr2026` | `allowBlobPublicAccess=false`, solo HTTPS, TLS 1.2 |
| Contenedor | `media` | Privado (sin acceso anónimo) |
| Cuenta frontend | `stfrontendjr2026` | Static Website activo, documento `index.html` |
| Perfil CDN | `afd-practica6` | `Standard_AzureFrontDoor` |
| Endpoint | `streammetrics-jr` | `https://streammetrics-jr-cke0dcadd5h4f2am.z03.azurefd.net` |
| Origen | `web-storage` | `stfrontendjr2026.z19.web.core.windows.net` |
| Ruta | `ruta-web` | HTTP→HTTPS (redirección), origen solo HTTPS, caché activa |

## Guía de despliegue (Azure CLI desde Cloud Shell)

```bash
# 1. Grupo de recursos
az group create -n rg-practica6-cdn -l centralus

# 2. Cuenta multimedia privada + contenedor media
az storage account create -n stmediajr2026 -g rg-practica6-cdn -l centralus \
  --sku Standard_LRS --kind StorageV2 --allow-blob-public-access false \
  --https-only true --min-tls-version TLS1_2
KEY=$(az storage account keys list -n stmediajr2026 -g rg-practica6-cdn --query [0].value -o tsv)
az storage container create -n media --account-name stmediajr2026 --account-key $KEY
az storage blob upload-batch -d media -s . --pattern "*.png" --account-name stmediajr2026 --account-key $KEY

# 3. Token SAS de solo lectura (r), solo HTTPS y con expiración
az storage container generate-sas -n media --account-name stmediajr2026 --account-key $KEY \
  --permissions r --expiry 2027-01-10T23:59Z --https-only -o tsv
# El token se inserta en script.js (MEDIA_BASE / SAS_TOKEN) solo en la copia que se sube a $web.
# En el repositorio se mantienen los marcadores para no publicar la firma.

# 4. Cuenta frontend con Static Website
az storage account create -n stfrontendjr2026 -g rg-practica6-cdn -l centralus \
  --sku Standard_LRS --kind StorageV2 --allow-blob-public-access false \
  --https-only true --min-tls-version TLS1_2
FKEY=$(az storage account keys list -n stfrontendjr2026 -g rg-practica6-cdn --query [0].value -o tsv)
az storage blob service-properties update --account-name stfrontendjr2026 --account-key $FKEY \
  --static-website --index-document index.html --404-document index.html
az storage blob upload-batch -d '$web' -s . --pattern "*.[hcj]*[ls]" \
  --account-name stfrontendjr2026 --account-key $FKEY
for f in index.html styles.css script.js; do
  az storage blob update -c '$web' -n $f --account-name stfrontendjr2026 --account-key $FKEY \
    --content-cache-control "public, max-age=3600"
done

# 5. Azure Front Door Standard
az afd profile create -g rg-practica6-cdn --profile-name afd-practica6 --sku Standard_AzureFrontDoor
az afd endpoint create -g rg-practica6-cdn --profile-name afd-practica6 \
  --endpoint-name streammetrics-jr --enabled-state Enabled
az afd origin-group create -g rg-practica6-cdn --profile-name afd-practica6 --origin-group-name og-web \
  --probe-request-type HEAD --probe-protocol Https --probe-interval-in-seconds 100 --probe-path / \
  --sample-size 4 --successful-samples-required 3 --additional-latency-in-milliseconds 50
az afd origin create -g rg-practica6-cdn --profile-name afd-practica6 --origin-group-name og-web \
  --origin-name web-storage --host-name stfrontendjr2026.z19.web.core.windows.net \
  --origin-host-header stfrontendjr2026.z19.web.core.windows.net \
  --priority 1 --weight 1000 --enabled-state Enabled --http-port 80 --https-port 443
az afd route create -g rg-practica6-cdn --profile-name afd-practica6 --endpoint-name streammetrics-jr \
  --route-name ruta-web --origin-group og-web --supported-protocols Http Https \
  --https-redirect Enabled --forwarding-protocol HttpsOnly --link-to-default-domain Enabled \
  --patterns-to-match "/*" \
  --cache-configuration "{query-string-caching-behavior:UseQueryString,compression-settings:{is-compression-enabled:True,content-types-to-compress:[text/html,text/css,application/javascript]}}"
```

## Justificación técnica

**CSS Grid para el layout general.** El dashboard tiene dos dimensiones (filas y columnas): header y footer ocupan todo el ancho y en medio conviven sidebar y contenido. Con `grid-template-areas` se define toda la estructura en un solo contenedor y, en pantallas pequeñas, una media query reordena las áreas a una columna sin tocar el HTML.

**Flexbox para los componentes.** La barra de navegación, la marca y las tarjetas de métricas se alinean en un solo eje. `display: flex` con `gap`, `flex-wrap` y `flex: 1 1 180px` reparte las tarjetas y las acomoda en varias líneas cuando falta espacio.

**Mitigación de XSS con `.textContent`.** Todos los datos dinámicos se insertan con `textContent`, que asigna texto plano: el navegador nunca interpreta la cadena como HTML, así que etiquetas como `<script>` o `<img onerror>` se muestran literalmente. No se usa `innerHTML` ni `document.write()`. Los nodos se obtienen con `querySelector()` / `querySelectorAll()`.

**Imágenes privadas con SAS.** El contenedor `media` no admite acceso anónimo (`allowBlobPublicAccess=false`). El navegador solo puede leer las imágenes con un token SAS de permiso `r`, restringido a HTTPS y con fecha de expiración.

## Pruebas de verificación

URL pública: **https://streammetrics-jr-cke0dcadd5h4f2am.z03.azurefd.net**

### 1. Privacidad del origen (acceso directo al blob)

```bash
$ curl -si https://stmediajr2026.blob.core.windows.net/media/topologia.png
HTTP/1.1 409 Public access is not permitted on this storage account.
<Error><Code>PublicAccessNotPermitted</Code>...
```

El blob privado rechaza la petición anónima con el código `PublicAccessNotPermitted`. Azure devuelve el estado HTTP **409** (y no 403) cuando el acceso público está deshabilitado a nivel de cuenta.

### 2. Acceso autorizado con SAS

```bash
$ curl -sI "https://stmediajr2026.blob.core.windows.net/media/topologia.png?<SAS>"
HTTP/1.1 200 OK
Content-Length: 38390
Content-Type: image/png
```

El token tiene `sp=r` (solo lectura), `spr=https` y `se=2027-01-10T23:59Z`.

### 3. Sitio servido por la CDN y redirección a HTTPS

- `https://streammetrics-jr-cke0dcadd5h4f2am.z03.azurefd.net/` → `HTTP/2 200`; las tres imágenes cargan desde `stmediajr2026.blob.core.windows.net` con el token SAS.
- `http://streammetrics-jr-cke0dcadd5h4f2am.z03.azurefd.net/` → `HTTP/1.1 307 Temporary Redirect` con `Location: https://...`
- Certificado administrado por Azure (`curl -svI`): conexión TLSv1.3, `CN=*.azurefd.net`, SAN `*.z03.azurefd.net`, emisor `Microsoft TLS G2 ECC CA OCSP 06`, vence el 16 de marzo de 2027.

### 4. Inyección DOM (XSS)

Desde la consola del navegador se ejecutó:

```js
mostrarMensaje("<script>alert('xss')</script><img src=x onerror=alert(1)>");
```

El texto apareció literalmente en el panel *Mensaje*, no se ejecutó ningún `alert` y el elemento `#mensaje` quedó con 0 nodos hijos, porque `textContent` solo crea un nodo de texto.

### 5. Caché en el borde

Los archivos de `$web` tienen `Cache-Control: public, max-age=3600`. Dos peticiones seguidas al mismo recurso:

```bash
$ for i in 1 2; do curl -sI "$CDN/styles.css?prueba=cache" | grep -iE '^HTTP/|cache-control|x-cache:'; sleep 2; done
HTTP/2 200
cache-control: public, max-age=3600
x-cache: TCP_MISS
HTTP/2 200
cache-control: public, max-age=3600
x-cache: TCP_REMOTE_HIT
```

La primera petición va al origen (`TCP_MISS`) y la segunda se sirve desde la caché de Front Door (`TCP_HIT` / `TCP_REMOTE_HIT`). Tras cambiar archivos en `$web` se purga la caché con:

```bash
az afd endpoint purge -g rg-practica6-cdn --profile-name afd-practica6 --endpoint-name streammetrics-jr --content-paths '/*'
```

## Capturas de evidencia

| Evidencia | Captura |
|---|---|
| Contenedor `media` y carga de imágenes | ![media](docs/evidencias/fig01-media_contenedor.png) |
| Parámetros del token SAS (firma oculta) | ![sas](docs/evidencias/fig02-sas.png) |
| Static Website y archivos en `$web` | ![web](docs/evidencias/fig03-static_website.png) |
| Perfil, endpoint, origen y ruta de Front Door | ![afd](docs/evidencias/fig04-front_door.png) |
| Cuentas sin acceso público, solo HTTPS y TLS 1.2 | ![cuentas](docs/evidencias/fig05-cuentas_storage.png) |
| Blob directo 409 / con SAS 200 | ![privacidad](docs/evidencias/fig06-curl_blob_409_sas_200.png) |
| Dashboard servido por Front Door | ![sitio](docs/evidencias/fig07-sitio_cdn.png) |
| Prueba XSS con `textContent` | ![xss](docs/evidencias/fig08-xss.png) |
| Cache-Control en `$web` y purga de caché | ![cache](docs/evidencias/fig09-cache_control_purga.png) |
| TCP_MISS → HIT y redirección HTTP → HTTPS | ![hit](docs/evidencias/fig10-cache_miss_hit_redirect.png) |
| Certificado TLS administrado del endpoint `*.azurefd.net` | ![tls](docs/evidencias/fig11-certificado_tls.png) |
