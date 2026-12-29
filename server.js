'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { DatabaseSync, backup: sqliteBackup } = require('node:sqlite');
const { createSupabaseStore } = require('./supabase-store.js');

const ROOT = path.join(__dirname, 'public');
// Keep persistent data outside the project folder so replacing/re-extracting the ZIP cannot erase applications.
const DEFAULT_DATA_DIR = process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'ITUMTAL-Girisimcilik-Kulubu', 'data')
  : path.join(os.homedir(), '.itu-mtal-girisimcilik', 'data');
const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const DATABASE_FILE = path.join(DATA_DIR, 'applications.sqlite');
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups'));
const LEGACY_DATA_DIR = path.join(__dirname, 'data');
const LEGAL_CONFIG_FILE = path.join(__dirname, 'legal-config.json');
const PORT = Number(process.env.PORT || 3000);
// Keep the origin bound to loopback. Expose it through an approved reverse proxy/tunnel only.
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_ENCRYPTION_KEY = parseEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
const MAX_BODY = 256 * 1024;
const MIN_MOTIVATION_WORDS = 200;
const BACKUP_RETENTION_DAYS = (() => {
  const value = Number(process.env.BACKUP_RETENTION_DAYS || 14);
  return Number.isInteger(value) ? Math.max(7, Math.min(90, value)) : 14;
})();
const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};
// Text files are sent compressed; each compressed copy is kept until its file changes.
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg']);
const compressedFiles = new Map();
const rateLimits = new Map();
let db = null;
// On Vercel the disk is read-only or temporary, so applications go to Supabase and SQLite is never opened.
const supabase = createSupabaseStore(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
const CLOUD = Boolean(process.env.VERCEL) || Boolean(supabase);
const storageIsReady = () => CLOUD ? Boolean(supabase) : Boolean(db);
let writeQueue = Promise.resolve();
const MEB_INDEX_URL = 'https://www.meb.gov.tr/baglantilar/okullar/index.php';
const MEB_AJAX_URL = 'https://www.meb.gov.tr/baglantilar/okullar/okullar_ajax.php';
let mebCookie = '';
let mebCookieExpiresAt = 0;
let mebSessionPromise = null;
const mebSchoolSearchCache = new Map();

function parseEncryptionKey(value) {
  return /^[a-f0-9]{64}$/i.test(value) ? Buffer.from(value, 'hex') : null;
}

function clean(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function readLegalConfig() {
  try { return JSON.parse(fs.readFileSync(LEGAL_CONFIG_FILE, 'utf8')); }
  catch { return {}; }
}

function nonEmpty(value) { return typeof value === 'string' && value.trim().length > 0; }
function isEmail(value) {
  const email = String(value || '').trim();
  if (email.length > 254 || /[\s<>(),;:\[\]\\]/.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !domain || domain.length > 253) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return false;
  return labels.at(-1).length >= 2;
}

function formatTurkishPhone(digits) {
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9, 11)}`.trim();
}

function normalizePhone(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const international = raw.startsWith('+') || raw.startsWith('00');
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) digits = digits.slice(2);
  if (international) {
    if (digits.startsWith('90')) {
      const local = digits.slice(2);
      if (!/^[2-5]\d{9}$/.test(local)) return null;
      return formatTurkishPhone(`0${local}`);
    }
    if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
    return `+${digits}`;
  }
  if (digits.length === 10 && /^[2-5]/.test(digits)) digits = `0${digits}`;
  if (!/^0[2-5]\d{9}$/.test(digits)) return null;
  return formatTurkishPhone(digits);
}

function formatTurkishTitle(value) {
  return clean(value, 100).toLocaleLowerCase('tr-TR').replace(/(^|[\s-])([a-zçğıöşü])/gu, (_, prefix, letter) => prefix + letter.toLocaleUpperCase('tr-TR'));
}

function foldTurkish(value) {
  return String(value || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function normalizeMebHighSchoolRow(row) {
  const rawName = clean(row?.OKUL_ADI ?? row?.okulAdi ?? row?.schoolName ?? row?.[0], 300);
  if (!rawName) return null;
  const parts = rawName.split(' - ');
  const province = parts.length >= 3 ? formatTurkishTitle(parts[0]) : clean(row?.IL ?? '', 100);
  const district = parts.length >= 3 ? formatTurkishTitle(parts[1]) : clean(row?.ILCE ?? '', 100);
  const name = clean(parts.length >= 3 ? parts.slice(2).join(' - ') : rawName, 220);
  const foldedName = foldTurkish(name);
  // The MEB directory does not provide an official type column. Identify high-school
  // records by their public institution names, including vocational upper-secondary routes.
  const looksLikeHighSchool = foldedName.includes('lise')
    || foldedName.includes('mesleki egitim merkezi')
    || foldedName.includes('ozel egitim meslek');
  if (!looksLikeHighSchool) return null;
  const yol = clean(row?.YOL ?? '', 100);
  const code = yol.split('/').filter(Boolean).at(-1) || clean(row?.KURUM_KODU ?? row?.kurum_kodu ?? '', 32);
  const schoolId = code || crypto.createHash('sha256').update(`${province}|${district}|${name}`).digest('hex').slice(0, 24);
  const location = [district, province].filter(Boolean).join(', ');
  const label = location ? `${name} — ${location}` : name;
  return { schoolId, name, province, district, label, searchKey: foldTurkish(`${name} ${district} ${province}`) };
}

async function getMebCookieHeader() {
  if (mebCookieExpiresAt > Date.now()) return mebCookie;
  if (mebSessionPromise) return mebSessionPromise;
  mebSessionPromise = (async () => {
    const response = await fetch(MEB_INDEX_URL, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'tr-TR,tr;q=0.9,en;q=0.7',
        'x-requested-with': 'XMLHttpRequest',
        'referer': MEB_INDEX_URL,
        'origin': 'https://www.meb.gov.tr'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`MEB okul dizini yanıt vermedi (${response.status}).`);
    const cookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') || ''];
    mebCookie = cookies.map(cookie => cookie.split(';', 1)[0]).filter(Boolean).join('; ');
    mebCookieExpiresAt = Date.now() + 15 * 60 * 1000;
    return mebCookie;
  })();
  try { return await mebSessionPromise; }
  finally { mebSessionPromise = null; }
}

let schoolSyncPromise = null;
let schoolSyncState = { status: 'not_started', processed: 0, total: 0, schoolCount: 0, error: null };
const SCHOOL_SYNC_PAGE_SIZE = 1000;
const SCHOOL_SOURCE = 'MEB Okullar ve Diğer Kurumlar';

function getSchoolDirectoryMeta() {
  return db.prepare('SELECT last_synced_at, source_total, school_total, source_name FROM school_directory_meta WHERE id=1').get() || null;
}
function getSchoolDirectoryCount() {
  return Number(db.prepare('SELECT COUNT(*) AS count FROM school_directory').get().count);
}
function searchLocalHighSchools(query) {
  const q = foldTurkish(query);
  if (q.length < 2) return [];
  const escaped = q.replace(/[\\%_]/g, '\\$&');
  return db.prepare(`
    SELECT school_name AS name, province, district, display_label AS label
    FROM school_directory
    WHERE search_key LIKE ? ESCAPE '\\'
    ORDER BY CASE WHEN search_key LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END,
             school_name COLLATE NOCASE, province COLLATE NOCASE, district COLLATE NOCASE
    LIMIT 60
  `).all(`%${escaped}%`, `${escaped}%`);
}
function updateSchoolSyncState(next) { schoolSyncState = { ...schoolSyncState, ...next }; }

async function fetchMebSchoolPage(start, length = SCHOOL_SYNC_PAGE_SIZE) {
  const cookie = await getMebCookieHeader();
  const body = new URLSearchParams({
    draw: '1', start: String(start), length: String(length), il: '0', ilce: '0',
    'search[value]': '', 'search[regex]': 'false',
    'order[0][column]': '0', 'order[0][dir]': 'asc', 'columns[0][data]': 'OKUL_ADI'
  });
  const headers = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
    'accept': 'application/json, text/javascript, */*; q=0.01',
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'x-requested-with': 'XMLHttpRequest', 'origin': 'https://www.meb.gov.tr', 'referer': MEB_INDEX_URL
  };
  if (cookie) headers.cookie = cookie;
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(MEB_AJAX_URL, { method: 'POST', headers, body, signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error(`MEB dizini HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || !Array.isArray(payload.data)) throw new Error('MEB dizininden beklenen liste alınamadı.');
      return payload;
    } catch (error) {
      lastError = error;
      if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 750 * attempt * attempt));
    }
  }
  throw lastError || new Error('MEB okul sayfası alınamadı.');
}

