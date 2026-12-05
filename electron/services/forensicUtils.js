const fs = require('fs');
const crypto = require('crypto');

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
 * Parser de fechas forense tolerante a formato ISO DB y formato WhatsApp (D/M/YYYY HH:MM).
 */
function parseArgDate(dateStr) {
  if (!dateStr) return 0;
  try {
    const cleanStr = String(dateStr).replace(/\n/g, ' ').replace(',', '').trim();

    // 1. Formato DB: YYYY-MM-DD HH:MM:SS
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

    // 2. Formato Argentino/WhatsApp: D/M/YYYY HH:MM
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

    // 3. Fallback nativo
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
  parseArgDate,
  filterMessages,
};
