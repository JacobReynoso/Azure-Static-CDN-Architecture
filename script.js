"use strict";

// Contenedor privado 'media'. Las imágenes se leen con un token SAS de solo lectura
// y expiración corta (el contenedor no permite acceso anónimo).
const MEDIA_BASE = "https://STORAGE_MEDIA.blob.core.windows.net/media";
const SAS_TOKEN = "SAS_TOKEN_AQUI";

const IMAGENES = {
  "#logo": "logo.png",
  "#img-trafico": "trafico.png",
  "#img-topologia": "topologia.png"
};

// Datos simulados que llegarían de una API
const datos = {
  usuario: "analista.demo",
  region: "Azure Front Door (global)",
  origen: "Blob Storage $web",
  metricas: { usuarios: "1,284", latencia: "38 ms", cache: "92 %", uptime: "99.98 %" }
};

// Inyección segura: se usa solo .textContent, nunca innerHTML ni document.write
function mostrarTexto(selector, valor) {
  const nodo = document.querySelector(selector);
  if (nodo) nodo.textContent = String(valor);
}

// Función de prueba XSS: el texto se muestra tal cual, sin interpretarse como HTML
function mostrarMensaje(texto) {
  mostrarTexto("#mensaje", texto);
}

function cargarImagenes() {
  Object.entries(IMAGENES).forEach(([selector, archivo]) => {
    const img = document.querySelector(selector);
    if (img) img.src = `${MEDIA_BASE}/${archivo}?${SAS_TOKEN}`;
  });
}

function iniciar() {
  mostrarTexto("#usuario", datos.usuario);
  mostrarTexto("#region", datos.region);
  mostrarTexto("#origen", datos.origen);
  mostrarTexto("#actualizado", new Date().toLocaleString("es-MX"));
  mostrarMensaje("Todos los servicios operan con normalidad.");

  document.querySelectorAll("[data-metric]").forEach((tarjeta) => {
    tarjeta.textContent = datos.metricas[tarjeta.dataset.metric] ?? "—";
  });

  cargarImagenes();
}

document.addEventListener("DOMContentLoaded", iniciar);
