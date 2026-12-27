const comparisonTrials = {
  "lookup": {
    "kiosk-newsstand": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1394,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand; a kiosk selling newspapers and magazines",
          "chunks": []
        },
        "costUsd": 0.001564
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 766,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand (the kiosk selling newspapers and magazines)",
          "chunks": []
        },
        "costUsd": 0.00005955
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 856,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bào kān tíng",
          "gloss": "newsstand; 报刊亭 is the newsstand by the river",
          "chunks": []
        },
        "costUsd": 0.0000802
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2352,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bào kān tíng",
          "gloss": "newsstand",
          "chunks": []
        },
        "costUsd": 0.0001022
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2660,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newspaper-and-magazine kiosk (newsstand), here the old one by the river",
          "chunks": []
        },
        "costUsd": 0.0001879
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2039,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand",
          "chunks": []
        },
        "costUsd": 0.0026595
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 804,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bào kān tíng",
          "gloss": "newsstand",
          "chunks": []
        },
        "costUsd": 0.0002321
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1162,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand",
          "chunks": []
        },
        "costUsd": 0.001494
      }
    ],
    "kiosk-still": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1199,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still (the long-expired ad remains posted)",
          "chunks": []
        },
        "costUsd": 0.001512
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 1010,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still; also — here it adds that, besides what was just mentioned, a long-expired newspaper-subscription ad remains stuck there.",
          "chunks": []
        },
        "costUsd": 0.000056668
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 753,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still; the old newspaper-subscription ad is still stuck on the glass",
          "chunks": []
        },
        "costUsd": 0.0000776
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1428,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still; indicates the ad is still posted there",
          "chunks": []
        },
        "costUsd": 0.0001176
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2259,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still; the adverb says an expired newspaper-subscription ad is still stuck on the glass.",
          "chunks": []
        },
        "costUsd": 0.0002029
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2259,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still; also",
          "chunks": []
        },
        "costUsd": 0.003036
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 649,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still",
          "chunks": []
        },
        "costUsd": 0.0002399
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1033,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still (the ad is still up even though it expired long ago)",
          "chunks": []
        },
        "costUsd": 0.001662
      }
    ],
    "kiosk-return": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1127,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return it (the borrowed umbrella)",
          "chunks": []
        },
        "costUsd": 0.001476
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 769,
        "answer": {
          "span": "再还",
          "pinyin": "zài huán",
          "gloss": "then return it (give it back later)",
          "chunks": []
        },
        "costUsd": 0.000044018
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1055,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "bring it back / return it",
          "chunks": []
        },
        "costUsd": 0.0000733
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2352,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return it (the umbrella) later",
          "chunks": []
        },
        "costUsd": 0.0001148
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2473,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "to return (a borrowed umbrella), here meaning give it back later",
          "chunks": []
        },
        "costUsd": 0.0002219
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1570,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "to return (something borrowed)",
          "chunks": []
        },
        "costUsd": 0.002376
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 653,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "to return (an item)",
          "chunks": []
        },
        "costUsd": 0.0002099
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 993,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return it (the borrowed umbrella)",
          "chunks": []
        },
        "costUsd": 0.001476
      }
    ],
    "show-listening": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1088,
        "answer": {
          "span": "听",
          "pinyin": "tīng",
          "gloss": "listen, in the repeated pattern 听着听着 (“as I kept listening”)",
          "chunks": []
        },
        "costUsd": 0.0016
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 514,
        "answer": {
          "span": "听着",
          "pinyin": "tīngzhe",
          "gloss": "listening (to it)",
          "chunks": []
        },
        "costUsd": 0.000041518
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1127,
        "answer": {
          "span": "听着",
          "pinyin": "tīngzhe",
          "gloss": "tīngzhe",
          "chunks": []
        },
        "costUsd": 0.0000755
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1453,
        "answer": {
          "span": "听着",
          "pinyin": "tīngzhe",
          "gloss": "while listening",
          "chunks": []
        },
        "costUsd": 0.000126
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2524,
        "answer": {
          "span": "听着",
          "pinyin": "tīng zhe",
          "gloss": "while listening; 着 marks the ongoing state of listening, leading into the next action",
          "chunks": []
        },
        "costUsd": 0.0002509
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2792,
        "answer": {
          "span": "听着听着",
          "pinyin": "tīngzhe tīngzhe",
          "gloss": "as (I) kept listening; after listening for a while",
          "chunks": []
        },
        "costUsd": 0.003387
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 694,
        "answer": {
          "span": "听着",
          "pinyin": "tīng zhe",
          "gloss": "listening",
          "chunks": []
        },
        "costUsd": 0.0002489
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1416,
        "answer": {
          "span": "听着听着",
          "pinyin": "tīng zhe tīng zhe",
          "gloss": "As I kept listening…",
          "chunks": []
        },
        "costUsd": 0.00196
      }
    ],
    "kiosk-sew": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1038,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew (here, to hem the trouser legs)",
          "chunks": []
        },
        "costUsd": 0.001542
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 558,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew (as in sewing buttons on)",
          "chunks": []
        },
        "costUsd": 0.000041368
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 751,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "The sewing for my trouser hems",
          "chunks": []
        },
        "costUsd": 0.0000746
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1481,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew",
          "chunks": []
        },
        "costUsd": 0.0001341
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 3175,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew; here, to sew on the few remaining buttons near the trouser hem",
          "chunks": []
        },
        "costUsd": 0.000258
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2502,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew; to stitch",
          "chunks": []
        },
        "costUsd": 0.003447
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 670,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew",
          "chunks": []
        },
        "costUsd": 0.0002421
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1108,
        "answer": {
          "span": "缝",
          "pinyin": "féng",
          "gloss": "to sew (here, the trouser hems)",
          "chunks": []
        },
        "costUsd": 0.001522
      }
    ],
    "kiosk-first-glance": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1097,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yí kàn",
          "gloss": "At first glance; it looks black on a quick first look.",
          "chunks": []
        },
        "costUsd": 0.00159
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 537,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yī kàn",
          "gloss": "at first glance; on first seeing it (乍 here = 'just/first', bound with 一看)",
          "chunks": []
        },
        "costUsd": 0.000057368
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1075,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yī kàn",
          "gloss": "At first glance, it looks black.",
          "chunks": []
        },
        "costUsd": 0.000077
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1841,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yī kàn",
          "gloss": "at first glance",
          "chunks": []
        },
        "costUsd": 0.0001
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1358,
        "answer": {
          "span": "乍",
          "pinyin": "zhà",
          "gloss": "at first glance; suddenly. Here it means 'at first sight, looks black' (乍一看), so the expression is 乍一看 in context, but the character alone works as the adverb 'at first glance'.",
          "chunks": []
        },
        "costUsd": 0.0001587
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 3278,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yī kàn",
          "gloss": "at first glance",
          "chunks": []
        },
        "costUsd": 0.00402
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 726,
        "answer": {
          "span": "乍",
          "pinyin": "zhà",
          "gloss": "at first glance",
          "chunks": []
        },
        "costUsd": 0.0002437
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1101,
        "answer": {
          "span": "乍一看",
          "pinyin": "zhà yí kàn",
          "gloss": "at first glance",
          "chunks": []
        },
        "costUsd": 0.0015
      }
    ],
    "probe-study-life": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1065,
        "answer": {
          "span": "生命",
          "pinyin": "shēngmìng",
          "gloss": "life, as in “the origin of life”",
          "chunks": []
        },
        "costUsd": 0.001544
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 458,
        "answer": {
          "span": "生命的起源",
          "pinyin": "shēngmìng de qǐyuán",
          "gloss": "the origin of life",
          "chunks": []
        },
        "costUsd": 0.000044918
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 755,
        "answer": {
          "span": "生命",
          "pinyin": "shēng",
          "gloss": "life",
          "chunks": []
        },
        "costUsd": 0.0000712
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1662,
        "answer": {
          "span": "生命",
          "pinyin": "shēngmìng",
          "gloss": "life",
          "chunks": []
        },
        "costUsd": 0.0000977
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1395,
        "answer": {
          "span": "生命",
          "pinyin": "shēng mìng",
          "gloss": "life; living existence. Here 生 is bound in 生命, the word for life, as in 研究生命的起源 (studying the origin of life).",
          "chunks": []
        },
        "costUsd": 0.0001506
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1594,
        "answer": {
          "span": "生命",
          "pinyin": "shēngmìng",
          "gloss": "life",
          "chunks": []
        },
        "costUsd": 0.0022995
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 704,
        "answer": {
          "span": "生命",
          "pinyin": "shēngmìng",
          "gloss": "life",
          "chunks": []
        },
        "costUsd": 0.0002471
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1011,
        "answer": {
          "span": "生命",
          "pinyin": "shēngmìng",
          "gloss": "life, as in “the origin of life”",
          "chunks": []
        },
        "costUsd": 0.001544
      }
    ],
    "probe-grad-student": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1200,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiūshēng",
          "gloss": "graduate student(s)",
          "chunks": []
        },
        "costUsd": 0.0015
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 481,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiūshēng",
          "gloss": "graduate student (the 生 here completes 研究生)",
          "chunks": []
        },
        "costUsd": 0.000047518
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 746,
        "answer": {
          "span": "生",
          "pinyin": "shēng",
          "gloss": "student",
          "chunks": []
        },
        "costUsd": 0.000071
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1164,
        "answer": null,
        "failed": true,
        "costUsd": 0.000078
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1138,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiùshēng",
          "gloss": "graduate student; here the people doing the research in the department",
          "chunks": []
        },
        "costUsd": 0.0001375
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1705,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiūshēng",
          "gloss": "graduate student",
          "chunks": []
        },
        "costUsd": 0.0024075
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 598,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiūshēng",
          "gloss": "graduate student",
          "chunks": []
        },
        "costUsd": 0.0002512
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 988,
        "answer": {
          "span": "研究生",
          "pinyin": "yánjiūshēng",
          "gloss": "graduate student(s)",
          "chunks": []
        },
        "costUsd": 0.0015
      }
    ],
    "probe-duck": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 979,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.00142
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 501,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck; here, a duck by the lake",
          "chunks": []
        },
        "costUsd": 0.00005335
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1035,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.000071
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2129,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.000108
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1157,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck; here a single duck by the lake, with the following clause showing it leads three ducklings.",
          "chunks": []
        },
        "costUsd": 0.000142
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1529,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.0020085
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 685,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.0002399
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1035,
        "answer": {
          "span": "鸭",
          "pinyin": "yā",
          "gloss": "duck",
          "chunks": []
        },
        "costUsd": 0.00142
      }
    ],
    "probe-screwdriver": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1080,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.00151
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 616,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver; 螺丝 here is the bound first part of the tool name, not 'silk thread'",
          "chunks": []
        },
        "costUsd": 0.000057568
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 860,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screw; here, part of 螺丝刀 (“screwdriver”).",
          "chunks": []
        },
        "costUsd": 0.0000825
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2144,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.000128
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1245,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver; 丝 is part of the bound expression 螺丝刀 here, so the whole three-character word is the unit.",
          "chunks": []
        },
        "costUsd": 0.0001513
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1730,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.0027195
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 689,
        "answer": {
          "span": "螺丝",
          "pinyin": "luósī",
          "gloss": "screw",
          "chunks": []
        },
        "costUsd": 0.0002449
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1087,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.00151
      }
    ],
    "probe-cannot-eat": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1226,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "can’t manage to eat (here, because she’s so anxious)",
          "chunks": []
        },
        "costUsd": 0.001586
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 748,
        "answer": {
          "span": "不下",
          "pinyin": "bù xià",
          "gloss": "cannot (get food down); here 吃不下 means unable to eat because she is so anxious",
          "chunks": []
        },
        "costUsd": 0.000068532
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 892,
        "answer": {
          "span": "不下",
          "pinyin": "bù xià",
          "gloss": "She was so frantic she couldn’t even eat.",
          "chunks": []
        },
        "costUsd": 0.0000758
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1694,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "couldn’t eat",
          "chunks": []
        },
        "costUsd": 0.0001303
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2622,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "unable to eat (potential form: can't get food down); here she is so anxious she can't eat",
          "chunks": []
        },
        "costUsd": 0.0002634
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2499,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "unable to eat (here, too anxious to stomach food).",
          "chunks": []
        },
        "costUsd": 0.003
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 757,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "unable to eat (due to worry or fullness)",
          "chunks": []
        },
        "costUsd": 0.0002687
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1446,
        "answer": {
          "span": "吃不下",
          "pinyin": "chī bu xià",
          "gloss": "can’t get any food down",
          "chunks": []
        },
        "costUsd": 0.002176
      }
    ],
    "probe-surname": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1116,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "Shan (a surname)",
          "chunks": []
        },
        "costUsd": 0.001468
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 805,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "a surname (read Shàn here, not dān)",
          "chunks": []
        },
        "costUsd": 0.000043968
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 926,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "姓氏“单”，读作 Shàn。",
          "chunks": []
        },
        "costUsd": 0.0000754
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1769,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "the surname Shàn",
          "chunks": []
        },
        "costUsd": 0.0001224
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1182,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "Used here as a surname (Shan); 单 as a surname is read Shàn, not dān.",
          "chunks": []
        },
        "costUsd": 0.0001423
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1856,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "Shan (a Chinese surname)",
          "chunks": []
        },
        "costUsd": 0.0026055
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 717,
        "answer": {
          "span": "单",
          "pinyin": "shàn",
          "gloss": "Shan (a surname)",
          "chunks": []
        },
        "costUsd": 0.0002468
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 960,
        "answer": {
          "span": "单",
          "pinyin": "Shàn",
          "gloss": "Shan (a surname)",
          "chunks": []
        },
        "costUsd": 0.001578
      }
    ],
    "probe-ticket": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1028,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket for the ride",
          "chunks": []
        },
        "costUsd": 0.001466
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 597,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket (for the vehicle); the selection is exactly this word.",
          "chunks": []
        },
        "costUsd": 0.000048418
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 923,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket for the ride",
          "chunks": []
        },
        "costUsd": 0.0000733
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 962,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket for the ride",
          "chunks": []
        },
        "costUsd": 0.0000733
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1290,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "train or bus ticket; the selected text is the whole word 车票, so return it as is, with the passage reading 请拿好车票 'please hold your ticket well before boarding'.",
          "chunks": []
        },
        "costUsd": 0.0001554
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2040,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket (for boarding a bus, train, etc.)",
          "chunks": []
        },
        "costUsd": 0.002709
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 717,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket",
          "chunks": []
        },
        "costUsd": 0.0002465
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1089,
        "answer": {
          "span": "车票",
          "pinyin": "chēpiào",
          "gloss": "ticket for the bus or train",
          "chunks": []
        },
        "costUsd": 0.001486
      }
    ],
    "probe-concrete-tool": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1075,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.001514
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 627,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver (the tool)",
          "chunks": []
        },
        "costUsd": 0.000043168
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 737,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.0000757
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 854,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "a screwdriver",
          "chunks": []
        },
        "costUsd": 0.0000752
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1176,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver; the tool the speaker searched for while repairing a drawer",
          "chunks": []
        },
        "costUsd": 0.000143
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1653,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.002295
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 716,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.0002505
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1016,
        "answer": {
          "span": "螺丝刀",
          "pinyin": "luósīdāo",
          "gloss": "screwdriver",
          "chunks": []
        },
        "costUsd": 0.001514
      }
    ],
    "probe-play": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1110,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "to play (this piece on an instrument)",
          "chunks": []
        },
        "costUsd": 0.001488
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 542,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "play (a piece on a stringed instrument)",
          "chunks": []
        },
        "costUsd": 0.000042018
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 793,
        "answer": {
          "span": "弹",
          "pinyin": "dàn",
          "gloss": "It’s her turn to play this piece.",
          "chunks": []
        },
        "costUsd": 0.0000739
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1860,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "play (a piece of music)",
          "chunks": []
        },
        "costUsd": 0.0001149
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2877,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "to play (a stringed or keyboard instrument); here, 轮到她弹这首曲子了 means 'it's her turn to play this piece.'",
          "chunks": []
        },
        "costUsd": 0.0002811
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1478,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "to play (a musical instrument)",
          "chunks": []
        },
        "costUsd": 0.002199
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 799,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "to play (an instrument)",
          "chunks": []
        },
        "costUsd": 0.000249
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1089,
        "answer": {
          "span": "弹",
          "pinyin": "tán",
          "gloss": "to play (this piece of music) on a keyboard or plucked-string instrument",
          "chunks": []
        },
        "costUsd": 0.001558
      }
    ],
    "probe-clever-saying": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1125,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "His own cleverness backfired on him.",
          "chunks": []
        },
        "costUsd": 0.001694
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 758,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngmíng fǎn bèi cōngmíng wù",
          "gloss": "too clever for one's own good — his cleverness backfired on him.",
          "chunks": []
        },
        "costUsd": 0.000063918
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1235,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngmíng fǎn bèi cōngmíng wù",
          "gloss": "Being clever backfires on the clever person; his own cleverness defeats him.",
          "chunks": []
        },
        "costUsd": 0.0000887
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2012,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngmíng fǎn bèi cōngmíng wù",
          "gloss": "Being clever backfires; one’s cleverness ends up causing trouble.",
          "chunks": []
        },
        "costUsd": 0.0001167
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1750,
        "answer": null,
        "failed": true,
        "costUsd": 0.000181
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2608,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to be too clever for one's own good; to outsmart oneself",
          "chunks": []
        },
        "costUsd": 0.003195
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 782,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōng míng fǎn bèi cōng míng wù",
          "gloss": "to be too clever by half and suffer because of one's own cleverness",
          "chunks": [
            "聪明",
            "反被",
            "聪明误"
          ]
        },
        "costUsd": 0.0003683
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1205,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "His cleverness backfired: being clever was what got him into trouble.",
          "chunks": []
        },
        "costUsd": 0.001754
      }
    ],
    "probe-idiom": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1308,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "To spoil something by adding an unnecessary extra—in this case, an explanation that only caused confusion.",
          "chunks": []
        },
        "costUsd": 0.001684
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 913,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "drawing a snake and adding feet—spoiling the effect by superfluous explanation; here the closing explanation backfires and creates misunderstanding.",
          "chunks": []
        },
        "costUsd": 0.000065718
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 840,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "The last explanation only confused people further—truly adding unnecessary details.",
          "chunks": []
        },
        "costUsd": 0.0000817
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2112,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "to make things worse by adding something unnecessary",
          "chunks": []
        },
        "costUsd": 0.0001202
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1444,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "Idiom meaning to spoil something by adding unnecessary extra touches; here it describes the final explanation that ends up causing confusion instead of clarifying.",
          "chunks": [
            "画蛇",
            "添足"
          ]
        },
        "costUsd": 0.000162
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1782,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "literally \"draw a snake and add feet\"; to spoil something by adding unnecessary details",
          "chunks": []
        },
        "costUsd": 0.0024165
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 757,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "drawing a snake with legs; ruining the effect by adding unnecessary details",
          "chunks": []
        },
        "costUsd": 0.000293
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1330,
        "answer": {
          "span": "画蛇添足",
          "pinyin": "huà shé tiān zú",
          "gloss": "to spoil something by adding an unnecessary extra",
          "chunks": []
        },
        "costUsd": 0.001584
      }
    ],
    "probe-long-noun": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1161,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "bus",
          "chunks": []
        },
        "costUsd": 0.001488
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 550,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "public bus",
          "chunks": []
        },
        "costUsd": 0.000040268
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 823,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "a public bus",
          "chunks": []
        },
        "costUsd": 0.0000754
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1738,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "a bus",
          "chunks": []
        },
        "costUsd": 0.0000989
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1231,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "bus; a whole word here, meaning the public bus parked on the mountain road, with 停着 marking it as stationary; no cut across words.",
          "chunks": []
        },
        "costUsd": 0.0001537
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1998,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "bus; public bus",
          "chunks": []
        },
        "costUsd": 0.002766
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 671,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōng gòng qì chē",
          "gloss": "bus",
          "chunks": []
        },
        "costUsd": 0.0002312
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1276,
        "answer": {
          "span": "公共汽车",
          "pinyin": "gōnggòng qìchē",
          "gloss": "bus",
          "chunks": []
        },
        "costUsd": 0.001488
      }
    ],
    "show-two-actions": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1414,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīngzhe tīngzhe, yě gēnzhe chàng le qǐlái",
          "gloss": "As I kept listening, I started singing along too.",
          "chunks": [
            "听着听着，",
            "也跟着唱了起来"
          ]
        },
        "costUsd": 0.00196
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 1258,
        "answer": null,
        "failed": true,
        "costUsd": 0.000077468
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1141,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīngzhe tīngzhe, yě gēnzhe chàng le qǐlái",
          "gloss": "listening along, I gradually started singing too",
          "chunks": []
        },
        "costUsd": 0.000091
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2375,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīngzhe tīngzhe, yě gēnzhe chàng le qǐlái",
          "gloss": "As they listened, they gradually joined in singing too.",
          "chunks": [
            "听着听着，",
            "也跟着唱了起来"
          ]
        },
        "costUsd": 0.000147
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1650,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīngzhe tīngzhe, yě gēnzhe chàngle qǐlai",
          "gloss": "As I kept listening, I ended up singing along too. Selection covers the whole clause: 听着听着 is 'keep listening' with reduplication showing gradual progression, 也跟着 means 'also follow along,' and 唱了起来 marks the start of singing.",
          "chunks": [
            "听着听着，",
            "也跟着唱了起来"
          ]
        },
        "costUsd": 0.0001979
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2919,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīng zhe tīng zhe, yě gēn zhe chàng le qǐ lái",
          "gloss": "as (I) kept listening, (I) also started singing along",
          "chunks": [
            "听着听着，",
            "也",
            "跟着",
            "唱了起来"
          ]
        },
        "costUsd": 0.004272
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 882,
        "answer": null,
        "failed": true,
        "costUsd": 0.0003764
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1255,
        "answer": {
          "span": "听着听着，也跟着唱了起来",
          "pinyin": "tīngzhe tīngzhe, yě gēnzhe chàng le qǐlái",
          "gloss": "As I kept listening, I started singing along too.",
          "chunks": [
            "听着听着，",
            "也跟着唱了起来"
          ]
        },
        "costUsd": 0.00196
      }
    ],
    "kiosk-result": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1281,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīnglǜsè de tiěpí bèi yǔ chōng de fābái",
          "gloss": "The blue-green sheet metal had been washed pale by the rain.",
          "chunks": [
            "青绿色的铁皮",
            "被雨冲得发白"
          ]
        },
        "costUsd": 0.002154
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 670,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīnglǜsè de tiěpí bèi yǔ chōng de fā bái",
          "gloss": "The blue-green sheet metal has been washed pale by the rain.",
          "chunks": [
            "青绿色的铁皮",
            "被雨冲得发白"
          ]
        },
        "costUsd": 0.000084218
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1007,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīng lǜ sè de tiě pí bèi yǔ chōng de fā bái",
          "gloss": "The turquoise-green sheet metal has been washed pale by the rain.",
          "chunks": []
        },
        "costUsd": 0.0000937
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1780,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīng lǜ sè de tiě pí bèi yǔ chōng de fā bái",
          "gloss": "The blue-green sheet metal had been washed pale by the rain.",
          "chunks": [
            "青绿色的铁皮",
            "被雨冲得发白"
          ]
        },
        "costUsd": 0.0001677
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1785,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīng lǜ sè de tiě pí bèi yǔ chōng de fā bái",
          "gloss": "The blue-green sheet metal has been washed pale by the rain; 被…得 marks the rain's effect, with 发白 describing the faded result.",
          "chunks": [
            "青绿色的铁皮",
            "被雨冲得发白"
          ]
        },
        "costUsd": 0.0001832
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 3597,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīng lǜ sè de tiě pí bèi yǔ chōng de fā bái",
          "gloss": "The bluish-green sheet metal was washed pale by the rain (被 marks the passive agent 雨, and 得 introduces the resulting state 发白).",
          "chunks": [
            "青绿色的",
            "铁皮",
            "被雨",
            "冲得",
            "发白"
          ]
        },
        "costUsd": 0.003645
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 791,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīng lǜ sè de tiě pí bèi yǔ chōng de fǎ bái",
          "gloss": "the greenish sheet metal is washed whitish by the rain",
          "chunks": []
        },
        "costUsd": 0.0003332
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1769,
        "answer": {
          "span": "青绿色的铁皮被雨冲得发白",
          "pinyin": "qīnglǜsè de tiěpí bèi yǔ chōng de fābái",
          "gloss": "The blue-green sheet metal had turned whitish from the rain beating against it.",
          "chunks": [
            "青绿色的铁皮",
            "被雨冲得发白"
          ]
        },
        "costUsd": 0.002054
      }
    ],
    "probe-cross-boundary": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1157,
        "answer": {
          "span": "究生",
          "pinyin": "jiū shēng",
          "gloss": "Crosses a word boundary: 究 ends 研究 (‘study’), and 生 begins 生命 (‘life’).",
          "chunks": []
        },
        "costUsd": 0.001686
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 726,
        "answer": {
          "span": "究生",
          "pinyin": "jiūshēng",
          "gloss": "Here the selection cuts across 研究生 (“graduate student”); in context it is part of 研究生命 (“study life’s origins”), where 究 is the end of 研究 and 生 begins 生命.",
          "chunks": []
        },
        "costUsd": 0.000075568
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 933,
        "answer": null,
        "failed": true,
        "costUsd": 0.0000888
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2309,
        "answer": {
          "span": "究生",
          "pinyin": "jiū shēng",
          "gloss": "This selection crosses a word boundary: 究 is the end of 研究 (“study”), and 生 begins 生命 (“life”).",
          "chunks": [
            "究",
            "生"
          ]
        },
        "costUsd": 0.0002373
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1609,
        "answer": null,
        "failed": true,
        "costUsd": 0.0001791
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2805,
        "answer": {
          "span": "究生",
          "pinyin": "jiū shēng",
          "gloss": "Cuts across 研究 (yánjiū, research) and 生命 (shēngmìng, life).",
          "chunks": [
            "究",
            "生"
          ]
        },
        "costUsd": 0.0041385
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 763,
        "answer": {
          "span": "究生",
          "pinyin": "jiū shēng",
          "gloss": "the second half of yanjiusheng (graduate student), here part of the verb yanjiu (to study/research)",
          "chunks": []
        },
        "costUsd": 0.0002799
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1221,
        "answer": {
          "span": "究生",
          "pinyin": "jiū shēng",
          "gloss": "究 ends 研究 (“study”), and 生 begins 生命 (“life”): “We study the origins of life.”",
          "chunks": []
        },
        "costUsd": 0.001686
      }
    ],
    "probe-second-return": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1094,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "Return (the borrowed umbrella); 还没还 means “haven’t returned it yet.”",
          "chunks": []
        },
        "costUsd": 0.00159
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 511,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "have not yet returned (the borrowed umbrella); the verb takes huán here, not hái 'still'",
          "chunks": []
        },
        "costUsd": 0.000052168
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 759,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return (the borrowed umbrella)",
          "chunks": []
        },
        "costUsd": 0.0000735
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1881,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return (the umbrella); here 还 is the verb in 没还, not the earlier 还 meaning “still.”",
          "chunks": []
        },
        "costUsd": 0.0001675
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1453,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "Here 还 is the adverb meaning 'not yet' in 还没, the second half of 还没…, 'hasn't yet (been returned)'; it cuts from the 还没 construction and is not the verb huán 'to return'.",
          "chunks": []
        },
        "costUsd": 0.0001629
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2000,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "to return (something borrowed)",
          "chunks": []
        },
        "costUsd": 0.002667
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 639,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "to return (something)",
          "chunks": []
        },
        "costUsd": 0.0002071
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1240,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "return (the borrowed umbrella); 还没还 means “haven’t returned it yet”",
          "chunks": []
        },
        "costUsd": 0.00159
      }
    ],
    "probe-reschedule": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1125,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "Postpone the meeting until Friday. 把 marks the meeting as the thing being rescheduled; 到周五 gives the new date.",
          "chunks": [
            "把会议",
            "推迟到周五"
          ]
        },
        "costUsd": 0.001974
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 726,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "postpone the meeting to Friday",
          "chunks": []
        },
        "costUsd": 0.000054068
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 1019,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "to postpone the meeting until Friday",
          "chunks": []
        },
        "costUsd": 0.0000842
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2343,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "to postpone the meeting until Friday; 把 marks 会议 as the object being moved to a later time",
          "chunks": [
            "把会议",
            "推迟到周五"
          ]
        },
        "costUsd": 0.0001432
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2541,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "Postpone the meeting until Friday: 把 marks the meeting as the object being moved, 推迟 is the verb 'postpone', and 到周五 gives the new date. In the passage this is the proposal, followed by the reason after the comma.",
          "chunks": [
            "把会议",
            "推迟",
            "到周五"
          ]
        },
        "costUsd": 0.0002867
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 3369,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào Zhōuwǔ",
          "gloss": "postpone the meeting until Friday (把 fronts the object 会议 before the verb phrase)",
          "chunks": [
            "把",
            "会议",
            "推迟到",
            "周五"
          ]
        },
        "costUsd": 0.004578
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 800,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "to postpone the meeting to Friday",
          "chunks": []
        },
        "costUsd": 0.0003039
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1369,
        "answer": {
          "span": "把会议推迟到周五",
          "pinyin": "bǎ huìyì tuīchí dào zhōuwǔ",
          "gloss": "Postpone the meeting until Friday. 把 marks the meeting as what gets moved, and 到周五 gives the new date.",
          "chunks": [
            "把会议",
            "推迟到周五"
          ]
        },
        "costUsd": 0.002094
      }
    ],
    "probe-finally": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 1081,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róngyì",
          "gloss": "only after much effort (I managed to squeeze onto the last bus)",
          "chunks": []
        },
        "costUsd": 0.001634
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 460,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róngyì",
          "gloss": "with great difficulty; barely managed to",
          "chunks": []
        },
        "costUsd": 0.000043868
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 864,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róng yì",
          "gloss": "At long last; after great difficulty, finally managed to.",
          "chunks": []
        },
        "costUsd": 0.0000802
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1711,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róng yì",
          "gloss": "with great difficulty; after a lot of effort",
          "chunks": []
        },
        "costUsd": 0.0001077
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 2304,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róngyì",
          "gloss": "with great difficulty; after a struggle, finally managed to (here, catching the last bus). Set phrase, so read it as one unit.",
          "chunks": []
        },
        "costUsd": 0.0002178
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1878,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róngyì",
          "gloss": "with great difficulty; only after much effort",
          "chunks": []
        },
        "costUsd": 0.0031125
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 713,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róng yì",
          "gloss": "with a lot of difficulty",
          "chunks": []
        },
        "costUsd": 0.0002612
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1084,
        "answer": {
          "span": "好不容易",
          "pinyin": "hǎo bù róngyì",
          "gloss": "Finally managed to, after a lot of effort.",
          "chunks": []
        },
        "costUsd": 0.001584
      }
    ]
  },
  "selector": {
    "newsstand": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 903,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.000786
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 445,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.00001905
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 703,
        "answer": null,
        "costUsd": 0.0000393
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1442,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.0000563
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1032,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.0000738
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1721,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.0016725
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 592,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.0001091
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1020,
        "answer": {
          "span": "报刊亭",
          "pinyin": "bàokāntíng",
          "gloss": "newsstand"
        },
        "costUsd": 0.000786
      }
    ],
    "second-return": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 983,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.000866
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 284,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.00002105
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 612,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.0000433
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1478,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.0001273
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 865,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.00008
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1916,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.002082
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 615,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.0001043
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 922,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.000866
      }
    ],
    "first-still": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 893,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.000864
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 253,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.0000211
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 604,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.0000432
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 2864,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.0000917
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 879,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.00008
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2068,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.002106
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 634,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.0001071
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1023,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.000864
      }
    ],
    "also": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 976,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.000856
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 351,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.000021
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 659,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.0000428
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 913,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.0000578
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 743,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.0000799
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1443,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.001623
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 643,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.000119
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 841,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "also, in addition"
        },
        "costUsd": 0.000856
      }
    ],
    "foam": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 803,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.001042
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 437,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.0000255
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 541,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.0000521
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 736,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.0000521
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1002,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.0000952
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1614,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.002067
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 670,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.0001451
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 797,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Foam or lather"
        },
        "costUsd": 0.001042
      }
    ],
    "bubble": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 832,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.00104
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 354,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.00002555
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 561,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.000052
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 626,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.000052
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 775,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.0000953
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1499,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.0017985
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 593,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.0001454
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1438,
        "answer": {
          "span": "泡沫",
          "pinyin": "pàomò",
          "gloss": "Speculative or inflated bubble"
        },
        "costUsd": 0.00104
      }
    ],
    "missing-bubble": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 810,
        "answer": null,
        "costUsd": 0.00089
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 263,
        "answer": null,
        "costUsd": 0.00002175
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 537,
        "answer": null,
        "costUsd": 0.0000445
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 614,
        "answer": null,
        "costUsd": 0.0000445
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1081,
        "answer": null,
        "costUsd": 0.0000812
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 2392,
        "answer": null,
        "costUsd": 0.002733
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 630,
        "answer": null,
        "costUsd": 0.0001179
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 795,
        "answer": null,
        "costUsd": 0.00089
      }
    ],
    "cannot-bear": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 849,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.001066
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 1384,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.00002555
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 542,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.0000533
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 656,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.0000533
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 732,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.0000962
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1465,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.0018705
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 627,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.0001341
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 810,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "cannot bear or withstand"
        },
        "costUsd": 0.001066
      }
    ],
    "extremely": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 968,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.00106
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 265,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.0000254
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 593,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.000053
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 786,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.000053
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 896,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.0000959
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1603,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.001989
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 700,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.0001463
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 948,
        "answer": {
          "span": "不堪",
          "pinyin": "bùkān",
          "gloss": "extremely; to an unbearable degree"
        },
        "costUsd": 0.00106
      }
    ],
    "compound": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 905,
        "answer": null,
        "costUsd": 0.000886
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 291,
        "answer": {
          "span": "垂",
          "pinyin": "chuí",
          "gloss": "hang down or droop"
        },
        "costUsd": 0.00002145
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 539,
        "answer": null,
        "costUsd": 0.0000443
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1514,
        "answer": null,
        "costUsd": 0.0000578
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 764,
        "answer": null,
        "costUsd": 0.0000797
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1851,
        "answer": null,
        "costUsd": 0.0024435
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 783,
        "answer": null,
        "costUsd": 0.0001076
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 922,
        "answer": null,
        "costUsd": 0.000886
      }
    ],
    "degree": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 937,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.000902
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 216,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.00002205
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 531,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.0000451
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 569,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.0000451
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 957,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.0000832
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1637,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.0019905
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 654,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.0001259
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 826,
        "answer": {
          "span": "有所",
          "pinyin": "yǒusuǒ",
          "gloss": "to some extent; show a certain degree of change"
        },
        "costUsd": 0.000902
      }
    ],
    "grant": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 874,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.001104
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 271,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0000271
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 711,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0000552
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 689,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0000552
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 895,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0001007
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1612,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0023685
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 670,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.0001538
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1019,
        "answer": {
          "span": "与",
          "pinyin": "yǔ",
          "gloss": "give; grant"
        },
        "costUsd": 0.001104
      }
    ],
    "saying": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 821,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.000816
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 269,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.00001975
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 539,
        "answer": null,
        "costUsd": 0.0000408
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1211,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.0000528
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 797,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.0000758
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1310,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.0017115
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 586,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.0001002
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 822,
        "answer": {
          "span": "聪明反被聪明误",
          "pinyin": "cōngming fǎn bèi cōngming wù",
          "gloss": "to outsmart oneself"
        },
        "costUsd": 0.000816
      }
    ],
    "ambiguous": [
      {
        "arm": "sol-low",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "low",
        "ms": 807,
        "answer": null,
        "costUsd": 0.000856
      },
      {
        "arm": "deepseek-none",
        "provider": "openrouter",
        "model": "deepseek/deepseek-v4.1-flash-1017",
        "effort": "none",
        "ms": 421,
        "answer": {
          "span": "还",
          "pinyin": "huán",
          "gloss": "give something back"
        },
        "costUsd": 0.0000209
      },
      {
        "arm": "luna-none",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "none",
        "ms": 628,
        "answer": {
          "span": "还",
          "pinyin": "hái",
          "gloss": "still, continuing to be the case"
        },
        "costUsd": 0.0000428
      },
      {
        "arm": "luna-low",
        "provider": "openrouter",
        "model": "openai/gpt-6-luna",
        "effort": "low",
        "ms": 1594,
        "answer": null,
        "costUsd": 0.0000748
      },
      {
        "arm": "haiku-low",
        "provider": "openrouter",
        "model": "anthropic/claude-haiku-5.5",
        "effort": "low",
        "ms": 1978,
        "answer": null,
        "costUsd": 0.0001497
      },
      {
        "arm": "hydrogen-low",
        "provider": "openrouter",
        "model": "google/gemini-4-hydrogen",
        "effort": "low",
        "ms": 1587,
        "answer": null,
        "costUsd": 0.0018165
      },
      {
        "arm": "flash-lite-minimal",
        "provider": "openrouter",
        "model": "google/gemini-3.5-flash-lite",
        "effort": "minimal",
        "ms": 616,
        "answer": null,
        "costUsd": 0.0001137
      },
      {
        "arm": "sol-medium",
        "provider": "openrouter",
        "model": "openai/gpt-6.2-sol",
        "effort": "medium",
        "ms": 1121,
        "answer": null,
        "costUsd": 0.000856
      }
    ]
  }
};
