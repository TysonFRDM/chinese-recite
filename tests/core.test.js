const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const P1 =
  '1988年，一个叫李想的女孩出生在中国的南方城市广州。李想的家里有一台缝纫机。她的妈妈是一个裁缝，所以妈妈知道怎么用缝纫机做好看的衣服。很小的时候，李想对那台缝纫机很好奇，所以她常常让妈妈教她怎么用缝纫机。';
const P4 =
  '妈妈也鼓励她坚持自己的设计。所以她连续5年都参加中国的服装设计比赛，每一年她都坚持自己的设计。';

const spoken = (text) => core.toSpokenUnits(text).map((unit) => unit.sound).join('');

test('numbers are read the way they are spoken', () => {
  assert.equal(spoken('1988年'), '一九八八年');
  assert.equal(spoken('连续5年'), '连续五年');
  assert.equal(spoken('25个'), '二十五个');
  assert.equal(spoken('10天'), '十天');
  assert.equal(core.numberToChinese(105), '一百零五');
  assert.equal(core.numberToChinese(2000), '二千');
});

test('punctuation and spaces are ignored', () => {
  assert.equal(spoken('但是, 一开始！'), '但是一开始');
});

test('exact recitation passes, with or without punctuation', () => {
  assert.equal(core.grade(P1, P1).passed, true);
  const noPunctuation = P1.replace(/[，。]/g, '');
  const result = core.grade(P1, noPunctuation);
  assert.equal(result.slips, 0);
  assert.equal(result.percent, 100);
});

test('a recogniser writing numbers either way still passes', () => {
  assert.equal(core.grade(P1, P1.replace('1988', '一九八八')).passed, true);
  assert.equal(core.grade(P4, P4.replace('5年', '五年')).passed, true);
  assert.equal(core.grade('她连续五年参加', '她连续5年参加').passed, true);
});

test('same-sounding characters are not counted as mistakes', () => {
  // 李想 heard as 理想, 她 heard as 他, 裁缝 heard as 才缝
  const heard = P1.replace(/李想/g, '理想').replace(/她/g, '他').replace('裁缝', '才缝');
  assert.equal(core.grade(P1, heard).passed, true);
});

test('a skipped word is caught and marked in place', () => {
  const heard = P1.replace('南方', '');
  const result = core.grade(P1, heard);
  assert.equal(result.passed, false);
  assert.equal(result.missing, 2);
  const chars = Array.from(P1);
  const missingChars = chars.filter((_, i) => result.marks[i] === 'missing').join('');
  assert.equal(missingChars, '南方');
});

test('a wrong word is caught', () => {
  const result = core.grade(P1, P1.replace('广州', '上海'));
  assert.equal(result.passed, false);
  assert.equal(result.wrong, 2);
  assert.deepEqual(result.substitutions.map((s) => s.expected).join(''), '广州');
});

test('extra words count, hesitation sounds do not', () => {
  assert.equal(core.grade('她没有放弃', '她真的没有放弃').slips, 2);
  assert.equal(core.grade('她没有放弃', '嗯她没有呃放弃').passed, true);
});

test('allowed slips loosen the pass mark', () => {
  const heard = '她没有放';
  assert.equal(core.grade('她没有放弃', heard, 0).passed, false);
  assert.equal(core.grade('她没有放弃', heard, 1).passed, true);
});

test('saying nothing does not pass', () => {
  assert.equal(core.grade(P1, '').passed, false);
  assert.equal(core.grade('', '', 3).passed, false);
});

test('a mistake inside a number marks the whole number', () => {
  const result = core.grade('1988年', '一九八七年');
  const marks = result.marks.join(',');
  assert.equal(marks, 'wrong,wrong,wrong,wrong,ok');
});

test('hide order covers every spoken character once and nothing else', () => {
  const order = core.makeHideOrder(P1);
  const positions = core.hideablePositions(P1);
  assert.equal(order.length, positions.length);
  assert.deepEqual([...order].sort((a, b) => a - b), positions);
  const chars = Array.from(P1);
  order.forEach((index) => assert.ok(!'，。'.includes(chars[index])));
});

