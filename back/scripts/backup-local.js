/*
  Script: backup-local.js
  Uso:
    node scripts/backup-local.js
    node scripts/backup-local.js --out="D:\Backups\OTIS-Fismet\mi-backup"
    node scripts/backup-local.js --concurrency=6 --force
    node scripts/backup-local.js --dry-run

  Realiza un backup local (SOLO LECTURA en MongoDB y R2):
    - Exporta todos los bloques a bloques.json
    - Genera un índice reportes.csv compatible con Excel (UTF-8 con BOM)
    - Descarga todas las imágenes ordenadas en:
        <destino>/<YYYY-MM-DD>_<departamento>_<nombreCliente>/<codigoEquipo>/01_<archivo>
    - Registra resumen.json y errores.txt (si hubo fallos)
*/

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const https = require('https');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const Bloque = require('../models/MongoModelo');

const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};

function parseArgs(argv) {
  const today = new Date().toISOString().slice(0, 10);
  const options = {
    outDir: process.env.BACKUP_DIR || path.join('D:', 'Backups', 'OTIS-Fismet', today),
    concurrency: 5,
    dryRun: false,
    force: false,
  };

  for (const arg of argv) {
    if (arg.startsWith('--out=')) {
      options.outDir = arg.slice('--out='.length).trim().replace(/^["']|["']$/g, '');
    } else if (arg.startsWith('--concurrency=')) {
      const parsed = Number.parseInt(arg.slice('--concurrency='.length), 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 16) {
        options.concurrency = parsed;
      }
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    }
  }

  return options;
}

function sanitizeName(raw, fallback = 'sin-nombre', maxLength = 80) {
  let clean = String(raw || '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  if (!clean) clean = fallback;
  if (RESERVED_WINDOWS_NAMES.test(clean)) clean = `_${clean}`;
  if (clean.length > maxLength) {
    clean = clean.slice(0, maxLength).replace(/[. ]+$/g, '');
  }
  return clean || fallback;
}

function sanitizeFilename(raw, fallbackExt = '.jpg', maxLength = 100) {
  const decoded = safeDecode(raw);
  const base = path.basename(decoded || '');
  const extMatch = base.match(/(\.[a-zA-Z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : fallbackExt;
  const stemRaw = extMatch ? base.slice(0, -extMatch[1].length) : base;
  const maxStem = Math.max(10, maxLength - ext.length);
  const stem = sanitizeName(stemRaw, 'imagen', maxStem);
  return `${stem}${ext}`;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value || ''));
  } catch {
    return String(value || '');
  }
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getBlockCreatedDate(bloque) {
  const rawDate =
    bloque?.createdAt ||
    (bloque?._id && typeof bloque._id.getTimestamp === 'function'
      ? bloque._id.getTimestamp()
      : null);
  if (!rawDate) return null;
  const parsed = new Date(rawDate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getBlockDatePrefix(bloque) {
  const date = getBlockCreatedDate(bloque);
  return date ? date.toISOString().slice(0, 10) : 'sin-fecha';
}

function getUniqueDirName(baseName, id, usedSet) {
  let candidate = baseName;
  if (usedSet.has(candidate.toLowerCase())) {
    const suffix = String(id || '').slice(-6) || String(usedSet.size + 1);
    candidate = sanitizeName(`${baseName}_${suffix}`, baseName, 90);
  }
  let counter = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    candidate = `${baseName}_${counter++}`;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

function createR2Client() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    return null;
  }
  return new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
  });
}

function extractR2KeyCandidates(img) {
  const candidates = [];
  const publicBase = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  const url = String(img?.url || '').trim();
  const publicId = String(img?.public_id || '').trim().replace(/^\/+/, '');

  if (url && publicBase && url.startsWith(publicBase)) {
    const rel = safeDecode(url.slice(publicBase.length).split('?')[0].split('#')[0]).replace(/^\/+/, '');
    if (rel) candidates.push(rel);
  } else if (url && /r2\.cloudflarestorage\.com/i.test(url)) {
    try {
      const parsed = new URL(url);
      const rel = safeDecode(parsed.pathname).replace(/^\/+/, '');
      if (rel) candidates.push(rel);
    } catch {
      // ignorar URL inválida
    }
  }

  if (publicId && !/^https?:\/\//i.test(publicId) && !candidates.includes(publicId)) {
    candidates.push(publicId);
  }

  return candidates;
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function downloadFromR2(r2Client, key) {
  const res = await r2Client.send(
    new GetObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: key,
    })
  );
  const buffer = await streamToBuffer(res.Body);
  return { buffer, contentType: res.ContentType || '' };
}

function downloadFromUrl(url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 5) {
      return reject(new Error('Demasiadas redirecciones'));
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return reject(new Error(`URL inválida: ${url}`));
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(parsed, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, parsed).toString();
        return resolve(downloadFromUrl(nextUrl, redirectCount + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }

      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          buffer: Buffer.concat(chunks),
          contentType: String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
        });
      });
    });

    req.setTimeout(30000, () => {
      req.destroy(new Error('Timeout (30s)'));
    });
    req.on('error', reject);
  });
}

