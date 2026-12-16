import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_READING_DISPLAY,
  READING_FONT_OPTIONS,
  loadReadingDisplayPreferences,
  saveReadingDisplayPreferences,
  normalizeReadingDisplayPreferences,
  readingTextStyle,
} from './displayPreferences.ts';

test('default prose typography avoids Windows bitmap SimSun and uses crisp modern sans stack with comfortable lineHeight', () => {
  const style = readingTextStyle(DEFAULT_READING_DISPLAY);
  assert.equal(style.fontSize, '17px');
  assert.equal(style.lineHeight, '1.95');
  assert.match(style.fontFamily, /Microsoft YaHei/);
  assert.doesNotMatch(style.fontFamily, /SimSun/);
  const songOption = READING_FONT_OPTIONS.find((option) => option.value === 'song');
  assert.ok(songOption);
  assert.doesNotMatch(songOption.family, /SimSun/);
});

test('chosen typography survives reader remounts and restoring defaults replaces the saved choice', () => {
  const values = new Map();
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
  saveReadingDisplayPreferences({fontSize: 25, font: 'kai', lineHeight: 2.2}, storage);
  const loaded = loadReadingDisplayPreferences(storage);
  assert.deepEqual(loaded, {fontSize: 25, font: 'kai', lineHeight: 2.2});
  const style = readingTextStyle(loaded);
  assert.equal(style.fontSize, '25px');
  assert.equal(style.lineHeight, '2.2');
  assert.match(style.fontFamily, /KaiTi/);
  saveReadingDisplayPreferences(normalizeReadingDisplayPreferences(null), storage);
  assert.deepEqual(loadReadingDisplayPreferences(storage), {fontSize: 17, font: 'default', lineHeight: 1.95});
});

test('corrupt or unavailable browser storage cannot break chapter reading', () => {
  assert.deepEqual(loadReadingDisplayPreferences({getItem: () => '{broken'}), {fontSize: 17, font: 'default', lineHeight: 1.95});
  assert.deepEqual(loadReadingDisplayPreferences({getItem: () => {throw Error('denied');}}), {fontSize: 17, font: 'default', lineHeight: 1.95});
  assert.doesNotThrow(() => saveReadingDisplayPreferences({fontSize: 24, font: 'sans', lineHeight: 1.75}, {setItem: () => {throw Error('quota');}}));
  assert.deepEqual(loadReadingDisplayPreferences(null), {fontSize: 17, font: 'default', lineHeight: 1.95});
});

test('saved values are bounded and unknown fonts or lineHeights fall back safely', () => {
  assert.deepEqual(normalizeReadingDisplayPreferences({fontSize: 999, font: 'song'}), {fontSize: 32, font: 'song', lineHeight: 1.95});
  assert.deepEqual(normalizeReadingDisplayPreferences({fontSize: -4, font: 'sans', lineHeight: 1.75}), {fontSize: 14, font: 'sans', lineHeight: 1.75});
  const invalid = normalizeReadingDisplayPreferences({fontSize: 'huge', font: 'url(https://invalid/font)', lineHeight: 99});
  assert.deepEqual(invalid, {fontSize: 17, font: 'default', lineHeight: 1.95});
  assert.ok(!readingTextStyle(invalid).fontFamily.includes('url('));
  assert.deepEqual(normalizeReadingDisplayPreferences({fontSize: NaN, font: 'kai'}), {fontSize: 17, font: 'kai', lineHeight: 1.95});
});
