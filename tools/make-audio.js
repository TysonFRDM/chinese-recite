#!/usr/bin/env node
// Records the starter passages with ElevenLabs and writes them into audio/.
//
//   node tools/make-audio.js voices            list the voices on the account
//   node tools/make-audio.js make <voiceId>             record every starter passage
//   node tools/make-audio.js make <voiceId> <passageId> record just one again
//
// The API key is read from the ELEVENLABS_API_KEY environment variable, or
// from a file named .env next to this project (never committed or published).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const core = require('../core.js');

const ROOT = path.join(__dirname, '..');
const API = 'https://api.elevenlabs.io';
// eleven_v3 on purpose: eleven_multilingual_v2 misreads some words (广州 comes out as "yǎn zhōu").
const MODEL = process.env.ELEVENLABS_MODEL || 'eleven_v3';
const SPEED = Number(process.env.ELEVENLABS_SPEED || 0.8);

const readKey = () => {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('ELEVENLABS_API_KEY='));
    if (line) return line.slice('ELEVENLABS_API_KEY='.length).trim();
  }
  throw new Error('No ElevenLabs key found. Put ELEVENLABS_API_KEY=... in a .env file in the project folder.');
};

const loadStarterSets = () => {
  const window = {};
  // data.js only assigns window.STARTER_SETS.
  new Function('window', fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8'))(window);
  return window.STARTER_SETS;
};

const request = async (url, options = {}) => {
  const response = await fetch(url, { ...options, headers: { 'xi-api-key': readKey(), ...(options.headers || {}) } });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`ElevenLabs answered ${response.status}: ${body.slice(0, 300)}`);
  }
  return response.json();
};

const listVoices = async () => {
  const data = await request(`${API}/v2/voices?page_size=100`);
  data.voices.forEach((voice) => {
    const languages = (voice.verified_languages || []).map((l) => l.language).join(',');
    const labels = Object.values(voice.labels || {}).join(', ');
    console.log(`${voice.voice_id}  ${voice.name}  [${voice.category}]  ${labels}  langs: ${languages}`);
  });
};

const record = async (text, voiceId) => {
  const { voiceText } = core.toVoiceText(text);
  const data = await request(`${API}/v1/text-to-speech/${voiceId}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: voiceText, model_id: MODEL, voice_settings: { speed: SPEED } }),
  });
  return {
    audio: Buffer.from(data.audio_base64, 'base64'),
    times: data.alignment ? core.timesForPassage(text, data.alignment) : null,
  };
};

const loadManifest = () => {
  const window = {};
  new Function('window', fs.readFileSync(path.join(ROOT, 'audio/manifest.js'), 'utf8'))(window);
  return window.BUNDLED_AUDIO || {};
};

// With onlyPassageId, just that passage is recorded again and the rest are kept.
const makeAll = async (voiceId, onlyPassageId) => {
  if (!voiceId) throw new Error('Give a voice id: node tools/make-audio.js make <voiceId> [passageId]');
  const manifest = onlyPassageId ? loadManifest() : {};
  for (const set of loadStarterSets()) {
    for (const passage of set.passages) {
      if (onlyPassageId && passage.id !== onlyPassageId) continue;
      process.stdout.write(`Recording ${set.id} / ${passage.title} … `);
      const { audio, times } = await record(passage.text, voiceId);
      const file = `audio/${passage.id}.mp3`;
      fs.writeFileSync(path.join(ROOT, file), audio);
      manifest[core.textKey(passage.text)] = { src: file, times };
      console.log(`${Math.round(audio.length / 1024)} KB, timings: ${times ? 'yes' : 'no'}`);
    }
  }
  const header = '// Recordings that ship with the app, keyed by the passage text fingerprint.\n// Written by tools/make-audio.js.\n';
  fs.writeFileSync(
    path.join(ROOT, 'audio/manifest.js'),
    `${header}window.DEFAULT_ELEVEN_VOICE = ${JSON.stringify(voiceId)};\nwindow.BUNDLED_AUDIO = ${JSON.stringify(manifest)};\n`
  );
  console.log('Wrote audio/manifest.js');
};

const [command, argument, passageId] = process.argv.slice(2);
const run = { voices: listVoices, make: () => makeAll(argument, passageId) }[command];
if (!run) {
  console.log('Usage: node tools/make-audio.js voices | make <voiceId> [passageId]');
  process.exit(1);
}
run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
