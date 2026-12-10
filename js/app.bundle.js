/*!
 * Psoricalc Beta v0.1 — app.bundle.js
 * ARCHIVO GENERADO por scripts/build-bundle.mjs: NO EDITAR A MANO.
 * Fuente de verdad: módulos ES de packages/web-prototype/js y funciones
 * clínicas de packages/clinical-engine/src (classifyAEDV, compareVisits).
 * IIFE clásica sin import/export: funciona igual en file:// y en http(s)://.
 */
(function () {
"use strict";

// ==== packages/clinical-engine/src/pasi.js — classifyAEDV (+ isValidMetricValue) ====
/** Verdadero solo si `value` es un número finito no negativo (rechaza NaN, Infinity, strings, null...). */
function isValidMetricValue(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Clasificación oficial de consenso AEDV (Carrascosa / Puig): única fuente de
 * verdad para la frontera Leve / Moderada-Grave en todo Psoricalc
 * (motor clínico y prototipo web deben invocar exactamente esta función).
 * Leve si PASI <= 10.0 Y BSA <= 10.0. Moderada a Grave si PASI > 10.0 O
 * BSA > 10.0.
 *
 * `pasi` es obligatorio. `bsa` es opcional (se omite con undefined/null para
 * clasificar solo por PASI), pero si se provee debe ser válido. Ambos deben
 * ser números finitos no negativos: NaN, Infinity, strings, valores
 * negativos u otros tipos no numéricos se rechazan con PASIError.
 */
function classifyAEDV(pasi, bsa) {
  if (!isValidMetricValue(pasi)) {
    throw new Error(`PASIError: 'pasi' debe ser un número finito no negativo (recibido: ${pasi}).`);
  }
  if (bsa !== undefined && bsa !== null && !isValidMetricValue(bsa)) {
    throw new Error(`PASIError: 'bsa' debe ser un número finito no negativo (recibido: ${bsa}).`);
  }

  // Consenso AEDV (Carrascosa / Puig): Leve si PASI <= 10.0 Y BSA <= 10.0.
  // Moderada a Grave si PASI > 10.0 O BSA > 10.0.
  if (pasi > 10.0 || (typeof bsa === 'number' && bsa > 10.0)) {
    return 'moderate_to_severe';
  }
  return 'mild';
}

// ==== packages/clinical-engine/src/longitudinal.js — compareVisits ====
function compareVisits(baseline, current) {
  if (!baseline || !current || typeof baseline !== "object" || typeof current !== "object") {
    throw new Error("LongitudinalError: Se requieren registros válidos para 'baseline' y 'current'.");
  }

  const baselinePASI = baseline.pasi;
  const currentPASI = current.pasi;

  if (typeof baselinePASI !== "number" || !Number.isFinite(baselinePASI) || baselinePASI < 0) {
    throw new Error(`LongitudinalError: PASI basal inválido (${baselinePASI}).`);
  }

  if (typeof currentPASI !== "number" || !Number.isFinite(currentPASI) || currentPASI < 0) {
    throw new Error(`LongitudinalError: PASI actual inválido (${currentPASI}).`);
  }

  const warnings = [];
  let isComparable = true;

  // 1. Control de Completitud de datos
  if (baseline.isComplete === false || current.isComplete === false) {
    warnings.push("Una o ambas visitas contienen datos incompletos. El cálculo de deltas y respuestas clínicas puede estar sesgado.");
    isComparable = false;
  }

  // 2. Control de Homogeneidad en método BSA
  if (baseline.bsaMethod && current.bsaMethod && baseline.bsaMethod !== current.bsaMethod) {
    warnings.push(`Diferencia metodológica en BSA: basal '${baseline.bsaMethod}' vs actual '${current.bsaMethod}'. Los porcentajes no son directamente comparables.`);
  }

  // 3. Control de Incompatibilidad de Escala en NAPSI
  if (baseline.napsiMode && current.napsiMode && baseline.napsiMode !== current.napsiMode) {
    warnings.push(`Incompatibilidad de escala en NAPSI: basal '${baseline.napsiMode}' vs actual '${current.napsiMode}'. No se pueden contrastar numéricamente.`);
    isComparable = false;
  }

  let percentDelta = null;
  let isDeNovoFlare = false;
  let isSustainedRemission = false;
  let rawPct = null;

  // Delta absoluto redondeado a 1 decimal
  const rawAbsDelta = baselinePASI - currentPASI;
  const absoluteDelta = Math.round(rawAbsDelta * 10) / 10;

  if (baselinePASI === 0) {
    if (currentPASI > 0) {
      isDeNovoFlare = true;
      percentDelta = null; // Previene división por cero
      warnings.push("Basal era cero absoluto: aparición de brote de novo registrado.");
    } else {
      isSustainedRemission = true;
      percentDelta = 0.0;
      rawPct = 0.0;
    }
  } else {
    // Cálculo de porcentaje con normalización a décimas para evitar artefactos IEEE 754 (ej. 2.8 a 0.7 = 75.0%)
    const baseTenths = Math.round(baselinePASI * 10);
    const currTenths = Math.round(currentPASI * 10);
    if (baseTenths > 0) {
      rawPct = ((baseTenths - currTenths) / baseTenths) * 100;
    } else {
      rawPct = ((baselinePASI - currentPASI) / baselinePASI) * 100;
    }
    percentDelta = Math.round(rawPct * 10) / 10;
  }

  // Evaluación de umbrales clínicos sobre valor normalizado
  const evalPct = rawPct !== null ? rawPct + 1e-9 : -Infinity;
  const pasi50 = evalPct >= 50.0;
  const pasi75 = evalPct >= 75.0;
  const pasi90 = evalPct >= 90.0;
  const pasi100 = currentPASI === 0.0 && (baselinePASI > 0 ? evalPct >= 100.0 : isSustainedRemission);

  return {
    baselineDate: baseline.date || "Basal",
    currentDate: current.date || "Actual",
    baselinePASI,
    currentPASI,
    absoluteDelta,
    percentDelta,
    rawPercentDelta: rawPct !== null ? Math.round(rawPct * 1000) / 1000 : null,
    isDeNovoFlare,
    isSustainedRemission,
    pasi50,
    pasi75,
    pasi90,
    pasi100,
    isComparable,
    comparabilityWarnings: warnings
  };
}

// ==== packages/web-prototype/js/escape-html.js ====
// Psoricalc - Escapado HTML compartido (única definición para todas las vistas)
//
// Toda cadena de origen no confiable (identificadores, diagnósticos, notas o
// regiones introducidas por el usuario) debe pasar por aquí antes de
// interpolarse en plantillas innerHTML.

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ==== packages/web-prototype/js/storage.js ====
// Psoricalc - Capa de Persistencia Local Cifrada (IndexedDB + WebCrypto)
//
// Local-First estricto: 0 peticiones de red, 0 telemetría. Toda visita y
// paciente se cifra con AES-GCM 256 (replicado en JS puro de navegador sin
// dependencias, ver también src/security.js del motor clínico) antes de
// escribirse en IndexedDB, y se descifra únicamente en memoria al leer.
//
// Secreto de la bóveda: el salt, la clave envuelta (wrappedKey) y un canary
// de verificación cifrado se persisten en 'vault_keys', pero la passphrase
// que deriva el KEK NUNCA se almacena junto a ellos ni vive fija en el
// código fuente. La clave o PIN de consulta se gestiona en sesión mediante
// `setSessionPassphrase` / `getSessionPassphrase` (sessionStorage con
// fallback en memoria); `initStorage(optionalPassphrase)` la registra si se
// provee, o recurre a la ya guardada en sesión. Si no hay ninguna, lanza un
// StorageError descriptivo en lugar de desbloquear la bóveda con un secreto
// universal.
//
// Blind index con clave secreta independiente: NUNCA se usa el salt público
// (persistido en claro en 'vault_keys') como clave HMAC. En su lugar se
// deriva de la KEK, mediante HKDF-SHA-256 con separación de contexto
// ('psoricalc-blind-index-key-v2'), una clave HMAC secreta e independiente que
// solo existe en memoria mientras la bóveda está abierta.
//
// Cero datos en claro: el store 'patients' se indexa por el blindIndex del
// paciente (no por su patientId en claro); el store 'visits' se indexa por
// el blindIndex del paciente titular. Todos los datos (incluido el
// patientId real, nombre y diagnóstico) van 100% cifrados con AAD ligado al
// blindIndex y, en el caso de visitas, también al visitId.

const DB_NAME = "PsoricalcDB_v2";
const DB_VERSION = 3;
// Base de datos legada v1 (esquema anterior con patientId en claro, época
// "Project Medusa"): solo se elimina, nunca se migra (ver
// migrateLegacyDatabaseIfPresent).
const LEGACY_DB_NAME = "ProjectMedusaDB_v1";
const STORE_PATIENTS = "patients";
const STORE_VISITS = "visits";
const STORE_PHOTOS = "photos";
const STORE_VAULT_KEYS = "vault_keys";
const VAULT_KEY_ID = "default";
const PBKDF2_ITERATIONS = 100000;
const VAULT_SALT_BYTE_LENGTH = 16;
const SESSION_PASSPHRASE_STORAGE_KEY = "psoricalc_clinical_passphrase_v2";
const BLIND_INDEX_HKDF_INFO = "psoricalc-blind-index-key-v2";
const VAULT_CANARY_PLAINTEXT = "psoricalc-vault-canary-v1";

const DECRYPT_ERROR_MESSAGE =
  "StorageError: descifrado fallido. Datos manipulados o parámetros criptográficos inválidos.";
const VAULT_LOCKED_ERROR_MESSAGE =
  "StorageError: Bóveda clínica bloqueada o credenciales inválidas.";

let dbInstance = null;
let dbPromise = null;
let vaultPromise = null; // Promise<{ dek: CryptoKey, salt: Uint8Array, blindIndexKey: CryptoKey }>
let inMemorySessionPassphrase = null; // Fallback si sessionStorage no está disponible.

// --- Primitivas criptográficas (AES-GCM 256 + PBKDF2-SHA-256 + HKDF + HMAC-SHA-256) -

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  return new TextEncoder().encode(String(value));
}

function generateRandomBytes(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function deriveKey(passphraseBytes, salt, iterations = PBKDF2_ITERATIONS) {
  if (!passphraseBytes || passphraseBytes.byteLength === 0) {
    throw new Error("StorageError: la passphrase de sesión no puede estar vacía.");
  }
  if (!(salt instanceof Uint8Array) || salt.byteLength < VAULT_SALT_BYTE_LENGTH) {
    throw new Error(`StorageError: 'salt' debe tener al menos ${VAULT_SALT_BYTE_LENGTH} bytes.`);
  }
  if (!Number.isInteger(iterations) || iterations < 10000) {
    throw new Error("StorageError: 'iterations' debe ser un entero >= 10000.");
  }
  const keyMaterial = await crypto.subtle.importKey("raw", passphraseBytes, "PBKDF2", false, [
    "deriveKey"
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

/**
 * Deriva de la KEK (no del salt público) una clave HMAC-SHA-256 secreta e
 * independiente para el blind index, mediante HKDF con separación de
 * contexto. Esta clave nunca se persiste: solo existe en memoria mientras
 * la bóveda está abierta.
 */
async function deriveBlindIndexKey(kek, vaultSalt) {
  const kekRawBits = await crypto.subtle.exportKey("raw", kek);
  const ikm = await crypto.subtle.importKey("raw", kekRawBits, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: vaultSalt,
      info: new TextEncoder().encode(BLIND_INDEX_HKDF_INFO)
    },
    ikm,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"]
  );
}

async function generateVaultKey() {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt"
  ]);
}

function buildAesGcmParams(iv, additionalData) {
  const algorithm = { name: "AES-GCM", iv };
  if (additionalData !== null && additionalData !== undefined) {
    algorithm.additionalData = toBytes(additionalData);
  }
  return algorithm;
}

async function encryptData(key, data, additionalData = null) {
  const iv = generateRandomBytes(12);
  const plaintextBytes = new TextEncoder().encode(JSON.stringify(data));
  const algorithm = buildAesGcmParams(iv, additionalData);
  const ciphertextBuffer = await crypto.subtle.encrypt(algorithm, key, plaintextBytes);
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)) };
}

/** Descifrado con manejo de errores uniforme: cualquier fallo (tampering, AAD
 * incorrecto, parámetros inválidos, Base64 corrupto) lanza siempre el mismo
 * error canónico. */
async function decryptData(key, envelope, additionalData = null) {
  try {
    if (!key || !envelope || typeof envelope.iv !== "string" || typeof envelope.ciphertext !== "string") {
      throw new Error("invalid arguments");
    }
    const iv = base64ToBytes(envelope.iv);
    const ciphertextBytes = base64ToBytes(envelope.ciphertext);
    const algorithm = buildAesGcmParams(iv, additionalData);
    const plaintextBuffer = await crypto.subtle.decrypt(algorithm, key, ciphertextBytes);
    return JSON.parse(new TextDecoder().decode(plaintextBuffer));
  } catch {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }
}

/** Pseudónimo ciego indexable: HMAC-SHA256(patientId) con la clave secreta de
 * blind index derivada de la KEK (nunca con el salt público). */
async function computeBlindIndex(patientId, blindIndexKey) {
  const signature = await crypto.subtle.sign(
    "HMAC",
    blindIndexKey,
    new TextEncoder().encode(String(patientId))
  );
  return bytesToBase64(new Uint8Array(signature));
}

// --- Clave de sesión clínica (nunca persistida en IndexedDB) ---------------
// La passphrase o PIN de consulta que deriva el KEK vive únicamente en
// sessionStorage (se pierde al cerrar la pestaña) con fallback en memoria
// del módulo si sessionStorage no está disponible. Nunca hay un secreto
// universal fijo en el código fuente: debe registrarse explícitamente
// mediante `setSessionPassphrase` (normalmente a través de `initStorage`).

/** Guarda la clave o PIN de consulta de la sesión clínica actual. */
function setSessionPassphrase(passphrase) {
  inMemorySessionPassphrase = passphrase;
  try {
    sessionStorage.setItem(SESSION_PASSPHRASE_STORAGE_KEY, passphrase);
  } catch {
    // sessionStorage no disponible (contexto restringido): queda en memoria.
  }
}

/** Lee la clave o PIN de consulta de la sesión clínica actual, si existe. */
function getSessionPassphrase() {
  try {
    const stored = sessionStorage.getItem(SESSION_PASSPHRASE_STORAGE_KEY);
    if (stored) return stored;
  } catch {
    // sessionStorage no disponible: recurrir al valor en memoria.
  }
  return inMemorySessionPassphrase;
}

// --- Limpieza de esquemas anteriores (DB_VERSION 1 -> 2) --------------------
// La v1 indexaba 'patients' por patientId en claro y derivaba el blind index
// de 'visits' directamente del salt público (defecto de diseño corregido en
// v2). No existe una migración de datos con sentido criptográfico entre
// ambos esquemas, así que la base de datos legada simplemente se elimina.

function migrateLegacyDatabaseIfPresent() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(LEGACY_DB_NAME);
    request.onerror = () =>
      reject(new Error("StorageError: no se pudo eliminar la base de datos anterior: " + request.error));
    request.onblocked = () =>
      reject(new Error("StorageError: eliminación de base de datos anterior bloqueada por otra pestaña abierta."));
    request.onsuccess = () => resolve();
  });
}

// --- Apertura de IndexedDB ---------------------------------------------------

function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PATIENTS)) {
        db.createObjectStore(STORE_PATIENTS, { keyPath: "blindIndex" });
      }
      if (!db.objectStoreNames.contains(STORE_VISITS)) {
        const visitsStore = db.createObjectStore(STORE_VISITS, { keyPath: "visitId" });
        visitsStore.createIndex("by_blindIndex", "blindIndex", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        const photosStore = db.createObjectStore(STORE_PHOTOS, { keyPath: "photoId" });
        photosStore.createIndex("by_blindIndex", "blindIndex", { unique: false });
        photosStore.createIndex("by_visitId", "visitId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_VAULT_KEYS)) {
        db.createObjectStore(STORE_VAULT_KEYS, { keyPath: "id" });
      }
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      // Permite que otras pestañas/ventanas completen un upgrade o un
      // borrado de la base de datos sin dejar esta conexión bloqueándolo.
      dbInstance.onversionchange = () => {
        dbInstance.close();
        dbInstance = null;
        dbPromise = null;
        vaultPromise = null;
      };
      resolve(dbInstance);
    };
    request.onerror = () => {
      dbPromise = null;
      dbInstance = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function promisifyRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getStoreSingle(storeName, mode = "readonly") {
  const db = await openDatabase();
  return db.transaction(storeName, mode).objectStore(storeName);
}

/**
 * Ejecuta `work(tx)` de forma síncrona (sin await en medio) sobre una única
 * transacción IndexedDB abarcando `storeNames`, y resuelve solo cuando la
 * transacción completa de verdad (`transaction.oncomplete`), no en el primer
 * `request.onsuccess`. Garantiza atomicidad: o se escriben todos los
 * registros, o ninguno. Si `work(tx)` lanza, se aborta explícitamente la
 * transacción antes de rechazar, para que ninguna escritura parcial llegue
 * nunca a confirmarse.
 */
async function runTransaction(storeNames, mode, work) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("StorageError: transacción abortada."));
    try {
      result = work(tx);
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // La transacción ya estaba finalizada (commit/abort previo): nada que hacer.
      }
      reject(err);
    }
  });
}

