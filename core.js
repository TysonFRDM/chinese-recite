// Core logic: checking what was spoken against the passage, and choosing which
// characters to hide. No DOM here so it can be tested with Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./vendor/pinyin-pro.js'));
  } else {
    root.ReciteCore = factory(root.pinyinPro);
  }
})(typeof self !== 'undefined' ? self : this, function (pinyinPro) {
  'use strict';

  const HAN = /[㐀-鿿豈-﫿]/;
  const DIGIT = /[0-9０-９]/;
  const LATIN = /[A-Za-z]/;
  const DIGIT_WORDS = '零一二三四五六七八九';
  // Sounds a recogniser adds when someone hesitates. Never counted against him.
  const FILLERS = new Set(['嗯', '呃', '额', '唔', '哦', '噢', '啊', '呀', '诶', '欸']);

  const toAsciiDigit = (ch) => {
    const code = ch.charCodeAt(0);
    return code >= 0xff10 && code <= 0xff19 ? String(code - 0xff10) : ch;
  };

  // 25 -> 二十五, 105 -> 一百零五, 10 -> 十
  const numberToChinese = (value) => {
    if (value === 0) return '零';
    const units = ['', '十', '百', '千', '万'];
    const digits = String(value).split('').map(Number);
    let out = '';
    let pendingZero = false;
    digits.forEach((digit, i) => {
      const unit = units[digits.length - 1 - i];
      if (digit === 0) {
        pendingZero = out !== '';
        return;
      }
      if (pendingZero) out += '零';
      pendingZero = false;
      out += DIGIT_WORDS[digit] + unit;
    });
    return out.startsWith('一十') ? out.slice(1) : out;
  };

  // How a run of digits is read aloud. Years are read digit by digit.
  const readDigits = (run, nextChar) => {
    const isYear = run.length === 4 && nextChar === '年';
    if (isYear || run.length > 5 || (run.length > 1 && run[0] === '0')) {
      return run.split('').map((d) => DIGIT_WORDS[Number(d)]).join('');
    }
    return numberToChinese(Number(run));
  };

  // Break text into the units that get spoken. Each unit remembers which
  // characters of the original text it came from, so mistakes can be shown
  // in place. Punctuation and spaces produce nothing.
  const toSpokenUnits = (text) => {
    const chars = Array.from(text);
    const units = [];
    let i = 0;
    while (i < chars.length) {
      const ch = chars[i];
      if (DIGIT.test(ch)) {
        let j = i;
        let run = '';
        while (j < chars.length && DIGIT.test(chars[j])) {
          run += toAsciiDigit(chars[j]);
          j += 1;
        }
        Array.from(readDigits(run, chars[j])).forEach((sound) => {
          units.push({ sound, start: i, end: j });
        });
        i = j;
      } else if (HAN.test(ch)) {
        units.push({ sound: ch, start: i, end: i + 1 });
        i += 1;
      } else if (LATIN.test(ch)) {
        units.push({ sound: ch.toLowerCase(), start: i, end: i + 1 });
        i += 1;
      } else {
        i += 1;
      }
    }
    return units;
  };

  const readingsCache = new Map();
  const readingsOf = (ch) => {
    if (readingsCache.has(ch)) return readingsCache.get(ch);
    let readings = [];
    if (HAN.test(ch)) {
      readings = pinyinPro.pinyin(ch, { toneType: 'none', multiple: true, type: 'array', v: true });
    }
    readingsCache.set(ch, readings);
    return readings;
  };

  // Two characters match when they are the same, or can be said the same way
  // (tones ignored). Speech recognisers often pick a different character with
  // the same sound, and that should not count as a mistake.
  const soundsAlike = (a, b) => {
    if (a === b) return true;
    const other = readingsOf(b);
    return readingsOf(a).some((reading) => other.includes(reading));
  };

  // Line the heard characters up against the expected ones (edit distance).
  const align = (expected, heard) => {
    const rows = expected.length + 1;
    const cols = heard.length + 1;
    const cost = Array.from({ length: rows }, () => new Uint16Array(cols));
    for (let i = 0; i < rows; i += 1) cost[i][0] = i;
    for (let j = 0; j < cols; j += 1) cost[0][j] = j;
    for (let i = 1; i < rows; i += 1) {
      for (let j = 1; j < cols; j += 1) {
        const same = soundsAlike(expected[i - 1], heard[j - 1]);
        cost[i][j] = Math.min(
          cost[i - 1][j - 1] + (same ? 0 : 1),
          cost[i - 1][j] + 1,
          cost[i][j - 1] + 1
        );
      }
    }
    const steps = [];
    let i = expected.length;
    let j = heard.length;
    while (i > 0 || j > 0) {
      const same = i > 0 && j > 0 && soundsAlike(expected[i - 1], heard[j - 1]);
      if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + (same ? 0 : 1)) {
        steps.push({ type: same ? 'match' : 'wrong', expectedIndex: i - 1, heard: heard[j - 1] });
        i -= 1;
        j -= 1;
      } else if (i > 0 && cost[i][j] === cost[i - 1][j] + 1) {
        steps.push({ type: 'missing', expectedIndex: i - 1 });
        i -= 1;
      } else {
        steps.push({ type: 'extra', heard: heard[j - 1], beforeExpectedIndex: i });
        j -= 1;
      }
    }
    return steps.reverse();
  };

  // Compare what was heard with the passage.
  //   marks:  one entry per character of the passage text: 'ok' | 'wrong' | 'missing' | null (punctuation)
  //   slips:  number of mistakes (wrong + missing + extra words)
  //   passed: slips <= allowedSlips
  const grade = (passageText, heardText, allowedSlips = 0) => {
    const expectedUnits = toSpokenUnits(passageText);
    const heardUnits = toSpokenUnits(heardText);
    const steps = align(
      expectedUnits.map((unit) => unit.sound),
      heardUnits.map((unit) => unit.sound)
    );

    const marks = Array.from(passageText).map(() => null);
    const setMark = (unit, mark) => {
      for (let k = unit.start; k < unit.end; k += 1) {
        const keepWorse = marks[k] && marks[k] !== 'ok';
        if (!keepWorse) marks[k] = mark;
      }
    };

    let wrong = 0;
    let missing = 0;
    const extras = [];
    const substitutions = [];
    steps.forEach((step) => {
      if (step.type === 'match') setMark(expectedUnits[step.expectedIndex], 'ok');
      if (step.type === 'wrong') {
        wrong += 1;
        setMark(expectedUnits[step.expectedIndex], 'wrong');
        substitutions.push({ expected: expectedUnits[step.expectedIndex].sound, heard: step.heard });
      }
      if (step.type === 'missing') {
        missing += 1;
        setMark(expectedUnits[step.expectedIndex], 'missing');
      }
      if (step.type === 'extra' && !FILLERS.has(step.heard)) extras.push(step.heard);
    });

    const slips = wrong + missing + extras.length;
    const total = expectedUnits.length;
    const correct = total - wrong - missing;
    return {
      marks,
      slips,
      wrong,
      missing,
      extras,
      substitutions,
      total,
      correct,
      percent: total === 0 ? 0 : Math.round((correct / total) * 100),
      passed: total > 0 && slips <= allowedSlips,
    };
  };

  // --- hiding characters -------------------------------------------------

  // Positions in the text that can be hidden (characters that are spoken).
  const hideablePositions = (text) =>
    Array.from(text).reduce((positions, ch, index) => {
      if (HAN.test(ch) || DIGIT.test(ch) || LATIN.test(ch)) positions.push(index);
      return positions;
    }, []);

  // A random order in which characters disappear. Decided once per passage so
  // that stepping back a level brings back exactly the last ones removed.
  const makeHideOrder = (text, random = Math.random) => {
    const order = hideablePositions(text);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };

  const hiddenSet = (order, level, perLevel) =>
    new Set(order.slice(0, Math.min(order.length, level * perLevel)));

  // --- progress rules ----------------------------------------------------

  // What happens to progress after a try.
  //   onMiss: 'stepBack' | 'retry' | 'startOver'
  const nextProgress = (progress, passed, settings) => {
    const { goal, onMiss } = settings;
    if (passed) {
      const streak = progress.streak + 1;
      return {
        ...progress,
        streak,
        level: progress.level + 1,
        best: Math.max(progress.best || 0, streak),
        passedOff: progress.passedOff || streak >= goal,
        tries: (progress.tries || 0) + 1,
      };
    }
    const levelAfterMiss = {
      stepBack: Math.max(0, progress.level - 1),
      retry: progress.level,
      startOver: 0,
    }[onMiss];
    return {
      ...progress,
      streak: 0,
      level: levelAfterMiss === undefined ? progress.level : levelAfterMiss,
      tries: (progress.tries || 0) + 1,
    };
  };

  // One entry per character of the text (punctuation and digits come back as-is).
  const pinyinFor = (text) => pinyinPro.pinyin(text, { toneType: 'symbol', type: 'array' });

  // The text sent to the voice: digits are written out so they are read the
  // way he must say them. `map[k]` is the passage position that voice
  // character k came from, so timings can be traced back to the passage.
  const toVoiceText = (text) => {
    const chars = Array.from(text);
    let voiceText = '';
    const map = [];
    let i = 0;
    while (i < chars.length) {
      if (DIGIT.test(chars[i])) {
        let j = i;
        let run = '';
        while (j < chars.length && DIGIT.test(chars[j])) {
          run += toAsciiDigit(chars[j]);
          j += 1;
        }
        const reading = Array.from(readDigits(run, chars[j]));
        reading.forEach((sound, k) => {
          voiceText += sound;
          map.push(Math.min(j - 1, i + Math.floor((k * (j - i)) / reading.length)));
        });
        i = j;
      } else {
        voiceText += chars[i];
        map.push(i);
        i += 1;
      }
    }
    return { voiceText, map };
  };

  // Turn the voice service's per-character timings into [start, end] seconds
  // for each character of the passage (null where there is no timing).
  const timesForPassage = (text, alignment) => {
    const { voiceText, map } = toVoiceText(text);
    const voiceChars = Array.from(voiceText);
    const starts = alignment.character_start_times_seconds;
    const ends = alignment.character_end_times_seconds;
    if (!starts || starts.length !== voiceChars.length) return null;
    const times = Array.from(text).map(() => null);
    map.forEach((position, k) => {
      const current = times[position];
      times[position] = current
        ? [Math.min(current[0], starts[k]), Math.max(current[1], ends[k])]
        : [starts[k], ends[k]];
    });
    return times.map((pair) => (pair ? pair.map((t) => Math.round(t * 1000) / 1000) : null));
  };

  // A short fingerprint of a passage's text. Saved audio and progress are tied
  // to it, so editing the text never plays audio for the old wording.
  const textKey = (text) => {
    let hash = 5381;
    for (const ch of text.trim()) hash = ((hash * 33) ^ ch.codePointAt(0)) >>> 0;
    return hash.toString(36);
  };

  // Split a passage into sentences, keeping their positions in the text.
  const splitSentences = (text) => {
    const chars = Array.from(text);
    const sentences = [];
    let start = 0;
    chars.forEach((ch, index) => {
      const isEnd = /[。！？!?；;\n]/.test(ch);
      const isLast = index === chars.length - 1;
      if (isEnd || isLast) {
        const piece = chars.slice(start, index + 1).join('');
        if (toSpokenUnits(piece).length > 0) sentences.push({ start, end: index + 1 });
        start = index + 1;
      }
    });
    return sentences;
  };

  return {
    toSpokenUnits,
    numberToChinese,
    soundsAlike,
    grade,
    hideablePositions,
    makeHideOrder,
    hiddenSet,
    nextProgress,
    pinyinFor,
    toVoiceText,
    timesForPassage,
    textKey,
    splitSentences,
  };
});
