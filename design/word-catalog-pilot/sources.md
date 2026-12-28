# Passage sources and credits for the raw catalog pilot

These credits and sampling decisions document the [scorer’s fixtures](README.md). The first 350 natural taps sample word occurrences in two genres. The passage selector and annotator (Codex, GPT-6) worked without access to the generated catalog or model decisions. The 24 additional challenge selections test specified readings, meanings and boundaries. Keep their results separate when estimating coverage. [Passages](passages.jsonl) · [Taps and editorial readings](taps.jsonl)

## Story pages

Global ASP publishes Chinese translations of African Storybook texts. These 224 taps use pages from the first six `zh/` stories in numeric ID order marked `[CC-BY]` at commit `788ac05f83790a9fda27dfa8f2d449808ed1825e`. Translator for all six is **dohliam**. The project licenses the text under Creative Commons Attribution 4.0. This fixture reproduces page text with its internal line breaks, omits illustrations and adds independent tap annotations. In a passage ID such as `asp-0006-3`, the final number is the body page, counted from one. [Repository license and credits](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/README.md#license) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| Story ID and title | Text credit |
| --- | --- |
| [0001 一个很高的人](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0001_一个很高的人.md) | Cornelius Gulere |
| [0004 山羊、野狗、和水牛](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0004_山羊、野狗、和水牛.md) | Fabian Wakholi |
| [0006 阿南西和智慧](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0006_阿南西和智慧.md) | Ghanaian folktale |
| [0007 找水](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0007_找水.md) | Augustine Napagi |
| [0008 你在做什么](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0008_你在做什么.md) | Nina Orange |
| [0010 乌干达动物](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0010_乌干达动物.md) | Wendy Parry |

## Encyclopedia sentences

The other 126 natural taps use the first 30 test sentences in the **Universal Dependencies Chinese GSDSimp** treebank. Its Chinese Wikipedia text was converted from traditional to simplified script by the source project. A passage ID such as `gsd-test-s3` identifies the source record `test-s3`. Peng Qi and Koichi Yasuoka are the credited treebank contributors. The project distributes the treebank under Creative Commons Attribution-ShareAlike 4.0. The verbatim sentence extracts and their tap annotations in this fixture are available under that license. [Pinned corpus](https://github.com/UniversalDependencies/UD_Chinese-GSDSimp/blob/b79a1c2f7ba7f9b264808d91c6886a67b7f847a3/zh_gsdsimp-ud-test.conllu) · [Provenance and terms](https://github.com/UniversalDependencies/UD_Chinese-GSDSimp/blob/b79a1c2f7ba7f9b264808d91c6886a67b7f847a3/README.md) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)

## Sampling and adjudication

1. Use the story page body between `##` markers, trimmed at the edges, and the treebank sentence's `# text` field. The source unit is a page or a sentence. Index all-Han tokens from the stories with `Intl.Segmenter('zh', {granularity: 'word'})` (Node 26.13.0, ICU 79.1). Use the original CoNLL-U token rows for encyclopedia text. These initial boundaries serve only to sample click positions.
2. Rank token occurrences within each genre by ascending hexadecimal SHA-256 of the UTF-8 string `passageId/start`, where `start` is the token's decimal UTF-16 start offset. Take the first 224 story and 126 encyclopedia occurrences. Within each occurrence, use the last six hex digits of the same hash modulo token length to pick the character to click. All sampled characters are in the Basic Multilingual Plane. Each click has its own ID, even when two different clicks land inside one subsequently adjudicated word. There are 345 distinct gold occurrences for 350 clicks.
3. For each frozen click, read the passage to annotate a reasonable lexical span, citation reading and contextual contribution. Gold spans can extend or shorten the source token. The two natural occurrences of 这 before a classifier leave zhè and zhèi unresolved. The gold fields are scoring evidence and are withheld from the decision question. Alternative readings, boundaries or glosses can warrant individual review. The sample weights reflect two published collections and include high-frequency particles, repeated story formulas and encyclopedia names. Actual learner clicks could have a different distribution.
4. The passage authoring agent wrote `c01`–`c24` specifically for this challenge set after seeing the ranked input spellings. Each is an exact selection. Three intentionally cut a compound and two present an unresolved reading. Other probes have an identifiable sense, including unusual pronunciations and classifiers. Whether the candidate list contains that sense is determined against the frozen catalog. The marking `mustDefer` records an intrinsic reason to reject all candidates, such as a broken span. An absent contextual sense also requires deferral when scoring a particular menu.

No complete passage appears verbatim in the prior lookup, sense or decision fixtures, or in the frequency pilot's 76 source records. This check removed focus brackets and whitespace for comparison. [Lookup fixtures](../../lookup-experiment/cases.ts) · [Sense fixtures](../../lookup-experiment/sense-cases.ts) · [Decision fixtures](../../lookup-experiment/decision-cases.ts) · [Frequency pilot sources](https://github.com/swimj/chinese-study-app/blob/4f5f644118606444fd9935479b9d3cabd7dbe59a/spikes/mandarin-journal/design/segmentation-pilot/raw.tsv)

## Natural sample extension

The first run yielded 45 natural pilot acceptances. To reach at least 200 natural acceptances, the extension adds a fixed 1,600 clicks using the same sampling frame, token ranking, click-position rule, corpus revisions and 64% / 36% genre weights. The next twelve CC BY story IDs supply 1,024 clicks across 116 pages. The next 120 treebank test sentences (31–150 inclusive) supply 576 clicks across 117 sentences. The additional story text is reproduced and annotated under the same project license as above. [Frozen passages](extension/passages.jsonl) · [Click positions](extension/taps.jsonl) · [Gold annotations](extension/gold.jsonl)

| Story ID and title | Text credit | Chinese translator |
| --- | --- | --- |
| [0027 决定](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0027_决定.md) | Ursula Nafula | Vicky Liu |
| [0049 彩虹](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0049_彩虹.md) | Ursula Nafula | dohliam |
| [0052 辛波薇亚](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0052_辛波薇亚.md) | Rukia Nantale | Vicky Liu |
| [0057 萨内在商店](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0057_萨内在商店.md) | Alice Kapolondo | Xingxing (Winny) Wang |
| [0064 乔伊上学](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0064_乔伊上学.md) | Augustine Napagi | dohliam |
| [0066 诺孜贝儿和三根头发](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0066_诺孜贝儿和三根头发.md) | Tessa Welch | Vicky Liu |
| [0072 指蜜鸟的复仇](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0072_指蜜鸟的复仇.md) | Zulu folktale | Vicky Liu |
| [0084 德马尼和德玛萨尼](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0084_德马尼和德玛萨尼.md) | South African Folktale | dohliam |
| [0086 我在学校做什么](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0086_我在学校做什么.md) | Ivan Higenyi | dohliam |
| [0087 我喜欢看书](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0087_我喜欢看书.md) | Letta Machoga | dohliam |
| [0089 和植物聊天的卡莱](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0089_和植物聊天的卡莱.md) | Ursula Nafula | Vicky Liu |
| [0093 宝贝儿子](https://github.com/global-asp/global-asp/blob/788ac05f83790a9fda27dfa8f2d449808ed1825e/zh/0093_宝贝儿子.md) | Cissy Namugerwa, Nanyonga Allen | dohliam |

The extension click IDs run from `x0001` to `x1600`. Each has a matching ID in the separate gold file. The annotator had seen the first sample’s aggregate acceptance count and the ranked input spellings, and had no access to either catalog’s menus or the individual model outcomes. For each click the annotator inspected its passage, chose a lexical span, wrote English senses with shared labels for repeated uses, and reviewed contextual variants. The offline **pypinyin 0.55.0** dictionary supplied initial transliterations. The annotator corrected readings against context, including polyphones, neutral tones, names, citation tones and erhua. Nine contexts leave the pronunciation unresolved. English glosses and pinyin are references for judging whether a card is defensible in the passage. [pypinyin](https://github.com/mozillazg/python-pinyin/tree/v0.55.0)

The 1,600 clicks hit 1,535 distinct gold occurrences. The story twice repeats the page 我可以念给谁听呢？ at different source positions. The sample retains both. Freshness and UTF-16 span checks also passed for the extension against the first cohort, the earlier lookup fixtures and the ranking corpus.
