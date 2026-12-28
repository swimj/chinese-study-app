import { fileURLToPath } from 'node:url';
import { createReaderCatalog, type WordEntry } from '../src/reading/reader-catalog.ts';

export const returnReadings: WordEntry[] = [
  { wordId: 'huan2', forms: ['还', '還'], pinyin: 'huán',
    senses: [{ senseId: 'return', label: 'give something back' }] },
  { wordId: 'hai2', forms: ['还', '還'], pinyin: 'hái',
    senses: [{ senseId: 'still', label: 'still' }, { senseId: 'also', label: 'also' }] },
];

const catalog = createReaderCatalog([
  ...returnReadings,
  { wordId: 'paomo', forms: ['泡沫'], pinyin: 'pàomò',
    senses: [{ senseId: 'foam', label: 'foam' }, { senseId: 'bubble', label: 'a financial bubble' }] },
  { wordId: 'chui', forms: ['垂'], pinyin: 'chuí', senses: [{ senseId: 'hang', label: 'hang down' }] },
  { wordId: 'kiosk', forms: ['报刊亭'], pinyin: 'bàokāntíng', senses: [{ senseId: 'stand', label: 'newsstand' }] },
]);

export const lookupData = {
  release: { identity: { id: 'seed', digest: 'a'.repeat(64) }, close() {} },
  dictionaryPath: fileURLToPath(new URL('./reader-dictionary.u8', import.meta.url)),
  catalogSnapshot: () => catalog,
};
