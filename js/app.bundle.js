// Project Medusa - Web Prototype High-Fidelity Bundle (Standalone Zero-CORS)
// Autocontenido: sin imports ES Module, apto para abrir directamente con
// file:// (Chrome bloquea `import` entre archivos locales por CORS). Toda la
// lógica de js/storage.js y js/prototypes/*.js vive duplicada aquí mismo.
(function() {
  // ===========================================================================
  // CAPA DE PERSISTENCIA LOCAL CIFRADA (IndexedDB + WebCrypto AES-GCM 256)
  // Local-First estricto: 0 peticiones de red, 0 telemetría. Réplica exacta
  // de la lógica de js/storage.js (ver ese archivo para comentarios
  // detallados): bóveda sin passphrase en claro (clave de sesión clínica
  // gestionada vía setSessionPassphrase/getSessionPassphrase, nunca un
  // secreto universal fijo en el código), blindIndex HMAC-SHA256 con clave
  // secreta derivada de la KEK (nunca del salt público) para 'patients' y
  // 'visits' (sin patientId/isoDate en claro), AAD ligado a cada registro y
  // escritura atómica (transaction.oncomplete) tras cifrar en memoria.
  // ===========================================================================
  const DB_NAME = "ProjectMedusaDB_v2";
  const DB_VERSION = 3;
  const LEGACY_DB_NAME = "ProjectMedusaDB_v1";
  const STORE_PATIENTS = "patients";
  const STORE_VISITS = "visits";
  const STORE_PHOTOS = "photos";
  const STORE_VAULT_KEYS = "vault_keys";
  const VAULT_KEY_ID = "default";
  const PBKDF2_ITERATIONS = 100000;
  const VAULT_SALT_BYTE_LENGTH = 16;
  const SESSION_PASSPHRASE_STORAGE_KEY = "medusa_clinical_passphrase_v2";
  const BLIND_INDEX_HKDF_INFO = "medusa-blind-index-key-v2";
  const VAULT_CANARY_PLAINTEXT = "project-medusa-vault-canary-v1";
  const DECRYPT_ERROR_MESSAGE =
    "StorageError: descifrado fallido. Datos manipulados o parámetros criptográficos inválidos.";
  const VAULT_LOCKED_ERROR_MESSAGE =
    "StorageError: Bóveda clínica bloqueada o credenciales inválidas.";

  let dbInstance = null;
  let dbPromise = null;
  let vaultPromise = null;
  let inMemorySessionPassphrase = null;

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

  function toBytesLocal(value) {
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
    return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  }

  function buildAesGcmParams(iv, additionalData) {
    const algorithm = { name: "AES-GCM", iv };
    if (additionalData !== null && additionalData !== undefined) {
      algorithm.additionalData = toBytesLocal(additionalData);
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

  async function computeBlindIndex(patientId, blindIndexKey) {
    const signature = await crypto.subtle.sign(
      "HMAC",
      blindIndexKey,
      new TextEncoder().encode(String(patientId))
    );
    return bytesToBase64(new Uint8Array(signature));
  }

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

  async function loadOrCreateVaultKey(options = {}) {
    if (vaultPromise) return vaultPromise;

    const passphrase = options.passphrase || getSessionPassphrase();
    if (!passphrase) {
      throw new Error(
        "StorageError: Se requiere una clave o PIN de consulta para desbloquear la bóveda clínica."
      );
    }

    const attempt = (async () => {
      const passphraseBytes = toBytesLocal(passphrase);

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

    vaultPromise = attempt.catch((err) => {
      vaultPromise = null;
      throw new Error(VAULT_LOCKED_ERROR_MESSAGE);
    });

    return vaultPromise;
  }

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

  async function saveVisitRecord(visit) {
    if (!visit || !visit.patientId) {
      throw new Error("StorageError: la visita debe incluir 'patientId'.");
    }
    const { dek, blindIndexKey } = await loadOrCreateVaultKey();
    const visitId = visit.visitId || `visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const isoDate = visit.isoDate || new Date().toISOString().slice(0, 10);
    const record = { ...visit, visitId, isoDate };

    const blindIndex = await computeBlindIndex(visit.patientId, blindIndexKey);
    const encrypted = await encryptData(dek, record, `${visitId}:${blindIndex}`);

    await runTransaction([STORE_VISITS], "readwrite", (tx) => {
      tx.objectStore(STORE_VISITS).put({ visitId, blindIndex, encrypted });
    });

    return record;
  }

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

  async function getCurrentPatient() {
    const { dek } = await loadOrCreateVaultKey();
    const store = await getStoreSingle(STORE_PATIENTS, "readonly");
    const rows = await promisifyRequest(store.getAll());
    if (rows.length === 0) return null;
    const row = rows[0];
    return decryptData(dek, row.encrypted, `patient:${row.blindIndex}`);
  }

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
    if (hasExifMarkersLocal(bytes)) {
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
    const verified = decrypted.filter((p) => p && p.patientId === patientId);
    verified.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    return verified;
  }

  async function getVisitPhotos(patientId, visitId) {
    if (!patientId || !visitId) return [];
    const { dek, blindIndexKey } = await loadOrCreateVaultKey();
    const blindIndex = await computeBlindIndex(patientId, blindIndexKey);

    const store = await getStoreSingle(STORE_PHOTOS, "readonly");
    const index = store.index("by_blindIndex");
    const rows = await promisifyRequest(index.getAll(blindIndex));
    const visitRows = rows.filter((row) => row.visitId === visitId);

    const decrypted = await Promise.all(
      visitRows.map((row) =>
        decryptData(dek, row.encrypted, `photo:${row.photoId}:${blindIndex}:${visitId}`)
      )
    );
    return decrypted.filter((p) => p && p.patientId === patientId && p.visitId === visitId);
  }

  async function deleteClinicalPhoto(photoId) {
    await runTransaction([STORE_PHOTOS], "readwrite", (tx) => {
      tx.objectStore(STORE_PHOTOS).delete(photoId);
    });
    return true;
  }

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

  async function getAllPatients() {
    const { dek } = await loadOrCreateVaultKey();
    const store = await getStoreSingle(STORE_PATIENTS, "readonly");
    const rows = await promisifyRequest(store.getAll());

    return Promise.all(
      rows.map((row) => decryptData(dek, row.encrypted, `patient:${row.blindIndex}`))
    );
  }

  // --- PRIMITIVAS DE TRATAMIENTO DE IMAGEN Y SANITIZACIÓN EXIF ---
  const BUNDLE_METADATA_MARKERS = new Set([
    0xffe1, 0xffe2, 0xffe3, 0xffe4, 0xffe5, 0xffe6, 0xffe7,
    0xffe8, 0xffe9, 0xffea, 0xffeb, 0xffec, 0xffed, 0xffee,
    0xffef, 0xfffe
  ]);

  function hasExifMarkersLocal(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
    let offset = 2;
    while (offset < bytes.length - 1) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = (bytes[offset] << 8) | bytes[offset + 1];
      if (BUNDLE_METADATA_MARKERS.has(marker)) return true;
      if (marker === 0xffd9) break;
      if (marker === 0xffda) {
        if (offset + 4 > bytes.length) break;
        const sosLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
        offset += 2 + sosLen;
        while (offset < bytes.length - 1) {
          if (bytes[offset] === 0xff) {
            const nb = bytes[offset + 1];
            if (nb === 0x00 || (nb >= 0xd0 && nb <= 0xd7)) { offset += 2; continue; }
            const m = (0xff << 8) | nb;
            if (BUNDLE_METADATA_MARKERS.has(m)) return true;
            if (m === 0xffd9) break;
          }
          offset++;
        }
        break;
      }
      if (offset + 4 > bytes.length) break;
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      offset += 2 + segLen;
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

  function stripExifFromJpegLocal(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw new Error("ImagingError: imagen inválida.");
    }
    const chunks = [new Uint8Array([0xff, 0xd8])];
    let offset = 2;
    let totalLen = 2;
    let foundEoi = false;

    while (offset < bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = (bytes[offset] << 8) | bytes[offset + 1];
      if (marker === 0xffd9) { chunks.push(new Uint8Array([0xff, 0xd9])); totalLen += 2; foundEoi = true; break; }
      if (marker === 0xffda) {
        if (offset + 4 > bytes.length) throw new Error("ImagingError: marcador SOS corrupto.");
        const sosLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
        const sosHeaderEnd = offset + 2 + sosLen;
        chunks.push(bytes.slice(offset, sosHeaderEnd));
        totalLen += (sosHeaderEnd - offset);
        offset = sosHeaderEnd;

        let scanStart = offset;
        foundEoi = false;
        while (offset < bytes.length - 1) {
          if (bytes[offset] === 0xff) {
            const nextByte = bytes[offset + 1];
            if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) { offset += 2; continue; }
            const m = (0xff << 8) | nextByte;
            if (m === 0xffd9) {
              chunks.push(bytes.slice(scanStart, offset));
              totalLen += (offset - scanStart);
              chunks.push(new Uint8Array([0xff, 0xd9]));
              totalLen += 2;
              offset += 2;
              foundEoi = true;
              break;
            } else if (BUNDLE_METADATA_MARKERS.has(m)) {
              chunks.push(bytes.slice(scanStart, offset));
              totalLen += (offset - scanStart);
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
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      const next = offset + 2 + segLen;
      if (BUNDLE_METADATA_MARKERS.has(marker)) {
        offset = next;
      } else {
        const seg = bytes.slice(offset, next);
        chunks.push(seg);
        totalLen += seg.length;
        offset = next;
      }
    }
    const res = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) { res.set(c, pos); pos += c.length; }
    if (!foundEoi || res.length < 4 || res[res.length - 2] !== 0xff || res[res.length - 1] !== 0xd9) {
      throw new Error("ImagingError: JPEG truncado o incompleto (falta marcador EOI 0xFFD9).");
    }
    if (hasExifMarkersLocal(res)) {
      throw new Error("ImagingError: La sanitización binaria no logró eliminar todos los marcadores EXIF.");
    }
    return res;
  }

  async function sanitizeAndProcessImageLocal(file) {
    if (!file) throw new Error("ImagingError: archivo no proporcionado.");
    const rawDataUrl = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(new Error("ImagingError: no se pudo leer archivo."));
      r.readAsDataURL(file);
    });
    const img = await new Promise((res, rej) => {
      const el = new Image();
      el.onload = () => res(el);
      el.onerror = () => rej(new Error("ImagingError: formato inválido."));
      el.src = rawDataUrl;
    });

    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const maxDim = 1600;
    if (w > maxDim || h > maxDim) {
      if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
      else { w = Math.round((w * maxDim) / h); h = maxDim; }
    }

    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const cleanBlob = await new Promise((res, rej) => {
      canvas.toBlob((b) => b ? res(b) : rej(new Error("ImagingError: fallo de codificación.")), "image/jpeg", 0.85);
    });

    const buf = await cleanBlob.arrayBuffer();
    let cleanBytes = new Uint8Array(buf);
    cleanBytes = stripExifFromJpegLocal(cleanBytes);
    if (hasExifMarkersLocal(cleanBytes)) {
      throw new Error("ImagingError: Fallo crítico al verificar ausencia de metadatos EXIF.");
    }

    let bin = "";
    for (let i = 0; i < cleanBytes.length; i++) bin += String.fromCharCode(cleanBytes[i]);
    return {
      dataBase64: "data:image/jpeg;base64," + btoa(bin),
      byteSize: cleanBytes.length,
      width: w,
      height: h,
      mimeType: "image/jpeg",
      sanitized: true
    };
  }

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

  // ===========================================================================
  // CLASIFICACIÓN CLÍNICA AEDV (Carrascosa / Puig) — única fuente de verdad
  // para la frontera Leve / Moderada-Grave, idéntica a
  // packages/clinical-engine/src/pasi.js. Leve si PASI <= 10.0 Y BSA <= 10.0.
  // ===========================================================================
  function classifyAEDV(pasi, bsa) {
    if (pasi > 10.0 || (typeof bsa === 'number' && bsa > 10.0)) {
      return 'moderate_to_severe';
    }
    return 'mild';
  }

  // ===========================================================================
  // ESTADO REACTIVO GLOBAL (se rellena desde IndexedDB cifrado al iniciar)
  // ===========================================================================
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
    pasiData: {
      head: { e: 0, i: 0, d: 0, a: 0 },
      upper: { e: 0, i: 0, d: 0, a: 0 },
      trunk: { e: 0, i: 0, d: 0, a: 0 },
      lower: { e: 0, i: 0, d: 0, a: 0 }
    },
    napsi: 0,
    napsiMode: "target",
    targetNail: {
      matrixQ: [false, false, false, false],
      bedQ: [false, false, false, false]
    },
    tenNailsData: Array(10)
      .fill(null)
      .map(() => ({ evaluated: true, matrix: 0, bed: 0 })),
    history: []
  };

  function showVaultUnlockDialog(onUnlock) {
    let overlay = document.getElementById("vault-unlock-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "vault-unlock-overlay";
      overlay.className = "modal-overlay";
      overlay.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15,23,42,0.65); backdrop-filter:blur(4px); display:flex; align-items:center; justify-content:center; z-index:9999;";
      overlay.innerHTML = `
        <div class="medusa-card" style="max-width:420px; width:90%; box-shadow:var(--shadow-xl); padding:24px; border-radius:var(--radius-lg); background:var(--bg-surface);">
          <div style="display:flex; align-items:center; gap:12px; margin-bottom:14px;">
            <div class="brand-logo-icon" style="width:36px; height:36px; font-size:18px;">M</div>
            <div>
              <h3 style="margin:0; font-size:16px; font-weight:800; color:var(--text-main);">Project Medusa Beta v0.1</h3>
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

    const submitPin = (pin) => {
      if (!pin || pin.trim().length === 0) {
        errorMsg.style.display = "block";
        return;
      }
      overlay.remove();
      onUnlock(pin.trim());
    };

    overlay.querySelector("#btn-submit-vault-pin").onclick = () => submitPin(pinInput.value);
    overlay.querySelector("#btn-use-demo-pin").onclick = () => submitPin("MED-CLINIC-DEMO-2026");
    pinInput.onkeydown = (e) => {
      if (e.key === "Enter") submitPin(pinInput.value);
    };
  }

  async function populateState() {
    const patient = await getCurrentPatient();
    if (patient) {
      appState.currentPatient = patient;
    }
    const visits = await getPatientVisits(appState.currentPatient.id);
    appState.history = visits;
    if (visits.length > 0) {
      const latest = visits[visits.length - 1];
      appState.pasi = latest.pasi;
      appState.bsa = latest.bsa;
      appState.napsi = latest.napsi;
      appState.pasiData = latest.pasiData || null;
      appState.bsaMode = latest.bsaMode || "palm";
      appState.napsiMode = latest.napsiMode || "target";
    }
  }

  async function loadStateFromStorage() {
    const existing = getSessionPassphrase();
    if (existing) {
      try {
        await initStorage(existing);
        await populateState();
        return;
      } catch {
        // Reintentar con PIN
      }
    }

    await new Promise((resolve) => {
      showVaultUnlockDialog(async (pin) => {
        await initStorage(pin);
        await populateState();
        resolve();
      });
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

  let internalNavDepth = 0;
  const headerBackBtn = document.getElementById("btn-header-back");

  function navigateTo(viewId, opts = {}) {
    const { isPopState = false, replace = false } = opts;
    if (!viewContainers[viewId]) return;

    if (!isPopState) {
      if (replace) {
        window.history.replaceState({ view: viewId, depth: internalNavDepth }, "", "#" + viewId);
      } else if (viewId !== currentView) {
        internalNavDepth++;
        window.history.pushState({ view: viewId, depth: internalNavDepth }, "", "#" + viewId);
      }
    }

    currentView = viewId;

    Object.keys(viewContainers).forEach(key => {
      if (key === viewId) {
        viewContainers[key].classList.add("active");
      } else {
        viewContainers[key].classList.remove("active");
      }
    });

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

    renderActiveView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Regresa a la vista previa real del historial, o a 'dashboard' si no hay ninguna. */
  function goBack() {
    if (internalNavDepth > 0) {
      window.history.back();
    } else {
      navigateTo("dashboard");
    }
  }

  window.addEventListener("popstate", (event) => {
    const viewId = (event.state && event.state.view) || "dashboard";
    if (event.state && typeof event.state.depth === "number") {
      internalNavDepth = event.state.depth;
    } else {
      internalNavDepth = Math.max(0, internalNavDepth - 1);
    }
    navigateTo(viewId, { isPopState: true });
  });

  function updateGlobalMetrics() {
    const headerPasi = document.getElementById("header-pasi-val");
    if (headerPasi) {
      headerPasi.textContent = `PASI ${appState.pasi.toFixed(1)}`;
    }
  }

  // --- PROTOTIPO 1: DASHBOARD ---
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Prototipo 1: Dashboard / Inicio Clínico y Gestión de Pacientes



async function renderDashboard(container, state = appState) {
  const hasHistory = state.history && state.history.length > 0;
  const lastVisit = hasHistory ? state.history[state.history.length - 1] : null;
  const lastPasi = lastVisit ? lastVisit.pasi : state.pasi || 0;
  const lastBsa = lastVisit ? lastVisit.bsa : state.bsa || 0;
  const lastNapsi = lastVisit ? lastVisit.napsi : state.napsi || 0;
  const patient = state.currentPatient || { id: "MED-9402", age: 44, gender: "M" };
  const recentVisits = state.history ? [...state.history].slice(-2).reverse() : [];
  const isAedvSevere = classifyAEDV(lastPasi, lastBsa) === "moderate_to_severe";
  const isBsaSevere = lastBsa > 10.0;

  // Cargar fotos clínicas del paciente si existen
  let patientPhotos = [];
  try {
    patientPhotos = await getPatientPhotos(patient.id);
  } catch {
    patientPhotos = [];
  }

  container.innerHTML = `
    <!-- Tarjeta del Paciente Activo -->
    <div class="medusa-card">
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
          <div style="font-family:var(--font-mono); font-weight:700; color:var(--text-main);">${lastVisit ? lastVisit.date : (patient.currentVisitDate || "--")}</div>
        </div>
      </div>

      <div class="completeness-banner verified">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6L9 17l-5-5"/></svg>
        <span>Modo Local Cifrado Activo: 0 telemetría, datos aislados en sandbox de consulta.</span>
      </div>
    </div>

    <!-- Quick Status Cards -->
    <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom:16px;">
      <div class="medusa-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">PASI Actual</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-cyan); margin:4px 0;">${lastPasi.toFixed(1)}</div>
        <span class="severity-pill ${isAedvSevere ? "severe" : "mild"}">${isAedvSevere ? "Mod-Grave" : "Leve"}</span>
      </div>

      <div class="medusa-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">BSA Afectada</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-teal); margin:4px 0;">${lastBsa.toFixed(1)}%</div>
        <span class="severity-pill ${isBsaSevere ? "severe" : "mild"}">${isBsaSevere ? "> 10% BSA" : "<= 10% BSA"}</span>
      </div>

      <div class="medusa-card" style="margin-bottom:0; padding:14px; text-align:center;">
        <div style="font-size:11px; color:var(--text-dim); text-transform:uppercase; font-weight:700;">NAPSI-10</div>
        <div style="font-family:var(--font-mono); font-size:26px; font-weight:800; color:var(--accent-violet); margin:4px 0;">${lastNapsi}</div>
        <span class="severity-pill moderate">Ungueal</span>
      </div>
    </div>

    <!-- Galería Fotográfica de la Historia si existen fotos -->
    ${patientPhotos.length > 0 ? `
      <div class="medusa-card">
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
    <div class="medusa-card">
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
    <div class="medusa-card">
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
            <span>${v.week || v.label || "Visita"} (${v.date})</span>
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
      <div style="font-weight:700; color:var(--text-muted);">Project Medusa Beta v0.1 — Software Clínico Dermatológico</div>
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
        if (target) {
          state.currentPatient = target;
          modalSlot.innerHTML = "";
          renderDashboard(container, state, navigateTo);
        }
      });
    }

    modalSlot.querySelector("#btn-submit-new-patient").addEventListener("click", async () => {
      const id = modalSlot.querySelector("#input-new-id").value.trim();
      const age = parseInt(modalSlot.querySelector("#input-new-age").value) || 45;
      const gender = modalSlot.querySelector("#input-new-gender").value;
      const diagnosis = modalSlot.querySelector("#input-new-diag").value.trim();

      if (!id) {
        alert("El identificador del paciente no puede estar vacío.");
        return;
      }

      const newPatient = { id, age, gender, diagnosis, createdAt: new Date().toISOString() };
      await savePatient(newPatient);
      state.currentPatient = newPatient;
      state.history = []; // Historial limpio para nuevo paciente
      modalSlot.innerHTML = "";
      alert(`Paciente ${id} registrado con éxito en la bóveda cifrada.`);
      renderDashboard(container, state, navigateTo);
    });
  });
}

  // --- PROTOTIPO 2: BSA TÁCTIL ---
// Prototipo 2: Calculador BSA Táctil (Body Surface Area)
function renderBSA(container, state = appState) {
  let mode = state.bsaMode || "palm"; // "palm" (0.5%) o "hand" (1.0%)
  let count = typeof state.bsaUnits === "number" ? state.bsaUnits : 0;

  function calculateBSA() {
    const factor = mode === "palm" ? 0.5 : 1.0;
    const bsa = Math.min(100.0, +(count * factor).toFixed(1));
    return bsa;
  }

  /** Vuelca el cálculo actual al estado global antes de salir de la pantalla, para
   * que el BSA nunca quede desincronizado si el usuario navega sin pulsar "Confirmar". */
  function syncStateAndNotify() {
    state.bsa = calculateBSA();
    state.bsaMode = mode;
    state.bsaUnits = count;
    if (onUpdate) onUpdate(state);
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
      <div class="medusa-card">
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

    // Event Listeners
    container.querySelector("#btn-mode-palm").addEventListener("click", () => {
      mode = "palm";
      render();
    });

    container.querySelector("#btn-mode-hand").addEventListener("click", () => {
      mode = "hand";
      render();
    });

    container.querySelector("#btn-bsa-minus").addEventListener("click", () => {
      if (count > 0) count--;
      render();
    });

    container.querySelector("#btn-bsa-plus").addEventListener("click", () => {
      const maxUnits = mode === "palm" ? 200 : 100;
      if (count < maxUnits) count++;
      render();
    });

    container.querySelector("#btn-reset-bsa").addEventListener("click", () => {
      count = 0;
      render();
    });

    container.querySelectorAll(".bsa-quick-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        const val = parseInt(e.currentTarget.dataset.val);
        const maxUnits = mode === "palm" ? 200 : 100;
        count = Math.min(maxUnits, count + val);
        render();
      });
    });

    container.querySelector("#btn-save-bsa").addEventListener("click", () => {
      syncStateAndNotify();
      alert(`BSA registrado con éxito: ${state.bsa}% (${mode === "palm" ? "Palma 0.5%" : "Mano 1.0%"})`);
    });

    container.querySelector("#btn-view-back").addEventListener("click", () => {
      syncStateAndNotify();
      if (nav && nav.goBack) nav.goBack();
    });

    container.querySelector("#btn-bsa-back").addEventListener("click", () => {
      syncStateAndNotify();
      if (nav && nav.goBack) nav.goBack();
    });

    container.querySelector("#btn-bsa-continue").addEventListener("click", () => {
      syncStateAndNotify();
      if (nav && nav.navigateTo) nav.navigateTo("pasi");
    });
  }

  render();
}

  // --- PROTOTIPO 3: PASI VISUAL ---
  function renderPASI(container) {
    const regions = [
      { id: "head", name: "Cabeza y Cuello", weight: 0.1, short: "Cab" },
      { id: "upper", name: "Extremidades Superiores", weight: 0.2, short: "Braz" },
      { id: "trunk", name: "Tronco", weight: 0.3, short: "Tron" },
      { id: "lower", name: "Extremidades Inferiores", weight: 0.4, short: "Pier" }
    ];

    let currentRegionIndex = 0;

    function calculatePASI() {
      let total = 0;
      const details = {};
      for (const r of regions) {
        const d = appState.pasiData[r.id];
        const intensity = (d.e || 0) + (d.i || 0) + (d.d || 0);
        const area = d.a !== undefined ? d.a : 0;
        const sub = Math.round(r.weight * intensity * area * 10) / 10;
        details[r.id] = { intensity, area, subscore: sub };
        total += r.weight * intensity * area;
      }
      return { total: Math.round(total * 10) / 10, details };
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

    function renderView() {
      const activeReg = regions[currentRegionIndex];
      const regState = appState.pasiData[activeReg.id];
      const calc = calculatePASI();
      const isSevere = classifyAEDV(calc.total) === "moderate_to_severe";

      container.innerHTML = `
        <div class="view-toolbar">
          <button class="btn-back-link" id="btn-view-back">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            Volver
          </button>
        </div>
        <div class="medusa-card">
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
              <div class="hero-score-val">${calc.total.toFixed(1)}</div>
            </div>
            <div class="hero-score-meta">
              <span class="severity-pill ${isSevere ? 'severe' : 'mild'}">
                ${calc.total === 0 ? 'Aclaramiento (0)' : (isSevere ? 'Moderada a Grave (>10)' : 'Leve (≤10)')}
              </span>
              <div style="font-size:11px; color:var(--text-dim); margin-top:4px;">
                Subscore ${activeReg.short}: <b style="color:var(--accent-cyan); font-family:var(--font-mono);">${calc.details[activeReg.id].subscore.toFixed(1)}</b>
              </div>
            </div>
          </div>

          <div style="display:flex; gap:6px; margin-bottom:14px;">
            ${regions.map((r, idx) => `
              <button class="tactile-btn ${idx === currentRegionIndex ? "selected" : ""}" data-reg-idx="${idx}" style="height:44px; font-size:12px; padding:0 4px;">
                <div>${r.short}</div>
                <div style="font-size:9px; opacity:0.8;">(${calc.details[r.id].subscore.toFixed(1)})</div>
              </button>
            `).join("")}
          </div>

          <div style="background:var(--bg-surface-elevated); padding:10px 14px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); margin-bottom:14px; display:flex; justify-content:space-between; align-items:center;">
            <span style="font-weight:700; color:var(--text-main); font-size:14px;">${activeReg.name}</span>
            <span style="font-size:12px; font-family:var(--font-mono); color:var(--accent-cyan); background:rgba(2,132,199,0.1); padding:2px 8px; border-radius:var(--radius-full);">
              Factor: ${(activeReg.weight * 100)}% (×${activeReg.weight})
            </span>
          </div>

          <!-- Eritema -->
          <div class="control-group">
            <div class="control-label">
              <span>Eritema (E)</span>
              <span style="color:var(--accent-cyan); font-family:var(--font-mono); font-weight:700;">${regState.e}</span>
            </div>
            <div class="button-radio-row">
              ${[0, 1, 2, 3, 4].map(v => `
                <button class="tactile-btn btn-e ${regState.e === v ? "selected" : ""}" data-val="${v}">${v}</button>
              `).join("")}
            </div>
          </div>

          <!-- Induración -->
          <div class="control-group">
            <div class="control-label">
              <span>Induración (I)</span>
              <span style="color:var(--accent-cyan); font-family:var(--font-mono); font-weight:700;">${regState.i}</span>
            </div>
            <div class="button-radio-row">
              ${[0, 1, 2, 3, 4].map(v => `
                <button class="tactile-btn btn-i ${regState.i === v ? "selected" : ""}" data-val="${v}">${v}</button>
              `).join("")}
            </div>
          </div>

          <!-- Descamación -->
          <div class="control-group">
            <div class="control-label">
              <span>Descamación (D)</span>
              <span style="color:var(--accent-cyan); font-family:var(--font-mono); font-weight:700;">${regState.d}</span>
            </div>
            <div class="button-radio-row">
              ${[0, 1, 2, 3, 4].map(v => `
                <button class="tactile-btn btn-d ${regState.d === v ? "selected" : ""}" data-val="${v}">${v}</button>
              `).join("")}
            </div>
          </div>

          <!-- Área -->
          <div class="control-group" style="margin-top:16px;">
            <div class="control-label">
              <span>Área Afectada (A: 0 a 6)</span>
              <span style="color:var(--accent-cyan); font-family:var(--font-mono); font-weight:700;">
                Grado ${regState.a} (${bandDescriptions[regState.a].range})
              </span>
            </div>
            <div class="button-grid-bands">
              ${bandDescriptions.map(b => `
                <button class="tactile-btn band-btn btn-a ${regState.a === b.grade ? "selected" : ""}" data-val="${b.grade}">
                  <div style="font-weight:700;">${b.grade}</div>
                  <div class="band-pct">${b.range}</div>
                </button>
              `).join("")}
            </div>
          </div>

          <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; margin-top:20px;">
            <button id="btn-prev-reg" class="btn-secondary" ${currentRegionIndex === 0 ? "disabled style='opacity:0.4'" : ""}>
              &larr; Anterior
            </button>
            <button id="btn-next-reg" class="btn-secondary" ${currentRegionIndex === regions.length - 1 ? "disabled style='opacity:0.4'" : ""}>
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

      container.querySelectorAll("[data-reg-idx]").forEach(btn => {
        btn.addEventListener("click", (e) => {
          currentRegionIndex = parseInt(e.currentTarget.dataset.regIdx);
          renderView();
        });
      });

      container.querySelector("#btn-prev-reg").addEventListener("click", () => {
        if (currentRegionIndex > 0) { currentRegionIndex--; renderView(); }
      });

      container.querySelector("#btn-next-reg").addEventListener("click", () => {
        if (currentRegionIndex < regions.length - 1) { currentRegionIndex++; renderView(); }
      });

      container.querySelectorAll(".btn-e").forEach(btn => {
        btn.addEventListener("click", (e) => {
          regState.e = parseInt(e.currentTarget.dataset.val);
          renderView();
        });
      });

      container.querySelectorAll(".btn-i").forEach(btn => {
        btn.addEventListener("click", (e) => {
          regState.i = parseInt(e.currentTarget.dataset.val);
          renderView();
        });
      });

      container.querySelectorAll(".btn-d").forEach(btn => {
        btn.addEventListener("click", (e) => {
          regState.d = parseInt(e.currentTarget.dataset.val);
          renderView();
        });
      });

      container.querySelectorAll(".btn-a").forEach(btn => {
        btn.addEventListener("click", (e) => {
          regState.a = parseInt(e.currentTarget.dataset.val);
          renderView();
        });
      });

      container.querySelector("#btn-finish-pasi").addEventListener("click", () => {
        appState.pasi = calc.total;
        updateGlobalMetrics();
        navigateTo("summary");
      });

      container.querySelector("#btn-view-back").addEventListener("click", () => goBack());
      container.querySelector("#btn-pasi-back").addEventListener("click", () => goBack());
    }

    renderView();
  }

  // --- PROTOTIPO 4: NAPSI UNGUEAL ---
  function renderNAPSI(container) {
    let mode = appState.napsiMode || "target";
    let activeNailIdx = 0;
    const nailNames = [
      "Pulgar Der", "Índice Der", "Medio Der", "Anular Der", "Meñique Der",
      "Pulgar Izq", "Índice Izq", "Medio Izq", "Anular Izq", "Meñique Izq"
    ];

    function calculateTarget() {
      const m = appState.targetNail.matrixQ.filter(Boolean).length;
      const b = appState.targetNail.bedQ.filter(Boolean).length;
      return { matrix: m, bed: b, total: m + b };
    }

    function calculateTen() {
      let m = 0, b = 0;
      appState.tenNailsData.forEach(n => {
        if (n.evaluated) { m += n.matrix; b += n.bed; }
      });
      return { matrix: m, bed: b, total: m + b };
    }

    function renderView() {
      const targetCalc = calculateTarget();
      const tenCalc = calculateTen();
      const currentScore = mode === "target" ? targetCalc.total : tenCalc.total;
      const maxScore = mode === "target" ? 8 : 80;

      container.innerHTML = `
        <div class="view-toolbar">
          <button class="btn-back-link" id="btn-view-back">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            Volver
          </button>
        </div>
        <div class="medusa-card">
          <div class="card-header-flex">
            <span class="card-title">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>
              Evaluador de Psoriasis Ungueal (NAPSI)
            </span>
            <span class="brand-badge">Rich & Scher 2003</span>
          </div>

          <div class="hero-score-box">
            <div>
              <div style="font-size:11px; text-transform:uppercase; color:var(--text-muted); font-weight:700;">
                ${mode === "target" ? "NAPSI Uña Diana" : "NAPSI-10 Manos"}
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

          ${mode === "target" ? `
            <div style="background:var(--bg-surface-elevated); padding:14px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); margin-top:14px;">
              <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:8px; text-transform:uppercase;">
                Presencia por Cuadrantes (Toca para alternar)
              </div>
              <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px;">
                <div style="background:rgba(124, 58, 237, 0.06); border:1px solid rgba(124, 58, 237, 0.25); border-radius:var(--radius-sm); padding:10px;">
                  <div style="font-size:12px; font-weight:700; color:var(--accent-violet); margin-bottom:6px;">
                    1. MATRIZ UNGUEAL (${targetCalc.matrix}/4)
                  </div>
                  <div style="font-size:10px; color:var(--text-dim); margin-bottom:8px;">Pitting, leuconiquia, manchas rojas lúnula, desmoronamiento</div>
                  <div style="display:grid; grid-template-columns: 1fr 1fr; gap:6px;">
                    ${[0, 1, 2, 3].map(q => `
                      <button class="tactile-btn btn-matrix-q ${appState.targetNail.matrixQ[q] ? "selected" : ""}" data-q="${q}" style="height:38px; font-size:11px;">
                        Q${q + 1}: ${appState.targetNail.matrixQ[q] ? "SÍ (1)" : "NO (0)"}
                      </button>
                    `).join("")}
                  </div>
                </div>

                <div style="background:rgba(220, 38, 38, 0.06); border:1px solid rgba(220, 38, 38, 0.25); border-radius:var(--radius-sm); padding:10px;">
                  <div style="font-size:12px; font-weight:700; color:var(--accent-rose); margin-bottom:6px;">
                    2. LECHO UNGUEAL (${targetCalc.bed}/4)
                  </div>
                  <div style="font-size:10px; color:var(--text-dim); margin-bottom:8px;">Hemorragias astilla, mancha aceite, hiperqueratosis, onicólisis</div>
                  <div style="display:grid; grid-template-columns: 1fr 1fr; gap:6px;">
                    ${[0, 1, 2, 3].map(q => `
                      <button class="tactile-btn btn-bed-q ${appState.targetNail.bedQ[q] ? "selected" : ""}" data-q="${q}" style="height:38px; font-size:11px;">
                        Q${q + 1}: ${appState.targetNail.bedQ[q] ? "SÍ (1)" : "NO (0)"}
                      </button>
                    `).join("")}
                  </div>
                </div>
              </div>
            </div>
          ` : `
            <div style="background:var(--bg-surface-elevated); padding:14px; border-radius:var(--radius-md); border:1px solid var(--border-subtle); margin-top:14px;">
              <div style="font-size:12px; font-weight:700; color:var(--text-muted); margin-bottom:10px; text-transform:uppercase;">
                Seleccionar Uña: <span style="color:var(--accent-cyan);">${nailNames[activeNailIdx]}</span>
              </div>

              <div style="display:grid; grid-template-columns: repeat(5, 1fr); gap:6px; margin-bottom:14px;">
                ${nailNames.map((name, idx) => {
                  const n = appState.tenNailsData[idx];
                  const score = n.matrix + n.bed;
                  return `
                    <button class="tactile-btn btn-nail-select ${idx === activeNailIdx ? "selected" : ""}" data-nail-idx="${idx}" style="height:44px; font-size:10px; padding:2px;">
                      <div>${name.split(" ")[0].slice(0,3)} ${name.split(" ")[1]}</div>
                      <div style="font-weight:800; font-size:11px; color:${score > 0 ? 'var(--accent-violet)' : 'var(--text-dim)'};">${score}/8</div>
                    </button>
                  `;
                }).join("")}
              </div>

              <div style="display:grid; grid-template-columns: 1fr 1fr; gap:10px;">
                <div>
                  <div class="control-label"><span>Matriz (${appState.tenNailsData[activeNailIdx].matrix}/4)</span></div>
                  <div class="button-radio-row">
                    ${[0, 1, 2, 3, 4].map(v => `
                      <button class="tactile-btn btn-ten-matrix ${appState.tenNailsData[activeNailIdx].matrix === v ? "selected" : ""}" data-val="${v}" style="height:40px; font-size:13px;">${v}</button>
                    `).join("")}
                  </div>
                </div>

                <div>
                  <div class="control-label"><span>Lecho (${appState.tenNailsData[activeNailIdx].bed}/4)</span></div>
                  <div class="button-radio-row">
                    ${[0, 1, 2, 3, 4].map(v => `
                      <button class="tactile-btn btn-ten-bed ${appState.tenNailsData[activeNailIdx].bed === v ? "selected" : ""}" data-val="${v}" style="height:40px; font-size:13px;">${v}</button>
                    `).join("")}
                  </div>
                </div>
              </div>
            </div>
          `}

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

      container.querySelector("#btn-mode-target").addEventListener("click", () => { mode = "target"; renderView(); });
      container.querySelector("#btn-mode-ten").addEventListener("click", () => { mode = "ten"; renderView(); });

      if (mode === "target") {
        container.querySelectorAll(".btn-matrix-q").forEach(btn => {
          btn.addEventListener("click", (e) => {
            const q = parseInt(e.currentTarget.dataset.q);
            appState.targetNail.matrixQ[q] = !appState.targetNail.matrixQ[q];
            renderView();
          });
        });

        container.querySelectorAll(".btn-bed-q").forEach(btn => {
          btn.addEventListener("click", (e) => {
            const q = parseInt(e.currentTarget.dataset.q);
            appState.targetNail.bedQ[q] = !appState.targetNail.bedQ[q];
            renderView();
          });
        });
      } else {
        container.querySelectorAll(".btn-nail-select").forEach(btn => {
          btn.addEventListener("click", (e) => {
            activeNailIdx = parseInt(e.currentTarget.dataset.nailIdx);
            renderView();
          });
        });

        container.querySelectorAll(".btn-ten-matrix").forEach(btn => {
          btn.addEventListener("click", (e) => {
            appState.tenNailsData[activeNailIdx].matrix = parseInt(e.currentTarget.dataset.val);
            renderView();
          });
        });

        container.querySelectorAll(".btn-ten-bed").forEach(btn => {
          btn.addEventListener("click", (e) => {
            appState.tenNailsData[activeNailIdx].bed = parseInt(e.currentTarget.dataset.val);
            renderView();
          });
        });
      }

      container.querySelector("#btn-save-napsi").addEventListener("click", () => {
        appState.napsi = mode === "target" ? targetCalc.total : tenCalc.total;
        appState.napsiMode = mode;
        alert(`NAPSI guardado: ${appState.napsi} (${mode === "target" ? "Uña Diana /8" : "10 Uñas /80"})`);
      });

      container.querySelector("#btn-view-back").addEventListener("click", () => goBack());
      container.querySelector("#btn-napsi-back").addEventListener("click", () => goBack());
      container.querySelector("#btn-napsi-summary").addEventListener("click", () => {
        appState.napsi = mode === "target" ? targetCalc.total : tenCalc.total;
        appState.napsiMode = mode;
        updateGlobalMetrics();
        navigateTo("summary");
      });
    }

    renderView();
  }

  // --- PROTOTIPO 5: RESUMEN Y FICHA CLÍNICA ---
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Prototipo 5: Resumen Clínico, Ficha de Visita (Consenso AEDV), Fotografías Sanitizadas y Exportación PDF




function toIsoDate(displayDate) {
  const [day, month, year] = (displayDate || "").split("/");
  if (!day || !month || !year) return new Date().toISOString().slice(0, 10);
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function renderSummary(container, state = appState, nav = { navigateTo, goBack }) {
  const pasi = typeof state.pasi === "number" ? state.pasi : 0.0;
  const bsa = typeof state.bsa === "number" ? state.bsa : 0.0;
  const napsi = typeof state.napsi === "number" ? state.napsi : 0;
  const visitDate = state.currentVisitDate || new Date().toLocaleDateString("es-ES");
  const patient = state.currentPatient || { id: "MED-9402" };

  if (!state.pendingPhotos) {
    state.pendingPhotos = [];
  }

  // Criterios de consenso AEDV (Carrascosa / Puig): única fuente de verdad (classifyAEDV)
  const aedvSeverity = classifyAEDV(pasi, bsa);
  const isSevere = aedvSeverity === "moderate_to_severe";
  const aedvClassification = isSevere ? "Psoriasis en Placas Moderada a Grave" : "Psoriasis Leve";
  const aedvClassColor = isSevere ? "severe" : "mild";

  function getClinicalReportText() {
    let pasiBreakdown = "";
    if (state.pasiData && state.pasiData.head && state.pasiData.upper && state.pasiData.trunk && state.pasiData.lower) {
      const headSub = (state.pasiData.head.e + state.pasiData.head.i + state.pasiData.head.d) * state.pasiData.head.a;
      const upperSub = (state.pasiData.upper.e + state.pasiData.upper.i + state.pasiData.upper.d) * state.pasiData.upper.a;
      const trunkSub = (state.pasiData.trunk.e + state.pasiData.trunk.i + state.pasiData.trunk.d) * state.pasiData.trunk.a;
      const lowerSub = (state.pasiData.lower.e + state.pasiData.lower.i + state.pasiData.lower.d) * state.pasiData.lower.a;
      pasiBreakdown = `     * Cabeza:     0.1 x ${headSub} = ${(0.1 * headSub).toFixed(1)}\n     * Miembros S: 0.2 x ${upperSub} = ${(0.2 * upperSub).toFixed(1)}\n     * Tronco:     0.3 x ${trunkSub} = ${(0.3 * trunkSub).toFixed(1)}\n     * Miembros I: 0.4 x ${lowerSub} = ${(0.4 * lowerSub).toFixed(1)}`;
    } else {
      pasiBreakdown = `     * Detalle regional no desglosado en este registro (Puntuación global: PASI ${pasi.toFixed(1)}).`;
    }

    const ageStr = patient.age ? `${patient.age} años` : "No registrada";
    const genderStr = patient.gender ? (patient.gender === "M" ? "Masculino" : patient.gender === "F" ? "Femenino" : patient.gender) : "No registrado";
    const totalPhotos = state.pendingPhotos ? state.pendingPhotos.length : 0;

    return `=============================================================
INFORME CLÍNICO DE VALORACIÓN CUANTITATIVA - PSORIASIS
Project Medusa Beta v0.1 | Algoritmo Clínico Determinista (Trazable)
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
   - Almacenamiento: Local Cifrado AES-GCM 256 bits (ProjectMedusaDB_v2). Cero datos en la nube.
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

      <div class="medusa-card">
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
          <button id="btn-save-to-history" class="btn-primary">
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
        const processed = await sanitizeAndProcessImageLocal(file);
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

        renderView();
      } catch (err) {
        alert("Error al procesar la fotografía: " + err.message);
      }
    });

    container.querySelectorAll(".btn-remove-photo").forEach((btn) => {
      btn.addEventListener("click", (e) => {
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
      const saveBtn = container.querySelector("#btn-save-to-history");
      saveBtn.disabled = true;

      const isoDate = toIsoDate(visitDate);
      const visitId = `visit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      
      const visitRecord = await saveVisitRecord({
        visitId,
        patientId: patient.id,
        date: visitDate,
        isoDate,
        week: `Control ${state.history.length + 1}`,
        pasi,
        bsa,
        napsi,
        bsaMode: state.bsaMode || "palm",
        napsiMode: state.napsiMode || "target",
        pasiData: state.pasiData || null
      });

      // Persistir fotos asociadas cifradas en IndexedDB
      if (state.pendingPhotos && state.pendingPhotos.length > 0) {
        for (const p of state.pendingPhotos) {
          await saveClinicalPhoto({
            ...p,
            visitId,
            patientId: patient.id,
            date: isoDate,
            sanitized: true
          });
        }
        state.pendingPhotos = [];
      }

      state.history.push(visitRecord);
      alert("Visita y fotografías cifradas (AES-GCM 256) consolidadas en el registro local.");
      if (nav && nav.navigateTo) nav.navigateTo("longitudinal");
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

  // --- PROTOTIPO 6: EVOLUCIÓN LONGITUDINAL ---
// Prototipo 6: Evolución Longitudinal y Respuestas PASI (50 / 75 / 90 / 100)


async function renderLongitudinal(container, state = appState, nav = { navigateTo, goBack }) {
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
    <div class="medusa-card">
      <p style="color:var(--text-muted); font-size:13px;">Cargando evolución desde almacenamiento cifrado local...</p>
    </div>
  `;
  wireBackLinks();

  const patientId = state.currentPatient?.id || "MED-9402";
  const visits = await getPatientVisits(patientId);
  state.history = visits;

  if (!visits || visits.length === 0) {
    container.innerHTML = `
      ${viewToolbar}
      <div class="medusa-card">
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
        <text x="${x}" y="${padTop + plotH + 15}" fill="#475569" font-size="9" text-anchor="middle">${v.week || v.label || `V${idx + 1}`}</text>
      `;
    })
    .join("");

  container.innerHTML = `
    ${viewToolbar}
    <div class="medusa-card">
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
            <div><b>${item.week || item.label || "Visita"}</b> <span style="font-size:10px; color:var(--text-dim);">(${item.date})</span></div>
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

  function renderActiveView() {
    const container = viewContainers[currentView];
    if (!container) return;

    switch (currentView) {
      case "dashboard": renderDashboard(container); break;
      case "bsa": renderBSA(container); break;
      case "pasi": renderPASI(container); break;
      case "napsi": renderNAPSI(container); break;
      case "summary": renderSummary(container); break;
      case "longitudinal": renderLongitudinal(container); break;
    }
  }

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

    // Se usa 'replace' para fijar la primera entrada del historial sin dejar
    // una entrada previa colgante a la que no se pueda volver.
    navigateTo("dashboard", { replace: true });
  });
})();