// --- Gestión de la clave de bóveda (vault key) -------------------------------
// La clave de cifrado de datos (DEK) es una CryptoKey AES-GCM 256 aleatoria,
// generada una sola vez por instalación y envuelta (wrapped) mediante una
// clave derivada por PBKDF2 (KEK) a partir de la passphrase clínica. En
// 'vault_keys' solo se persisten el salt, la DEK envuelta y un canary de
// verificación cifrado: nunca la passphrase en sí. Si la apertura falla
// (contraseña incorrecta o datos corruptos), el resultado NUNCA queda
// cacheado en estado rechazado: se permite reintentar con otra clave.

async function loadOrCreateVaultKey(options = {}) {
  if (vaultPromise) return vaultPromise;

  const passphrase = options.passphrase || getSessionPassphrase();
  if (!passphrase) {
    throw new Error(
      "StorageError: Se requiere una clave o PIN de consulta para desbloquear la bóveda clínica."
    );
  }

  const attempt = (async () => {
    const passphraseBytes = toBytes(passphrase);

    const readStore = await getStoreSingle(STORE_VAULT_KEYS, "readonly");
    const existing = await promisifyRequest(readStore.get(VAULT_KEY_ID));

    if (existing) {
      const salt = base64ToBytes(existing.salt);
      const kek = await deriveKey(passphraseBytes, salt, PBKDF2_ITERATIONS);

      const canaryValue = await decryptData(kek, existing.canary, `vault-canary:${VAULT_KEY_ID}`);
      if (canaryValue !== VAULT_CANARY_PLAINTEXT) {
        throw new Error(VAULT_LOCKED_ERROR_MESSAGE);
      }

      const rawKeyBase64 = await decryptData(kek, existing.wrappedKey, `vault-wrap:${VAULT_KEY_ID}`);
      const rawKeyBytes = base64ToBytes(rawKeyBase64);
      const dek = await crypto.subtle.importKey("raw", rawKeyBytes, { name: "AES-GCM" }, true, [
        "encrypt",
        "decrypt"
      ]);
      const blindIndexKey = await deriveBlindIndexKey(kek, salt);
      return { dek, salt, blindIndexKey };
    }

    const salt = generateRandomBytes(VAULT_SALT_BYTE_LENGTH);
    const kek = await deriveKey(passphraseBytes, salt, PBKDF2_ITERATIONS);

    const dek = await generateVaultKey();
    const rawDekBytes = new Uint8Array(await crypto.subtle.exportKey("raw", dek));
    const wrappedKey = await encryptData(kek, bytesToBase64(rawDekBytes), `vault-wrap:${VAULT_KEY_ID}`);
    const canary = await encryptData(kek, VAULT_CANARY_PLAINTEXT, `vault-canary:${VAULT_KEY_ID}`);

    await runTransaction([STORE_VAULT_KEYS], "readwrite", (tx) => {
      tx.objectStore(STORE_VAULT_KEYS).put({
        id: VAULT_KEY_ID,
        salt: bytesToBase64(salt),
        wrappedKey,
        canary,
        createdAt: new Date().toISOString()
      });
    });

    const blindIndexKey = await deriveBlindIndexKey(kek, salt);
    return { dek, salt, blindIndexKey };
  })();

  // Si la apertura falla por cualquier motivo (contraseña incorrecta, canary
  // o wrappedKey corruptos, parámetros débiles...), se normaliza bajo un
  // único mensaje uniforme y se limpia la caché para permitir reintentar.
  vaultPromise = attempt.catch((err) => {
    vaultPromise = null;
    throw new Error(VAULT_LOCKED_ERROR_MESSAGE);
  });

  return vaultPromise;
}

// --- Siembra de datos sintéticos (solo si la base está vacía) ---------------

const SYNTHETIC_PATIENT = {
  id: "MED-9402",
  name: "G. R., Juan Pablo (Sintético)",
  age: 44,
  gender: "M",
  diagnosis: "Psoriasis en placas en seguimiento",
  currentVisitDate: "05/10/2026"
};

const SYNTHETIC_VISITS = [
  { visitId: "seed-visit-0", patientId: "MED-9402", date: "01/04/2026", isoDate: "2026-04-01", week: "Sem 0 (Basal)", pasi: 22.4, bsa: 18.0, napsi: 28 },
  { visitId: "seed-visit-1", patientId: "MED-9402", date: "02/05/2026", isoDate: "2026-05-02", week: "Sem 4 (Control evolutivo)", pasi: 14.8, bsa: 12.5, napsi: 18 },
  { visitId: "seed-visit-2", patientId: "MED-9402", date: "15/07/2026", isoDate: "2026-07-15", week: "Sem 12", pasi: 4.2, bsa: 3.5, napsi: 8 },
  { visitId: "seed-visit-3", patientId: "MED-9402", date: "05/10/2026", isoDate: "2026-10-05", week: "Sem 24", pasi: 1.1, bsa: 1.0, napsi: 2 }
];

async function seedIfEmpty(vaultKey, blindIndexKey) {
  const patientsStore = await getStoreSingle(STORE_PATIENTS, "readonly");
  const existingCount = await promisifyRequest(patientsStore.count());
  if (existingCount > 0) return;

  // Cifrar TODO en memoria antes de abrir la transacción de escritura.
  const patientBlindIndex = await computeBlindIndex(SYNTHETIC_PATIENT.id, blindIndexKey);
  const encryptedPatient = await encryptData(vaultKey, SYNTHETIC_PATIENT, `patient:${patientBlindIndex}`);

  const encryptedVisits = await Promise.all(
    SYNTHETIC_VISITS.map(async (visit) => {
      const blindIndex = await computeBlindIndex(visit.patientId, blindIndexKey);
      const encrypted = await encryptData(vaultKey, visit, `${visit.visitId}:${blindIndex}`);
      return { visitId: visit.visitId, blindIndex, encrypted };
    })
  );

  await runTransaction([STORE_PATIENTS, STORE_VISITS], "readwrite", (tx) => {
    tx.objectStore(STORE_PATIENTS).put({ blindIndex: patientBlindIndex, encrypted: encryptedPatient });
    for (const row of encryptedVisits) {
      tx.objectStore(STORE_VISITS).put(row);
    }
  });
}

// --- API pública --------------------------------------------------------

/**
 * Inicializa la base de datos cifrada local y siembra el dataset sintético
 * si está vacía. Si se provee `optionalPassphrase`, se registra como clave
 * de sesión (`setSessionPassphrase`) y se usa para desbloquear la bóveda;
 * si no, se recurre a la clave de sesión ya existente (`getSessionPassphrase`).
 * Si ninguna de las dos existe, lanza un StorageError descriptivo: nunca se
 * desbloquea la bóveda con un secreto universal fijo en el código.
 */
async function initStorage(optionalPassphrase) {
  await migrateLegacyDatabaseIfPresent();

  let passphrase = optionalPassphrase;
  if (passphrase) {
    setSessionPassphrase(passphrase);
  } else {
    passphrase = getSessionPassphrase();
  }
  if (!passphrase) {
    throw new Error(
      "StorageError: Se requiere una clave o PIN de consulta para desbloquear la bóveda clínica."
    );
  }

  const { dek, blindIndexKey } = await loadOrCreateVaultKey({ passphrase });
  await seedIfEmpty(dek, blindIndexKey);
  return true;
}

/** Cifra y persiste una visita clínica completa en IndexedDB. */
async function saveVisitRecord(visit) {
  if (!visit || !visit.patientId) {
    throw new Error("StorageError: la visita debe incluir 'patientId'.");
  }
  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const visitId = visit.visitId || `visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const isoDate = visit.isoDate || new Date().toISOString().slice(0, 10);
  const record = { ...visit, visitId, isoDate };

  // Cifrar en memoria antes de abrir la transacción de escritura.
  const blindIndex = await computeBlindIndex(visit.patientId, blindIndexKey);
  const encrypted = await encryptData(dek, record, `${visitId}:${blindIndex}`);

  await runTransaction([STORE_VISITS], "readwrite", (tx) => {
    tx.objectStore(STORE_VISITS).put({ visitId, blindIndex, encrypted });
  });

  return record;
}

/** Devuelve todas las visitas de un paciente, descifradas y ordenadas cronológicamente. */
async function getPatientVisits(patientId) {
  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const blindIndex = await computeBlindIndex(patientId, blindIndexKey);

  const store = await getStoreSingle(STORE_VISITS, "readonly");
  const index = store.index("by_blindIndex");
  const rows = await promisifyRequest(index.getAll(blindIndex));

  const decrypted = await Promise.all(
    rows.map((row) => decryptData(dek, row.encrypted, `${row.visitId}:${row.blindIndex}`))
  );
  decrypted.sort((a, b) => (a.isoDate || "").localeCompare(b.isoDate || ""));
  return decrypted;
}

/** Devuelve el paciente activo del prototipo (dataset sintético de consulta). */
async function getCurrentPatient() {
  const { dek } = await loadOrCreateVaultKey();
  const store = await getStoreSingle(STORE_PATIENTS, "readonly");
  const rows = await promisifyRequest(store.getAll());
  if (rows.length === 0) return null;
  const row = rows[0];
  return decryptData(dek, row.encrypted, `patient:${row.blindIndex}`);
}

/** Cifra y persiste una fotografía clínica sanitizada en IndexedDB. */
async function saveClinicalPhoto(photo) {
  if (!photo || !photo.patientId) {
    throw new Error("StorageError: la fotografía debe incluir 'patientId'.");
  }
  if (!photo.dataBase64 || typeof photo.dataBase64 !== "string" || !photo.dataBase64.startsWith("data:image/")) {
    throw new Error("StorageError: la fotografía debe contener datos de imagen válidos en dataBase64.");
  }
  if (photo.sanitized !== true) {
    throw new Error("StorageError: no se permite almacenar fotografías que no hayan completado el proceso de sanitización EXIF.");
  }

  // Validación activa contra presencia residual de metadatos EXIF en todo el búfer
  const commaIdx = photo.dataBase64.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("StorageError: 'dataBase64' no contiene un DataURL válido.");
  }
  const b64 = photo.dataBase64.slice(commaIdx + 1);
  let bin = "";
  try {
    bin = atob(b64);
  } catch (e) {
    throw new Error("StorageError: 'dataBase64' no es una cadena Base64 válida.");
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error("StorageError: La imagen no es un JPEG completo y válido (falta SOI o EOI).");
  }
  if (hasExifMarkers(bytes)) {
    throw new Error("StorageError: Se detectaron marcadores EXIF en la imagen. Almacenamiento rechazado.");
  }

  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const photoId = photo.photoId || `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const date = photo.date || new Date().toISOString().slice(0, 10);
  const visitId = photo.visitId || null;
  const record = { ...photo, photoId, date, visitId, sanitized: true };

  const blindIndex = await computeBlindIndex(photo.patientId, blindIndexKey);
  const aad = `photo:${photoId}:${blindIndex}:${visitId || "none"}`;
  const encrypted = await encryptData(dek, record, aad);

  await runTransaction([STORE_PHOTOS], "readwrite", (tx) => {
    tx.objectStore(STORE_PHOTOS).put({
      photoId,
      blindIndex,
      visitId,
      encrypted
    });
  });

  return record;
}

/** Devuelve todas las fotografías clínicas de un paciente, descifradas y ordenadas. */
async function getPatientPhotos(patientId) {
  if (!patientId) return [];
  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const blindIndex = await computeBlindIndex(patientId, blindIndexKey);

  const store = await getStoreSingle(STORE_PHOTOS, "readonly");
  const index = store.index("by_blindIndex");
  const rows = await promisifyRequest(index.getAll(blindIndex));

  const decrypted = await Promise.all(
    rows.map((row) =>
      decryptData(dek, row.encrypted, `photo:${row.photoId}:${blindIndex}:${row.visitId || "none"}`)
    )
  );
  // Validar aislamiento del paciente en el registro descifrado
  const verified = decrypted.filter((p) => p && p.patientId === patientId);
  verified.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return verified;
}

/** Devuelve las fotografías clínicas asociadas a una visita específica, garantizando aislamiento estricto por paciente. */
async function getVisitPhotos(patientId, visitId) {
  if (!patientId || !visitId) return [];
  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const blindIndex = await computeBlindIndex(patientId, blindIndexKey);

  const store = await getStoreSingle(STORE_PHOTOS, "readonly");
  const index = store.index("by_blindIndex");
  const rows = await promisifyRequest(index.getAll(blindIndex));

  // Filtrar exclusivamente fotos del paciente para la visita requerida
  const visitRows = rows.filter((row) => row.visitId === visitId);

  const decrypted = await Promise.all(
    visitRows.map((row) =>
      decryptData(dek, row.encrypted, `photo:${row.photoId}:${blindIndex}:${visitId}`)
    )
  );

  // Validación criptográfica y lógica de aislamiento
  return decrypted.filter((p) => p && p.patientId === patientId && p.visitId === visitId);
}

/** Elimina una fotografía clínica por su photoId. */
async function deleteClinicalPhoto(photoId) {
  await runTransaction([STORE_PHOTOS], "readwrite", (tx) => {
    tx.objectStore(STORE_PHOTOS).delete(photoId);
  });
  return true;
}

/** Guarda o actualiza un paciente en el registro cifrado. */
async function savePatient(patient) {
  if (!patient || !patient.id) {
    throw new Error("StorageError: el paciente debe incluir un 'id'.");
  }
  const { dek, blindIndexKey } = await loadOrCreateVaultKey();
  const blindIndex = await computeBlindIndex(patient.id, blindIndexKey);
  const encrypted = await encryptData(dek, patient, `patient:${blindIndex}`);

  await runTransaction([STORE_PATIENTS], "readwrite", (tx) => {
    tx.objectStore(STORE_PATIENTS).put({ blindIndex, encrypted });
  });
  return patient;
}

/** Devuelve la lista de todos los pacientes registrados, descifrados. */
async function getAllPatients() {
  const { dek } = await loadOrCreateVaultKey();
  const store = await getStoreSingle(STORE_PATIENTS, "readonly");
  const rows = await promisifyRequest(store.getAll());

  return Promise.all(
    rows.map((row) => decryptData(dek, row.encrypted, `patient:${row.blindIndex}`))
  );
}

/** Elimina por completo la base de datos local cifrada (reinicio de fábrica). */
async function clearAllData() {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // La base nunca llegó a abrirse correctamente: nada que cerrar.
    }
  }
  dbInstance = null;
  dbPromise = null;
  vaultPromise = null;
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(
        new Error(
          "StorageError: no se pudo eliminar la base de datos: otra pestaña mantiene una conexión abierta."
        )
      );
  });
}

// ==== packages/web-prototype/js/imaging.js ====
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

