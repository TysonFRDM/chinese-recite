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
  // The next character that is not a space (recognisers sometimes write "1988 年").
  const nextSolid = (chars, from) => {
    let k = from;
    while (k < chars.length && /\s/.test(chars[k])) k += 1;
    return chars[k];
  };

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
        Array.from(readDigits(run, nextSolid(chars, j))).forEach((sound) => {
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

  // --- scoring a retelling -----------------------------------------------
  //
  // A retelling does not have to be word for word. It is scored on "story
  // points": the names, places and facts of the passage. A point is written as
  // a line of text:
  //     广州                 said if 广州 is heard
  //     女孩/女生            said if either word is heard
  //     妈妈+裁缝            said only if both are heard
  //     妈妈+鼓励/支持       妈妈, and either 鼓励 or 支持
  //     !裁缝                a must-say word: leaving it out caps the score

  // The highest score a retelling can get when a must-say word is left out.
  const SCORE_WITHOUT_MUST_SAY = 2;

  const parsePoints = (lines) =>
    (lines || [])
      .map((line) => {
        const text = String(line).trim();
        const required = /^[!！]/.test(text);
        const groups = text
          .replace(/^[!！]\s*/, '')
          .split('+')
          .map((group) => group.split('/').map((word) => word.trim()).filter(Boolean))
          .filter((group) => group.length > 0);
        return { label: groups.map((group) => group[0]).join(' '), groups, required };
      })
      .filter((point) => point.groups.length > 0);

  // Words that carry no story content on their own.
  const FILLER_WORDS = new Set(
    ('所以 因为 但是 可是 不过 而且 然后 随后 后来 最后 以后 以前 之后 之前 时候 一个 一些 一台 一名 一位 一种 一起 一直 ' +
      '这个 那个 这些 那些 这样 那样 那台 什么 怎么 为什么 自己 我们 你们 他们 她们 它们 大家 没有 还是 就是 可以 ' +
      '已经 非常 常常 经常 很多 许多 知道 觉得 认为 因此 也是 还有 或者 如果 虽然 只是 这里 那里 现在 今天').split(' ')
  );

  const soundsOf = (text) => toSpokenUnits(text).map((unit) => unit.sound);

  // When a passage has no points written for it, pick them automatically:
  // every content word of two or more characters, and every number.
  const autoPoints = (text) => {
    let words = [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' });
      words = Array.from(segmenter.segment(text))
        .filter((piece) => piece.isWordLike)
        .map((piece) => piece.segment);
    } else {
      // No word splitter in this browser: fall back to neighbouring pairs of characters.
      const runs = text.match(/[\u3400-\u9fff\uf900-\ufaff]+|[0-9０-９]+/g) || [];
      runs.forEach((run) => {
        if (DIGIT.test(run[0]) || run.length <= 2) words.push(run);
        else for (let i = 0; i + 1 < run.length; i += 2) words.push(run.slice(i, i + 2));
      });
    }
    const seen = new Set();
    return words
      .filter((word) => {
        const isNumber = DIGIT.test(word[0]);
        const hanCount = Array.from(word).filter((ch) => HAN.test(ch)).length;
        if (!isNumber && hanCount < 2) return false;
        if (FILLER_WORDS.has(word)) return false;
        const key = soundsOf(word).join('');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((word) => ({ label: word, groups: [[word]], required: false }));
  };

  // The story points for a passage: the ones written for it, else automatic ones.
  const pointsFor = (passage) => {
    const written = parsePoints(passage.points);
    return written.length > 0 ? written : autoPoints(passage.text);
  };

  // Where `needle` is heard inside `haystack` (same-sounding characters count).
  const findSounds = (needle, haystack, exact = false) => {
    const found = [];
    for (let i = 0; i + needle.length <= haystack.length; i += 1) {
      const same = needle.every((sound, k) => (exact ? sound === haystack[i + k] : soundsAlike(sound, haystack[i + k])));
      if (same) found.push(i);
    }
    return found;
  };

  // Where the must-say words sit in the passage, so they can be underlined.
  const mustSayPositions = (passage) => {
    const units = toSpokenUnits(passage.text);
    const sounds = units.map((unit) => unit.sound);
    const positions = new Set();
    pointsFor(passage)
      .filter((point) => point.required)
      .forEach((point) => {
        point.groups.forEach((group) => {
          group.forEach((word) => {
            const needle = soundsOf(word);
            if (needle.length === 0) return;
            findSounds(needle, sounds, true).forEach((at) => {
              for (let k = at; k < at + needle.length; k += 1) {
                for (let c = units[k].start; c < units[k].end; c += 1) positions.add(c);
              }
            });
          });
        });
      });
    return positions;
  };

  // Score a retelling from 1 to 10 by how many story points were said.
  // Leaving out any must-say word caps the score at SCORE_WITHOUT_MUST_SAY.
  //   points: [{ label, hit, required }]
  //   missedMustSay: labels of the must-say words that were left out
  //   marks:  one entry per character of the passage: 'hit' | 'miss' | null,
  //           showing where each story point sits in the original
  const scoreRetelling = (passage, heardText) => {
    const points = pointsFor(passage);
    const heard = soundsOf(heardText);
    const passageUnits = toSpokenUnits(passage.text);
    const passageSounds = passageUnits.map((unit) => unit.sound);
    const marks = Array.from(passage.text).map(() => null);

    if (points.length === 0) {
      // Nothing to pick out (a very short passage): fall back to word-for-word.
      const exact = grade(passage.text, heardText, 0);
      return { score: Math.max(1, Math.round(exact.percent / 10)), hitCount: 0, total: 0, points: [], missedMustSay: [], marks };
    }

    const results = points.map((point) => {
      const groupHits = point.groups.map((group) => {
        const said = group.some((word) => {
          const sounds = soundsOf(word);
          return sounds.length > 0 && findSounds(sounds, heard).length > 0;
        });
        group.forEach((word) => {
          const sounds = soundsOf(word);
          if (sounds.length === 0) return;
          findSounds(sounds, passageSounds, true).forEach((at) => {
            for (let k = at; k < at + sounds.length; k += 1) {
              for (let c = passageUnits[k].start; c < passageUnits[k].end; c += 1) {
                if (marks[c] !== 'miss') marks[c] = said ? 'hit' : 'miss';
              }
            }
          });
        });
        return said;
      });
      return { label: point.label, hit: groupHits.every(Boolean), required: point.required };
    });

    const hitCount = results.filter((point) => point.hit).length;
    const missedMustSay = results.filter((point) => point.required && !point.hit).map((point) => point.label);
    const byCoverage = Math.max(1, Math.round((10 * hitCount) / results.length));
    return {
      score: missedMustSay.length > 0 ? Math.min(byCoverage, SCORE_WITHOUT_MUST_SAY) : byCoverage,
      missedMustSay,
      hitCount,
      total: results.length,
      points: results,
      marks,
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
        const reading = Array.from(readDigits(run, nextSolid(chars, j)));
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
    parsePoints,
    autoPoints,
    pointsFor,
    scoreRetelling,
    mustSayPositions,
    SCORE_WITHOUT_MUST_SAY,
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
