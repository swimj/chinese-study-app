import { lookupLocal, type Dictionary } from './src/reading/reader-dictionary.ts';

type Readings = readonly { pinyin: string }[];

function singleReading(senses: Readings): string | undefined {
  const readings = new Set(senses.map(sense => sense.pinyin.trim().normalize('NFC')));
  if (readings.size === 1) return [...readings][0] || undefined;
}

/** Use a whole expression's reading first. A phrase needs agreed word boundaries
 * and a single catalog reading for every word in the answer. */
export function catalogReading(form: string, sensesFor: (form: string) => Readings, dictionary?: Dictionary): string | undefined {
  if (!/\p{Script=Han}/u.test(form)) return;
  const whole = sensesFor(form);
  if (whole.length) return singleReading(whole);
  if (!dictionary) return;

  const words: string[] = [];
  for (let start = 0; start < form.length;) {
    const character = String.fromCodePoint(form.codePointAt(start)!);
    const end = start + character.length;
    if (/^[\s，。！？、；：,.!?]$/u.test(character)) {
      if (character.trim()) words.push(character);
      start = end;
      continue;
    }
    const { occurrence } = lookupLocal(dictionary, { kind: 'tap', text: form, start, end });
    if (!occurrence || occurrence.start !== start) return;
    const reading = singleReading(sensesFor(form.slice(start, occurrence.end)));
    if (!reading) return;
    words.push(reading);
    start = occurrence.end;
  }
  return words.join(' ').replace(/ ([，。！？、；：,.!?])/gu, '$1');
}