async function downloadImageWithFallback(r2Client, img) {
  const keys = r2Client ? extractR2KeyCandidates(img) : [];
  let lastError = null;

  for (const key of keys) {
    try {
      return await downloadFromR2(r2Client, key);
    } catch (err) {
      lastError = err;
    }
  }

  const url = String(img?.url || '').trim();
  if (url && /^https?:\/\//i.test(url)) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await downloadFromUrl(url);
      } catch (err) {
        lastError = err;
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 500 * attempt));
        }
      }
    }
  }

  throw lastError || new Error('No se pudo obtener la imagen (sin key R2 ni URL válida)');
}

function resolveTargetFile(folderPath, index, img, contentType) {
  const prefix = String(index + 1).padStart(2, '0');
  const rawName = (() => {
    const url = String(img?.url || '');
    if (url) {
      try {
        const base = path.basename(new URL(url).pathname);
        if (base) return base;
      } catch {
        // continuar al fallback
      }
    }
    return String(img?.public_id || `imagen-${index + 1}`);
  })();

  const inferredExt = MIME_TO_EXT[String(contentType || '').toLowerCase()] || '.jpg';
  const filename = sanitizeFilename(rawName, inferredExt);
  return path.join(folderPath, `${prefix}_${filename}`);
}

async function findExistingImage(folderPath, index, img) {
  const prefix = `${String(index + 1).padStart(2, '0')}_`;
  // Primero revisar el nombre esperado con extensión por defecto
  const expected = resolveTargetFile(folderPath, index, img, '');
  try {
    const stat = await fsp.stat(expected);
    if (stat.size > 0) return expected;
  } catch {
    // revisar si existe con otra extensión inferida por Content-Type
  }

  try {
    const files = await fsp.readdir(folderPath);
    const match = files.find((f) => f.startsWith(prefix) && !f.endsWith('.part'));
    if (match) {
      const fullPath = path.join(folderPath, match);
      const stat = await fsp.stat(fullPath);
      if (stat.size > 0) return fullPath;
    }
  } catch {
    // carpeta aún no existe
  }

  return null;
}