function hasExifMarkers(bytes) {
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

function stripExifFromJpeg(bytes) {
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

async function sanitizeAndProcessImage(file, options = {}) {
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

// ==== packages/web-prototype/js/prototypes/dashboard.js ====
// Prototipo 1: Dashboard / Inicio Clínico y Gestión de Pacientes






// Turnos para descartar respuestas asíncronas tardías: cada render del Dashboard
// y cada cambio de paciente invalidan a los anteriores que sigan pendientes.
let dashboardRenderSeq = 0;
let patientSwitchSeq = 0;

function toMetricValue(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Activa `patient` y (re)inicializa toda la evaluación en curso a partir de su
 * histórico cifrado `visits` (orden cronológico). Única fuente de verdad tanto
 * al arrancar (populateState) como al cambiar o crear paciente:
 * - history, PASI, BSA (modo y unidades) y NAPSI se recargan desde la última
 *   visita, o se reinician a 0 si el paciente no tiene visitas.
 * - El detalle regional PASI solo se restaura si la visita lo guardó; si no,
 *   createDefaultPasiData() con pasiDataIsDefault = true.
 * - Los cuadrantes NAPSI (uña diana y 10 uñas) se restauran normalizados si la
 *   visita los guardó; si no, se reinician a sus valores por defecto.
 * - Las fotografías pendientes se reinician SIEMPRE.
 * Nunca se arrastran datos del paciente anterior.
 */
function applyPatientContext(state, patient, visits) {
  const history = Array.isArray(visits) ? visits : [];
  const latest = history.length > 0 ? history[history.length - 1] : null;

  state.currentPatient = patient;
  state.history = history;
  state.pasi = latest ? toMetricValue(latest.pasi) : 0;
  state.bsa = latest ? toMetricValue(latest.bsa) : 0;
  state.bsaMode = latest && latest.bsaMode === "hand" ? "hand" : "palm";
  state.bsaUnits =
    latest && typeof latest.bsaUnits === "number" && Number.isFinite(latest.bsaUnits)
      ? latest.bsaUnits
      : Math.round(state.bsa / (state.bsaMode === "palm" ? 0.5 : 1.0));
  state.napsi = latest ? toMetricValue(latest.napsi) : 0;
  state.napsiMode = latest && latest.napsiMode === "ten" ? "ten" : "target";
  state.pasiData = latest && latest.pasiData ? normalizePasiData(latest.pasiData) : createDefaultPasiData();
  state.pasiDataIsDefault = !(latest && latest.pasiData);
  state.targetNail = latest && latest.targetNail ? normalizeTargetNail(latest.targetNail) : createDefaultTargetNail();
  state.tenNailsData = latest && latest.tenNailsData ? normalizeTenNailsData(latest.tenNailsData) : createDefaultTenNailsData();
  state.pendingPhotos = [];
}

async function renderDashboard(container, state, navigateTo, onStateChange) {
  const renderSeq = ++dashboardRenderSeq;
  const notifyStateChange = typeof onStateChange === "function" ? onStateChange : () => {};
  const hasHistory = state.history && state.history.length > 0;
  const lastVisit = hasHistory ? state.history[state.history.length - 1] : null;
  // Métricas vigentes de la sesión: applyPatientContext las inicializa desde la
  // última visita y BSA, PASI y NAPSI las actualizan en vivo al editarlas.
  const currentPasi = toMetricValue(state.pasi);
  const currentBsa = toMetricValue(state.bsa);
  const currentNapsi = toMetricValue(state.napsi);
  // Escala NAPSI de la modalidad vigente: 10 uñas de las manos (0-80) o uña diana (0-8).
  const isNapsiTen = state.napsiMode === "ten";
  const patient = state.currentPatient || { id: "MED-9402", age: 44, gender: "M" };
  const patientId = state.currentPatient?.id;
  const recentVisits = state.history ? [...state.history].slice(-2).reverse() : [];
  const isAedvSevere = classifyAEDV(currentPasi, currentBsa) === "moderate_to_severe";
  const isBsaSevere = currentBsa > 10.0;

  // Cargar fotos clínicas del paciente si existen
  let patientPhotos = [];
  try {
    patientPhotos = await getPatientPhotos(patient.id);
  } catch {
    patientPhotos = [];
  }
  // Respuesta tardía (un render posterior o un cambio de paciente durante la
  // carga): se descarta sin pintar fotos ni datos de un paciente anterior.
  if (renderSeq !== dashboardRenderSeq || state.currentPatient?.id !== patientId) return;

  container.innerHTML = `
    <!-- Tarjeta del Paciente Activo -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">
          <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--accent-cyan)"></span>
          Paciente Activo
        </span>
        <div style="display:flex; gap:8px; align-items:center;">
          <button id="btn-switch-patient" class="btn-secondary" style="padding:4px 10px; font-size:11px; height:auto;">
            Cambiar / Nuevo
          </button>
          <span class="brand-badge" title="Cifrado AES-256 GCM Local-First">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="vertical-align:-1px; margin-right:3px;"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            ID: ${escapeHtml(patient.id)}
          </span>
        </div>
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <div>
          <h2 style="font-size:18px; font-weight:700;">${patient.gender === "F" ? "Mujer" : "Varón"}, ${patient.age ?? "--"} años</h2>
          <p style="color:var(--text-muted); font-size:13px;">${escapeHtml(patient.diagnosis || "Psoriasis en placas en seguimiento")}</p>
        </div>
        <div style="text-align:right;">
          <div style="font-size:12px; color:var(--text-dim);">Última visita</div>
          <div style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">${escapeHtml(lastVisit ? lastVisit.date : (patient.currentVisitDate || "--"))}</div>
        </div>
      </div>

      <div class="completeness-banner verified">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
        <span>Modo Local Cifrado Activo: 0 telemetría, datos aislados en sandbox de consulta.</span>
      </div>
    </div>

    <!-- Quick Status Cards -->
    <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom:16px;">
      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">PASI Actual</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-cyan); margin:4px 0;">${currentPasi.toFixed(1)}</div>
        <span class="severity-pill ${isAedvSevere ? "severe" : "mild"}">${isAedvSevere ? "Mod-Grave" : "Leve"}</span>
      </div>

      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">BSA Afectada</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-teal); margin:4px 0;">${currentBsa.toFixed(1)}%</div>
        <span class="severity-pill ${isBsaSevere ? "severe" : "mild"}">${isBsaSevere ? "> 10% BSA" : "<= 10% BSA"}</span>
      </div>

      <div class="psoricalc-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">${isNapsiTen ? "NAPSI-10" : "NAPSI Diana"}</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-violet); margin:4px 0;">${currentNapsi}<span style="font-size:13px; font-weight:600; color:var(--text-dim);">/${isNapsiTen ? 80 : 8}</span></div>
        <span class="severity-pill moderate">Ungueal</span>
      </div>
    </div>

    <!-- Galería Fotográfica de la Historia si existen fotos -->
    ${patientPhotos.length > 0 ? `
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            Registro Fotográfico Cifrado (${patientPhotos.length})
          </span>
          <span class="exif-badge-pill">0 Metadatos EXIF</span>
        </div>
        <div class="photo-grid" style="margin-top:8px;">
          ${patientPhotos.slice(0, 4).map(photo => `
            <div class="photo-card">
              <img src="${photo.dataBase64}" class="photo-thumb" alt="Foto clínica" />
              <div class="photo-card-info">
                <span class="photo-region-badge">${escapeHtml(photo.regionName || photo.region)}</span>
                <span style="font-size:10px; color:var(--text-dim);">${escapeHtml(photo.date)}</span>
              </div>
            </div>
          `).join("")}
        </div>
      </div>
    ` : ""}

    <!-- Action Center -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">Acciones Clínicas Rápidas</span>
        <span style="font-size:11px; color:var(--text-dim);">Optimizado pulgar</span>
      </div>

      <button id="btn-start-pasi" class="btn-primary" style="margin-bottom:12px;">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 5v14M5 12h14"/></svg>
        Nueva Valoración PASI Visual
      </button>

      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
        <button id="btn-start-bsa" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>
          Calcular BSA Táctil
        </button>
        <button id="btn-start-napsi" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:8px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
          Evaluar NAPSI
        </button>
      </div>
    </div>

    <!-- Resumen Histórico Rápido -->
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">Historial de Visitas (Trazable)</span>
        <button id="btn-view-longitudinal" style="background:none; border:none; color:var(--accent-cyan-dark); font-size:12px; font-weight:700; cursor:pointer;">Ver Gráfica Completa &rarr;</button>
      </div>
      <div style="font-size:13px; color:var(--text-muted); display:flex; flex-direction:column; gap:8px;">
        ${recentVisits.length > 0
          ? recentVisits
              .map(
                (v) => `
          <div style="display:flex; justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--border-subtle);">
            <span>${escapeHtml(v.week || v.label || "Visita")} (${escapeHtml(v.date)})</span>
            <span style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">PASI ${v.pasi.toFixed(1)} | BSA ${v.bsa.toFixed(1)}%</span>
          </div>
        `
              )
              .join("")
          : `<div style="padding:6px 0; color:var(--text-dim);">Sin visitas registradas todavía.</div>`}
      </div>
    </div>

    <!-- Información de Versión Beta y Privacidad -->
    <div style="padding:14px; text-align:center; font-size:11px; color:var(--text-dim); line-height:1.6;">
      <div style="font-weight:700; color:var(--text-muted);">Psoricalc Beta v0.1 — Software Clínico Dermatológico</div>
      <div>Almacenamiento Local Cifrado AES-GCM 256 bits | 0 Telemetría | Exclusión estricta de prescripción farmacológica</div>
    </div>

    <!-- Modal contenedor para cambio/creación de paciente -->
    <div id="patient-modal-slot"></div>
  `;

  // Listeners de navegación básica
  container.querySelector("#btn-start-pasi").addEventListener("click", () => navigateTo("pasi"));
  container.querySelector("#btn-start-bsa").addEventListener("click", () => navigateTo("bsa"));
  container.querySelector("#btn-start-napsi").addEventListener("click", () => navigateTo("napsi"));
  container.querySelector("#btn-view-longitudinal").addEventListener("click", () => navigateTo("longitudinal"));

  // Modal para cambiar o registrar paciente
  container.querySelector("#btn-switch-patient").addEventListener("click", async () => {
    const allPatients = await getAllPatients();
    const modalSlot = container.querySelector("#patient-modal-slot");

    modalSlot.innerHTML = `
      <div class="modal-overlay" id="modal-overlay">
        <div class="modal-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
            <h3 style="font-size:16px; font-weight:800; color:var(--text-main);">Gestión de Pacientes Clínicos</h3>
            <button id="btn-close-modal" style="background:none; border:none; font-size:18px; cursor:pointer; color:var(--text-muted);">✕</button>
          </div>

          <!-- Selector de Pacientes Existentes -->
          ${allPatients.length > 0 ? `
            <div class="form-group">
              <label class="form-label">Seleccionar Paciente Existente</label>
              <select id="select-existing-patient" class="form-select">
                ${allPatients.map(p => `
                  <option value="${escapeHtml(p.id)}" ${p.id === patient.id ? "selected" : ""}>
                    ${escapeHtml(p.id)} — ${p.gender === "F" ? "Mujer" : "Varón"}, ${escapeHtml(p.age || "--")} años (${escapeHtml(p.diagnosis || "Seguimiento")})
                  </option>
                `).join("")}
              </select>
            </div>
            <button id="btn-activate-selected-patient" class="btn-secondary" style="width:100%; margin-bottom:18px;">
              Activar Paciente Seleccionado
            </button>
          ` : ""}

          <div style="border-top:1px solid var(--border-subtle); padding-top:14px; margin-top:8px;">
            <div style="font-size:13px; font-weight:700; color:var(--text-main); margin-bottom:12px;">Crear Nuevo Paciente Anonimizado</div>
            
            <div class="form-group">
              <label class="form-label">Identificador / Pseudónimo</label>
              <input type="text" id="input-new-id" class="form-input" placeholder="ej. MED-9403" value="MED-${Math.floor(1000 + Math.random() * 9000)}" />
            </div>

            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
              <div class="form-group">
                <label class="form-label">Edad (años)</label>
                <input type="number" id="input-new-age" class="form-input" placeholder="45" value="45" />
              </div>
              <div class="form-group">
                <label class="form-label">Sexo</label>
                <select id="input-new-gender" class="form-select">
                  <option value="M">Varón</option>
                  <option value="F">Mujer</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Diagnóstico Clínico Descriptivo</label>
              <input type="text" id="input-new-diag" class="form-input" value="Psoriasis en placas en seguimiento" />
            </div>

            <button id="btn-submit-new-patient" class="btn-primary" style="width:100%; margin-top:6px;">
              Crear y Activar Paciente
            </button>
          </div>
        </div>
      </div>
    `;

    modalSlot.querySelector("#btn-close-modal").addEventListener("click", () => {
      modalSlot.innerHTML = "";
    });

    if (allPatients.length > 0) {
      modalSlot.querySelector("#btn-activate-selected-patient").addEventListener("click", async () => {
        const selectedId = modalSlot.querySelector("#select-existing-patient").value;
        const target = allPatients.find(p => p.id === selectedId);
        if (!target) return;
        const switchSeq = ++patientSwitchSeq;
        const previousPatientId = state.currentPatient?.id;
        try {
          // Recarga el histórico cifrado del paciente y reinicia la evaluación en curso.
          const visits = await getPatientVisits(target.id);
          // Respuesta tardía: si entretanto se activó o creó otro paciente, se
          // descarta sin sobrescribir el contexto ni el historial del vigente.
          if (switchSeq !== patientSwitchSeq || state.currentPatient?.id !== previousPatientId) return;
          applyPatientContext(state, target, visits);
        } catch (err) {
          if (switchSeq === patientSwitchSeq) alert("No se pudo cargar el paciente seleccionado: " + err.message);
          return;
        }
        modalSlot.innerHTML = "";
        notifyStateChange(state);
        renderDashboard(container, state, navigateTo, onStateChange);
      });
    }

    modalSlot.querySelector("#btn-submit-new-patient").addEventListener("click", async (e) => {
      const submitBtn = e.currentTarget;
      const id = modalSlot.querySelector("#input-new-id").value.trim();
      const age = parseInt(modalSlot.querySelector("#input-new-age").value) || 45;
      const gender = modalSlot.querySelector("#input-new-gender").value;
      const diagnosis = modalSlot.querySelector("#input-new-diag").value.trim();

      if (!id) {
        alert("El identificador del paciente no puede estar vacío.");
        return;
      }
      // Un identificador ya registrado nunca se sobrescribe ni se activa con un
      // historial vacío: su ficha y su histórico cifrado quedan intactos.
      if (allPatients.some((p) => p.id === id)) {
        alert(`Ya existe un paciente con el identificador ${id}. Selecciónelo en "Seleccionar Paciente Existente" o use otro identificador: no se ha modificado su ficha ni su histórico.`);
        return;
      }

      const newPatient = { id, age, gender, diagnosis, createdAt: new Date().toISOString() };
      const switchSeq = ++patientSwitchSeq;
      const previousPatientId = state.currentPatient?.id;
      // Sin doble alta (y doble escritura) mientras se cifra el registro.
      submitBtn.disabled = true;
      try {
        await savePatient(newPatient);
      } catch (err) {
        alert(`No se pudo registrar el paciente ${id}: ${err?.message || err}`);
        submitBtn.disabled = false;
        return;
      }
      // Si entretanto se activó otro paciente, el nuevo queda registrado pero no
      // se activa por encima de la elección más reciente.
      if (switchSeq !== patientSwitchSeq || state.currentPatient?.id !== previousPatientId) return;
      // Paciente nuevo: historial vacío y evaluación en curso reiniciada a 0.
      applyPatientContext(state, newPatient, []);
      modalSlot.innerHTML = "";
      notifyStateChange(state);
      alert(`Paciente ${id} registrado con éxito en la bóveda cifrada.`);
      renderDashboard(container, state, navigateTo, onStateChange);
    });
  });
}

// ==== packages/web-prototype/js/prototypes/bsa.js ====
// Prototipo 2: Calculador BSA Táctil (Body Surface Area)

// Máximo fisiológico de unidades por método: 200 palmas (0.5%) o 100 manos (1.0%) = 100.0% BSA.
function getMaxUnits(mode) {
  return mode === "palm" ? 200 : 100;
}

function renderBSA(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  let mode = state.bsaMode === "hand" ? "hand" : "palm"; // "palm" (0.5%) o "hand" (1.0%)
  let count =
    typeof state.bsaUnits === "number" && Number.isFinite(state.bsaUnits)
      ? Math.min(getMaxUnits(mode), Math.max(0, Math.round(state.bsaUnits)))
      : 0;

  function calculateBSA() {
    const factor = mode === "palm" ? 0.5 : 1.0;
    const bsa = Math.min(100.0, +(count * factor).toFixed(1));
    return bsa;
  }

  /** Vuelca el cálculo actual (bsa, bsaMode, bsaUnits) al estado global en CADA
   * interacción, para que el BSA se conserve aunque el usuario cambie de pestaña
   * desde la barra inferior sin pulsar "Confirmar". */
  function syncStateAndNotify() {
    state.bsa = calculateBSA();
    state.bsaMode = mode;
    state.bsaUnits = count;
    notifyUpdate(state);
  }

  function getSeverity(bsa) {
    if (bsa === 0) return { label: "Sin Lesiones", class: "mild" };
    if (bsa <= 10.0) return { label: "Leve (≤ 10%)", class: "mild" };
    return { label: "Moderada a Grave (> 10%)", class: "severe" };
  }

  function render() {
    const bsaVal = calculateBSA();
    const severity = getSeverity(bsaVal);

    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
      </div>
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z"/></svg>
            Superficie Corporal Afectada (BSA)
          </span>
          <span class="brand-badge">Regla de la Palma (Thomas 2007)</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">BSA Calculado</div>
            <div class="hero-score-val" id="bsa-display">${bsaVal.toFixed(1)}%</div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${severity.class}" id="bsa-severity">${severity.label}</span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              ${count} ${mode === "palm" ? "Palmas" : "Manos completas"}
            </div>
          </div>
        </div>

        <!-- Selector Clínico de Método: Palma vs Mano Completa -->
        <div class="control-group">
          <div class="control-label">
            <span>Método de Estimación de Regla de la Mano</span>
            <span style="color:var(--accent-cyan-dark); font-weight:700;">${mode === "palm" ? "Palma = 0.5% BSA" : "Mano Completa = 1.0% BSA"}</span>
          </div>
          <div class="button-radio-row">
            <button id="btn-mode-palm" class="tactile-btn ${mode === "palm" ? "selected" : ""}" style="font-size:13px;">
              ✋ Palma sin dedos (0.5%)
            </button>
            <button id="btn-mode-hand" class="tactile-btn ${mode === "hand" ? "selected" : ""}" style="font-size:13px;">
              🖐️ Mano con dedos (1.0%)
            </button>
          </div>
          <div style="font-size:11px; color:var(--text-dim); margin-top:6px; line-height:1.4;">
            *Nota clínica: La palma cerrada del paciente sin dedos equivale aprox. al 0.5% de su superficie corporal total (Thomas et al. 2007).
          </div>
        </div>

        <!-- Controles Táctiles Amplios (+ / -) para uso con una sola mano -->
        <div class="control-group" style="margin-top:20px;">
          <div class="control-label">
            <span>Unidades Contabilizadas</span>
            <button id="btn-reset-bsa" style="background:none; border:none; color:var(--accent-rose); font-size:11px; cursor:pointer; font-weight:600;">Reiniciar a 0</button>
          </div>
          <div style="display:grid; grid-template-columns: 80px 1fr 80px; gap:12px; align-items:center;">
            <button id="btn-bsa-minus" class="tactile-btn" style="height:60px; font-size:24px;" aria-label="Disminuir unidades">-1</button>
            <div style="text-align:center; background:var(--bg-surface-elevated); padding:10px; border-radius:var(--radius-md); border:1px solid var(--border-subtle);">
              <span id="bsa-count-text" style="font-family:var(--font-mono); font-size:32px; font-weight:800; color:var(--text-main);">${count}</span>
              <div style="font-size:11px; color:var(--text-dim);">${mode === "palm" ? "palmas contadas" : "manos contadas"}</div>
            </div>
            <button id="btn-bsa-plus" class="tactile-btn selected" style="height:60px; font-size:24px;" aria-label="Aumentar unidades">+1</button>
          </div>
        </div>

        <!-- Atajos táctiles rápidos para consulta ágil -->
        <div style="margin-top:16px;">
          <div class="control-label"><span>Atajos Frecuentes</span></div>
          <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:6px;">
            <button class="tactile-btn bsa-quick-btn" data-val="1" style="height:42px; font-size:12px;">+1</button>
            <button class="tactile-btn bsa-quick-btn" data-val="5" style="height:42px; font-size:12px;">+5</button>
            <button class="tactile-btn bsa-quick-btn" data-val="10" style="height:42px; font-size:12px;">+10</button>
            <button class="tactile-btn bsa-quick-btn" data-val="20" style="height:42px; font-size:12px;">+20</button>
          </div>
        </div>

        <!-- Guardar valoración -->
        <div style="margin-top:24px;">
          <button id="btn-save-bsa" class="btn-primary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>
            Confirmar y Aplicar a la Visita
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row">
          <button id="btn-bsa-back" class="btn-secondary">← Volver</button>
          <button id="btn-bsa-continue" class="btn-secondary" style="color:var(--accent-cyan-dark); border-color:var(--accent-cyan);">Continuar a PASI →</button>
        </div>
      </div>
    `;

    // Event Listeners: cada interacción sincroniza el estado global al instante.
    container.querySelector("#btn-mode-palm").addEventListener("click", () => {
      mode = "palm";
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-mode-hand").addEventListener("click", () => {
      mode = "hand";
      // Máximo fisiológico: 100 manos completas = 100.0% BSA.
      count = Math.min(100, count);
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-bsa-minus").addEventListener("click", () => {
      if (count > 0) count--;
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-bsa-plus").addEventListener("click", () => {
      if (count < getMaxUnits(mode)) count++;
      syncStateAndNotify();
      render();
    });

    container.querySelector("#btn-reset-bsa").addEventListener("click", () => {
      count = 0;
      syncStateAndNotify();
      render();
    });

    container.querySelectorAll(".bsa-quick-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const val = parseInt(e.currentTarget.dataset.val, 10) || 0;
        count = Math.min(getMaxUnits(mode), count + val);
        syncStateAndNotify();
        render();
      });
    });

    container.querySelector("#btn-save-bsa").addEventListener("click", () => {
      syncStateAndNotify();
      alert(`BSA registrado con éxito: ${state.bsa}% (${mode === "palm" ? "Palma 0.5%" : "Mano 1.0%"})`);
    });

    container.querySelector("#btn-view-back").addEventListener("click", () => {
      syncStateAndNotify();
      goBack();
    });

    container.querySelector("#btn-bsa-back").addEventListener("click", () => {
      syncStateAndNotify();
      goBack();
    });

    container.querySelector("#btn-bsa-continue").addEventListener("click", () => {
      syncStateAndNotify();
      goTo("pasi");
    });
  }

  render();
}

// ==== packages/web-prototype/js/prototypes/pasi.js ====
// Prototipo 3: Calculador PASI Visual (Psoriasis Area and Severity Index)


const PASI_REGION_KEYS = ["head", "upper", "trunk", "lower"];

/** Detalle regional PASI vacío (todas las regiones a 0). Devuelve una copia nueva en cada llamada. */
function createDefaultPasiData() {
  return {
    head: { e: 0, i: 0, d: 0, a: 0 },
    upper: { e: 0, i: 0, d: 0, a: 0 },
    trunk: { e: 0, i: 0, d: 0, a: 0 },
    lower: { e: 0, i: 0, d: 0, a: 0 }
  };
}

/** Grado entero acotado a [0, max]; cualquier valor no numérico o no finito cuenta como 0. */
function clampPasiGrade(value, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.round(value)));
}

/**
 * Devuelve SIEMPRE un detalle regional PASI completo y válido (nunca null):
 * E, I y D acotados a 0-4 y A a 0-6 en las 4 regiones. Las regiones o
 * parámetros ausentes, nulos o corruptos se normalizan a 0, nunca a valores
 * precargados.
 */
function normalizePasiData(data) {
  const normalized = createDefaultPasiData();
  if (!data || typeof data !== "object") return normalized;
  for (const key of PASI_REGION_KEYS) {
    const region = data[key];
    if (!region || typeof region !== "object") continue;
    normalized[key] = {
      e: clampPasiGrade(region.e, 4),
      i: clampPasiGrade(region.i, 4),
      d: clampPasiGrade(region.d, 4),
      a: clampPasiGrade(region.a, 6)
    };
  }
  return normalized;
}

function renderPASI(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  const regions = [
    { id: "head", name: "Cabeza y Cuello", weight: 0.1, short: "Cab" },
    { id: "upper", name: "Extremidades Superiores", weight: 0.2, short: "Braz" },
    { id: "trunk", name: "Tronco", weight: 0.3, short: "Tron" },
    { id: "lower", name: "Extremidades Inferiores", weight: 0.4, short: "Pier" }
  ];

  let currentRegionIndex = 0;

  // Validar y normalizar SIEMPRE el detalle regional al entrar: null, undefined
  // o incompleto se normaliza a ceros (nunca a valores inventados).
  const hadRegionalData = Boolean(state.pasiData) && typeof state.pasiData === "object";
  state.pasiData = normalizePasiData(state.pasiData);
  if (typeof state.pasiDataIsDefault !== "boolean") {
    state.pasiDataIsDefault = !hadRegionalData;
  }

  function calculatePASI() {
    let total = 0;
    const details = {};
    for (const r of regions) {
      const data = state.pasiData[r.id];
      const intensity = (data.e || 0) + (data.i || 0) + (data.d || 0);
      const area = data.a !== undefined ? data.a : 0;
      const subscore = r.weight * intensity * area;
      details[r.id] = { intensity, area, subscore };
      total += subscore;
    }
    return {
      total: +total.toFixed(1),
      details
    };
  }

  function getSeverity(pasi) {
    if (pasi === 0) return { label: "Aclaramiento (0)", class: "mild" };
    if (classifyAEDV(pasi) === "moderate_to_severe") {
      return { label: "Psoriasis Moderada a Grave (> 10)", class: "severe" };
    }
    return { label: "Psoriasis Leve (≤ 10)", class: "mild" };
  }

  const bandDescriptions = [
    { grade: 0, range: "0%" },
    { grade: 1, range: "<10%" },
    { grade: 2, range: "10-29%" },
    { grade: 3, range: "30-49%" },
    { grade: 4, range: "50-69%" },
    { grade: 5, range: "70-89%" },
    { grade: 6, range: "90-100%" }
  ];

  /**
   * Aplica un grado E/I/D/A a la región activa y sincroniza el PASI global al
   * instante (state.pasi + onUpdate), para que el valor se conserve aunque se
   * cambie de pestaña sin pulsar "Finalizar".
   */
  function setRegionParam(param, value) {
    state.pasiData[regions[currentRegionIndex].id][param] = value;
    state.pasiDataIsDefault = false;
    state.pasi = calculatePASI().total;
    notifyUpdate(state);
    render();
  }

  function render() {
    const activeRegion = regions[currentRegionIndex];
    const regionState = state.pasiData[activeRegion.id];
    const calc = calculatePASI();
    const severity = getSeverity(calc.total);
    const hasInheritedPasi =
      state.pasiDataIsDefault && typeof state.pasi === "number" && Number.isFinite(state.pasi) && state.pasi > 0;

    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
      </div>
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            Evaluador PASI Visual (Fredriksson & Pettersson)
          </span>
          <span class="brand-badge">Estándar Gold</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">PASI Global</div>
            <div class="hero-score-val" id="pasi-global-val">${calc.total.toFixed(1)}</div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${severity.class}">${severity.label}</span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              Subscore ${activeRegion.short}: <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${calc.details[activeRegion.id].subscore.toFixed(1)}</span>
            </div>
          </div>
        </div>

        ${hasInheritedPasi ? `
          <div class="completeness-banner warning" role="note">
            <span>PASI vigente <b>${state.pasi.toFixed(1)}</b> heredado de la última visita, sin desglose regional. Al puntuar cualquier región, el PASI se recalculará a partir del desglose de esta pantalla.</span>
          </div>
        ` : ""}

        <!-- Pestañas Táctiles Rápidas de Regiones Anatómicas -->
        <div style="display:flex; gap:6px; margin-bottom:14px;">
          ${regions.map((r, idx) => `
            <button class="tactile-btn ${idx === currentRegionIndex ? "selected" : ""}" data-reg-idx="${idx}" title="${r.name} · ${r.weight * 100}%" style="height:44px; font-size:12px; padding:0 4px;">
              <div>${r.short}</div>
              <div style="font-size:9px; opacity:0.8;">(${calc.details[r.id].subscore.toFixed(1)})</div>
            </button>
          `).join("")}
        </div>

        <!-- Región Activa y Factor -->
        <div style="background:var(--bg-surface-elevated); padding:10px 14px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
          <span style="font-weight:700; color:var(--text-main); font-size:14px;">${activeRegion.name}</span>
          <span style="font-size:12px; font-family:var(--font-mono); color:var(--accent-cyan-dark); background:rgba(2,132,199,0.1); padding:2px 8px; border-radius:var(--radius-full);">
            Ponderación: ${(activeRegion.weight * 100)}% (×${activeRegion.weight})
          </span>
        </div>

        <!-- Parámetro: Eritema (E) -->
        <div class="control-group">
          <div class="control-label">
            <span>Eritema (E) — Enrojecimiento</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.e}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-e ${regionState.e === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Induración (I) -->
        <div class="control-group">
          <div class="control-label">
            <span>Induración / Infiltración (I) — Grosor</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.i}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-i ${regionState.i === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Descamación (D) -->
        <div class="control-group">
          <div class="control-label">
            <span>Descamación (D) — Escamas</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">${regionState.d}</span>
          </div>
          <div class="button-radio-row">
            ${[0, 1, 2, 3, 4].map(val => `
              <button class="tactile-btn btn-d ${regionState.d === val ? "selected" : ""}" data-val="${val}">
                ${val}
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Parámetro: Superficie / Extensión Regional (A) -->
        <div class="control-group" style="margin-top:16px;">
          <div class="control-label">
            <span>Área Afectada de ${activeRegion.short} (A: 0 a 6)</span>
            <span style="color:var(--accent-cyan-dark); font-family:var(--font-mono); font-weight:700;">
              Grado ${regionState.a} (${bandDescriptions[regionState.a].range})
            </span>
          </div>
          <div class="button-grid-bands">
            ${bandDescriptions.map(b => `
              <button class="tactile-btn band-btn btn-a ${regionState.a === b.grade ? "selected" : ""}" data-val="${b.grade}">
                <div style="font-weight:700;">${b.grade}</div>
                <div class="band-pct">${b.range}</div>
              </button>
            `).join("")}
          </div>
        </div>

        <!-- Navegación anatómica rápida (Thumb-Zone) -->
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:20px;">
          <button id="btn-prev-region" class="btn-secondary" ${currentRegionIndex === 0 ? "disabled style='opacity:0.4'" : ""}>
            &larr; Anterior
          </button>
          <button id="btn-next-region" class="btn-secondary" ${currentRegionIndex === regions.length - 1 ? "disabled style='opacity:0.4'" : ""}>
            Siguiente &rarr;
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row" style="margin-top:16px;">
          <button id="btn-pasi-back" class="btn-secondary">← Volver</button>
          <button id="btn-finish-pasi" class="btn-primary">Finalizar y Ver Resumen →</button>
        </div>
      </div>
    `;

    // Event listeners de cambio de región
    container.querySelectorAll("[data-reg-idx]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        currentRegionIndex = parseInt(e.currentTarget.dataset.regIdx, 10);
        render();
      });
    });

    container.querySelector("#btn-prev-region").addEventListener("click", () => {
      if (currentRegionIndex > 0) {
        currentRegionIndex--;
        render();
      }
    });

    container.querySelector("#btn-next-region").addEventListener("click", () => {
      if (currentRegionIndex < regions.length - 1) {
        currentRegionIndex++;
        render();
      }
    });

    // Controladores de parámetros E, I, D (0-4) y A (0-6)
    container.querySelectorAll(".btn-e").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("e", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-i").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("i", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-d").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("d", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 4));
      });
    });

    container.querySelectorAll(".btn-a").forEach(btn => {
      btn.addEventListener("click", (e) => {
        setRegionParam("a", clampPasiGrade(parseInt(e.currentTarget.dataset.val, 10), 6));
      });
    });

    // Finalizar y aplicar. Sin desglose regional introducido, el PASI vigente
    // (p. ej. heredado de la última visita) no se sustituye por un 0.0 vacío.
    container.querySelector("#btn-finish-pasi").addEventListener("click", () => {
      if (!state.pasiDataIsDefault) {
        state.pasi = calc.total;
      }
      notifyUpdate(state);
      goTo("summary");
    });

    container.querySelector("#btn-view-back").addEventListener("click", goBack);
    container.querySelector("#btn-pasi-back").addEventListener("click", goBack);
  }

  render();
}

// ==== packages/web-prototype/js/prototypes/napsi.js ====
// Prototipo 4: Calculador NAPSI Ungueal (Nail Psoriasis Severity Index)
// Rich & Scher 2003: cada uña se divide en 4 cuadrantes y en cada uno se puntúa
// la presencia (1) o ausencia (0) de cualquier signo de matriz (0-4) y de
// cualquier signo de lecho (0-4): 0-8 por uña; 10 uñas de las manos: 0-80.


// Índices del modelo: [Q1 Prox-Izq, Q2 Prox-Der, Q3 Dist-Izq, Q4 Dist-Der].
// Geometría en el viewBox 0 0 120 160 del dibujo (borde libre distal arriba,
// lúnula proximal abajo): `hit` es la zona táctil (una cuarta parte completa
// del dibujo) y `shape` el cuadrante visible de la lámina ungueal.
const NAIL_QUADRANTS = [
  { code: "Q1", position: "proximal izquierdo", hit: { x: 0, y: 78, w: 60, h: 82 }, shape: "M60 78 H14 V128 Q14 140 26 140 H60 Z", labelX: 37, labelY: 104 },
  { code: "Q2", position: "proximal derecho", hit: { x: 60, y: 78, w: 60, h: 82 }, shape: "M60 78 H106 V128 Q106 140 94 140 H60 Z", labelX: 83, labelY: 104 },
  { code: "Q3", position: "distal izquierdo", hit: { x: 0, y: 0, w: 60, h: 78 }, shape: "M60 16 H36 Q14 16 14 38 V78 H60 Z", labelX: 37, labelY: 59 },
  { code: "Q4", position: "distal derecho", hit: { x: 60, y: 0, w: 60, h: 78 }, shape: "M60 16 H84 Q106 16 106 38 V78 H60 Z", labelX: 83, labelY: 59 }
];

const NAIL_LAYERS = {
  matrix: {
    title: "Matriz ungueal",
    signs: "Pitting, leuconiquia, manchas rojas en la lúnula, desmoronamiento",
    activeFill: "#7c3aed",
    activeStroke: "#5b21b6"
  },
  bed: {
    title: "Lecho ungueal",
    signs: "Onicólisis, hemorragias en astilla, mancha de aceite, hiperqueratosis subungueal",
    activeFill: "#dc2626",
    activeStroke: "#991b1b"
  }
};

const QUADRANT_INACTIVE_FILL = "#f8fafc";
const QUADRANT_INACTIVE_STROKE = "#94a3b8";

const FINGER_NAMES = ["Pulgar", "Índice", "Medio", "Anular", "Meñique"];
// NAPSI 10 uñas: índices 0-4 = Mano Derecha, 5-9 = Mano Izquierda.
const HANDS = [
  { label: "Mano Derecha", start: 0 },
  { label: "Mano Izquierda", start: 5 }
];

function countQuadrants(flags) {
  return flags.filter(Boolean).length;
}

/**
 * Array de exactamente 4 booleanos de cuadrantes. Si no existe pero hay una
 * puntuación numérica previa (formato antiguo 0-4), se marca ese número de
 * cuadrantes para conservar exactamente la puntuación.
 */
function toQuadrantFlags(flags, legacyScore) {
  if (Array.isArray(flags)) return [0, 1, 2, 3].map((q) => flags[q] === true);
  const score =
    typeof legacyScore === "number" && Number.isFinite(legacyScore)
      ? Math.min(4, Math.max(0, Math.round(legacyScore)))
      : 0;
  return [0, 1, 2, 3].map((q) => q < score);
}

function createDefaultTargetNail() {
  return { matrixQ: [false, false, false, false], bedQ: [false, false, false, false] };
}

function createDefaultNail() {
  return {
    evaluated: true,
    matrixQ: [false, false, false, false],
    bedQ: [false, false, false, false],
    matrix: 0,
    bed: 0
  };
}

function createDefaultTenNailsData() {
  return Array.from({ length: 10 }, createDefaultNail);
}

/** Uña diana siempre válida (4 + 4 cuadrantes booleanos). */
function normalizeTargetNail(nail) {
  const source = nail && typeof nail === "object" ? nail : {};
  return { matrixQ: toQuadrantFlags(source.matrixQ), bedQ: toQuadrantFlags(source.bedQ) };
}

/**
 * Devuelve SIEMPRE 10 uñas válidas con el modelo por cuadrantes, manteniendo
 * matrix = matrixQ marcados y bed = bedQ marcados (0-4 cada uno). Conserva
 * `evaluated` (ausente = evaluada): una uña no evaluada queda sin cuadrantes
 * marcados (matrix 0, bed 0) y no puntúa. Convierte el formato numérico previo
 * ({ matrix, bed } sin cuadrantes) si existiera.
 */
function normalizeTenNailsData(arr) {
  const source = Array.isArray(arr) ? arr : [];
  return Array.from({ length: 10 }, (_, idx) => {
    const nail = source[idx] && typeof source[idx] === "object" ? source[idx] : {};
    const evaluated = nail.evaluated !== false;
    const matrixQ = evaluated ? toQuadrantFlags(nail.matrixQ, nail.matrix) : [false, false, false, false];
    const bedQ = evaluated ? toQuadrantFlags(nail.bedQ, nail.bed) : [false, false, false, false];
    return { evaluated, matrixQ, bedQ, matrix: countQuadrants(matrixQ), bed: countQuadrants(bedQ) };
  });
}

/**
 * Dibujo SVG anatómico de una uña (contorno del dedo, lámina ungueal con borde
 * libre distal arriba y lúnula proximal abajo) dividido en 4 cuadrantes
 * pulsables por clic o teclado. Reutilizado por Uña Diana y por 10 Uñas.
 * `values` = [Q1 Prox-Izq, Q2 Prox-Der, Q3 Dist-Izq, Q4 Dist-Der].
 */
function renderNailQuadrantsSVG({ layer, values, nailLabel }) {
  const layerKey = layer === "bed" ? "bed" : "matrix";
  const info = NAIL_LAYERS[layerKey];
  const flags = toQuadrantFlags(values);
  const context = nailLabel || "Uña";

  const quadrants = NAIL_QUADRANTS.map((quadrant, q) => {
    const active = flags[q];
    const label = `${info.title}, ${quadrant.code} ${quadrant.position} — ${context}`;
    return `
        <g class="nail-quadrant-hit layer-${layerKey}${active ? " is-active" : ""}" role="button" tabindex="0" aria-pressed="${active ? "true" : "false"}" aria-label="${escapeHtml(label)}" data-layer="${layerKey}" data-q="${q}">
          <rect class="nail-quadrant-hitbox" x="${quadrant.hit.x}" y="${quadrant.hit.y}" width="${quadrant.hit.w}" height="${quadrant.hit.h}" fill="transparent"/>
          <path class="nail-quadrant-shape" d="${quadrant.shape}" fill="${active ? info.activeFill : QUADRANT_INACTIVE_FILL}" stroke="${active ? info.activeStroke : QUADRANT_INACTIVE_STROKE}" stroke-width="${active ? 2.5 : 1.5}"/>
          <text class="nail-quadrant-label" x="${quadrant.labelX}" y="${quadrant.labelY}" text-anchor="middle" font-size="13" font-weight="800" fill="${active ? "#ffffff" : "#0f172a"}">${quadrant.code}${active ? " ✓" : ""}</text>
        </g>`;
  }).join("");

  return `
      <svg class="nail-svg" viewBox="0 0 120 160" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="${escapeHtml(`${info.title} — ${context}`)}">
        <path class="nail-finger" d="M4 160 V50 C4 22 28 4 60 4 C92 4 116 22 116 50 V160" fill="#e2e8f0" stroke="#94a3b8" stroke-width="2"/>
        ${quadrants}
        <path class="nail-free-edge" d="M14 38 Q14 16 36 16 H84 Q106 16 106 38 Q60 24 14 38 Z" fill="#ffffff" fill-opacity="0.6" stroke="#64748b" stroke-width="1.2" pointer-events="none"/>
        <path class="nail-lunula" d="M32 140 Q32 120 60 120 Q88 120 88 140 Z" fill="#ffffff" fill-opacity="0.45" stroke="#64748b" stroke-width="1.2" stroke-dasharray="3 2" pointer-events="none"/>
        <path class="nail-fold" d="M10 146 Q60 156 110 146" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" pointer-events="none"/>
        <path class="nail-divider" d="M60 12 V144 M12 78 H108" fill="none" stroke="#1e293b" stroke-width="2" pointer-events="none"/>
      </svg>`;
}

function renderNAPSI(container, state, onUpdate, nav) {
  const notifyUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
  const goBack = () => {
    if (nav && typeof nav.goBack === "function") nav.goBack();
  };
  const goTo = (viewId) => {
    if (nav && typeof nav.navigateTo === "function") nav.navigateTo(viewId);
  };

  let mode = state.napsiMode === "ten" ? "ten" : "target"; // "target" (0-8) o "ten" (0-80)
  let activeNailIdx = 0;

  // Normalización defensiva al entrar: nunca valores precargados inventados.
  state.targetNail = normalizeTargetNail(state.targetNail);
  state.tenNailsData = normalizeTenNailsData(state.tenNailsData);

  function getNailLabel(idx) {
    const hand = idx < 5 ? HANDS[0] : HANDS[1];
    return `${hand.label} — ${FINGER_NAMES[idx - hand.start]}`;
  }

  function calculateTargetScore() {
    const m = countQuadrants(state.targetNail.matrixQ);
    const b = countQuadrants(state.targetNail.bedQ);
    return { matrix: m, bed: b, total: m + b };
  }

  function calculateTenNailsScore() {
    let totalM = 0;
    let totalB = 0;
    let evalCount = 0;
    const handTotals = [0, 0];

    state.tenNailsData.forEach((n, idx) => {
      if (!n.evaluated) return;
      evalCount++;
      totalM += n.matrix;
      totalB += n.bed;
      handTotals[idx < 5 ? 0 : 1] += n.matrix + n.bed;
    });
    return {
      total: totalM + totalB,
      matrix: totalM,
      bed: totalB,
      rightHand: handTotals[0],
      leftHand: handTotals[1],
      evaluatedCount: evalCount,
      isComplete: evalCount === 10
    };
  }

  /** Vuelca al estado global la puntuación de la modalidad activa (en cada toque y cambio de modo). */
  function syncNapsiState() {
    state.napsiMode = mode;
    state.napsi = mode === "target" ? calculateTargetScore().total : calculateTenNailsScore().total;
    notifyUpdate(state);
  }

  /** NAPSI > 0 heredado de la última visita sin ningún cuadrante marcado aún en ninguna modalidad. */
  function hasUnmarkedInheritedNapsi() {
    return (
      Number.isFinite(state.napsi) &&
      state.napsi > 0 &&
      calculateTargetScore().total === 0 &&
      calculateTenNailsScore().total === 0
    );
  }

  /**
   * Cambio de pestaña de modalidad. Inspeccionar la otra pestaña no sustituye un
   * NAPSI heredado sin cuadrantes por 0 ni lo reetiqueta con la otra escala (/8
   * frente a /80): valor y modalidad heredados se conservan juntos hasta marcar
   * un cuadrante o pulsar "Confirmar NAPSI".
   */
  function switchMode(nextMode) {
    if (mode !== nextMode) {
      mode = nextMode;
      if (!hasUnmarkedInheritedNapsi()) syncNapsiState();
    }
    render();
  }

  function toggleQuadrant(layer, q, restoreFocus) {
    if ((layer !== "matrix" && layer !== "bed") || !Number.isInteger(q) || q < 0 || q > 3) return;
    const key = layer === "matrix" ? "matrixQ" : "bedQ";
    if (mode === "target") {
      state.targetNail[key][q] = !state.targetNail[key][q];
    } else {
      const nail = state.tenNailsData[activeNailIdx];
      nail[key][q] = !nail[key][q];
      // Marcar un cuadrante es evaluar la uña: su puntuación siempre cuenta en el total.
      nail.evaluated = true;
      nail.matrix = countQuadrants(nail.matrixQ);
      nail.bed = countQuadrants(nail.bedQ);
    }
    syncNapsiState();
    render();
    // Al repintar se recrea el SVG: el foco de teclado vuelve al mismo cuadrante.
    if (restoreFocus) {
      const target = container.querySelector(`.nail-quadrant-hit[data-layer="${layer}"][data-q="${q}"]`);
      if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
    }
  }

  function clearActiveNail() {
    if (mode === "target") {
      state.targetNail = createDefaultTargetNail();
    } else {
      state.tenNailsData[activeNailIdx] = createDefaultNail();
    }
    syncNapsiState();
    render();
  }

  function renderLayerCard(layer, flags, nailLabel) {
    const info = NAIL_LAYERS[layer];
    return `
      <section class="nail-layer-card layer-${layer}">
        <div class="nail-layer-head">
          <span class="nail-layer-title">${info.title}</span>
          <span class="nail-layer-score">${countQuadrants(flags)}/4</span>
        </div>
        <div class="nail-layer-signs">${info.signs}</div>
        <div class="nail-svg-caption">▲ Distal · borde libre</div>
        ${renderNailQuadrantsSVG({ layer, values: flags, nailLabel })}
        <div class="nail-svg-caption">▼ Proximal · lúnula</div>
      </section>`;
  }

  function renderNailPair(nail, nailLabel) {
    return `
      <div class="nail-dual-grid">
        ${renderLayerCard("matrix", nail.matrixQ, nailLabel)}
        ${renderLayerCard("bed", nail.bedQ, nailLabel)}
      </div>`;
  }

  function renderTargetPanel(calc) {
    return `
      <!-- Uña Diana: dibujo interactivo de 4 cuadrantes (Matriz + Lecho) -->
      <div class="napsi-nail-panel">
        <div class="napsi-nail-panel-head">
          <div>
            <div class="napsi-nail-panel-title">Uña diana</div>
            <div class="napsi-score-breakdown">Matriz ${calc.matrix}/4 · Lecho ${calc.bed}/4 · Total ${calc.total}/8</div>
          </div>
          <button id="btn-clear-nail" class="btn-secondary napsi-clear-btn">Limpiar uña</button>
        </div>
        <div class="napsi-hint">Toca cada cuadrante con signos presentes: cada cuadrante afectado suma 1 punto.</div>
        ${renderNailPair(state.targetNail, "Uña diana")}
      </div>`;
  }

  function renderTenNailsPanel(calc) {
    const activeNail = state.tenNailsData[activeNailIdx];
    const activeLabel = getNailLabel(activeNailIdx);
    return `
      <!-- 10 Uñas: selector agrupado por manos con puntuación individual -->
      <div class="napsi-hands">
        ${HANDS.map((hand, handIdx) => `
          <div class="napsi-hand-group">
            <div class="napsi-hand-head">
              <span>${hand.label}</span>
              <span class="napsi-hand-subtotal">${handIdx === 0 ? calc.rightHand : calc.leftHand}/40</span>
            </div>
            <div class="napsi-finger-grid">
              ${FINGER_NAMES.map((finger, fingerIdx) => {
                const idx = hand.start + fingerIdx;
                const nail = state.tenNailsData[idx];
                const score = nail.matrix + nail.bed;
                const isActive = idx === activeNailIdx;
                return `
                  <button class="napsi-finger-btn${isActive ? " is-active" : ""}${score > 0 ? " is-affected" : ""}" data-nail-idx="${idx}" ${isActive ? 'aria-current="true"' : ""} aria-label="${hand.label}, ${finger}: ${score} de 8">
                    <span class="napsi-finger-name">${finger}</span>
                    <span class="napsi-finger-score">${score}/8</span>
                  </button>`;
              }).join("")}
            </div>
          </div>
        `).join("")}
      </div>

      <!-- Uña activa: mismo dibujo interactivo de 4 cuadrantes (Matriz + Lecho) -->
      <div class="napsi-nail-panel">
        <div class="napsi-nail-panel-head">
          <div>
            <div class="napsi-nail-panel-title">${activeLabel}</div>
            <div class="napsi-score-breakdown">Matriz ${activeNail.matrix}/4 · Lecho ${activeNail.bed}/4 · Total ${activeNail.matrix + activeNail.bed}/8</div>
          </div>
          <button id="btn-clear-nail" class="btn-secondary napsi-clear-btn">Limpiar uña</button>
        </div>
        ${renderNailPair(activeNail, activeLabel)}
        <div class="napsi-nail-stepper">
          <button id="btn-prev-nail" class="btn-secondary" ${activeNailIdx === 0 ? "disabled" : ""}>← Uña anterior</button>
          <button id="btn-next-nail" class="btn-secondary" ${activeNailIdx === 9 ? "disabled" : ""}>Siguiente uña →</button>
        </div>
      </div>

      <!-- Totales globales NAPSI 10 uñas -->
      <div class="napsi-totals-grid">
        <div class="napsi-total-tile"><span>Mano Derecha</span><b>${calc.rightHand}/40</b></div>
        <div class="napsi-total-tile"><span>Mano Izquierda</span><b>${calc.leftHand}/40</b></div>
        <div class="napsi-total-tile"><span>Matriz</span><b>${calc.matrix}/40</b></div>
        <div class="napsi-total-tile"><span>Lecho</span><b>${calc.bed}/40</b></div>
        <div class="napsi-total-tile napsi-total-main"><span>Total NAPSI 10 Uñas</span><b>${calc.total}/80</b></div>
      </div>`;
  }

  function render() {
    const targetCalc = calculateTargetScore();
    const tenCalc = calculateTenNailsScore();
    const currentScore = mode === "target" ? targetCalc.total : tenCalc.total;
    const maxScore = mode === "target" ? 8 : 80;
    const hasInheritedNapsi =
      typeof state.napsi === "number" && Number.isFinite(state.napsi) && state.napsi > 0 && state.napsi !== currentScore;

    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
      </div>
      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/></svg>
            Evaluador de Psoriasis Ungueal (NAPSI)
          </span>
          <span class="brand-badge">Rich & Scher 2003</span>
        </div>

        <div class="hero-score-box">
          <div>
            <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">
              ${mode === "target" ? "NAPSI Uña Diana" : "NAPSI 10 Uñas"}
            </div>
            <div class="hero-score-val" style="color:var(--accent-violet);">${currentScore} <span style="font-size:18px; color:var(--text-dim); font-weight:400;">/ ${maxScore}</span></div>
          </div>
          <div class="hero-score-meta">
            <span class="severity-pill ${currentScore > 0 ? 'moderate' : 'mild'}">
              ${currentScore === 0 ? 'Sin Afectación' : (currentScore > (maxScore / 2) ? 'Grave' : 'Moderada')}
            </span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
              Matriz: <b style="color:var(--accent-violet)">${mode === "target" ? targetCalc.matrix : tenCalc.matrix}</b> | Lecho: <b style="color:var(--accent-rose)">${mode === "target" ? targetCalc.bed : tenCalc.bed}</b>
            </div>
          </div>
        </div>

        ${hasInheritedNapsi ? `
          <div class="completeness-banner warning" role="note">
            <span>NAPSI vigente <b>${state.napsi}</b> (${state.napsiMode === "ten" ? "10 Uñas /80" : "Uña Diana /8"}) heredado de la última visita, sin desglose por cuadrantes. Cualquier marcado o confirmación en esta pantalla lo sustituirá por la nueva evaluación.</span>
          </div>
        ` : ""}

        <!-- Modo de Evaluación -->
        <div class="control-group">
          <div class="control-label"><span>Modalidad NAPSI</span></div>
          <div class="button-radio-row">
            <button id="btn-mode-target" class="tactile-btn ${mode === "target" ? "selected" : ""}" style="font-size:13px;">
              🎯 Uña Diana (Target 0-8)
            </button>
            <button id="btn-mode-ten" class="tactile-btn ${mode === "ten" ? "selected" : ""}" style="font-size:13px;">
              👐 10 Uñas Manos (0-80)
            </button>
          </div>
        </div>

        ${mode === "target" ? renderTargetPanel(targetCalc) : renderTenNailsPanel(tenCalc)}

        <!-- Guardar NAPSI -->
        <div style="margin-top:20px;">
          <button id="btn-save-napsi" class="btn-primary">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>
            Confirmar NAPSI y Aplicar a Visita
          </button>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div class="action-nav-row">
          <button id="btn-napsi-back" class="btn-secondary">← Volver</button>
          <button id="btn-napsi-summary" class="btn-secondary" style="color:var(--accent-violet); border-color:var(--accent-violet);">Ver Resumen →</button>
        </div>
      </div>
    `;

    // Event Listeners
    container.querySelector("#btn-mode-target").addEventListener("click", () => switchMode("target"));
    container.querySelector("#btn-mode-ten").addEventListener("click", () => switchMode("ten"));

    // Cuadrantes: clic/toque y teclado (Enter / Espacio)
    container.querySelectorAll(".nail-quadrant-hit").forEach((el) => {
      const layer = el.getAttribute("data-layer");
      const q = parseInt(el.getAttribute("data-q"), 10);
      el.addEventListener("click", () => toggleQuadrant(layer, q, false));
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
          toggleQuadrant(layer, q, true);
        }
      });
    });

    container.querySelector("#btn-clear-nail").addEventListener("click", clearActiveNail);

    if (mode === "ten") {
      container.querySelectorAll(".napsi-finger-btn").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const idx = parseInt(e.currentTarget.dataset.nailIdx, 10);
          if (Number.isInteger(idx) && idx >= 0 && idx <= 9) {
            activeNailIdx = idx;
            render();
          }
        });
      });

      container.querySelector("#btn-prev-nail").addEventListener("click", () => {
        if (activeNailIdx > 0) {
          activeNailIdx--;
          render();
        }
      });

      container.querySelector("#btn-next-nail").addEventListener("click", () => {
        if (activeNailIdx < 9) {
          activeNailIdx++;
          render();
        }
      });
    }

    container.querySelector("#btn-save-napsi").addEventListener("click", () => {
      syncNapsiState();
      render();
      alert(`NAPSI guardado: ${state.napsi} (${mode === "target" ? "Uña Diana /8" : "10 Uñas /80"})`);
    });

    container.querySelector("#btn-view-back").addEventListener("click", goBack);
    container.querySelector("#btn-napsi-back").addEventListener("click", goBack);

    container.querySelector("#btn-napsi-summary").addEventListener("click", () => {
      // Cada toque ya sincronizó state.napsi; sin cuadrantes marcados no se
      // sustituye un NAPSI heredado de la última visita por un 0 vacío.
      notifyUpdate(state);
      goTo("summary");
    });
  }

  render();
}

