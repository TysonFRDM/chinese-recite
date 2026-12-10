// Speaking: plays a passage aloud and reports which character is being said.
// Audio comes from, in order: recordings shipped with the app, recordings this
// browser made earlier with ElevenLabs, a new ElevenLabs recording (if a key
// is saved in Settings), or the browser's own built-in voice.
window.ReciteVoice = (() => {
  'use strict';
  const core = window.ReciteCore;
  const ELEVEN_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
  // eleven_v3 is used on purpose: eleven_multilingual_v2 misreads some words
  // (it says 广州 as "yǎn zhōu").
  const ELEVEN_MODEL = 'eleven_v3';
  const DEFAULT_VOICE = window.DEFAULT_ELEVEN_VOICE || '21m00Tcm4TlvDq8ikWAM';
  const MIN_RATE = 0.5;
  const MAX_RATE = 1.25;
  const clampRate = (rate) => Math.min(MAX_RATE, Math.max(MIN_RATE, Number(rate) || 1));

  let player = null;
  let frame = 0;
  let playToken = 0;

  // --- recordings kept in this browser -----------------------------------

  const openCache = () =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open('recite-audio', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('clips');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  const cacheGet = async (key) => {
    try {
      const db = await openCache();
      return await new Promise((resolve) => {
        const request = db.transaction('clips').objectStore('clips').get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
      });
    } catch (error) {
      return null;
    }
  };

  const cachePut = async (key, value) => {
    try {
      const db = await openCache();
      db.transaction('clips', 'readwrite').objectStore('clips').put(value, key);
    } catch (error) {
      // No cache available; the clip is simply made again next time.
    }
  };

  // --- ElevenLabs --------------------------------------------------------

  const base64ToBlob = (base64, type) => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
  };

  const recordWithEleven = async (text, apiKey, voiceId) => {
    const { voiceText } = core.toVoiceText(text);
    const response = await fetch(`${ELEVEN_URL}/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: voiceText, model_id: ELEVEN_MODEL, voice_settings: { speed: 0.8 } }),
    });
    if (!response.ok) throw new Error(`ElevenLabs answered ${response.status}`);
    const data = await response.json();
    return {
      blob: base64ToBlob(data.audio_base64, 'audio/mpeg'),
      times: data.alignment ? core.timesForPassage(text, data.alignment) : null,
    };
  };

  // Find or make a recording of the passage. Returns null when only the
  // browser's built-in voice is available.
  const recordingFor = async (text, settings, onStatus) => {
    const key = core.textKey(text);
    const bundled = (window.BUNDLED_AUDIO || {})[key];
    if (bundled) return { url: bundled.src, times: bundled.times };

    const voiceId = settings.elevenVoice || DEFAULT_VOICE;
    const cacheKey = `${key}:${voiceId}`;
    const cached = await cacheGet(cacheKey);
    if (cached) return { url: URL.createObjectURL(cached.blob), times: cached.times, temporary: true };

    if (!settings.elevenKey) return null;
    try {
      onStatus('Making the recording…');
      const made = await recordWithEleven(text, settings.elevenKey, voiceId);
      cachePut(cacheKey, made);
      return { url: URL.createObjectURL(made.blob), times: made.times, temporary: true };
    } catch (error) {
      onStatus('ElevenLabs was not available, so the built-in voice is reading.');
      return null;
    }
  };

  // --- playing -----------------------------------------------------------

  const stop = () => {
    playToken += 1;
    cancelAnimationFrame(frame);
    if (player) {
      player.pause();
      player = null;
    }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  };

  const charAt = (times, seconds, startHint) => {
    for (let i = startHint; i < times.length; i += 1) {
      if (times[i] && seconds >= times[i][0] && seconds < times[i][1]) return i;
      if (times[i] && times[i][0] > seconds) return -1;
    }
    return -1;
  };

  const playRecording = (recording, { from, to, rate, onChar, onEnd }, token) => {
    const times = recording.times;
    const hasRange = times && Number.isInteger(from) && Number.isInteger(to);
    const firstTimed = hasRange ? times.slice(from, to).find(Boolean) : null;
    const lastTimed = hasRange ? [...times.slice(from, to)].reverse().find(Boolean) : null;
    const startAt = firstTimed ? Math.max(0, firstTimed[0] - 0.05) : 0;
    const endAt = lastTimed ? lastTimed[1] + 0.12 : Infinity;

    const audio = new Audio(recording.url);
    player = audio;
    audio.playbackRate = rate;
    audio.preservesPitch = true;

    let finished = false;
    const finish = () => {
      if (finished || token !== playToken) return;
      finished = true;
      cancelAnimationFrame(frame);
      audio.pause();
      if (recording.temporary) URL.revokeObjectURL(recording.url);
      onChar(-1);
      onEnd();
    };

    let last = -1;
    const tick = () => {
      if (token !== playToken || finished) return;
      if (audio.currentTime >= endAt) {
        finish();
        return;
      }
      if (times) {
        const index = charAt(times, audio.currentTime, 0);
        if (index !== last) {
          last = index;
          onChar(index);
        }
      }
      frame = requestAnimationFrame(tick);
    };

    audio.addEventListener('ended', finish);
    audio.addEventListener('error', finish);
    audio.addEventListener('loadedmetadata', () => {
      if (startAt > 0) audio.currentTime = startAt;
    });
    audio.play().then(() => {
      frame = requestAnimationFrame(tick);
    }, finish);
  };

  // Choose the clearest Mandarin voice the device has. Some devices list
  // novelty voices first, so well-known natural ones are preferred by name.
  const pickBuiltInVoice = (voices) => {
    const mandarin = voices.filter((voice) => /^(zh|cmn)/i.test(voice.lang) && !/HK|yue/i.test(voice.lang));
    const mainland = mandarin.filter((voice) => /CN|Hans/i.test(voice.lang));
    const preferred = /Google|Tingting|Ting-Ting|Lili|Yu-shu|Xiaoxiao|Chrome OS|Meijia/i;
    return (
      mainland.find((voice) => preferred.test(voice.name)) ||
      mandarin.find((voice) => preferred.test(voice.name)) ||
      mainland[0] ||
      mandarin[0] ||
      null
    );
  };

  // The browser's own voice. Chrome cuts long speeches short, so the passage
  // is spoken one sentence at a time.
  const playBuiltIn = (text, { from, to, rate, onChar, onEnd }, token) => {
    const synth = window.speechSynthesis;
    if (!synth) {
      onEnd();
      return;
    }
    const chars = Array.from(text);
    const wanted = core
      .splitSentences(text)
      .filter((s) => !Number.isInteger(from) || (s.start < to && s.end > from));
    const chineseVoice = pickBuiltInVoice(synth.getVoices());
    let remaining = wanted.length;
    if (remaining === 0) {
      onEnd();
      return;
    }
    wanted.forEach((sentence) => {
      const piece = chars.slice(sentence.start, sentence.end).join('');
      const { voiceText, map } = core.toVoiceText(piece);
      const utterance = new SpeechSynthesisUtterance(voiceText);
      utterance.lang = 'zh-CN';
      if (chineseVoice) utterance.voice = chineseVoice;
      utterance.rate = 0.85 * rate;
      utterance.onboundary = (event) => {
        if (token !== playToken) return;
        const position = map[Array.from(voiceText.slice(0, event.charIndex)).length];
        if (position !== undefined) onChar(sentence.start + position);
      };
      const done = () => {
        if (token !== playToken) return;
        remaining -= 1;
        if (remaining === 0) {
          onChar(-1);
          onEnd();
        }
      };
      utterance.onend = done;
      utterance.onerror = done;
      synth.speak(utterance);
    });
  };

  // Play a passage, or just the characters from..to of it.
  //   onChar(index)  the passage character being spoken, -1 for none
  //   onEnd()        finished (not called if stop() interrupted it)
  //   onStatus(text) short messages worth showing
  const play = async ({ text, settings, from, to, onChar, onEnd, onStatus }) => {
    stop();
    const token = playToken;
    const options = { from, to, rate: clampRate(settings.voiceSpeed), onChar, onEnd };
    const recording = await recordingFor(text, settings, onStatus);
    if (token !== playToken) return;
    if (recording) playRecording(recording, options, token);
    else playBuiltIn(text, options, token);
  };

  const hasRecording = (text) => Boolean((window.BUNDLED_AUDIO || {})[core.textKey(text)]);

  // Change the speed of a recording that is already playing. (The built-in
  // voice picks the new speed up the next time it starts.)
  const setRate = (rate) => {
    if (player) player.playbackRate = clampRate(rate);
  };

  return { play, stop, hasRecording, setRate, MIN_RATE, MAX_RATE };
})();