async function runWithConcurrency(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = cursor++;
      if (current >= items.length) return;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Uso: node scripts/backup-local.js [--out="D:\\Backups\\OTIS-Fismet\\fecha"] [--concurrency=5] [--force] [--dry-run]'
    );
    return;
  }

  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI no está definido en back/.env');
  }

  const startedAt = Date.now();
  const r2Client = createR2Client();

  console.log('=== Backup Local OTIS-Fismet ===');
  console.log(`Destino: ${options.outDir}`);
  console.log(`Concurrencia: ${options.concurrency} | Force: ${options.force} | Dry-run: ${options.dryRun}`);
  console.log(`Cloudflare R2 SDK: ${r2Client ? 'habilitado' : 'deshabilitado (solo HTTP)'}`);

  console.log('Conectando a MongoDB...');
  await mongoose.connect(process.env.MONGO_URI);

  try {
    const bloques = await Bloque.find().sort({ createdAt: 1 }).lean();
    console.log(`Bloques encontrados: ${bloques.length}`);

    const usedBlockDirs = new Set();
    const tasks = [];
    const csvRows = [
      [
        'bloqueId',
        'bloqueCreatedAt',
        'departamento',
        'nombreCliente',
        'reporteId',
        'fecha',
        'metrologo',
        'codigoEquipo',
        'observaciones',
        'cantidadImagenes',
        'carpetaLocal',
      ].join(','),
    ];

    for (const bloque of bloques) {
      const createdDate = getBlockCreatedDate(bloque);
      const createdDatePrefix = createdDate ? createdDate.toISOString().slice(0, 10) : 'sin-fecha';
      const createdAtIso = createdDate ? createdDate.toISOString() : '';
      const rawBlockName = `${createdDatePrefix}_${bloque.departamento || 'sin-departamento'}_${bloque.nombreCliente || 'sin-cliente'}`;
      const blockDirName = getUniqueDirName(
        sanitizeName(rawBlockName, 'bloque', 92),
        bloque._id,
        usedBlockDirs
      );

      const usedReportDirs = new Set();
      const reportes = Array.isArray(bloque.reportes) ? bloque.reportes : [];

      for (const reporte of reportes) {
        const reportDirName = getUniqueDirName(
          sanitizeName(reporte.codigoEquipo || `sin-codigo_${String(reporte._id).slice(-6)}`, 'equipo', 60),
          reporte._id,
          usedReportDirs
        );
        const relFolder = path.join(blockDirName, reportDirName);
        const absFolder = path.join(options.outDir, relFolder);
        const imagenes = Array.isArray(reporte.imagenesEquipo) ? reporte.imagenesEquipo : [];

        csvRows.push(
          [
            bloque._id,
            createdAtIso,
            bloque.departamento,
            bloque.nombreCliente,
            reporte._id,
            reporte.fecha ? new Date(reporte.fecha).toISOString() : '',
            reporte.metrologo,
            reporte.codigoEquipo,
            reporte.observaciones || '',
            imagenes.length,
            relFolder,
          ]
            .map(csvEscape)
            .join(',')
        );

        imagenes.forEach((img, idx) => {
          tasks.push({
            bloqueDir: blockDirName,
            reporteDir: reportDirName,
            codigoEquipo: reporte.codigoEquipo || '',
            folderPath: absFolder,
            index: idx,
            img,
          });
        });
      }
    }

    console.log(`Reportes totales: ${csvRows.length - 1}`);
    console.log(`Imágenes referenciadas: ${tasks.length}`);

    if (options.dryRun) {
      console.log('Modo --dry-run: no se escribieron archivos ni se descargaron imágenes.');
      return;
    }

    await fsp.mkdir(options.outDir, { recursive: true });

    const bloquesJsonPath = path.join(options.outDir, 'bloques.json');
    await fsp.writeFile(bloquesJsonPath, JSON.stringify(bloques, null, 2), 'utf8');
    console.log(`✓ Exportado: ${bloquesJsonPath}`);

    const csvPath = path.join(options.outDir, 'reportes.csv');
    await fsp.writeFile(csvPath, `\uFEFF${csvRows.join('\r\n')}\r\n`, 'utf8');
    console.log(`✓ Exportado: ${csvPath}`);

    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let totalBytes = 0;
    const errors = [];
    let processed = 0;

    await runWithConcurrency(tasks, options.concurrency, async (task) => {
      try {
        await fsp.mkdir(task.folderPath, { recursive: true });

        if (!options.force) {
          const existing = await findExistingImage(task.folderPath, task.index, task.img);
          if (existing) {
            skipped++;
            return;
          }
        }

        const { buffer, contentType } = await downloadImageWithFallback(r2Client, task.img);
        const targetPath = resolveTargetFile(task.folderPath, task.index, task.img, contentType);
        const partPath = `${targetPath}.part`;

        await fsp.writeFile(partPath, buffer);
        await fsp.rename(partPath, targetPath);

        downloaded++;
        totalBytes += buffer.length;
      } catch (err) {
        failed++;
        errors.push(
          `[${task.bloqueDir}/${task.reporteDir}] img#${task.index + 1} | url=${task.img?.url || ''} | public_id=${task.img?.public_id || ''} | error=${err.message || err}`
        );
      } finally {
        processed++;
        if (processed % 25 === 0 || processed === tasks.length) {
          console.log(
            `Progreso: ${processed}/${tasks.length} (descargadas: ${downloaded}, omitidas: ${skipped}, errores: ${failed})`
          );
        }
      }
    });

    if (errors.length > 0) {
      const errorsPath = path.join(options.outDir, 'errores.txt');
      await fsp.writeFile(errorsPath, `${errors.join('\r\n')}\r\n`, 'utf8');
      console.warn(`⚠ Se registraron ${errors.length} errores en: ${errorsPath}`);
    }

    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
    const resumen = {
      fecha: new Date().toISOString(),
      destino: options.outDir,
      bloques: bloques.length,
      reportes: csvRows.length - 1,
      imagenesTotales: tasks.length,
      descargadas: downloaded,
      omitidas: skipped,
      errores: failed,
      tamanoDescargadoMB: Number(totalMB),
      duracionSegundos: Number(durationSec),
    };

    const resumenPath = path.join(options.outDir, 'resumen.json');
    await fsp.writeFile(resumenPath, JSON.stringify(resumen, null, 2), 'utf8');

    console.log('=== Backup finalizado ===');
    console.log(`Bloques: ${resumen.bloques} | Reportes: ${resumen.reportes}`);
    console.log(`Imágenes -> descargadas: ${downloaded} (${totalMB} MB), omitidas: ${skipped}, errores: ${failed}`);
    console.log(`Duración: ${durationSec}s`);
    console.log(`Resumen: ${resumenPath}`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Error fatal en backup:', err);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  sanitizeName,
  sanitizeFilename,
  getBlockCreatedDate,
  getBlockDatePrefix,
  getUniqueDirName,
  extractR2KeyCandidates,
  csvEscape,
};
