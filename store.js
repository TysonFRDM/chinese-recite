// Everything the app remembers in this browser: passages, progress, settings.
window.ReciteStore = (() => {
  'use strict';
  const core = window.ReciteCore;
  const STORAGE_KEY = 'recite.v1';

  const DEFAULT_SETTINGS = {
    perLevel: 10, // characters removed after each perfect try
    goal: 10, // perfect tries in a row needed to pass off
    onMiss: 'stepBack', // 'stepBack' | 'retry' | 'startOver'
    checkMode: 'story', // 'story' = scored on story points; 'exact' = word for word
    passMark: 8, // story mode: score out of 10 needed for a try to count
    allowedSlips: 0, // word-for-word mode: mistakes still counted as perfect
    mustListen: true, // hear the passage before each try
    showPinyin: false,
    voiceSpeed: 1, // 0.5 (slow) to 1.25 (fast)
    dialect: 'zh-CN',
    elevenKey: '',
    elevenVoice: '',
  };

  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  const readSaved = () => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch (error) {
      return {};
    }
  };

  const saved = readSaved();
  // Earlier versions had an on/off "slow voice" switch instead of a speed.
  if (saved.settings && saved.settings.slowVoice && saved.settings.voiceSpeed === undefined) {
    saved.settings.voiceSpeed = 0.75;
  }
  const state = {
    settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}) },
    sets: Array.isArray(saved.sets) ? saved.sets : [],
    progress: saved.progress || {},
    removedStarters: saved.removedStarters || [],
  };

  // Bring in the passages that ship with the app. A starter set the person
  // has edited or deleted is left exactly as they made it.
  const syncStarters = () => {
    (window.STARTER_SETS || []).forEach((starter) => {
      if (state.removedStarters.includes(starter.id)) return;
      const existing = state.sets.find((set) => set.id === starter.id);
      const fresh = { ...JSON.parse(JSON.stringify(starter)), starter: true, edited: false };
      if (!existing) state.sets.push(fresh);
      else if (!existing.edited) Object.assign(existing, fresh);
    });
  };

  const save = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      // Storage can be full or switched off; the app still works for this visit.
    }
  };

  const findPassage = (passageId) => {
    for (const set of state.sets) {
      const passage = set.passages.find((item) => item.id === passageId);
      if (passage) return { set, passage };
    }
    return null;
  };

  const freshProgress = (text) => ({
    textKey: core.textKey(text),
    level: 0,
    streak: 0,
    best: 0,
    tries: 0,
    passedOff: false,
    order: core.makeHideOrder(text),
  });

  // Progress for a passage. Starts over if the passage's wording changed.
  const progressFor = (passage) => {
    const current = state.progress[passage.id];
    if (current && current.textKey === core.textKey(passage.text) && Array.isArray(current.order)) {
      return current;
    }
    state.progress[passage.id] = freshProgress(passage.text);
    return state.progress[passage.id];
  };

  const setProgress = (passage, progress) => {
    state.progress[passage.id] = progress;
    save();
  };

  const resetProgress = (passage) => {
    state.progress[passage.id] = freshProgress(passage.text);
    save();
  };

  // Save a set from the editor. Paragraphs separated by a blank line inside
  // one box become separate passages.
  // Story points arrive as typed text (one per line) or as a list.
  const cleanPoints = (points) =>
    (Array.isArray(points) ? points : String(points || '').split('\n'))
      .map((line) => String(line).trim())
      .filter(Boolean);

  const saveSet = ({ id, title, passages }) => {
    const cleaned = [];
    passages.forEach((entry) => {
      const pieces = entry.text
        .split(/\n\s*\n/)
        .map((piece) => piece.replace(/\s*\n\s*/g, '').trim())
        .filter(Boolean);
      pieces.forEach((text, index) => {
        cleaned.push({
          id: index === 0 && entry.id ? entry.id : newId(),
          title: index === 0 ? entry.title.trim() : '',
          text,
          // Points written for one box cannot be divided between several passages.
          points: pieces.length === 1 ? cleanPoints(entry.points) : [],
        });
      });
    });
    cleaned.forEach((passage, index) => {
      if (!passage.title) passage.title = `Part ${index + 1}`;
    });
    const existing = state.sets.find((set) => set.id === id);
    const setTitle = title.trim() || 'My passages';
    if (existing) {
      Object.assign(existing, { title: setTitle, passages: cleaned, edited: true });
    } else {
      state.sets.push({ id: newId(), title: setTitle, passages: cleaned });
    }
    save();
  };

  const deleteSet = (setId) => {
    const index = state.sets.findIndex((set) => set.id === setId);
    if (index === -1) return;
    const [removed] = state.sets.splice(index, 1);
    if (removed.starter) state.removedStarters.push(removed.id);
    removed.passages.forEach((passage) => delete state.progress[passage.id]);
    save();
  };

  // Put a starter set back the way it shipped.
  const restoreStarter = (setId) => {
    state.removedStarters = state.removedStarters.filter((id) => id !== setId);
    const existing = state.sets.find((set) => set.id === setId);
    if (existing) existing.edited = false;
    syncStarters();
    save();
  };

  const updateSettings = (changes) => {
    Object.assign(state.settings, changes);
    save();
  };

  // --- sharing a set as a link -------------------------------------------

  const toBase64Url = (text) => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };

  const fromBase64Url = (encoded) => {
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  };

  const shareCode = (set) =>
    toBase64Url(JSON.stringify({ t: set.title, p: set.passages.map((p) => [p.title, p.text, p.points || []]) }));

  const readShareCode = (code) => {
    try {
      const data = JSON.parse(fromBase64Url(code));
      if (!Array.isArray(data.p) || data.p.length === 0) return null;
      return {
        title: String(data.t || 'Shared passages'),
        passages: data.p.map(([title, text, points]) => ({
          title: String(title || ''),
          text: String(text || ''),
          points: cleanPoints(Array.isArray(points) ? points : []),
        })),
      };
    } catch (error) {
      return null;
    }
  };

  syncStarters();
  save();

  return {
    state,
    save,
    findPassage,
    progressFor,
    setProgress,
    resetProgress,
    saveSet,
    deleteSet,
    restoreStarter,
    updateSettings,
    shareCode,
    readShareCode,
    DEFAULT_SETTINGS,
  };
})();
