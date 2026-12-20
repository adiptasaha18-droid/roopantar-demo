import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.js';
import { GeminiService } from '../src/ai/gemini-service.js';

const mockConfig = readConfig({ NODE_ENV: 'test', AI_MODE: 'mock' });

test('GeminiService Pre-Submit Rejection Shield catches bill math mismatch, date inversion, and invalid IFSC', async () => {
  const service = new GeminiService(mockConfig);
  const result = await service.audit({
    language: 'en',
    fields: { bankIfsc: 'HDFCO001234' },
    lineItems: [
      { label: 'Room Charges', amount: 25000 },
      { label: 'Diagnostics', amount: 16900 },
    ],
    claimedTotal: 42500,
    admissionDate: '2026-12-15',
    dischargeDate: '2026-12-10',
  });

  assert.equal(result.safeToSubmit, false);
  assert.ok(result.riskScore >= 70);
  assert.ok(result.findings.some((f) => f.id === 'audit_math_mismatch'));
  assert.ok(result.findings.some((f) => f.id === 'audit_date_inversion'));
  assert.ok(result.findings.some((f) => f.code === 'FORMAT'));
  assert.ok(result.exceptionCards.length >= 2);
});

test('GeminiService translates cryptic legacy portal errors into 1-tap fixes', async () => {
  const service = new GeminiService(mockConfig);
  const res = await service.translateError({
    language: 'en',
    rawError: 'ERR_IFSC_09: Invalid branch identifier',
    currentValue: 'hdfco001234',
  });
  assert.equal(res.actionType, 'update_field');
  assert.equal(res.suggestedValue, 'HDFC0001234');
});

test('GeminiService mock extraction and vernacular voice return structured candidates and spoken summaries', async () => {
  const service = new GeminiService(mockConfig);
  const extract = await service.extract({
    language: 'en',
    textInput: 'File my hospitalization claim for Rs. 42,500 using my HDFC account',
    media: [],
  });
  assert.equal(extract.provider, 'mock');
  assert.ok(extract.candidates.some((c) => c.semanticKey === 'claimedTotal' && c.value === 42500));
  assert.ok(extract.spokenSummary.length > 10);

  const voice = await service.voice({
    language: 'hi',
    transcript: 'Mera Rs. 42,500 ka hospital claim HDFC account se file karo',
  });
  assert.equal(voice.extractedFields.claimedTotal, 42500);
  assert.equal(voice.extractedFields.bankName, 'HDFC');
});

test('readConfig rejects AI_MODE=gemini without GEMINI_API_KEY', () => {
  assert.throws(() => readConfig({ NODE_ENV: 'test', AI_MODE: 'gemini' }));
});