async function syncMebSchoolDirectory({ force = false } = {}) {
  if (schoolSyncPromise) return schoolSyncPromise;
  const existingCount = getSchoolDirectoryCount();
  if (existingCount > 0 && !force) {
    updateSchoolSyncState({ status: 'ready', schoolCount: existingCount, error: null });
    return { count: existingCount, skipped: true };
  }
  schoolSyncPromise = (async () => {
    updateSchoolSyncState({ status: 'syncing', processed: 0, total: 0, schoolCount: existingCount, error: null });
    console.log('MEB lise listesi ilk kez yerel veritabanına aktarılıyor…');
    const found = new Map();
    let start = 0, sourceTotal = null, readTotal = 0;
    const capturedAt = new Date().toISOString();
    while (sourceTotal === null || start < sourceTotal) {
      const page = await fetchMebSchoolPage(start, SCHOOL_SYNC_PAGE_SIZE);
      if (sourceTotal === null) {
        sourceTotal = Number(page.recordsTotal ?? page.recordsFiltered ?? 0);
        if (!Number.isFinite(sourceTotal) || sourceTotal <= 0) throw new Error('MEB toplam okul kayıt sayısını bildirmedi.');
        updateSchoolSyncState({ total: sourceTotal });
      }
      const rows = page.data;
      if (!rows.length) break;
      for (const raw of rows) {
        const school = normalizeMebHighSchoolRow(raw);
        if (school && !found.has(school.schoolId)) found.set(school.schoolId, school);
      }
      readTotal += rows.length;
      start += rows.length;
      updateSchoolSyncState({ processed: readTotal, schoolCount: found.size, total: sourceTotal });
      console.log(`MEB listesi: ${readTotal.toLocaleString('tr-TR')} / ${sourceTotal.toLocaleString('tr-TR')} kayıt tarandı; ${found.size.toLocaleString('tr-TR')} lise kaydı bulundu.`);
      if (start < sourceTotal) await new Promise(resolve => setTimeout(resolve, 300));
      if (readTotal > sourceTotal + SCHOOL_SYNC_PAGE_SIZE) throw new Error('MEB sayfaları beklenen toplamı aştı; liste güncellenmedi.');
    }
    if (!sourceTotal || readTotal < sourceTotal) throw new Error(`MEB okul listesi eksik geldi (${readTotal}/${sourceTotal}). Önceki yerel liste korundu.`);
    if (!found.size) throw new Error('MEB listesinden lise kaydı çıkarılamadı; önceki liste korundu.');
    const insert = db.prepare(`INSERT INTO school_directory
      (school_id, school_name, province, district, display_label, search_key, source_updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM school_directory');
      for (const school of found.values()) insert.run(school.schoolId, school.name, school.province, school.district, school.label, school.searchKey, capturedAt);
      db.prepare(`INSERT INTO school_directory_meta (id, last_synced_at, source_total, school_total, source_name)
        VALUES (1, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET last_synced_at=excluded.last_synced_at,
          source_total=excluded.source_total, school_total=excluded.school_total, source_name=excluded.source_name`)
        .run(capturedAt, sourceTotal, found.size, SCHOOL_SOURCE);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    updateSchoolSyncState({ status: 'ready', processed: readTotal, total: sourceTotal, schoolCount: found.size, error: null });
    console.log(`Çevrimdışı lise listesi hazır: ${found.size.toLocaleString('tr-TR')} kayıt.`);
    return { count: found.size, sourceTotal, capturedAt };
  })().catch(error => {
    updateSchoolSyncState({ status: 'failed', error: clean(error.message, 300) });
    console.error('MEB lise listesi senkronizasyonu başarısız:', error.message);
    return { count: getSchoolDirectoryCount(), error: error.message };
  }).finally(() => { schoolSyncPromise = null; });
  return schoolSyncPromise;
}

function schoolDirectoryStatus() {
  const count = db ? getSchoolDirectoryCount() : 0;
  const meta = db ? getSchoolDirectoryMeta() : null;
  const status = count > 0 ? 'ready' : schoolSyncState.status;
  return {
    status, offlineReady: count > 0, count,
    totalSource: Number(meta?.source_total || schoolSyncState.total || 0),
    processed: Number(schoolSyncState.processed || 0),
    lastSyncedAt: meta?.last_synced_at || null,
    source: meta?.source_name || SCHOOL_SOURCE,
    error: status === 'failed' ? schoolSyncState.error : null
  };
}

function adminAccessIsEnabled() {
  // Technical access is protected by a strong admin password and an encryption key.
  // School approval is disclosed separately and is not silently represented as granted.
  return Boolean(DATA_ENCRYPTION_KEY) && ADMIN_PASSWORD.length >= 24 && storageIsReady();
}

function applicationIntakeIsEnabled(config = readLegalConfig()) {
  // The organiser explicitly enables event applications. The site continues to
  // disclose that it is not an officially school-approved registration system.
  return config.applicationIntakeEnabled === true
    && nonEmpty(config.privacyNoticeVersion)
    && Boolean(DATA_ENCRYPTION_KEY)
    && ADMIN_PASSWORD.length >= 24
    && storageIsReady();
}

function siteStatus() {
  const config = readLegalConfig();
  return {
    applicationIntakeEnabled: applicationIntakeIsEnabled(config),
    publicRosterEnabled: config.publicRosterEnabled === true,
    publicRosterNotice: config.publicRosterEnabled === true ? { version: 'KADRO-2026-11-21', text: 'Yönetim kadrosundaki isim ve görevler kulüp tarafından paylaşılan bilgilere göre listelenmiştir.' } : null,
    privacyInformationAvailable: true,
    privacyNoticeVersion: config.privacyNoticeVersion || '2026-11-21-v1',
    schoolApprovalConfirmed: config.schoolApprovalConfirmed === true,
    schoolApprovalDisclosure: config.schoolApprovalDisclosure || 'Okul yönetiminin bu başvuru formu için resmî onayı bulunmamaktadır. Bu form, kulübün etkinlik başvurularını toplamak için kullandığı bağımsız bir kanaldır; okulun resmî kayıt sistemi değildir.',
    noticeMessage: 'MindOn’27 başvuruları formda gösterilen kişisel veriler bilgilendirmesi kapsamında alınır. Okul yönetiminin bu form için resmî onayı bulunmamaktadır.'
  };
}

function securityHeaders(extra = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' 'unsafe-inline'; connect-src 'self'; upgrade-insecure-requests",
    ...extra
  };
}

function send(res, status, body, type = 'application/json; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, securityHeaders({ 'Content-Type': type, 'Cache-Control': 'no-store', ...extraHeaders }));
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_BODY) {
        reject(Object.assign(new Error('İstek çok büyük.'), { status: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw || '{}')); }
      catch { reject(Object.assign(new Error('Geçersiz JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function encryptText(plainText) {
  if (!DATA_ENCRYPTION_KEY) throw new Error('DATA_ENCRYPTION_KEY eksik veya geçersiz.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DATA_ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  return JSON.stringify({ version: 1, algorithm: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') });
}

function decryptText(serialized) {
  if (!DATA_ENCRYPTION_KEY) throw new Error('Veritabanı anahtarı eksik veya geçersiz.');
  const envelope = JSON.parse(serialized);
  if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm') throw new Error('Şifreli veri biçimi tanınmıyor.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', DATA_ENCRYPTION_KEY, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
  return decrypted.toString('utf8');
}

function encryptPayload(record) { return encryptText(JSON.stringify(record)); }
function decryptPayload(payload) { return JSON.parse(decryptText(payload)); }

function decryptLegacyRecords(serialized) {
  const records = JSON.parse(decryptText(serialized));
  if (!Array.isArray(records)) throw new Error('Eski başvuru dosyası beklenen biçimde değil.');
  return records;
}

function transaction(callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function withWriteLock(operation) {
  const next = writeQueue.then(operation);
  writeQueue = next.catch(() => {});
  return next;
}

function dbInsertRecord(record, ignoreDuplicate = false) {
  const query = ignoreDuplicate
    ? 'INSERT OR IGNORE INTO applications (id,event,status,created_at,updated_at,encrypted_payload) VALUES (?,?,?,?,?,?)'
    : 'INSERT INTO applications (id,event,status,created_at,updated_at,encrypted_payload) VALUES (?,?,?,?,?,?)';
  const result = db.prepare(query).run(
    record.id, record.event, record.status || 'Yeni', record.createdAt,
    record.updatedAt || null, encryptPayload(record)
  );
  return Number(result.changes || 0);
}

function dbReadApplications() {
  return openRows(db.prepare('SELECT id,event,status,created_at,updated_at,encrypted_payload FROM applications ORDER BY created_at DESC, rowid DESC').all());
}

function openRows(rows) {
  return rows.map(row => {
    const item = decryptPayload(row.encrypted_payload);
    // Keep status/timestamps authoritative in the database columns too.
    item.id = row.id;
    item.event = row.event;
    item.status = row.status;
    item.createdAt = row.created_at;
    if (row.updated_at) item.updatedAt = row.updated_at;
    else delete item.updatedAt;
    return item;
  });
}

async function verifyDatabaseFile(filePath) {
  const testDb = new DatabaseSync(filePath, { readOnly: true });
  try {
    const integrity = testDb.prepare('PRAGMA integrity_check').get();
    if (!integrity || integrity.integrity_check !== 'ok') throw new Error('Yedek veritabanı bütünlük kontrolünden geçemedi.');
    const rows = testDb.prepare('SELECT id,event,status,created_at,updated_at,encrypted_payload FROM applications').all();
    if (rows.length && !DATA_ENCRYPTION_KEY) throw new Error('Yedek doğrulaması için DATA_ENCRYPTION_KEY gerekli.');
    for (const row of rows) {
      const record = decryptPayload(row.encrypted_payload);
      if (!record || record.id !== row.id || record.event !== row.event) throw new Error('Yedekteki başvuru kayıtlarından biri doğrulanamadı.');
    }
    return rows.length;
  } finally {
    testDb.close();
  }
}

function timestampForFilename(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, '0')}`;
}

async function protectDatabaseFiles() {
  for (const file of [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`]) {
    try { await fs.promises.chmod(file, 0o600); } catch {}
  }
}

async function ensureBackupDir() {
  const resolved = path.resolve(BACKUP_DIR);
  if (resolved === ROOT || resolved.startsWith(ROOT + path.sep)) throw new Error('Yedek klasörü public klasörünün dışında olmalıdır.');
  await fs.promises.mkdir(resolved, { recursive: true });
  return resolved;
}

async function createDatabaseBackup(kind = 'manual') {
  if (!db) throw new Error('Veritabanı henüz açılmadı.');
  const dir = await ensureBackupDir();
  const allowedKinds = new Set(['latest', 'auto', 'manual', 'predelete', 'pre-restore', 'migration']);
  if (!allowedKinds.has(kind)) throw new Error('Geçersiz yedek türü.');
  const filename = kind === 'latest' ? 'applications-latest.sqlite' : `applications-${kind}-${timestampForFilename()}.sqlite`;
  const finalPath = path.join(dir, filename);
  const tempPath = path.join(dir, `${filename}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    await sqliteBackup(db, tempPath);
    // SQLite's online backup inherits WAL mode; checkpoint and switch the snapshot to DELETE mode
    // so a backup is a single portable file rather than a main file plus sidecars.
    const snapshotDb = new DatabaseSync(tempPath);
    try {
      snapshotDb.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      snapshotDb.prepare('PRAGMA journal_mode=DELETE').get();
    } finally { snapshotDb.close(); }
    await fs.promises.rm(`${tempPath}-wal`, { force: true }).catch(() => {});
    await fs.promises.rm(`${tempPath}-shm`, { force: true }).catch(() => {});
    const recordCount = await verifyDatabaseFile(tempPath);
    await fs.promises.chmod(tempPath, 0o600).catch(() => {});
    // On Windows rename-over-existing is not consistently supported; remove only the replaceable latest snapshot.
    if (kind === 'latest') await fs.promises.rm(finalPath, { force: true });
    await fs.promises.rename(tempPath, finalPath);
    await pruneBackups();
    const stat = await fs.promises.stat(finalPath);
    return { fileName: filename, createdAt: stat.mtime.toISOString(), bytes: stat.size, records: recordCount, kind };
  } catch (error) {
    await fs.promises.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function pruneBackups() {
  const dir = await ensureBackupDir();
  const cutoff = Date.now() - BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const names = await fs.promises.readdir(dir).catch(() => []);
  for (const name of names) {
    if (name === 'applications-latest.sqlite') continue;
    if (!/^applications-(?:auto|manual|predelete|pre-restore|migration)-\d{8}-\d{6}-\d{3}\.sqlite$/.test(name)) continue;
    const full = path.join(dir, name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (stat && stat.mtimeMs < cutoff) await fs.promises.rm(full, { force: true });
  }
}

async function listBackups() {
  const dir = await ensureBackupDir();
  const names = await fs.promises.readdir(dir).catch(() => []);
  const results = [];
  for (const name of names) {
    if (!/^applications-(?:latest|auto-\d{8}-\d{6}-\d{3}|manual-\d{8}-\d{6}-\d{3}|predelete-\d{8}-\d{6}-\d{3}|pre-restore-\d{8}-\d{6}-\d{3}|migration-\d{8}-\d{6}-\d{3})\.sqlite$/.test(name)) continue;
    const full = path.join(dir, name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    results.push({ fileName: name, createdAt: stat.mtime.toISOString(), bytes: stat.size, kind: name.includes('latest') ? 'latest' : name.split('-')[1] });
  }
  return results.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

async function restoreDatabaseBackup(filename) {
  if (typeof filename !== 'string' || !/^applications-(?:latest|auto-\d{8}-\d{6}-\d{3}|manual-\d{8}-\d{6}-\d{3}|predelete-\d{8}-\d{6}-\d{3}|pre-restore-\d{8}-\d{6}-\d{3}|migration-\d{8}-\d{6}-\d{3})\.sqlite$/.test(filename)) {
    throw new Error('Geçersiz yedek adı.');
  }
  const fullPath = path.join(await ensureBackupDir(), filename);
  const verifiedCount = await verifyDatabaseFile(fullPath);
  const backupDb = new DatabaseSync(fullPath, { readOnly: true });
  try {
    const rows = backupDb.prepare('SELECT id,event,status,created_at,updated_at,encrypted_payload FROM applications ORDER BY created_at DESC, rowid DESC').all();
    // Verify every encrypted record before making a change to the live database.
    for (const row of rows) decryptPayload(row.encrypted_payload);
    await createDatabaseBackup('pre-restore');
    transaction(() => {
      db.exec('DELETE FROM applications');
      const insert = db.prepare('INSERT INTO applications (id,event,status,created_at,updated_at,encrypted_payload) VALUES (?,?,?,?,?,?)');
      for (const row of rows) insert.run(row.id, row.event, row.status, row.created_at, row.updated_at, row.encrypted_payload);
    });
    try { await createDatabaseBackup('latest'); }
    catch (error) { console.error('Geri yükleme tamamlandı ancak anlık yedek yenilenemedi:', error.message); }
    await protectDatabaseFiles();
    return verifiedCount;
  } finally {
    backupDb.close();
  }
}

function normalizeLegacyRecord(old) {
  const event = clean(old.event, 20);
  if (!['beeyond', 'mindon'].includes(event)) return null;
  const now = new Date().toISOString();
  return {
    id: clean(old.id, 64) || crypto.randomUUID(),
    event,
    fullName: clean(old.fullName, 100),
    phone: normalizePhone(old.phone) || clean(old.phone, 32),
    email: clean(old.email, 160).toLowerCase(),
    school: clean(old.school, 180),
    grade: clean(old.grade, 32),
    status: clean(old.status, 32) || 'Yeni',
    privacyNoticeVersion: clean(old.privacyNoticeVersion, 80) || 'legacy-record-no-current-notice',
    privacyNoticeAcknowledged: old.privacyNoticeAcknowledged === true,
    privacyNoticeAcknowledgedAt: typeof old.privacyNoticeAcknowledgedAt === 'string' && Number.isFinite(Date.parse(old.privacyNoticeAcknowledgedAt)) ? old.privacyNoticeAcknowledgedAt : null,
    separateConsent: old.separateConsent && typeof old.separateConsent === 'object' ? old.separateConsent : null,
    createdAt: typeof old.createdAt === 'string' && Number.isFinite(Date.parse(old.createdAt)) ? old.createdAt : now,
    ...(typeof old.updatedAt === 'string' && Number.isFinite(Date.parse(old.updatedAt)) ? { updatedAt: old.updatedAt } : {})
  };
}

async function removeMigratedLegacySource(sourcePath) {
  // A verified migration snapshot is created before this runs. If unlink fails, leave the source file in place.
  await fs.promises.unlink(sourcePath);
}

async function migrateLegacyFiles() {
  const candidateFiles = [
    { file: path.join(DATA_DIR, 'applications.enc'), encrypted: true },
    { file: path.join(DATA_DIR, 'applications.json'), encrypted: false },
    { file: path.join(LEGACY_DATA_DIR, 'applications.enc'), encrypted: true },
    { file: path.join(LEGACY_DATA_DIR, 'applications.json'), encrypted: false }
  ];
  const seen = new Set();
  const sources = candidateFiles.filter(source => {
    const key = path.resolve(source.file).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const source of sources) {
    let raw;
    try { raw = await fs.promises.readFile(source.file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!DATA_ENCRYPTION_KEY) throw new Error(`${path.basename(source.file)} eski başvuru verisi içeriyor. DB'ye taşımak için mevcut DATA_ENCRYPTION_KEY değerini tanımla.`);
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const already = db.prepare('SELECT 1 AS found FROM migration_log WHERE source_name=? AND source_sha256=?').get(path.basename(source.file), hash);
    if (!already) {
      let oldRecords;
      if (source.encrypted) oldRecords = decryptLegacyRecords(raw);
      else {
        oldRecords = JSON.parse(raw);
        if (!Array.isArray(oldRecords)) throw new Error(`${path.basename(source.file)} dosyası dizi biçiminde değil.`);
      }
      const records = oldRecords.map(normalizeLegacyRecord).filter(Boolean);
      const imported = transaction(() => {
        let count = 0;
        for (const record of records) count += dbInsertRecord(record, true);
        db.prepare('INSERT INTO migration_log (source_name,source_sha256,imported_at,records_imported) VALUES (?,?,?,?)')
          .run(path.basename(source.file), hash, new Date().toISOString(), count);
        return count;
      });
      console.log(`${path.basename(source.file)} veritabanına taşındı: ${imported} yeni kayıt.`);
    } else {
      console.log(`${path.basename(source.file)} daha önce veritabanına aktarılmış; tekrar içe aktarılmadı.`);
    }
    // Keep a verified encrypted SQLite recovery snapshot before removing the old source file.
    await createDatabaseBackup('migration');
    await removeMigratedLegacySource(source.file);
  }
}

async function initializeDatabase() {
  if (CLOUD) return;
  const resolvedDataDir = path.resolve(DATA_DIR);
  if (resolvedDataDir === ROOT || resolvedDataDir.startsWith(ROOT + path.sep)) throw new Error('Veritabanı public klasörünün dışında tutulmalıdır.');
  await fs.promises.mkdir(DATA_DIR, { recursive: true });
  await ensureBackupDir();
  db = new DatabaseSync(DATABASE_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA secure_delete = ON;
    PRAGMA temp_store = MEMORY;
    PRAGMA wal_autocheckpoint = 500;
    PRAGMA trusted_schema = OFF;
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      event TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT,
      encrypted_payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_applications_created_at ON applications(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_applications_event_status ON applications(event,status);
    CREATE TABLE IF NOT EXISTS school_directory (
      school_id TEXT PRIMARY KEY,
      school_name TEXT NOT NULL,
      province TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      display_label TEXT NOT NULL,
      search_key TEXT NOT NULL,
      source_updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_school_directory_name ON school_directory(school_name);
    CREATE INDEX IF NOT EXISTS idx_school_directory_search ON school_directory(search_key);
    CREATE TABLE IF NOT EXISTS school_directory_meta (
      id INTEGER PRIMARY KEY CHECK (id=1),
      last_synced_at TEXT NOT NULL,
      source_total INTEGER NOT NULL,
      school_total INTEGER NOT NULL,
      source_name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS migration_log (
      source_name TEXT NOT NULL,
      source_sha256 TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      records_imported INTEGER NOT NULL,
      PRIMARY KEY (source_name,source_sha256)
    );
    PRAGMA user_version = 1;
  `);
  await migrateLegacyFiles();
  const localSchoolCount = Number(db.prepare('SELECT COUNT(*) AS count FROM school_directory').get().count);
  if (localSchoolCount > 0) updateSchoolSyncState({ status: 'ready', schoolCount: localSchoolCount, error: null });
  const count = Number(db.prepare('SELECT COUNT(*) AS count FROM applications').get().count);
  if (count > 0 && !DATA_ENCRYPTION_KEY) throw new Error('Veritabanında şifreli başvurular var ancak DATA_ENCRYPTION_KEY tanımlı değil. Veri kaybını önlemek için sunucu başlatılmadı.');
  if (count > 0) {
    // A wrong key or damaged payload must stop startup, not silently hide or overwrite records.
    dbReadApplications();
  }
  await protectDatabaseFiles();
  await createDatabaseBackup('latest');
  await createDatabaseBackup('auto');
  await pruneBackups();
}

async function readApplications() { return supabase ? openRows(await supabase.list()) : dbReadApplications(); }

async function insertApplication(record) {
  if (supabase) {
    return supabase.insert({
      id: record.id, event: record.event, status: record.status, created_at: record.createdAt, encrypted_payload: encryptPayload(record)
    });
  }
  return withWriteLock(async () => {
    transaction(() => dbInsertRecord(record));
    await protectDatabaseFiles();
    try { await createDatabaseBackup('latest'); }
    catch (error) { console.error('Başvuru kaydedildi ancak anlık yedek güncellenemedi:', error.message); }
  });
}

async function changeApplicationStatus(id, status) {
  if (supabase) return supabase.setStatus(id, status, new Date().toISOString());
  return withWriteLock(async () => {
    const updatedAt = new Date().toISOString();
    const changed = transaction(() => {
      const row = db.prepare('SELECT encrypted_payload FROM applications WHERE id=?').get(id);
      if (!row) return false;
      const record = decryptPayload(row.encrypted_payload);
      record.status = status;
      record.updatedAt = updatedAt;
      db.prepare('UPDATE applications SET status=?,updated_at=?,encrypted_payload=? WHERE id=?')
        .run(status, updatedAt, encryptPayload(record), id);
      return true;
    });
    if (changed) {
      await protectDatabaseFiles();
      try { await createDatabaseBackup('latest'); }
      catch (error) { console.error('Durum kaydedildi ancak anlık yedek güncellenemedi:', error.message); }
    }
    return changed;
  });
}

async function deleteApplication(id) {
  if (supabase) return supabase.remove(id);
  return withWriteLock(async () => {
    const exists = db.prepare('SELECT 1 AS found FROM applications WHERE id=?').get(id);
    if (!exists) return false;
    // Keep a short-lived recovery point before an administrative deletion.
    await createDatabaseBackup('predelete');
    transaction(() => db.prepare('DELETE FROM applications WHERE id=?').run(id));
    await protectDatabaseFiles();
    try { await createDatabaseBackup('latest'); }
    catch (error) { console.error('Silme işlemi tamamlandı ancak anlık yedek güncellenemedi:', error.message); }
    return true;
  });
}

function isAdmin(req) {
  if (ADMIN_PASSWORD.length < 24) return false;
  const supplied = Buffer.from(String(req.headers['x-admin-password'] || ''));
  const expected = Buffer.from(ADMIN_PASSWORD);
  const size = Math.max(supplied.length, expected.length, 1);
  const a = Buffer.alloc(size); const b = Buffer.alloc(size);
  supplied.copy(a); expected.copy(b);
  return crypto.timingSafeEqual(a, b) && supplied.length === expected.length;
}

function clientIp(req) {
  // Vercel sets x-real-ip itself; other forwarded headers could be forged by the visitor there.
  if (process.env.VERCEL) return String(req.headers['x-real-ip'] || '').trim() || 'unknown';
  const cloudflareIp = String(req.headers['cf-connecting-ip'] || '').trim();
  return cloudflareIp || req.socket.remoteAddress || 'unknown';
}

function hitRateLimit(req, key, limit, windowMs) {
  const ip = clientIp(req);
  const now = Date.now();
  const mapKey = `${key}:${ip}`;
  const current = rateLimits.get(mapKey) || [];
  const recent = current.filter(time => now - time < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  rateLimits.set(mapKey, recent);
  return true;
}

function countWords(value) {
  const trimmed = String(value || '').trim();
  return trimmed ? trimmed.split(/\s+/u).filter(Boolean).length : 0;
}

function readPricingConfig() {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(__dirname, 'application-pricing.json'), 'utf8'));
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}

function getApplicationSettings() {
  const pricing = readPricingConfig();
  const opensAt = new Date(process.env.APPLICATION_OPEN_AT || pricing.opensAt || '2027-01-10T00:00:00+03:00');
  const configured = pricing.feesPerPerson || {};
  const fee = (type, fallback) => Number(configured[type]) > 0 ? Number(configured[type]) : fallback;
  return {
    opensAt: Number.isNaN(opensAt.getTime()) ? '2027-01-10T00:00:00+03:00' : opensAt.toISOString(),
    isOpen: Date.now() >= opensAt.getTime(),
    phaseLabel: clean(pricing.phaseLabel, 60) || 'Normal başvuru',
    feesPerPerson: { individual: fee('individual', 450), delegation: fee('delegation', 425) },
    currency: 'TRY'
  };
}

function validateApplication(body, legalConfig) {
  const errors = {};
  const applicationType = clean(body.applicationType, 20);
  const rawMembers = Array.isArray(body.members) ? body.members : [];
  const expectedCountValid = applicationType === 'individual'
    ? rawMembers.length === 1
    : applicationType === 'delegation' ? rawMembers.length >= 2 && rawMembers.length <= 30 : false;
  if (!expectedCountValid) errors.members = applicationType === 'delegation'
    ? 'Delegasyon başvurusu 2–30 katılımcı içermelidir.'
    : 'Bireysel başvuru tek bir katılımcı içermelidir.';

  const members = rawMembers.slice(0, 30).map((raw, index) => {
    const normalizedPhone = normalizePhone(raw?.phone);
    const firstName = clean(raw?.firstName, 50);
    const lastName = clean(raw?.lastName, 50);
    const member = {
      firstName,
      lastName,
      fullName: `${firstName} ${lastName}`.trim(),
      school: clean(raw?.school, 180),
      grade: clean(raw?.grade, 12),
      phone: normalizedPhone || clean(raw?.phone, 32),
      email: clean(raw?.email, 160).toLowerCase(),
      specialCondition: clean(raw?.specialCondition, 1500),
      specialConditionConsent: raw?.specialConditionConsent === true,
      specialConditionConsentAt: null
    };
    const prefix = `members.${index + 1}`;
    const namePattern = /^\p{L}[\p{L}\p{M} .'’-]{1,49}$/u;
    if (!namePattern.test(firstName)) errors[`${prefix}.firstName`] = `${index + 1}. katılımcının adını kontrol et.`;
    if (!namePattern.test(lastName)) errors[`${prefix}.lastName`] = `${index + 1}. katılımcının soyadını kontrol et.`;
    if (member.school.length < 2 || member.school.length > 180) errors[`${prefix}.school`] = `${index + 1}. katılımcının okul bilgisini kontrol et.`;
    if (!['9', '10', '11', '12'].includes(member.grade)) errors[`${prefix}.grade`] = `${index + 1}. katılımcı için 9–12. sınıf seçilmelidir.`;
    if (!normalizedPhone) errors[`${prefix}.phone`] = `${index + 1}. katılımcının telefon numarası geçerli değil.`;
    if (!isEmail(member.email) || member.email.length > 160) errors[`${prefix}.email`] = `${index + 1}. katılımcının e-posta adresini kontrol et.`;
    const hasSpecial = member.specialCondition.length > 0 && !/^yok[.!]?$/i.test(member.specialCondition);
    if (hasSpecial && !member.specialConditionConsent) errors[`${prefix}.specialConditionConsent`] = `${index + 1}. katılımcının alerji/özel durum bilgisi için ayrı açık rıza gerekli.`;
    if (hasSpecial && member.specialConditionConsent) member.specialConditionConsentAt = new Date().toISOString();
    if (!hasSpecial) { member.specialCondition = ''; member.specialConditionConsent = false; }
    return member;
  });

  const delegationName = applicationType === 'delegation' ? clean(body.delegationName, 120) : '';
  const experience = clean(body.experience, 3000);
  const motivationLetter = clean(body.motivationLetter, 10000);
  const motivationWordCount = countWords(motivationLetter);
  const prExpectations = clean(body.prExpectations, 1800);
  const privacyNoticeAcknowledged = body.privacyNoticeAcknowledged === true;
  const guardianProcessAcknowledged = body.guardianProcessAcknowledged === true;

  if (applicationType === 'delegation' && delegationName.length < 2) errors.delegationName = 'Delegasyon adını yaz.';
  if (!experience || experience.length < 2) errors.experience = 'Önceki girişimcilik etkinliği deneyimini yaz. Deneyimin yoksa “Henüz katılmadım” yazabilirsin.';
  if (motivationWordCount < MIN_MOTIVATION_WORDS) errors.motivationLetter = `Motivasyon mektubu en az ${MIN_MOTIVATION_WORDS} kelime olmalı. Şu anda ${motivationWordCount} kelime var.`;
  if (prExpectations.length < 2) errors.prExpectations = 'PR ekibinden beklentilerini yaz.';
  if (!privacyNoticeAcknowledged) errors.privacyNoticeAcknowledged = 'KVKK Aydınlatma Metni okundu kutusu işaretlenmelidir.';
  if (!guardianProcessAcknowledged) errors.guardianProcessAcknowledged = '18 yaşından küçük katılımcılar için veli/yasal temsilci sürecinin tamamlandığını onaylamalısın.';

  const first = members[0] || {};
  const item = {
    event: 'mindon',
    applicationType,
    delegationName,
    members,
    memberCount: members.length,
    fullName: first.fullName || '',
    phone: first.phone || '',
    email: first.email || '',
    school: first.school || '',
    grade: first.grade || '',
    experience,
    motivationLetter,
    motivationWordCount,
    prExpectations,
    privacyNoticeAcknowledged,
    guardianProcessAcknowledged
  };
  return { item, errors };
}

function requireAdmin(req, res) {
  if (!adminAccessIsEnabled()) {
    send(res, 503, { error: 'Yönetim paneli için en az 24 karakterli ADMIN_PASSWORD ve 64 karakter hex DATA_ENCRYPTION_KEY gerekir.' });
    return false;
  }
  if (!isAdmin(req)) {
    if (!hitRateLimit(req, 'admin-fail', 8, 15 * 60 * 1000)) {
      send(res, 429, { error: 'Çok fazla hatalı giriş denemesi. Daha sonra tekrar dene.' });
      return false;
    }
    send(res, 401, { error: 'Yönetici parolası hatalı.' });
    return false;
  }
  return true;
}

async function scrubBackupFiles({ id = null, createdBefore = null } = {}) {
  const dir = await ensureBackupDir();
  const names = await fs.promises.readdir(dir).catch(() => []);
  const pattern = /^applications-(?:latest|auto-\d{8}-\d{6}-\d{3}|manual-\d{8}-\d{6}-\d{3}|predelete-\d{8}-\d{6}-\d{3}|pre-restore-\d{8}-\d{6}-\d{3}|migration-\d{8}-\d{6}-\d{3})\.sqlite$/;
  for (const name of names.filter(value => pattern.test(value))) {
    const file = path.join(dir, name);
    let backupDb = null;
    try {
      backupDb = new DatabaseSync(file);
      backupDb.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE;');
      if (id) backupDb.prepare('DELETE FROM applications WHERE id=?').run(id);
      if (createdBefore) backupDb.prepare('DELETE FROM applications WHERE created_at < ?').run(createdBefore);
      backupDb.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE);');
      backupDb.prepare('PRAGMA journal_mode=DELETE').get();
      backupDb.close();
      backupDb = null;
      await fs.promises.rm(`${file}-wal`, { force: true }).catch(() => {});
      await fs.promises.rm(`${file}-shm`, { force: true }).catch(() => {});
      await fs.promises.rm(`${file}-journal`, { force: true }).catch(() => {});
      await verifyDatabaseFile(file);
    } catch (error) {
      if (backupDb) {
        try { backupDb.exec('ROLLBACK'); } catch {}
        try { backupDb.close(); } catch {}
      }
      // A backup that cannot be checked/scrubbed is deleted rather than retaining data past a purge request.
      await fs.promises.rm(file, { force: true }).catch(() => {});
      await fs.promises.rm(`${file}-wal`, { force: true }).catch(() => {});
      await fs.promises.rm(`${file}-shm`, { force: true }).catch(() => {});
      await fs.promises.rm(`${file}-journal`, { force: true }).catch(() => {});
      try { await fs.promises.access(file); throw new Error(`Yedek güvenli biçimde temizlenemedi: ${name}`); }
      catch (accessError) { if (accessError.code !== 'ENOENT') throw accessError; }
      console.warn(`Kontrol edilemeyen yedek kaldırıldı: ${name} (${error.message})`);
    }
  }
}

async function eraseApplicationEverywhere(id) {
  if (supabase) return supabase.remove(id);
  return withWriteLock(async () => {
    const exists = db.prepare('SELECT 1 AS found FROM applications WHERE id=?').get(id);
    // Remove every retained copy first; if the cleanup cannot be completed, do not report erasure.
    await scrubBackupFiles({ id });
    if (exists) {
      transaction(() => db.prepare('DELETE FROM applications WHERE id=?').run(id));
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    }
    await protectDatabaseFiles();
    try { await createDatabaseBackup('latest'); }
    catch (error) { console.error('Tam silme uygulandı ancak güncel yedek üretilemedi:', error.message); }
    return Boolean(exists);
  });
}

async function purgeExpiredApplications() {
  const config = readLegalConfig();
  const daysAfterEvent = Number.isInteger(config.retentionDaysAfterEvent) ? Math.max(1, Math.min(365, config.retentionDaysAfterEvent)) : 30;
  if (!storageIsReady()) return;
  const eventEnds = {
    mindon: new Date('2027-03-20T19:30:00+03:00').getTime(),
    beeyond: new Date('2027-05-08T19:30:00+03:00').getTime()
  };
  if (supabase) {
    for (const [event, endsAt] of Object.entries(eventEnds)) {
      if (Date.now() <= endsAt + daysAfterEvent * 86400000) continue;
      const removed = await supabase.removeEvent(event);
      if (removed) console.log(`${removed} eski ${event} başvurusu, etkinlik bitişinden ${daysAfterEvent} gün sonra silindi.`);
    }
    return;
  }
  return withWriteLock(async () => {
    const rows = db.prepare('SELECT id,event,created_at FROM applications').all();
    const expired = rows.filter(row => eventEnds[row.event] && Date.now() > eventEnds[row.event] + daysAfterEvent * 86400000);
    if (!expired.length) return;
    for (const row of expired) await scrubBackupFiles({ id: row.id });
    transaction(() => {
      const remove = db.prepare('DELETE FROM applications WHERE id=?');
      for (const row of expired) remove.run(row.id);
    });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    await protectDatabaseFiles();
    try { await createDatabaseBackup('latest'); }
    catch (error) { console.error('Saklama süresi temizlendi ancak anlık yedek güncellenemedi:', error.message); }
    console.log(`${expired.length} eski başvuru, etkinlik bitişinden ${daysAfterEvent} gün sonra veritabanı ve yedeklerden temizlendi.`);
  });
}

function databaseStatus() {
  const integrity = db.prepare('PRAGMA integrity_check').get();
  const count = Number(db.prepare('SELECT COUNT(*) AS count FROM applications').get().count);
  const latest = path.join(BACKUP_DIR, 'applications-latest.sqlite');
  let latestBackup = null;
  try {
    const stat = fs.statSync(latest);
    latestBackup = { createdAt: stat.mtime.toISOString(), bytes: stat.size };
  } catch {}
  return {
    engine: 'SQLite',
    databaseFile: DATABASE_FILE,
    journalMode: 'WAL',
    synchronous: 'FULL',
    integrity: integrity ? integrity.integrity_check : 'unknown',
    applications: count,
    backupDirectory: BACKUP_DIR,
    latestBackup,
    backupRetentionDays: BACKUP_RETENTION_DAYS
  };
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/application-settings' && req.method === 'GET') {
    const settings = getApplicationSettings();
    return send(res, 200, { technicallyEnabled: applicationIntakeIsEnabled(), ...settings });
  }
  if (url.pathname === '/api/site-status' && req.method === 'GET') return send(res, 200, siteStatus());

  if (url.pathname === '/api/schools/status' && req.method === 'GET') {
    return send(res, 200, schoolDirectoryStatus());
  }

  if (url.pathname === '/api/schools' && req.method === 'GET') {
    const query = clean(url.searchParams.get('q'), 80);
    if (query.length < 2) return send(res, 200, { schools: [], ...schoolDirectoryStatus() });
    if (!hitRateLimit(req, 'school-search', 120, 60 * 1000)) return send(res, 429, { error: 'Okul araması için kısa bir süre bekle.' });
    if (CLOUD) return send(res, 200, { schools: [], ...schoolDirectoryStatus() });
    try {
      const schools = searchLocalHighSchools(query);
      return send(res, 200, { schools, ...schoolDirectoryStatus(), sourceMode: 'local-sqlite' });
    } catch (error) {
      console.error('Yerel lise listesi aranamadı:', error.message);
      return send(res, 500, { error: 'Yerel okul listesi aranamadı. Okul adını elle yazabilirsin.' });
    }
  }

  if (url.pathname === '/api/public-roster' && req.method === 'GET') {
    const config = readLegalConfig();
    if (config.publicRosterEnabled !== true) {
      return send(res, 404, { error: 'Yönetim ve etkinlik kadrosu yayında değil.' });
    }
    try {
      const roster = JSON.parse(await fs.promises.readFile(path.join(__dirname, 'roster-content.json'), 'utf8'));
      return send(res, 200, roster);
    } catch (error) {
      console.error('Yönetim kadrosu verisi okunamadı:', error.message);
      return send(res, 500, { error: 'Yönetim kadrosu yüklenemedi.' });
    }
  }

  if (url.pathname === '/api/applications' && req.method === 'POST') {
    const legalConfig = readLegalConfig();
    if (!applicationIntakeIsEnabled(legalConfig)) return send(res, 503, { error: 'Başvuru sistemi şu anda hazır değil. Lütfen daha sonra tekrar dene.' });
    const settings = getApplicationSettings();
    if (!settings.isOpen) return send(res, 403, { error: 'Başvurular 10 Ocak 2027’de açılıyor.' });
    if (!hitRateLimit(req, 'apply', 100, 10 * 60 * 1000)) return send(res, 429, { error: 'Çok sık başvuru gönderildi. Bir süre sonra tekrar dene.' });
    let body;
    try { body = await parseBody(req); }
    catch (error) { return send(res, error.status || 400, { error: error.message }); }
    if (clean(body.website, 200)) return send(res, 200, { ok: true, message: 'İsteğin alındı.' });
    const { item, errors } = validateApplication(body, legalConfig);
    if (Object.keys(errors).length) return send(res, 400, { error: 'Lütfen form alanlarını kontrol et.', fields: errors });
    const now = new Date();
    const record = {
      id: crypto.randomUUID(), ...item,
      status: 'Yeni',
      pricePhase: 'normal',
      feePerPerson: settings.feesPerPerson[item.applicationType],
      feeAmount: settings.feesPerPerson[item.applicationType] * item.memberCount,
      feeCurrency: settings.currency,
      privacyNoticeVersion: legalConfig.privacyNoticeVersion,
      privacyNoticeAcknowledged: true,
      privacyNoticeAcknowledgedAt: now.toISOString(),
      guardianProcessAcknowledgedAt: now.toISOString(),
      createdAt: now.toISOString()
    };
    try {
      await insertApplication(record);
      return send(res, 201, { ok: true, message: 'Başvurun kaydedildi. Bu mesaj başvurunun kabul edildiği anlamına gelmez; sonuçlar organizasyon ekibi tarafından bildirilecektir.' });
    } catch (error) {
      console.error('Başvuru kaydı yazılamadı:', error.message);
      return send(res, 500, { error: 'Başvurun şu anda güvenli biçimde kaydedilemedi. Lütfen daha sonra tekrar dene.' });
    }
  }

  if (url.pathname === '/api/cron/purge' && req.method === 'GET') {
    const secret = process.env.CRON_SECRET || '';
    if (secret.length < 16 || req.headers.authorization !== `Bearer ${secret}`) return send(res, 401, { error: 'Yetkisiz.' });
    await purgeExpiredApplications();
    return send(res, 200, { ok: true });
  }

  if (url.pathname.startsWith('/api/admin/')) {
    if (!requireAdmin(req, res)) return true;
    if (CLOUD && url.pathname === '/api/admin/database' && req.method === 'GET') return send(res, 200, { engine: 'Supabase' });
    if (CLOUD && url.pathname === '/api/admin/backups' && req.method === 'GET') return send(res, 200, { backups: [] });
    if (CLOUD && /^\/api\/admin\/(?:backups|schools)/.test(url.pathname)) return send(res, 405, { error: 'Bu işlem yalnızca bilgisayarda çalışan sürümde var.' });
    if (url.pathname === '/api/admin/schools/sync' && req.method === 'POST') {
      if (schoolSyncPromise) return send(res, 202, { ok: true, message: 'Okul listesi zaten güncelleniyor.', ...schoolDirectoryStatus() });
      const result = await syncMebSchoolDirectory({ force: true });
      if (result.error) return send(res, 502, { error: 'Okul listesi güncellenemedi. Mevcut çevrimdışı liste korundu.', ...schoolDirectoryStatus() });
      return send(res, 200, { ok: true, message: `${result.count} lise kaydı güncellendi.`, ...schoolDirectoryStatus() });
    }
    if (url.pathname === '/api/admin/applications' && req.method === 'GET') {
      try { return send(res, 200, { applications: await readApplications() }); }
      catch (error) { console.error('Başvurular okunamadı:', error.message); return send(res, 500, { error: 'Başvurular okunamadı. DATA_ENCRYPTION_KEY değerini kontrol et.' }); }
    }
    if (url.pathname === '/api/admin/database' && req.method === 'GET') {
      try { return send(res, 200, databaseStatus()); }
      catch (error) { console.error('Veritabanı kontrolü başarısız:', error.message); return send(res, 500, { error: 'Veritabanı kontrol edilemedi.' }); }
    }
    if (url.pathname === '/api/admin/backups' && req.method === 'GET') {
      try { return send(res, 200, { backups: await listBackups() }); }
      catch (error) { console.error('Yedekler listelenemedi:', error.message); return send(res, 500, { error: 'Yedekler listelenemedi.' }); }
    }
    if (url.pathname === '/api/admin/backups' && req.method === 'POST') {
      try {
        const result = await withWriteLock(() => createDatabaseBackup('manual'));
        return send(res, 201, { ok: true, backup: result });
      } catch (error) { console.error('Manuel yedek oluşturulamadı:', error.message); return send(res, 500, { error: 'Yedek oluşturulamadı.' }); }
    }
    if (url.pathname === '/api/admin/backups/restore' && req.method === 'POST') {
      let body;
      try { body = await parseBody(req); }
      catch (error) { return send(res, error.status || 400, { error: error.message }); }
      try {
        const restored = await withWriteLock(() => restoreDatabaseBackup(body.fileName));
        return send(res, 200, { ok: true, restored });
      } catch (error) { console.error('Yedekten geri yükleme başarısız:', error.message); return send(res, 400, { error: error.message || 'Yedek geri yüklenemedi.' }); }
    }
    const eraseMatch = url.pathname.match(/^\/api\/admin\/applications\/([a-f0-9-]{36})\/erase$/i);
    if (eraseMatch && req.method === 'POST') {
      try {
        const erased = await eraseApplicationEverywhere(eraseMatch[1]);
        return erased ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Başvuru bulunamadı.' });
      } catch (error) {
        console.error('Tam silme işlemi başarısız:', error.message);
        return send(res, 500, { error: 'Kayıt tüm kopyalardan güvenli biçimde silinemedi. Veritabanı değişmeden bırakıldı veya hata için yedek klasörünü kontrol et.' });
      }
    }
    const match = url.pathname.match(/^\/api\/admin\/applications\/([a-f0-9-]{36})$/i);
    if (match && req.method === 'PATCH') {
      let body;
      try { body = await parseBody(req); }
      catch (error) { return send(res, error.status || 400, { error: error.message }); }
      const allowed = ['Ön kayıt', 'Yeni', 'İnceleniyor', 'Kabul edildi', 'Reddedildi'];
      if (!allowed.includes(body.status)) return send(res, 400, { error: 'Geçersiz başvuru durumu.' });
      try {
        const found = await changeApplicationStatus(match[1], body.status);
        return found ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Başvuru bulunamadı.' });
      } catch (error) { console.error('Durum güncellenemedi:', error.message); return send(res, 500, { error: 'Durum güncellenemedi.' }); }
    }
    if (match && req.method === 'DELETE') {
      try {
        const found = await deleteApplication(match[1]);
        return found ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Başvuru bulunamadı.' });
      } catch (error) { console.error('Başvuru silinemedi:', error.message); return send(res, 500, { error: 'Başvuru silinemedi.' }); }
    }
    return send(res, 405, { error: 'Bu yönetim işlemi desteklenmiyor.' });
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch { return send(res, 400, 'Bad Request', 'text/plain; charset=utf-8'); }

  if (url.pathname === '/healthz') return send(res, 200, { ok: true, database: storageIsReady() });

  if (url.pathname.startsWith('/api/')) {
    try {
      const handled = await handleApi(req, res, url);
      if (!handled && !res.writableEnded) send(res, 404, { error: 'API adresi bulunamadı.' });
    } catch (error) {
      console.error('API hatası:', error.message);
      if (!res.writableEnded) send(res, 500, { error: 'Sunucu hatası.' });
    }
    return;
  }

  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch { return send(res, 400, 'Bad Request', 'text/plain; charset=utf-8'); }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin') pathname = '/admin.html';
  if (pathname === '/privacy') pathname = '/privacy.html';
  const target = path.resolve(ROOT, `.${pathname}`);
  if (!target.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  fs.readFile(target, (err, data) => {
    if (err) return send(res, err.code === 'ENOENT' ? 404 : 500, err.code === 'ENOENT' ? 'Sayfa bulunamadı.' : 'Sunucu hatası.', 'text/plain; charset=utf-8');
    const ext = path.extname(target).toLowerCase();
    const extra = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=86400'
    };
    if (pathname === '/admin.html') extra['X-Robots-Tag'] = 'noindex, nofollow, noarchive';
    const etag = `"${crypto.createHash('sha256').update(data).digest('base64url').slice(0, 27)}"`;
    extra.ETag = `W/${etag}`;
    if (COMPRESSIBLE.has(ext)) extra.Vary = 'Accept-Encoding';
    if (String(req.headers['if-none-match'] || '').includes(etag)) {
      res.writeHead(304, securityHeaders(extra));
      return res.end();
    }
    const finish = body => { res.writeHead(200, securityHeaders(extra)); res.end(body); };
    const acceptsGzip = /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:\s*,|\s*$))/i.test(String(req.headers['accept-encoding'] || ''));
    if (!COMPRESSIBLE.has(ext) || !acceptsGzip || data.length < 1024) return finish(data);
    const kept = compressedFiles.get(target);
    if (kept?.etag === etag) { extra['Content-Encoding'] = 'gzip'; return finish(kept.body); }
    zlib.gzip(data, { level: 9 }, (error, body) => {
      if (error) return finish(data);
      compressedFiles.set(target, { etag, body });
      extra['Content-Encoding'] = 'gzip';
      finish(body);
    });
  });
});

async function shutdown(signal) {
  console.log(`${signal} alındı; veritabanı güvenli kapatılıyor...`);
  clearInterval(rateLimitCleanupTimer);
  clearInterval(retentionTimer);
  clearInterval(backupTimer);
  server.close(async () => {
    try {
      if (db) {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        db.close();
      }
      console.log('Veritabanı kapatıldı.');
      process.exit(0);
    } catch (error) {
      console.error('Veritabanı kapatılırken hata:', error.message);
      process.exit(1);
    }
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

const rateLimitCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, times] of rateLimits.entries()) {
    const recent = times.filter(time => now - time < 15 * 60 * 1000);
    if (recent.length) rateLimits.set(key, recent);
    else rateLimits.delete(key);
  }
}, 5 * 60 * 1000);
rateLimitCleanupTimer.unref();

const retentionTimer = setInterval(() => purgeExpiredApplications().catch(error => console.error('Saklama süresi temizliği hatası:', error.message)), 6 * 60 * 60 * 1000);
retentionTimer.unref();

const backupTimer = setInterval(async () => {
  if (CLOUD) return;
  try { await withWriteLock(() => createDatabaseBackup('auto')); }
  catch (error) { console.error('Otomatik veritabanı yedeği alınamadı:', error.message); }
}, BACKUP_INTERVAL_MS);
backupTimer.unref();

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function ensureCampusPhotoAssets() {
  if (CLOUD || process.env.SKIP_CAMPUS_IMAGE_DOWNLOAD === '1') return;
  const assetsDir = path.join(ROOT, 'assets');
  await fs.promises.mkdir(assetsDir, { recursive: true });
  const remoteAssets = [
    { file: 'campus-courtyard.webp', url: 'https://cafu1107.github.io/itumtal/assets/img/avlu-1200.webp' },
    { file: 'campus-corridor.webp', url: 'https://cafu1107.github.io/itumtal/assets/img/koridor-681.webp' }
  ];
  for (const asset of remoteAssets) {
    const target = path.join(assetsDir, asset.file);
    try {
      const existing = await fs.promises.readFile(target).catch(() => null);
      if (existing && existing.length > 5000 && existing.toString('ascii', 0, 4) === 'RIFF' && existing.toString('ascii', 8, 12) === 'WEBP') continue;
      const response = await fetch(asset.url, { headers: { 'user-agent': 'Mozilla/5.0 ITUMTAL-site-assets/1.0', 'accept': 'image/webp,image/*,*/*;q=0.8' }, signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 5000 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Dosya geçerli WebP değil.');
      const temporary = `${target}.tmp`;
      await fs.promises.writeFile(temporary, bytes, { mode: 0o644 });
      await fs.promises.rename(temporary, target);
      console.log(`Yeni İTÜ MTAL kampüs fotoğrafı yerel olarak kaydedildi: ${asset.file}`);
    } catch (error) {
      console.warn(`Kampüs fotoğrafı indirilemedi (${asset.file}): ${error.message}. Yerel mevcut fotoğraflar kullanılacak.`);
    }
  }
}

initializeDatabase().then(async () => {
  await ensureCampusPhotoAssets();
  server.listen(PORT, HOST, () => {
    console.log('Okul fotoğrafları yerel asset dosyalarından sunuluyor; görsel görüntülemek için dış bağlantı gerekmez.');
    console.log(`İTÜ MTAL Girişimcilik Kulübü sitesi: http://${HOST}:${PORT}`);
    console.log(CLOUD ? `Veritabanı: Supabase (${supabase ? 'bağlantı bilgileri tanımlı' : 'SUPABASE_URL ve SUPABASE_SECRET_KEY eksik'})` : `Veritabanı: SQLite (${DATABASE_FILE}) | WAL + FULL synchronous`);
    if (!CLOUD) console.log(`Yedek klasörü: ${BACKUP_DIR} | Yedek kopyası saklama: ${BACKUP_RETENTION_DAYS} gün | Otomatik yedek: 6 saatte bir`);
    console.log(`MindOn’27 başvuruları: ${applicationIntakeIsEnabled() ? (getApplicationSettings().isOpen ? 'AÇIK' : '10 Ocak 2027’de açılacak') : 'KAPALI (parola/şifreleme anahtarı/veritabanı kontrol edilmeli)'}`);
    console.log(`Yönetim paneli: ${adminAccessIsEnabled() ? 'PAROLA İLE KORUNUYOR' : 'KAPALI (parola veya şifreleme anahtarı eksik)'}`);
    console.warn('Bilgi: Okul yönetiminin başvuru formu için resmî onayı bulunmadığı site üzerinde açıkça belirtilir. Başvuru sayfasındaki KVKK bilgilendirmesini okuyun.');
    if (ADMIN_PASSWORD.length < 24) console.warn('Bilgi: Yönetim paneli için en az 24 karakterli ADMIN_PASSWORD gerekir.');
    if (!DATA_ENCRYPTION_KEY) console.warn('Bilgi: Başvuru verileri için 64 karakter hex DATA_ENCRYPTION_KEY gerekir.');
    if (CLOUD) return;
    const schoolCount = getSchoolDirectoryCount();
    if (schoolCount > 0) {
      console.log(`Çevrimdışı lise listesi: ${schoolCount.toLocaleString('tr-TR')} kayıt hazır.`);
    } else {
      console.log('Çevrimdışı lise listesi bulunamadı; MEB dizini ilk kez yerel veritabanına aktarılıyor. İlk aktarım için internet gerekir.');
      void syncMebSchoolDirectory();
    }
  });
}).catch(error => {
  console.error('GÜVENLİK NEDENİYLE SUNUCU BAŞLATILMADI:', error.message);
  process.exitCode = 1;
});