test('each level hides ten more and stepping back restores the last ten', () => {
  const order = core.makeHideOrder(P1);
  const level2 = core.hiddenSet(order, 2, 10);
  const level3 = core.hiddenSet(order, 3, 10);
  assert.equal(level2.size, 20);
  assert.equal(level3.size, 30);
  level2.forEach((index) => assert.ok(level3.has(index)));
  assert.equal(core.hiddenSet(order, 99, 10).size, order.length);
  assert.equal(core.hiddenSet(order, 0, 10).size, 0);
});

test('progress: ten in a row passes off', () => {
  const settings = { goal: 10, onMiss: 'stepBack' };
  let progress = { level: 0, streak: 0, best: 0, passedOff: false };
  for (let i = 0; i < 9; i += 1) progress = core.nextProgress(progress, true, settings);
  assert.equal(progress.passedOff, false);
  assert.equal(progress.streak, 9);
  progress = core.nextProgress(progress, true, settings);
  assert.equal(progress.passedOff, true);
  assert.equal(progress.level, 10);
});

test('progress: a miss resets the streak and follows the chosen rule', () => {
  const start = { level: 5, streak: 5, best: 5, passedOff: false };
  const stepBack = core.nextProgress(start, false, { goal: 10, onMiss: 'stepBack' });
  assert.deepEqual([stepBack.streak, stepBack.level, stepBack.best], [0, 4, 5]);
  assert.equal(core.nextProgress(start, false, { goal: 10, onMiss: 'retry' }).level, 5);
  assert.equal(core.nextProgress(start, false, { goal: 10, onMiss: 'startOver' }).level, 0);
  const atZero = core.nextProgress({ level: 0, streak: 0 }, false, { goal: 10, onMiss: 'stepBack' });
  assert.equal(atZero.level, 0);
});

test('sentences are split with their positions', () => {
  const text = '她没有放弃。妈妈也鼓励她！真的吗';
  const pieces = core.splitSentences(text).map((s) => Array.from(text).slice(s.start, s.end).join(''));
  assert.deepEqual(pieces, ['她没有放弃。', '妈妈也鼓励她！', '真的吗']);
});

test('voice text writes numbers out and timings map back to the passage', () => {
  const text = '1988年，她连续5年。';
  const { voiceText, map } = core.toVoiceText(text);
  assert.equal(voiceText, '一九八八年，她连续五年。');
  assert.deepEqual(map, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const count = Array.from(voiceText).length;
  const alignment = {
    character_start_times_seconds: Array.from({ length: count }, (_, i) => i),
    character_end_times_seconds: Array.from({ length: count }, (_, i) => i + 1),
  };
  const times = core.timesForPassage(text, alignment);
  assert.equal(times.length, Array.from(text).length);
  assert.deepEqual(times[0], [0, 1]);
  assert.deepEqual(times[9], [9, 10]);
});

test('a longer number shares its timing across its digits', () => {
  const text = '有25个';
  const { voiceText, map } = core.toVoiceText(text);
  assert.equal(voiceText, '有二十五个');
  assert.deepEqual(map, [0, 1, 1, 2, 3]);
  const times = core.timesForPassage(text, {
    character_start_times_seconds: [0, 1, 2, 3, 4],
    character_end_times_seconds: [1, 2, 3, 4, 5],
  });
  assert.deepEqual(times, [[0, 1], [1, 3], [3, 4], [4, 5]]);
});

test('timings that do not line up are ignored rather than guessed', () => {
  assert.equal(core.timesForPassage('你好', { character_start_times_seconds: [0], character_end_times_seconds: [1] }), null);
});

test('the text fingerprint changes when the wording changes', () => {
  assert.equal(core.textKey('你好。'), core.textKey(' 你好。 '));
  assert.notEqual(core.textKey('你好。'), core.textKey('你好！'));
});
