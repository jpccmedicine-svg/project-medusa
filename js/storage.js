import { hasExifMarkers } from "./imaging.js";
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
export function setSessionPassphrase(passphrase) {
  inMemorySessionPassphrase = passphrase;
  try {
    sessionStorage.setItem(SESSION_PASSPHRASE_STORAGE_KEY, passphrase);
  } catch {
    // sessionStorage no disponible (contexto restringido): queda en memoria.
  }
}

/** Lee la clave o PIN de consulta de la sesión clínica actual, si existe. */
export function getSessionPassphrase() {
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
export async function initStorage(optionalPassphrase) {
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
export async function saveVisitRecord(visit) {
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
export async function getPatientVisits(patientId) {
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
export async function getCurrentPatient() {
  const { dek } = await loadOrCreateVaultKey();
  const store = await getStoreSingle(STORE_PATIENTS, "readonly");
  const rows = await promisifyRequest(store.getAll());
  if (rows.length === 0) return null;
  const row = rows[0];
  return decryptData(dek, row.encrypted, `patient:${row.blindIndex}`);
}

/** Cifra y persiste una fotografía clínica sanitizada en IndexedDB. */
export async function saveClinicalPhoto(photo) {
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
export async function getPatientPhotos(patientId) {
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
export async function getVisitPhotos(patientId, visitId) {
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
export async function deleteClinicalPhoto(photoId) {
  await runTransaction([STORE_PHOTOS], "readwrite", (tx) => {
    tx.objectStore(STORE_PHOTOS).delete(photoId);
  });
  return true;
}

/** Guarda o actualiza un paciente en el registro cifrado. */
export async function savePatient(patient) {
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
export async function getAllPatients() {
  const { dek } = await loadOrCreateVaultKey();
  const store = await getStoreSingle(STORE_PATIENTS, "readonly");
  const rows = await promisifyRequest(store.getAll());

  return Promise.all(
    rows.map((row) => decryptData(dek, row.encrypted, `patient:${row.blindIndex}`))
  );
}

/** Elimina por completo la base de datos local cifrada (reinicio de fábrica). */
export async function clearAllData() {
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