// ==== packages/web-prototype/js/prototypes/summary.js ====
// Prototipo 5: Resumen Clínico, Ficha de Visita (Consenso AEDV), Fotografías Sanitizadas y Exportación PDF







// Turno del último render del Resumen: un callback asíncrono de un render
// anterior nunca repinta la ficha con métricas obsoletas.
let summaryRenderSeq = 0;
// Guardado de visita en curso, compartido entre renders: impide registrar dos
// veces la misma visita si la ficha se repinta mientras se cifra.
let visitSaveInFlight = false;

function toIsoDate(displayDate) {
  const [day, month, year] = (displayDate || "").split("/");
  if (!day || !month || !year) return new Date().toISOString().slice(0, 10);
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** Métrica clínica válida: número finito ≥ 0; cualquier otro valor cuenta como 0. */
function toSummaryMetric(value) {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function renderSummary(container, state, nav) {
  const renderSeq = ++summaryRenderSeq;
  const pasi = toSummaryMetric(state.pasi);
  const bsa = toSummaryMetric(state.bsa);
  const napsi = toSummaryMetric(state.napsi);
  const visitDate = state.currentVisitDate || new Date().toLocaleDateString("es-ES");
  const patient = state.currentPatient || { id: "MED-9402" };
  // Visita ya cifrada desde esta ficha cuyas fotos no llegaron a guardarse: el
  // reintento solo persiste esas fotos en la misma visita, sin duplicarla.
  let savedVisit = null;

  if (!state.pendingPhotos) {
    state.pendingPhotos = [];
  }

  /** true mientras el paciente de esta ficha siga siendo el activo (comprobar tras cada await). */
  function isPatientActive() {
    return state.currentPatient?.id === patient.id;
  }

  /** Repinta la ficha; si se reabrió durante un await, la repinta desde el estado vigente. */
  function refreshView() {
    if (renderSeq === summaryRenderSeq) renderView();
    else renderSummary(container, state, nav);
  }

  // Criterios de consenso AEDV (Carrascosa / Puig): única fuente de verdad (classifyAEDV)
  const aedvSeverity = classifyAEDV(pasi, bsa);
  const isSevere = aedvSeverity === "moderate_to_severe";
  const aedvClassification = isSevere ? "Psoriasis en Placas Moderada a Grave" : "Psoriasis Leve";
  const aedvClassColor = isSevere ? "severe" : "mild";

  function getClinicalReportText() {
    let pasiBreakdown = "";
    // Un PASI > 0 sin detalle regional introducido (p. ej. heredado de una visita
    // sin desglose) nunca se acompaña de subtotales 0.0 inconsistentes.
    if (state.pasiDataIsDefault && pasi > 0) {
      pasiBreakdown = `     * Detalle regional no desglosado en este registro (Puntuación global: PASI ${pasi.toFixed(1)}).`;
    } else {
      const pasiData = normalizePasiData(state.pasiData);
      const headSub = (pasiData.head.e + pasiData.head.i + pasiData.head.d) * pasiData.head.a;
      const upperSub = (pasiData.upper.e + pasiData.upper.i + pasiData.upper.d) * pasiData.upper.a;
      const trunkSub = (pasiData.trunk.e + pasiData.trunk.i + pasiData.trunk.d) * pasiData.trunk.a;
      const lowerSub = (pasiData.lower.e + pasiData.lower.i + pasiData.lower.d) * pasiData.lower.a;
      pasiBreakdown = `     * Cabeza:     0.1 x ${headSub} = ${(0.1 * headSub).toFixed(1)}\n     * Miembros S: 0.2 x ${upperSub} = ${(0.2 * upperSub).toFixed(1)}\n     * Tronco:     0.3 x ${trunkSub} = ${(0.3 * trunkSub).toFixed(1)}\n     * Miembros I: 0.4 x ${lowerSub} = ${(0.4 * lowerSub).toFixed(1)}`;
    }

    const ageStr = patient.age ? `${patient.age} años` : "No registrada";
    const genderStr = patient.gender ? (patient.gender === "M" ? "Masculino" : patient.gender === "F" ? "Femenino" : patient.gender) : "No registrado";
    const totalPhotos = state.pendingPhotos ? state.pendingPhotos.length : 0;

    return `=============================================================
INFORME CLÍNICO DE VALORACIÓN CUANTITATIVA - PSORIASIS
Psoricalc Beta v0.1 | Algoritmo Clínico Determinista (Trazable)
=============================================================
Fecha de Consulta: ${visitDate}
Paciente: ID anonimizado ${patient.id} | Edad: ${ageStr} | Sexo: ${genderStr}
Ámbito: Dermatología / Consulta Monográfica Psoriasis

1. ESCALAS DE GRAVEDAD CUANTITATIVA:
   - PASI (Psoriasis Area & Severity Index): ${pasi.toFixed(1)} / 72.0
${pasiBreakdown}
   - BSA (Superficie Corporal Afectada): ${bsa.toFixed(1)}% (${state.bsaMode === "palm" ? "Método Palma 0.5%" : "Método Mano 1.0%"})
   - NAPSI (Afectación Ungueal): ${napsi} (${state.napsiMode === "target" ? "Uña Diana /8" : "10 Uñas /80"})

2. ESTRATIFICACIÓN SEGÚN CONSENSO ESPAÑOL AEDV:
   - Categoría: ${aedvClassification.toUpperCase()}
   - Criterio: ${isSevere ? "PASI > 10 y/o BSA > 10% (Estratificación cuantitativa AEDV; excluye recomendación terapéutica/prescripción)" : "PASI ≤ 10 y BSA ≤ 10% (Estratificación cuantitativa AEDV)"}

3. FOTOGRAFÍAS CLÍNICAS ASOCIADAS:
   - Total imágenes: ${totalPhotos} adjuntas en esta consulta.
   - Estado de privacidad: Sanitización EXIF/GPS completada en cliente.

4. TRAZABILIDAD Y PRIVACIDAD:
   - Algoritmo: Fredriksson & Pettersson 1978 / Thomas 2007 (Regla de la Palma) / Rich & Scher 2003 / Consenso AEDV
   - Almacenamiento: Local Cifrado AES-GCM 256 bits (PsoricalcDB_v2). Cero datos en la nube.
=============================================================`;
  }

  function renderView() {
    const reportText = getClinicalReportText();
    container.innerHTML = `
      <div class="view-toolbar">
        <button class="btn-back-link" id="btn-view-back">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Volver
        </button>
        <span style="font-size:12px; color:var(--text-muted); font-weight:600;">Resumen y Cierre de Consulta</span>
      </div>

      <div class="psoricalc-card">
        <div class="card-header-flex">
          <span class="card-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            Ficha Resumen de Visita Clínica
          </span>
          <span class="brand-badge">${visitDate}</span>
        </div>

        <!-- Semáforo de Estratificación AEDV -->
        <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:16px; margin-bottom:16px;">
          <div style="font-size:11px; text-transform:uppercase; color:var(--text-dim); font-weight:700; margin-bottom:4px;">
            Clasificación Consenso Español de Psoriasis (AEDV)
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <h3 style="font-size:18px; font-weight:800; color:var(--text-main);">${aedvClassification}</h3>
            <span class="severity-pill ${aedvClassColor}" style="font-size:12px; padding:6px 14px;">${isSevere ? "MODERADA - GRAVE" : "LEVE"}</span>
          </div>
        </div>

        <!-- Desglose de Escalas Métricas -->
        <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px; margin-bottom:16px;">
          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">PASI</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-cyan);">${pasi.toFixed(1)}</div>
            <div style="font-size:10px; color:var(--text-dim);">Rango 0-72</div>
          </div>

          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">BSA</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-teal);">${bsa.toFixed(1)}%</div>
            <div style="font-size:10px; color:var(--text-dim);">${state.bsaMode === "palm" ? "0.5% Palma" : "1.0% Mano"}</div>
          </div>

          <div style="background:var(--bg-surface-elevated); padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle); text-align:center;">
            <div style="font-size:11px; color:var(--text-muted); font-weight:600;">NAPSI</div>
            <div style="font-family:var(--font-mono); font-size:24px; font-weight:800; color:var(--accent-violet);">${napsi}</div>
            <div style="font-size:10px; color:var(--text-dim);">${state.napsiMode === "target" ? "Uña /8" : "Manos /80"}</div>
          </div>
        </div>

        <!-- Módulo Fotográfico Clínico con Sanitización EXIF -->
        <div style="margin-bottom:16px; border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:14px; background:var(--bg-surface);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
            <span style="font-size:13px; font-weight:700; color:var(--text-main); display:flex; align-items:center; gap:6px;">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
              Fotografías Clínicas de la Visita
            </span>
            <span class="exif-badge-pill">✓ Sanitización EXIF Automática</span>
          </div>

          <div class="photo-upload-zone" id="btn-trigger-upload">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--accent-cyan)" stroke-width="2" style="margin-bottom:6px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            <div style="font-size:13px; font-weight:700; color:var(--text-main);">Adjuntar Fotografía Clínica</div>
            <div style="font-size:11px; color:var(--text-dim); margin-top:2px;">Purga estricta de GPS, modelo de cámara y fecha antes de cifrar</div>
            <input type="file" id="input-clinical-photo" accept="image/*" style="display:none;" />
          </div>

          <div id="photos-container" class="photo-grid">
            ${state.pendingPhotos.map((photo, idx) => `
              <div class="photo-card" data-idx="${idx}">
                <button class="btn-remove-photo" data-idx="${idx}" title="Eliminar foto">✕</button>
                <img src="${photo.dataBase64}" class="photo-thumb" alt="Foto clínica" />
                <div class="photo-card-info">
                  <span class="photo-region-badge">${escapeHtml(photo.regionName || "Lesión")}</span>
                  <div style="color:var(--text-dim); font-size:10px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    ${escapeHtml(photo.notes || "Sin notas")}
                  </div>
                  <span class="exif-badge-pill" style="font-size:9px;">0 EXIF</span>
                </div>
              </div>
            `).join("")}
          </div>
        </div>

        <!-- Previsualización de Informe Clínico para Historia Electrónica -->
        <div class="control-group">
          <div class="control-label">
            <span>Informe para Historia Clínica Hospitalaria</span>
            <div style="display:flex; gap:12px;">
              <button id="btn-copy-report" style="background:none; border:none; color:var(--accent-cyan-dark); font-weight:700; cursor:pointer; font-size:11px;">
                Copiar Texto EHR
              </button>
              <button id="btn-print-report" style="background:none; border:none; color:var(--accent-teal); font-weight:700; cursor:pointer; font-size:11px; display:flex; align-items:center; gap:4px;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
                Imprimir / Guardar PDF
              </button>
            </div>
          </div>
          <pre class="clinical-report-preview" id="report-text">${escapeHtml(reportText)}</pre>
        </div>

        <!-- Navegación entre pantallas: nunca deja al usuario atrapado -->
        <div style="margin-top:20px;">
          <button id="btn-summary-back" class="btn-secondary" style="width:100%;">← Volver a Evaluaciones</button>
        </div>

        <!-- Acciones de Cierre de Visita -->
        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:10px;">
          <button id="btn-save-to-history" class="btn-primary"${visitSaveInFlight ? " disabled" : ""}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
            Añadir a Histórico
          </button>
          <button id="btn-goto-evolution" class="btn-secondary" style="display:flex; align-items:center; justify-content:center; gap:6px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/></svg>
            Ver Gráfica Temporal
          </button>
        </div>
      </div>
    `;

    // Event Listeners
    const fileInput = container.querySelector("#input-clinical-photo");
    container.querySelector("#btn-trigger-upload").addEventListener("click", () => {
      fileInput.click();
    });

    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        const processed = await sanitizeAndProcessImage(file);
        // Si durante el procesado cambió el paciente activo, la foto se descarta:
        // nunca se adjunta ni se pinta en la ficha de otro paciente.
        if (!isPatientActive()) {
          alert("Fotografía descartada: el paciente activo cambió mientras se procesaba.");
          return;
        }
        const region = prompt("Indique la región anatómica (ej. Cabeza, Codo derecho, Uñas, Tronco):", "Lesión cutánea") || "Lesión";
        const notes = prompt("Notas clínicas de la fotografía (opcional):", "") || "";

        state.pendingPhotos.push({
          photoId: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          patientId: patient.id,
          regionName: region,
          region: "general",
          notes,
          dataBase64: processed.dataBase64,
          mimeType: processed.mimeType,
          byteSize: processed.byteSize,
          width: processed.width,
          height: processed.height,
          sanitized: true
        });

        refreshView();
      } catch (err) {
        alert("Error al procesar la fotografía: " + err.message);
      }
    });

    container.querySelectorAll(".btn-remove-photo").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        // Mientras se guarda, las fotos ya cifradas salen de las pendientes: no se
        // retira nada por un índice de la galería que podría estar desfasado.
        if (visitSaveInFlight) return;
        const idx = parseInt(e.currentTarget.dataset.idx);
        state.pendingPhotos.splice(idx, 1);
        renderView();
      });
    });

    container.querySelector("#btn-copy-report").addEventListener("click", () => {
      navigator.clipboard.writeText(getClinicalReportText()).then(() => {
        alert("Informe clínico copiado al portapapeles.");
      }).catch(() => {
        alert("Texto seleccionado listo para copiar.");
      });
    });

    container.querySelector("#btn-print-report").addEventListener("click", () => {
      window.print();
    });

    container.querySelector("#btn-save-to-history").addEventListener("click", async () => {
      // Un único guardado a la vez (aunque la ficha se repinte mientras se cifra) y
      // nunca desde la ficha de un paciente que ya no es el activo.
      if (visitSaveInFlight || !isPatientActive()) return;
      visitSaveInFlight = true;
      const saveBtn = container.querySelector("#btn-save-to-history");
      saveBtn.disabled = true;
      // Instantánea inmutable, tomada antes del primer await, de las fotos a cifrar.
      const photosToSave = Array.isArray(state.pendingPhotos) ? [...state.pendingPhotos] : [];
      let completed = false;

      try {
        const isoDate = toIsoDate(visitDate);

        if (!savedVisit) {
          const napsiMode = state.napsiMode || "target";
          const targetNail = normalizeTargetNail(state.targetNail);
          const tenNailsData = normalizeTenNailsData(state.tenNailsData);
          // El desglose por cuadrantes solo se guarda si respalda el NAPSI de la
          // modalidad activa: un NAPSI heredado (> 0 sin cuadrantes marcados) se
          // guarda sin desglose (null) para no contradecir el entero registrado.
          const quadrantsTotal =
            napsiMode === "ten"
              ? tenNailsData.reduce((sum, nail) => sum + nail.matrix + nail.bed, 0)
              : [...targetNail.matrixQ, ...targetNail.bedQ].filter(Boolean).length;
          const napsiHasBreakdown = quadrantsTotal === napsi;

          savedVisit = await saveVisitRecord({
            visitId: `visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            patientId: patient.id,
            date: visitDate,
            isoDate,
            week: `Control ${state.history.length + 1}`,
            pasi,
            bsa,
            bsaUnits: state.bsaUnits,
            napsi,
            bsaMode: state.bsaMode || "palm",
            // Mismo método BSA con el nombre que lee compareVisits (clinical-engine).
            bsaMethod: state.bsaMode || "palm",
            napsiMode,
            // Sin desglose regional introducido se guarda null (no ceros inventados
            // que contradirían el PASI global al recargar la visita).
            pasiData: state.pasiDataIsDefault ? null : normalizePasiData(state.pasiData),
            targetNail: napsiHasBreakdown ? targetNail : null,
            tenNailsData: napsiHasBreakdown ? tenNailsData : null
          });
          // Al histórico en memoria solo si este paciente sigue activo, sin duplicar.
          if (isPatientActive() && !state.history.some((v) => v === savedVisit || v?.visitId === savedVisit.visitId)) {
            state.history.push(savedVisit);
          }
        }

        for (const photo of photosToSave) {
          // Cambió el paciente activo: ni se mezclan pacientes ni se toca su estado.
          if (!isPatientActive()) return;
          await saveClinicalPhoto({
            ...photo,
            visitId: savedVisit.visitId,
            patientId: patient.id,
            date: isoDate,
            sanitized: true
          });
          // Foto ya cifrada: deja de estar pendiente, así un fallo en una posterior
          // no la vuelve a guardar al reintentar.
          if (isPatientActive()) {
            state.pendingPhotos = state.pendingPhotos.filter(
              (p) => p !== photo && (!photo.photoId || p.photoId !== photo.photoId)
            );
          }
        }

        if (isPatientActive()) {
          savedVisit = null;
          completed = true;
          alert("Visita y fotografías cifradas (AES-GCM 256) consolidadas en el registro local.");
          if (nav && nav.navigateTo) nav.navigateTo("longitudinal");
        }
      } catch (err) {
        if (isPatientActive() && !completed) {
          const reason = err?.message || err;
          alert(
            savedVisit
              ? `La visita quedó registrada, pero no se pudieron cifrar todas sus fotografías (${reason}).\nPulse de nuevo "Añadir a Histórico" para reintentar solo las fotografías pendientes, sin duplicar la visita.`
              : `No se pudo guardar la visita en el registro local cifrado (${reason}).\nPulse de nuevo "Añadir a Histórico" para reintentarlo.`
          );
        }
      } finally {
        visitSaveInFlight = false;
        // Sin completar y con la ficha aún en pantalla: se repinta desde el estado
        // vigente (botón rehabilitado; galería solo con las fotos aún pendientes,
        // sin índices desfasados tras un guardado parcial).
        if (!completed && isPatientActive() && container.querySelector("#btn-save-to-history")) refreshView();
      }
    });

    container.querySelector("#btn-goto-evolution").addEventListener("click", () => {
      if (nav && nav.navigateTo) nav.navigateTo("longitudinal");
    });

    container.querySelector("#btn-view-back").addEventListener("click", () => {
      if (nav && nav.goBack) nav.goBack();
    });

    container.querySelector("#btn-summary-back").addEventListener("click", () => {
      if (nav && nav.goBack) nav.goBack();
    });
  }

  renderView();
}

// ==== packages/web-prototype/js/prototypes/longitudinal.js ====
// Prototipo 6: Evolución Longitudinal y Respuestas PASI (50 / 75 / 90 / 100)



async function renderLongitudinal(container, state, nav) {
  const viewToolbar = `
    <div class="view-toolbar">
      <button class="btn-back-link" id="btn-view-back">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        Volver
      </button>
    </div>
  `;

  function wireBackLinks() {
    const backLink = container.querySelector("#btn-view-back");
    if (backLink) backLink.addEventListener("click", () => { if (nav && nav.goBack) nav.goBack(); });
    const homeBtn = container.querySelector("#btn-longitudinal-home");
    if (homeBtn) homeBtn.addEventListener("click", () => { if (nav && nav.navigateTo) nav.navigateTo("dashboard"); });
  }

  container.innerHTML = `
    ${viewToolbar}
    <div class="psoricalc-card">
      <p style="color:var(--text-muted); font-size:13px;">Cargando evolución desde almacenamiento cifrado local...</p>
    </div>
  `;
  wireBackLinks();

  const patientId = state.currentPatient?.id || "MED-9402";
  const visits = await getPatientVisits(patientId);
  // Respuesta tardía de un paciente anterior (se cambió de paciente durante la
  // carga): se descarta sin sobrescribir el historial ni pintar sus visitas.
  if ((state.currentPatient?.id || "MED-9402") !== patientId) return;
  state.history = visits;

  if (!visits || visits.length === 0) {
    container.innerHTML = `
      ${viewToolbar}
      <div class="psoricalc-card">
        <p style="color:var(--text-muted); font-size:13px;">Aún no hay visitas registradas en el histórico cifrado.</p>
      </div>
      <div style="margin-top:16px;">
        <button id="btn-longitudinal-home" class="btn-secondary" style="width:100%;">← Volver a Inicio</button>
      </div>
    `;
    wireBackLinks();
    return;
  }

  const basal = visits[0];
  const latest = visits[visits.length - 1];

  // Evaluación de respuesta longitudinal utilizando el algoritmo unificado del motor clínico
  // (packages/clinical-engine/src/longitudinal.js compareVisits)
  function runCompareVisits(baseline, current) {
    const baselinePASI = baseline.pasi;
    const currentPASI = current.pasi;
    const warnings = [];
    let isComparable = true;

    if (baseline.bsaMode && current.bsaMode && baseline.bsaMode !== current.bsaMode) {
      warnings.push(`Incompatibilidad de método en BSA: basal '${baseline.bsaMode}' vs actual '${current.bsaMode}'.`);
      isComparable = false;
    }
    if (baseline.napsiMode && current.napsiMode && baseline.napsiMode !== current.napsiMode) {
      warnings.push(`Incompatibilidad de escala en NAPSI: basal '${baseline.napsiMode}' vs actual '${current.napsiMode}'.`);
      isComparable = false;
    }

    let percentDelta = null;
    let isDeNovoFlare = false;
    let isSustainedRemission = false;
    let rawPct = null;

    const rawAbsDelta = baselinePASI - currentPASI;
    const absoluteDelta = Math.round(rawAbsDelta * 10) / 10;

    if (baselinePASI === 0) {
      if (currentPASI > 0) {
        isDeNovoFlare = true;
        percentDelta = null;
        warnings.push("Basal era cero absoluto: aparición de brote de novo registrado.");
      } else {
        isSustainedRemission = true;
        percentDelta = 0.0;
        rawPct = 0.0;
      }
    } else {
      const baseTenths = Math.round(baselinePASI * 10);
      const currTenths = Math.round(currentPASI * 10);
      if (baseTenths > 0) {
        rawPct = ((baseTenths - currTenths) / baseTenths) * 100;
      } else {
        rawPct = ((baselinePASI - currentPASI) / baselinePASI) * 100;
      }
      percentDelta = Math.round(rawPct * 10) / 10;
    }

    // Umbrales evaluados sobre el porcentaje clínico exacto (sin redondeo prematuro)
    const evalPct = rawPct !== null ? rawPct + 1e-9 : -Infinity;
    const pasi50 = evalPct >= 50.0;
    const pasi75 = evalPct >= 75.0;
    const pasi90 = evalPct >= 90.0;
    const pasi100 = currentPASI === 0.0 && (baselinePASI > 0 ? evalPct >= 100.0 : isSustainedRemission);

    return {
      absoluteDelta,
      percentDelta,
      isDeNovoFlare,
      isSustainedRemission,
      pasi50,
      pasi75,
      pasi90,
      pasi100,
      isComparable,
      comparabilityWarnings: warnings
    };
  }

  const comp = typeof compareVisits === "function" ? compareVisits(basal, latest) : runCompareVisits(basal, latest);

  let deltaPercentStr = "--";
  let deltaAbsStr = "--";
  let achievementBadge = "Sin evaluar";
  let achievementClass = "mild";

  if (comp.isDeNovoFlare) {
    deltaPercentStr = "Brote de novo";
    deltaAbsStr = `+${latest.pasi.toFixed(1)}`;
    achievementBadge = "Brote Clínico";
    achievementClass = "severe";
  } else if (comp.isSustainedRemission) {
    deltaPercentStr = "0.0%";
    deltaAbsStr = "0.0";
    achievementBadge = "Remisión Completa (PASI 100)";
    achievementClass = "mild";
  } else if (comp.percentDelta !== null) {
    deltaPercentStr = `${comp.percentDelta >= 0 ? "-" : "+"}${Math.abs(comp.percentDelta).toFixed(1)}%`;
    deltaAbsStr = `${comp.absoluteDelta >= 0 ? "-" : "+"}${Math.abs(comp.absoluteDelta).toFixed(1)}`;

    if (comp.pasi100) {
      achievementBadge = "PASI 100 (Aclaramiento Total)";
      achievementClass = "mild";
    } else if (comp.pasi90) {
      achievementBadge = "Respuesta PASI 90";
      achievementClass = "mild";
    } else if (comp.pasi75) {
      achievementBadge = "Respuesta PASI 75 (Gold Standard)";
      achievementClass = "mild";
    } else if (comp.pasi50) {
      achievementBadge = "Respuesta PASI 50 (Parcial)";
      achievementClass = "moderate";
    } else {
      achievementBadge = "Sin Respuesta Significativa (< PASI 50)";
      achievementClass = "severe";
    }
  }

  const responseThresholds = [
    { threshold: 50, achieved: comp.pasi50 },
    { threshold: 75, achieved: comp.pasi75 },
    { threshold: 90, achieved: comp.pasi90 },
    { threshold: 100, achieved: comp.pasi100 }
  ];

  // --- Construcción dinámica del gráfico SVG a partir de las visitas reales ---
  const chartW = 400;
  const chartH = 180;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 20;
  const padBottom = 30;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;

  const maxPasi = Math.max(10, ...visits.map((v) => v.pasi)) * 1.15;

  const xFor = (idx) =>
    visits.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (visits.length - 1)) * plotW;
  const yFor = (value) => padTop + plotH - (value / maxPasi) * plotH;

  const polylinePoints = visits.map((v, idx) => `${xFor(idx)},${yFor(v.pasi).toFixed(1)}`).join(" ");
  const areaPoints = `${polylinePoints} ${xFor(visits.length - 1)},${padTop + plotH} ${xFor(0)},${padTop + plotH}`;

  const thresholdY = yFor(10);
  const goalY = yFor(basal.pasi * 0.25);

  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    y: padTop + plotH * (1 - f),
    label: (maxPasi * f).toFixed(0)
  }));

  const dataPointsSvg = visits
    .map((v, idx) => {
      const x = xFor(idx);
      const y = yFor(v.pasi);
      const isLatest = idx === visits.length - 1;
      return `
        <circle cx="${x}" cy="${y.toFixed(1)}" r="5" fill="${isLatest ? "#059669" : "#0284c7"}" stroke="#ffffff" stroke-width="2"/>
        <text x="${x}" y="${(y - 9).toFixed(1)}" fill="#0f172a" font-size="10" font-weight="bold" font-family="monospace" text-anchor="middle">${v.pasi.toFixed(1)}</text>
        <text x="${x}" y="${padTop + plotH + 15}" fill="#475569" font-size="9" text-anchor="middle">${escapeHtml(v.week || v.label || `V${idx + 1}`)}</text>
      `;
    })
    .join("");

  container.innerHTML = `
    ${viewToolbar}
    <div class="psoricalc-card">
      <div class="card-header-flex">
        <span class="card-title">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/></svg>
          Seguimiento Temporal de Severidad
        </span>
        <span class="brand-badge">${visits.length} visitas</span>
      </div>

      <!-- Resumen de Respuesta Clínica -->
      <div class="hero-score-box">
        <div>
          <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">Reducción Relativa PASI</div>
          <div class="hero-score-val" style="color:var(--accent-emerald);">${deltaPercentStr}</div>
          <div style="font-size:11px; color:var(--text-dim); margin-top:2px;">
            Reducción Absoluta: <span style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">${deltaAbsStr} puntos</span>
          </div>
        </div>
        <div class="hero-score-meta">
          <span class="severity-pill ${achievementClass}">${achievementBadge}</span>
          <div style="font-size:11px; color:var(--text-dim); margin-top:6px;">
            Basal: <b>${basal.pasi.toFixed(1)}</b> &rarr; Actual: <b style="color:var(--accent-cyan-dark);">${latest.pasi.toFixed(1)}</b>
          </div>
        </div>
      </div>

      <!-- Badges de Respuesta PASI 50/75/90/100 -->
      <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:8px; margin-bottom:16px;">
        ${responseThresholds
          .map(
            (r) => `
          <div style="text-align:center; padding:8px 4px; border-radius:var(--radius-sm); background:var(--bg-surface-elevated); border:1px solid ${r.achieved ? "rgba(16,185,129,0.4)" : "var(--border-subtle)"};">
            <div style="font-size:11px; font-weight:800; color:${r.achieved ? "var(--accent-emerald)" : "var(--text-dim)"};">PASI ${r.threshold}</div>
            <div style="font-size:10px; color:${r.achieved ? "var(--accent-emerald)" : "var(--text-dim)"};">${r.achieved ? "Alcanzado" : "No alcanzado"}</div>
          </div>
        `
          )
          .join("")}
      </div>

      <!-- Lienzo Gráfico Interactivo (SVG), calculado dinámicamente desde las visitas reales -->
      <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:16px; margin-bottom:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <span style="font-size:12px; font-weight:700; text-transform:uppercase; color:var(--text-muted);">Curva de Evolución PASI</span>
          <div style="display:flex; gap:10px; font-size:10px;">
            <span style="color:#0284c7;">● PASI Real</span>
            <span style="color:#d97706; opacity:0.9;">-- Umbral Mod-Grave (10)</span>
            <span style="color:#059669; opacity:0.9;">-- Meta PASI 75</span>
          </div>
        </div>

        <div style="width:100%; height:200px;">
          <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" height="100%" style="overflow:visible;">
            ${gridTicks
              .map(
                (t) => `
              <line x1="${padLeft}" y1="${t.y.toFixed(1)}" x2="${chartW - padRight}" y2="${t.y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${padLeft - 10}" y="${(t.y + 4).toFixed(1)}" fill="#475569" font-size="9" text-anchor="end">${t.label}</text>
            `
              )
              .join("")}

            <line x1="${padLeft}" y1="${thresholdY.toFixed(1)}" x2="${chartW - padRight}" y2="${thresholdY.toFixed(1)}" stroke="#d97706" stroke-width="1.5" stroke-dasharray="4,4"/>
            <line x1="${padLeft}" y1="${goalY.toFixed(1)}" x2="${chartW - padRight}" y2="${goalY.toFixed(1)}" stroke="#059669" stroke-width="1.5" stroke-dasharray="3,3"/>

            <polygon fill="url(#pasiAreaGrad)" points="${areaPoints}" opacity="0.18"/>
            <defs>
              <linearGradient id="pasiAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#0284c7"/>
                <stop offset="100%" stop-color="#0284c7" stop-opacity="0"/>
              </linearGradient>
            </defs>

            <polyline fill="none" stroke="#0284c7" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}"/>

            ${dataPointsSvg}
          </svg>
        </div>
      </div>

      <!-- Tabla de Visitas Históricas Trazables -->
      <div style="background:var(--bg-surface-elevated); border:1px solid var(--border-subtle); border-radius:var(--radius-md); padding:12px; margin-bottom:16px;">
        <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:8px; text-transform:uppercase;">
          Detalle Numérico por Visita
        </div>
        <div style="display:grid; grid-template-columns: 1fr 60px 60px 60px; font-size:11px; font-weight:700; color:var(--text-dim); padding-bottom:6px; border-bottom:1px solid var(--border-subtle);">
          <span>Visita</span>
          <span style="text-align:right;">PASI</span>
          <span style="text-align:right;">BSA</span>
          <span style="text-align:right;">NAPSI</span>
        </div>
        ${visits
          .map(
            (item) => `
          <div style="display:grid; grid-template-columns: 1fr 60px 60px 60px; font-size:12px; padding:6px 0; border-bottom:1px solid rgba(15,23,42,0.06);">
            <div><b>${escapeHtml(item.week || item.label || "Visita")}</b> <span style="font-size:10px; color:var(--text-dim);">(${escapeHtml(item.date)})</span></div>
            <div style="text-align:right; font-family:var(--font-mono); font-weight:700; color:var(--accent-cyan-dark);">${item.pasi.toFixed(1)}</div>
            <div style="text-align:right; font-family:var(--font-mono);">${item.bsa.toFixed(1)}%</div>
            <div style="text-align:right; font-family:var(--font-mono); color:var(--accent-violet);">${item.napsi}</div>
          </div>
        `
          )
          .join("")}
      </div>

      <div class="completeness-banner verified">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
        <span>Histórico leído y descifrado desde IndexedDB local (AES-GCM 256). 0 telemetría externa.</span>
      </div>
    </div>

    <div style="margin-top:4px;">
      <button id="btn-longitudinal-home" class="btn-secondary" style="width:100%;">← Volver a Inicio</button>
    </div>
  `;
  wireBackLinks();
}

// ==== packages/web-prototype/js/app.js ====
// Psoricalc - Controlador Principal de la Aplicación








// Estado reactivo global de la sesión. Se rellena desde IndexedDB cifrado
// (ver storage.js) durante la inicialización; los valores por defecto aquí
// son solo un placeholder visual mientras se completa la carga asíncrona.
const appState = {
  currentPatient: {
    id: "MED-9402",
    name: "",
    age: null,
    gender: null,
    diagnosis: "",
    currentVisitDate: ""
  },
  bsa: 0,
  bsaMode: "palm",
  bsaUnits: 0,
  pasi: 0,
  pasiData: createDefaultPasiData(),
  // true mientras el detalle regional PASI no proceda de datos reales (visita
  // guardada o edición del usuario); pasa a false en cuanto se edita PASI.
  pasiDataIsDefault: true,
  napsi: 0,
  napsiMode: "target",
  targetNail: createDefaultTargetNail(),
  tenNailsData: createDefaultTenNailsData(),
  pendingPhotos: [],
  history: []
};

/**
 * Muestra el diálogo de desbloqueo de la bóveda. La promesa devuelta solo se
 * resuelve (y el overlay solo se elimina) cuando `unlock(pin)` termina sin
 * error; si falla (PIN incorrecto, bóveda bloqueada...), el overlay permanece
 * abierto con el error visible para reintentar.
 */
function showVaultUnlockDialog(unlock) {
  let overlay = document.getElementById("vault-unlock-overlay");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.id = "vault-unlock-overlay";
    overlay.className = "modal-overlay";
    overlay.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15,23,42,0.65); backdrop-filter:blur(4px); display:flex; align-items:center; justify-content:center; z-index:9999;";
    overlay.innerHTML = `
      <div class="psoricalc-card" style="max-width:420px; width:90%; box-shadow:var(--shadow-xl); padding:24px; border-radius:var(--radius-lg); background:var(--bg-surface);">
        <div style="display:flex; align-items:center; gap:12px; margin-bottom:14px;">
          <div class="brand-logo-icon" style="width:36px; height:36px; font-size:18px;">P</div>
          <div>
            <h3 style="margin:0; font-size:16px; font-weight:800; color:var(--text-main);">Psoricalc Beta v0.1</h3>
            <span style="font-size:11px; color:var(--text-muted); font-weight:600;">Bóveda Médica Cifrada (AES-GCM 256)</span>
          </div>
        </div>
        <p style="font-size:12px; color:var(--text-muted); margin-bottom:14px; line-height:1.5;">
          Por arquitectura de privacidad y RGPD, la base de datos se cifra con su credencial exclusiva. Ingrese su clave o PIN de consulta médica:
        </p>
        <div style="margin-bottom:14px;">
          <input type="password" id="input-vault-pin" class="search-input" style="width:100%; box-sizing:border-box; font-size:14px;" placeholder="Ingrese PIN o clave clínica..." autofocus />
          <div id="vault-pin-error" style="color:var(--severity-severe); font-size:11px; margin-top:4px; display:none;">Credencial requerida para abrir la bóveda.</div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px;">
          <button id="btn-submit-vault-pin" class="btn-primary" style="justify-content:center; padding:10px;">
            Desbloquear Bóveda Clínica
          </button>
          <button id="btn-use-demo-pin" class="btn-secondary" style="justify-content:center; font-size:11px; padding:8px;">
            Usar PIN de Demostración (Evaluación Beta)
          </button>
        </div>
        <div style="margin-top:14px; font-size:10px; color:var(--text-dim); text-align:center;">
          Procesamiento 100% local en memoria · Cero telemetría · Cero nube
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  const pinInput = overlay.querySelector("#input-vault-pin");
  const errorMsg = overlay.querySelector("#vault-pin-error");
  const submitBtn = overlay.querySelector("#btn-submit-vault-pin");
  const demoBtn = overlay.querySelector("#btn-use-demo-pin");
  let unlocking = false;

  const setUnlocking = (busy) => {
    unlocking = busy;
    submitBtn.disabled = busy;
    demoBtn.disabled = busy;
  };

  const showError = (message) => {
    errorMsg.textContent = message;
    errorMsg.style.display = "block";
  };

  return new Promise((resolve) => {
    // Nunca rechaza: cualquier error de unlock() se captura aquí (sin rechazos
    // no manejados en los handlers de click/Enter).
    const submitPin = async (pin) => {
      if (unlocking) return;
      if (!pin || pin.trim().length === 0) {
        showError("Credencial requerida para abrir la bóveda.");
        return;
      }
      setUnlocking(true);
      errorMsg.style.display = "none";
      try {
        await unlock(pin.trim());
      } catch {
        // PIN incorrecto o bóveda bloqueada: el overlay sigue abierto para reintentar.
        setUnlocking(false);
        showError("PIN o clave clínica incorrecta. Inténtelo de nuevo.");
        pinInput.value = "";
        pinInput.focus();
        return;
      }
      overlay.remove();
      resolve();
    };

    submitBtn.onclick = () => submitPin(pinInput.value);
    demoBtn.onclick = () => submitPin("MED-CLINIC-DEMO-2026");
    pinInput.onkeydown = (e) => {
      if (e.key === "Enter") submitPin(pinInput.value);
    };
  });
}

/**
 * Carga el paciente activo y su histórico cifrado, y deriva de la última visita
 * el estado de trabajo (ver applyPatientContext en prototypes/dashboard.js):
 * - pasiData = latest.pasiData normalizado, o createDefaultPasiData() si la
 *   visita no lo guardó (pasiDataIsDefault = !latest.pasiData). Nunca null.
 * - bsaUnits = latest.bsaUnits si es numérico; si no, se calcula desde
 *   latest.bsa y bsaMode: Math.round(bsa / (palm ? 0.5 : 1.0)).
 */
async function populateState() {
  const patient = (await getCurrentPatient()) || appState.currentPatient;
  const visits = await getPatientVisits(patient.id);
  applyPatientContext(appState, patient, visits);
}

async function loadStateFromStorage() {
  const existing = getSessionPassphrase();
  if (existing) {
    try {
      await initStorage(existing);
      await populateState();
      return;
    } catch {
      // Si la clave guardada falló, solicitamos PIN
    }
  }

  // El overlay solo se cierra cuando initStorage y populateState han tenido
  // éxito; ante un PIN incorrecto permanece abierto hasta un desbloqueo válido.
  await showVaultUnlockDialog(async (pin) => {
    await initStorage(pin);
    await populateState();
  });
}

const viewContainers = {
  dashboard: document.getElementById("view-dashboard"),
  bsa: document.getElementById("view-bsa"),
  pasi: document.getElementById("view-pasi"),
  napsi: document.getElementById("view-napsi"),
  summary: document.getElementById("view-summary"),
  longitudinal: document.getElementById("view-longitudinal")
};

let currentView = "dashboard";

// Pila interna de navegación: fuente de verdad determinista de goBack(). Se
// sincroniza con history.pushState/replaceState (siempre en try/catch) para
// que el botón físico "Atrás" del navegador o del móvil también funcione,
// pero la UI nunca depende de que llegue un 'popstate' (file://, iframes
// sandboxed, WebViews...): '← Volver' regresa siempre a la vista anterior.
const navStack = ["dashboard"];
// Identifica las entradas del historial creadas en ESTA carga de la página;
// las anteriores a una recarga no se confunden con la pila actual.
const NAV_SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
let browserHistoryEnabled = true;
const headerBackBtn = document.getElementById("btn-header-back");

/** Refleja la cima de navStack en el historial del navegador (best-effort). */
function syncBrowserHistory(method) {
  if (!browserHistoryEnabled) return;
  const viewId = navStack[navStack.length - 1];
  try {
    window.history[method](
      { app: "psoricalc", session: NAV_SESSION_ID, view: viewId, depth: navStack.length - 1 },
      "",
      "#" + viewId
    );
  } catch {
    // History API bloqueada o no disponible: navStack sigue siendo la fuente de verdad.
    browserHistoryEnabled = false;
  }
}

function navigateTo(viewId, opts = {}) {
  if (!viewContainers[viewId]) return;

  if (opts.replace) {
    navStack[navStack.length - 1] = viewId;
    syncBrowserHistory("replaceState");
  } else if (viewId !== currentView) {
    navStack.push(viewId);
    syncBrowserHistory("pushState");
  }

  showView(viewId);
}

/** Muestra `viewId` (clases, barra táctil, botón '← Volver' del header) y la renderiza. */
function showView(viewId) {
  currentView = viewId;

  // Actualizar clases de vista
  Object.keys(viewContainers).forEach(key => {
    if (key === viewId) {
      viewContainers[key].classList.add("active");
    } else {
      viewContainers[key].classList.remove("active");
    }
  });

  // Actualizar estado activo en la barra táctil
  document.querySelectorAll(".nav-item-btn").forEach(btn => {
    if (btn.dataset.view === viewId) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });

  // El botón '← Volver' del header solo es visible fuera del Dashboard, para
  // que ningún usuario quede atrapado en una pantalla sin salida visible.
  if (headerBackBtn) {
    headerBackBtn.style.display = viewId === "dashboard" ? "none" : "flex";
  }

  // Renderizar la vista activa
  renderActiveView();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/**
 * Regresa de forma determinista a la vista anterior de navStack (o a
 * 'dashboard' si no hay ninguna). La vista se pinta de inmediato desde la pila
 * interna y la entrada actual del navegador se reescribe de forma síncrona
 * (replaceState). No se usa history.back(): su 'popstate' asíncrono podía
 * llegar después de un navigateTo() posterior y devolver al usuario a una
 * vista equivocada.
 */
function goBack() {
  if (navStack.length <= 1) {
    navigateTo("dashboard", { replace: true });
    return;
  }
  navStack.pop();
  showView(navStack[navStack.length - 1]);
  syncBrowserHistory("replaceState");
}

// Botón físico Atrás/Adelante (navegador o móvil): reconcilia navStack con la
// posición real del historial.
window.addEventListener("popstate", (event) => {
  const entry = event.state;
  const isOwnEntry =
    Boolean(entry) &&
    entry.app === "psoricalc" &&
    entry.session === NAV_SESSION_ID &&
    Number.isInteger(entry.depth) &&
    entry.depth >= 0 &&
    Boolean(viewContainers[entry.view]);

  if (!isOwnEntry) {
    // Entrada ajena a esta carga (previa a una recarga o editada a mano): se
    // mantiene la vista actual y se vuelve a sellar la entrada del navegador.
    syncBrowserHistory("replaceState");
    return;
  }

  navStack.length = Math.min(navStack.length, entry.depth + 1);
  while (navStack.length <= entry.depth) navStack.push(entry.view);
  navStack[entry.depth] = entry.view;
  if (entry.view !== currentView) showView(entry.view);
});

function renderActiveView() {
  const container = viewContainers[currentView];
  if (!container) return;

  const nav = { navigateTo, goBack };

  switch (currentView) {
    case "dashboard":
      renderDashboard(container, appState, navigateTo, () => updateGlobalMetrics());
      break;
    case "bsa":
      renderBSA(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "pasi":
      renderPASI(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "napsi":
      renderNAPSI(container, appState, () => updateGlobalMetrics(), nav);
      break;
    case "summary":
      renderSummary(container, appState, nav);
      break;
    case "longitudinal":
      renderLongitudinal(container, appState, nav);
      break;
  }
}

/** Actualización global del header: ID del paciente activo y PASI vigente. */
function updateGlobalMetrics() {
  const headerPatientId = document.getElementById("header-patient-id");
  if (headerPatientId) {
    headerPatientId.textContent = (appState.currentPatient && appState.currentPatient.id) || "—";
  }
  const headerPasi = document.getElementById("header-pasi-val");
  if (headerPasi) {
    const pasi = typeof appState.pasi === "number" && Number.isFinite(appState.pasi) ? appState.pasi : 0;
    headerPasi.textContent = `PASI ${pasi.toFixed(1)}`;
  }
}

// Inicialización de navegación
document.addEventListener("DOMContentLoaded", async () => {
  document.querySelectorAll(".nav-item-btn").forEach(btn => {
    btn.addEventListener("click", (e) => {
      const targetView = e.currentTarget.dataset.view;
      navigateTo(targetView);
    });
  });

  if (headerBackBtn) {
    headerBackBtn.addEventListener("click", () => goBack());
  }

  await loadStateFromStorage();
  updateGlobalMetrics();

  // Iniciar en dashboard, ya con los datos reales cargados desde el almacenamiento
  // cifrado. Se usa 'replace' para fijar la primera entrada del historial sin dejar
  // una entrada previa colgante a la que no se pueda volver.
  navigateTo("dashboard", { replace: true });
});

})();
