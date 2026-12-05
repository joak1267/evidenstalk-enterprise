const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Calcula el Hash SHA-256 de un archivo por stream (Cadena de Custodia).
 */
function calculateFileHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);

    stream.on('data', (data) => hash.update(data));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

/**
 * Verifica la cadena de custodia re-calculando el SHA-256 del archivo fuente
 * y comparándolo en tiempo constante contra el hash registrado al importar.
 */
async function verifyFileIntegrity(filePath, expectedHash) {
  const actualHash = await calculateFileHash(filePath);
  const expectedBuf = Buffer.from(String(expectedHash || '').toLowerCase(), 'utf8');
  const actualBuf = Buffer.from(actualHash.toLowerCase(), 'utf8');
  const intact =
    expectedBuf.length === actualBuf.length &&
    expectedBuf.length === 64 &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);

  return {
    intact,
    status: intact ? 'ÍNTEGRO' : 'ALTERADO',
    expectedHash: String(expectedHash || '').toLowerCase(),
    actualHash,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Valida que una ruta de entrada dentro de un .zip no escape del directorio destino (anti-Zip Slip).
 */
function assertSafeZipEntryPath(destDir, entryName) {
  const normalized = String(entryName || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Zip Slip bloqueado (ruta absoluta): ${entryName}`);
  }
  const resolvedBase = path.resolve(destDir);
  const resolvedTarget = path.resolve(resolvedBase, normalized);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error(`Zip Slip bloqueado (path traversal): ${entryName}`);
  }
  return resolvedTarget;
}

/**
 * Extrae un archivo .zip de exportación de WhatsApp (métodos Store 0 y Deflate 8)
 * sin dependencias externas, con protección anti-Zip Slip y límite anti-Zip Bomb.
 */
function safeExtractZip(zipPath, destDir, maxTotalBytes = 250 * 1024 * 1024) {
  const buf = fs.readFileSync(zipPath);
  fs.mkdirSync(destDir, { recursive: true });

  // Buscar End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Archivo ZIP inválido o corrupto (EOCD no encontrado).');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let cursor = cdOffset;
  let totalExtracted = 0;
  const extractedFiles = [];

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Cabecera de directorio central ZIP inválida.');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const entryName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    const targetPath = assertSafeZipEntryPath(destDir, entryName);
    if (entryName.endsWith('/') || entryName.endsWith('\\')) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (totalExtracted + uncompSize > maxTotalBytes) {
      throw new Error(`Límite de seguridad anti-Zip Bomb excedido (${maxTotalBytes} bytes).`);
    }

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Cabecera local inválida para ${entryName}.`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);

    let fileData;
    if (method === 0) {
      fileData = rawSlice;
    } else if (method === 8) {
      fileData = zlib.inflateRawSync(rawSlice);
    } else {
      throw new Error(`Método de compresión ZIP no soportado (${method}) en ${entryName}.`);
    }

    totalExtracted += fileData.length;
    if (totalExtracted > maxTotalBytes) {
      throw new Error(`Límite de seguridad anti-Zip Bomb excedido (${maxTotalBytes} bytes).`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, fileData);
    extractedFiles.push(targetPath);
  }

  return extractedFiles;
}

/**
 * Parser de fechas forense tolerante a formato ISO DB y formato WhatsApp (D/M/YYYY HH:MM).
 */
function parseArgDate(dateStr) {
  if (!dateStr) return 0;
  try {
    const cleanStr = String(dateStr).replace(/\n/g, ' ').replace(',', '').trim();

    const isoMatch = cleanStr.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):?(\d{2})?/);
    if (isoMatch) {
      return new Date(
        parseInt(isoMatch[1], 10),
        parseInt(isoMatch[2], 10) - 1,
        parseInt(isoMatch[3], 10),
        parseInt(isoMatch[4], 10),
        parseInt(isoMatch[5], 10),
        parseInt(isoMatch[6] || '0', 10)
      ).getTime();
    }

    const argMatch = cleanStr.match(
      /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})[ ,]*(\d{1,2})?:?(\d{1,2})?:?(\d{1,2})?/
    );
    if (argMatch) {
      const d = parseInt(argMatch[1], 10);
      const m = parseInt(argMatch[2], 10) - 1;
      let y = parseInt(argMatch[3], 10);
      if (y < 100) y += 2000;
      const hr = parseInt(argMatch[4] || '0', 10);
      const min = parseInt(argMatch[5] || '0', 10);
      const sec = parseInt(argMatch[6] || '0', 10);
      return new Date(y, m, d, hr, min, sec).getTime();
    }

    return new Date(cleanStr).getTime() || 0;
  } catch {
    return 0;
  }
}

/**
 * Filtra y ordena mensajes de forma pura y segura (anti-ReDoS y anti-XSS en resaltado).
 */
function filterMessages(messages, caseInfo = {}) {
  let processedMessages = [...messages].sort(
    (a, b) => parseArgDate(a.timestamp) - parseArgDate(b.timestamp)
  );

  const mode = caseInfo.mode || 'all';

  if (mode === 'single_day' && caseInfo.singleDate) {
    const [y, m, d] = caseInfo.singleDate.split('-');
    processedMessages = processedMessages.filter((msg) => {
      const t = parseArgDate(msg.timestamp);
      if (!t) return false;
      const dObj = new Date(t);
      return (
        dObj.getFullYear() === parseInt(y, 10) &&
        dObj.getMonth() === parseInt(m, 10) - 1 &&
        dObj.getDate() === parseInt(d, 10)
      );
    });
  } else if (mode === 'date_range' && caseInfo.startDate && caseInfo.endDate) {
    const startT = new Date(`${caseInfo.startDate}T00:00:00`).getTime();
    const endT = new Date(`${caseInfo.endDate}T23:59:59`).getTime();
    processedMessages = processedMessages.filter((msg) => {
      const t = parseArgDate(msg.timestamp);
      return t >= startT && t <= endT;
    });
  } else if (mode === 'keyword' && caseInfo.keyword) {
    const kw = String(caseInfo.keyword).toLowerCase();
    const safeKeywordPattern = escapeRegExp(escapeHtml(caseInfo.keyword));
    const regex = new RegExp(`(${safeKeywordPattern})`, 'gi');

    processedMessages = processedMessages
      .filter((msg) => msg.content_text && msg.content_text.toLowerCase().includes(kw))
      .map((msg) => ({
        ...msg,
        content_text: escapeHtml(msg.content_text).replace(
          regex,
          '<mark style="background-color: #fef08a; padding: 0 2px; border-radius: 2px;">$1</mark>'
        ),
      }));
  } else if (mode === 'evidence') {
    const evidenceIds = new Set();
    const contextIds = new Set();
    for (let i = 0; i < processedMessages.length; i++) {
      if (processedMessages[i].is_evidence) {
        evidenceIds.add(processedMessages[i].id);
        for (
          let j = Math.max(0, i - 2);
          j <= Math.min(processedMessages.length - 1, i + 2);
          j++
        ) {
          contextIds.add(processedMessages[j].id);
        }
      }
    }
    processedMessages = processedMessages
      .filter((msg) => contextIds.has(msg.id))
      .map((msg) => ({ ...msg, is_context_only: !evidenceIds.has(msg.id) }));
  } else if (mode === 'media') {
    processedMessages = processedMessages.filter(
      (msg) => msg.media_type && msg.media_type !== 'text'
    );
  }

  return processedMessages;
}

module.exports = {
  escapeRegExp,
  escapeHtml,
  calculateFileHash,
  verifyFileIntegrity,
  assertSafeZipEntryPath,
  safeExtractZip,
  parseArgDate,
  filterMessages,
};
