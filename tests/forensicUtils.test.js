const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  escapeRegExp,
  escapeHtml,
  calculateFileHash,
  parseArgDate,
  filterMessages,
} = require('../electron/services/forensicUtils');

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

  it('computes deterministic SHA-256 hash for chain of custody', async () => {
    const tmpFile = path.join(os.tmpdir(), `evidens_test_${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'Evidencia digital de prueba', 'utf8');
    try {
      const hash1 = await calculateFileHash(tmpFile);
      const hash2 = await calculateFileHash(tmpFile);
      assert.equal(hash1.length, 64);
      assert.equal(hash1, hash2);
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  it('escapes regex and HTML helpers directly', () => {
    assert.equal(escapeRegExp('a+b*(c)'), 'a\\+b\\*\\(c\\)');
    assert.equal(escapeHtml('<img src="x" onerror=1>'), '&lt;img src=&quot;x&quot; onerror=1&gt;');
  });
});
