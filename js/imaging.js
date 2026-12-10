/**
 * Psoricalc - Módulo de Fotografía Clínica y Sanitización en Navegador
 * 
 * Flujo de Privacidad por Diseño (RGPD Art. 25):
 * 1. Carga de archivo de imagen local (HTMLInputElement / Drag & Drop).
 * 2. Decodificación en elemento HTMLImageElement en memoria aislada.
 * 3. Redibujado forzado en un HTMLCanvasElement para purgar metadatos de formato.
 * 4. Extracción como Blob JPEG limpio (canvas.toBlob).
 * 5. Segunda barrera de seguridad: purgado binario estricto de segmentos APP1 (EXIF/GPS),
 *    APP2 (ICC/FlashPix), APP13 (IPTC) y COM (stripExifFromJpeg).
 * 6. Codificación Base64 sanitizada lista para su cifrado local AES-GCM 256.
 */

const JPEG_SOI = 0xffd8;
const JPEG_EOI = 0xffd9;
const JPEG_SOS = 0xffda;

const METADATA_MARKERS = new Set([
  0xffe1, 0xffe2, 0xffe3, 0xffe4, 0xffe5, 0xffe6, 0xffe7,
  0xffe8, 0xffe9, 0xffea, 0xffeb, 0xffec, 0xffed, 0xffee,
  0xffef, 0xfffe
]);

export function hasExifMarkers(bytes) {
  if (!bytes || bytes.length < 4) return false;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;

  let offset = 2;
  while (offset < bytes.length - 1) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = (bytes[offset] << 8) | bytes[offset + 1];
    if (METADATA_MARKERS.has(marker)) return true;
    if (marker === JPEG_EOI) break;

    if (marker === JPEG_SOS) {
      if (offset + 4 > bytes.length) break;
      const sosLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      offset += 2 + sosLen;
      while (offset < bytes.length - 1) {
        if (bytes[offset] === 0xff) {
          const nextByte = bytes[offset + 1];
          if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
            offset += 2;
            continue;
          }
          const m = (0xff << 8) | nextByte;
          if (METADATA_MARKERS.has(m)) return true;
          if (m === JPEG_EOI) break;
        }
        offset++;
      }
      break;
    }

    if (offset + 4 > bytes.length) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    offset += 2 + length;
  }

  const signatures = ["Exif\0", "http://ns.adobe.com", "Photoshop 3.0"];
  for (const sig of signatures) {
    const sigBytes = Array.from(sig).map((c, i) => sig.charCodeAt(i));
    let matched = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === sigBytes[matched]) {
        matched++;
        if (matched === sigBytes.length) return true;
      } else {
        matched = bytes[i] === sigBytes[0] ? 1 : 0;
      }
    }
  }

  return false;
}

export function stripExifFromJpeg(bytes) {
  if (!bytes || bytes.length < 4) {
    throw new Error("ImagingError: búfer de imagen inválido o demasiado pequeño.");
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("ImagingError: el formato no es un flujo binario JPEG válido (falta SOI 0xFFD8).");
  }

  const chunks = [new Uint8Array([0xff, 0xd8])];
  let offset = 2;
  let totalLength = 2;
  let foundEoi = false;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }

    const marker = (bytes[offset] << 8) | bytes[offset + 1];

    if (marker === JPEG_EOI) {
      chunks.push(new Uint8Array([0xff, 0xd9]));
      totalLength += 2;
      foundEoi = true;
      break;
    }

    if (marker === JPEG_SOS) {
      if (offset + 4 > bytes.length) {
        throw new Error("ImagingError: marcador SOS corrupto o truncado.");
      }
      const sosLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      const sosHeaderEnd = offset + 2 + sosLen;
      chunks.push(bytes.slice(offset, sosHeaderEnd));
      totalLength += (sosHeaderEnd - offset);
      offset = sosHeaderEnd;

      let scanStart = offset;
      foundEoi = false;
      while (offset < bytes.length - 1) {
        if (bytes[offset] === 0xff) {
          const nextByte = bytes[offset + 1];
          if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
            offset += 2;
            continue;
          }
          const m = (0xff << 8) | nextByte;
          if (m === JPEG_EOI) {
            chunks.push(bytes.slice(scanStart, offset));
            totalLength += (offset - scanStart);
            chunks.push(new Uint8Array([0xff, 0xd9]));
            totalLength += 2;
            offset += 2;
            foundEoi = true;
            break;
          } else if (METADATA_MARKERS.has(m)) {
            chunks.push(bytes.slice(scanStart, offset));
            totalLength += (offset - scanStart);
            offset += 2;
            if (offset + 2 <= bytes.length) {
              const segLen = (bytes[offset] << 8) | bytes[offset + 1];
              offset += segLen;
            }
            scanStart = offset;
            continue;
          }
        }
        offset++;
      }
      if (!foundEoi) {
        throw new Error("ImagingError: JPEG truncado o incompleto (falta marcador EOI 0xFFD9).");
      }
      break;
    }

    if (offset + 4 > bytes.length) break;
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    const nextOffset = offset + 2 + segmentLength;

    if (METADATA_MARKERS.has(marker)) {
      offset = nextOffset;
    } else {
      const segment = bytes.slice(offset, nextOffset);
      chunks.push(segment);
      totalLength += segment.length;
      offset = nextOffset;
    }
  }

  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }

  if (!foundEoi || result.length < 4 || result[result.length - 2] !== 0xff || result[result.length - 1] !== 0xd9) {
    throw new Error("ImagingError: JPEG truncado o incompleto (falta marcador EOI 0xFFD9).");
  }

  if (hasExifMarkers(result)) {
    throw new Error("ImagingError: La sanitización binaria no logró eliminar todos los marcadores EXIF.");
  }

  return result;
}

export async function sanitizeAndProcessImage(file, options = {}) {
  const maxDim = options.maxDimension || 1280;
  const quality = options.quality !== undefined ? options.quality : 0.85;

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("ImagingError: fallo al leer el archivo local."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("ImagingError: la imagen no se pudo decodificar."));
    el.src = dataUrl;
  });

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width > maxDim || height > maxDim) {
    if (width > height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const cleanBlob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("ImagingError: error al codificar la imagen sanitizada."));
      },
      "image/jpeg",
      quality
    );
  });

  const buffer = await cleanBlob.arrayBuffer();
  let cleanBytes = new Uint8Array(buffer);

  // Segunda barrera estricta: si falla, lanzamos error explícito en vez de ignorarlo
  cleanBytes = stripExifFromJpeg(cleanBytes);
  if (hasExifMarkers(cleanBytes)) {
    throw new Error("ImagingError: Fallo crítico al verificar ausencia de metadatos EXIF.");
  }

  let binary = "";
  for (let i = 0; i < cleanBytes.length; i++) {
    binary += String.fromCharCode(cleanBytes[i]);
  }
  const cleanBase64 = "data:image/jpeg;base64," + btoa(binary);

  return {
    dataBase64: cleanBase64,
    byteSize: cleanBytes.length,
    width,
    height,
    mimeType: "image/jpeg",
    sanitized: true
  };
}
