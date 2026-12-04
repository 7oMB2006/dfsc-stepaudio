import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyVoiceAliases, loadVoiceAliases, removeVoiceAlias, resolveVoiceReference, setVoiceAlias, setVoiceMetadata } from '../src/lib/voice-aliases.js';

async function temporary(run) {
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'stepaudio-aliases-'));
  try { await run(directory); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('voice metadata persists and resolves case-insensitively', async () => temporary(async (profileDir) => {
  await setVoiceMetadata('voice-tone-UJipnCO55M', {
    name: '小岫最终版',
    description: '温柔、沉稳，适合深夜电台。',
    tags: ['女声', '温柔', '电台'],
  }, profileDir);
  const aliases = await loadVoiceAliases(profileDir);
  assert.equal(aliases['voice-tone-UJipnCO55M'].name, '小岫最终版');
  assert.equal(aliases['voice-tone-UJipnCO55M'].description, '温柔、沉稳，适合深夜电台。');
  assert.deepEqual(aliases['voice-tone-UJipnCO55M'].tags, ['女声', '温柔', '电台']);
  assert.deepEqual(await resolveVoiceReference('小岫最终版', profileDir), {
    id: 'voice-tone-UJipnCO55M',
    name: '小岫最终版',
    description: '温柔、沉稳，适合深夜电台。',
    tags: ['女声', '温柔', '电台'],
  });
  assert.deepEqual(await resolveVoiceReference('VOICE-TONE-UJIPNCO55M', profileDir), { id: 'VOICE-TONE-UJIPNCO55M', name: '', description: '', tags: [] });
  const voices = await applyVoiceAliases([{ id: 'voice-tone-UJipnCO55M', created_at: 1 }], profileDir);
  assert.equal(voices[0].name, '小岫最终版');
  assert.equal(voices[0].alias_name, '小岫最终版');
  assert.equal(voices[0].description, '温柔、沉稳，适合深夜电台。');
  assert.deepEqual(voices[0].tags, ['女声', '温柔', '电台']);
}));

test('voice metadata supports partial updates without restarting', async () => temporary(async (profileDir) => {
  await setVoiceMetadata('voice-1', { name: '小岫最终版', description: '旧描述', tags: ['旧标签'] }, profileDir);
  await setVoiceMetadata('voice-1', { tags: ['新标签', '电台'] }, profileDir);
  const resolved = await resolveVoiceReference('小岫最终版', profileDir);
  assert.equal(resolved.description, '旧描述');
  assert.deepEqual(resolved.tags, ['新标签', '电台']);
}));

test('voice aliases reject duplicates and can be reset', async () => temporary(async (profileDir) => {
  await setVoiceAlias('voice-1', '小岫最终版', profileDir);
  await assert.rejects(setVoiceAlias('voice-2', '小岫最终版', profileDir), { code: 'VOICE_ALIAS_CONFLICT' });
  assert.equal(await removeVoiceAlias('voice-1', profileDir), true);
  assert.equal(await removeVoiceAlias('voice-1', profileDir), false);
  assert.deepEqual(await resolveVoiceReference('小岫最终版', profileDir), { id: '小岫最终版', name: '', description: '', tags: [] });
}));
