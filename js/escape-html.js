// Psoricalc - Escapado HTML compartido (única definición para todas las vistas)
//
// Toda cadena de origen no confiable (identificadores, diagnósticos, notas o
// regiones introducidas por el usuario) debe pasar por aquí antes de
// interpolarse en plantillas innerHTML.

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
