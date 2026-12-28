# Segmentation pilot and the v1 lexicon

This decision record explains why v1 uses ranked headwords and how the
[boundary evaluation](../language-assets/tools/evaluate-lex.mjs) uses the
pilot’s annotated passages.

## The v1 release decision

In the [raw catalog pilot](word-catalog-pilot/README.md#every-invalid-acceptance),
the cards for 回 and 会 were valid on their own. Both errors came from
missing the longer verb, 回答 or 学会. Of 1,712 natural taps that would have
needed contextual lookup, 1,208 had no candidate. Even a spelling without a card can give the
[reader](architecture/reader.md) the right span. The v1 build ranked
[CC-CEDICT headwords](../language-assets/releases/v1/NOTICE.md) by usefulness
and spot-checked independently authored cards.

The evaluation compared 20k, 30k and 40k lists against the bundled sample
and seed catalog. It required at least 97% exact spans among newly or
differently resolved taps, more exact spans overall and passing controls
including 回答 and 学会. The scorer selected no list. The product owner
chose the frozen 30,000 spellings for v1 despite that result.
[Fetch the release](../language-assets/README.md#fetch-and-verify-a-release)
for the scores in `reports/first-build.md`.

## What the pilot produced

Codex (GPT-6) wrote two batches and marked word boundaries in all six. The evaluation tests every Han character against those boundaries. The [catalog pilot](word-catalog-pilot/README.md) used the frequency counts to choose its 128 spellings.

| Batch | Raw material | Han characters | Counted occurrences |
| --- | --- | ---: | ---: |
| reading | All ten paragraphs of 河边的报刊亭 and 散场以后 | 857 | 639 |
| fixture | Seven scripted learner messages, including a switch to English | 92 | 64 |
| tatoeba | 41 credited Mandarin sentences in both scripts | 630 | 413 |
| news | Five paragraphs of original Wikinews arts reporting | 520 | 281 |
| guide | Original traditional Chinese guide to scanning family photos | 527 | 373 |
| chat | Original simplified Chinese neighbourhood thread about a repair stall | 495 | 340 |
| **Total** | **76 records** | **3,121** | **2,110** |

There are **964 distinct forms**, including 627 multi-character forms and 657 singletons. 玻璃 occurs four times across the story and the guide. Of the three occurrences of 庆功 and three of 派对, all six come from the same article. The batch counts expose repetition of that kind when interpreting rank.

| Source text | Marked units (spaces show boundaries) | Judgment |
| --- | --- | --- |
| 青绿色的铁皮被雨冲得发白 | 青绿色 的 铁皮 被 雨 冲 得 发白 | A named colour with an attributive particle and a result verb. The complement marker stands alone. |
| 請將這個檔案用電子郵件寄出。 | 請 將 這 個 檔案 用 電子郵件 寄出 。 | 電子郵件 names a medium. 這 and its classifier can vary independently. |
| 周阿姨把原来的订报广告揭下来 | 周 阿姨 把 原来 的 订 报 广告 揭 下来 | Keep the surname and kinship title independently available for taps. |
| 庆功派对 | 庆功 派对 | The type of party varies. Repetition of the phrase in the report gives no reason to fuse it. |

The [raw records](segmentation-pilot/raw.tsv) and [segmented records](segmentation-pilot/segmented.txt) share batch and record IDs. Each additional tab marks one boundary. Removing those tabs reconstructs the raw record, including punctuation and original spaces. The [form counts](segmentation-pilot/forms.tsv) are in UTF-8 byte order with per-batch contributions. The [batch manifest](segmentation-pilot/batches.json) records source, rights, version, agent and date. [Tatoeba credits](segmentation-pilot/tatoeba-credits.tsv) identify each contributor and original sentence.

From the repository root, verify all records and the table offline. [Pilot recount](segmentation-pilot/recount.mjs)

```sh
cd design/segmentation-pilot
node recount.mjs | diff -u forms.tsv -
```

## Boundary guidelines · journal-seg-v1

Mark the surface expression a reader could reasonably tap as one word in context. Preserve each code point in order. Keep conventional compounds even when their parts also make sense. When in doubt, try substituting the modifier or object. A productive combination with the same ordinary meaning generally splits.

| Case | Decision |
| --- | --- |
| Compounds and complements | Keep objects and lexical units such as 报刊亭, 折叠椅, 電子郵件, 发白 and 看见. Keep 下雨 as the ordinary weather verb. Split a modifier or replaceable object (旧 / 报刊亭, 买 / 菜, 修 / 钟). Split productive complements, including physical placement (带 / 上, 装 / 上), completion (换 / 好) and direction (揭 / 下来, 看 / 起來). Keep a conventional result verb such as 找到. Inserting a potential marker splits the unit (看 / 不 / 清). |
| Names and titles | Keep a personal or geographic name as written, including a contiguous transliteration such as 威斯敏斯特. Split titles and address prefixes (周 / 阿姨, 老 / 何). A script change or middle dot ends a Han component (米歇尔 / · / 拉米). Segment book titles and long institutional descriptions internally. Retain established short names such as 道德經 and 纽约市. |
| Quantities | Keep the written cardinal together, including adjacent estimates such as 六七. Split ordinal marker, classifier, date or time unit and noun (第 / 二 / 天, 两 / 只 / 麻雀, 15 / 分钟). Keep lexical forms such as 一切, 一会儿 and 一下. |
| Particles | Split aspect 了, 着/著 and 过/過, possessive/nominalizing 的, adverbial 地 and complement 得. Keep spellings integral to a word such as 觉得, 地方, 記得 and 来得及. Split negated or interrupted constructions (想 / 了 / 想, 等 / 得 / 及). |
| Set phrases and repetition | Keep a conventional idiom such as 奇装异服 and lexical reduplication such as 敲敲打打. Keep contiguous AA (看看), and the reduplicated surface of an established separable verb (透透气 from 透气). Split open repetitions such as 停 / 一 / 停 and 看 / 着 / 看 / 着. Count only the actual surface occurrence. |
| Foreign material | Keep a Han loan or transliteration as above. Preserve Latin text, digits, punctuation and spaces on the annotation line, with a boundary at each Han/non-Han transition. English `get distracted` in the library fixture contributes zero forms. |

For counting, admit 1–8 code points all matching the reader's `Script=Han`. Exclude punctuation, whitespace, Latin, Arabic/full-width digits, mixed tokens and tokens made entirely from the Han numeral list in the recount (including 零, 两/兩, financial numerals and 半). Allow the lexical exception 万一/萬一 (“in case”). The surface filter can lose a standalone surname such as 万. Quantifiers 几 and classifiers such as 个 survive. Keep accepted singletons. No smoothing, aliases, substring counts or extra counts for an idiom's components.
