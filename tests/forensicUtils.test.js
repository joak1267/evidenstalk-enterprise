const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const {
  escapeRegExp,
  escapeHtml,
  calculateFileHash,
  verifyFileIntegrity,
  assertSafeZipEntryPath,
  safeExtractZip,
  parseArgDate,
  filterMessages,
} = require('../electron/services/forensicUtils');

/** Helper para construir un .zip real (Deflate) en memoria para pruebas */
function createTestZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // Deflate
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compBuf);
    centralParts.push(central);
    offset += local.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

describe('eVidensTalk Forensic Utils', () => {
  it('parses ISO and Argentine/WhatsApp dates consistently for sorting', () => {
    const t1 = parseArgDate('14/02/2026, 09:30');
    const t2 = parseArgDate('2026-02-14 10:15:00');
    const t3 = parseArgDate('14/02/26 11:00');

    assert.ok(t1 > 0);
    assert.ok(t2 > t1);
    assert.ok(t3 > t2);
    assert.equal(parseArgDate(''), 0);
  });

  it('escapes regex metacharacters without crashing keyword search', () => {
    const messages = [
      { id: 1, timestamp: '2026-02-14 10:00:00', content_text: 'Transferencia de $500 (urgente)' },
      { id: 2, timestamp: '2026-02-14 10:05:00', content_text: 'Otro mensaje normal' },
    ];

    const filtered = filterMessages(messages, { mode: 'keyword', keyword: '$500 (urgente)' });
    assert.equal(filtered.length, 1);
    assert.ok(filtered[0].content_text.includes('<mark'));
    assert.ok(filtered[0].content_text.includes('$500 (urgente)'));
  });

  it('neutralizes HTML/XSS payloads in keyword highlight mode', () => {
    const messages = [
      {
        id: 1,
        timestamp: '2026-02-14 10:00:00',
        content_text: '<script>alert("xss")</script> pago confirmado',
      },
    ];

    const filtered = filterMessages(messages, { mode: 'keyword', keyword: 'pago' });
    assert.equal(filtered.length, 1);
    assert.ok(!filtered[0].content_text.includes('<script>'));
    assert.ok(filtered[0].content_text.includes('&lt;script&gt;'));
  });

  it('returns ±2 context messages in evidence mode', () => {
    const messages = [1, 2, 3, 4, 5, 6].map((n) => ({
      id: n,
      timestamp: `2026-02-14 10:0${n}:00`,
      content_text: `msg ${n}`,
      is_evidence: n === 3,
    }));

    const filtered = filterMessages(messages, { mode: 'evidence' });
    assert.deepEqual(
      filtered.map((m) => m.id),
      [1, 2, 3, 4, 5]
    );
    assert.equal(filtered.find((m) => m.id === 3).is_context_only, false);
    assert.equal(filtered.find((m) => m.id === 2).is_context_only, true);
  });

  it('verifies SHA-256 chain of custody (intact vs tampered)', async () => {
    const tmpFile = path.join(os.tmpdir(), `evidens_test_${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'Evidencia digital de prueba', 'utf8');
    try {
      const originalHash = await calculateFileHash(tmpFile);
      const okCheck = await verifyFileIntegrity(tmpFile, originalHash);
      assert.equal(okCheck.intact, true);
      assert.equal(okCheck.status, 'ÍNTEGRO');

      // Alterar 1 byte del archivo de evidencia
      fs.appendFileSync(tmpFile, '!', 'utf8');
      const tamperedCheck = await verifyFileIntegrity(tmpFile, originalHash);
      assert.equal(tamperedCheck.intact, false);
      assert.equal(tamperedCheck.status, 'ALTERADO');
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  it('extracts a real WhatsApp .zip export safely and blocks Zip Slip path traversal', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'evidens_zip_test_'));
    try {
      const goodZip = path.join(tmpRoot, 'chat.zip');
      fs.writeFileSync(
        goodZip,
        createTestZip([{ name: '_chat.txt', content: '14/02/2026, 10:00 - Juan: Hola' }])
      );
      const outDir = path.join(tmpRoot, 'extracted');
      const files = safeExtractZip(goodZip, outDir);
      assert.equal(files.length, 1);
      assert.equal(fs.readFileSync(files[0], 'utf8'), '14/02/2026, 10:00 - Juan: Hola');

      // Zip Slip traversal debe ser bloqueado
      assert.throws(() => assertSafeZipEntryPath(outDir, '../../evil.txt'), /Zip Slip/);
      assert.throws(() => assertSafeZipEntryPath(outDir, '/etc/passwd'), /Zip Slip/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('escapes regex and HTML helpers directly', () => {
    assert.equal(escapeRegExp('a+b*(c)'), 'a\\+b\\*\\(c\\)');
    assert.equal(escapeHtml('<img src="x" onerror=1>'), '&lt;img src=&quot;x&quot; onerror=1&gt;');
  });
});
