import { TextNormalizer } from "./text-normalizer.js";

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class WakeWordDetector {
  constructor(
    words,
    {
      aliases = {
        จำปา: [
          // Unicode / spelling
          "จําปา",

          // รูปเขียน/เสียงใกล้มาก
          "จัมปา",
          "จำป่า",
          "จำป้า",
          "จำป๋า",
          "จัมป่า",
          "จัมป้า",
          "จัมป๋า",

          // vowel / syllable variation
          "จามปา",
          "จามป่า",
          "จามป้า",
          "จัมปา",
          "จัมปะ",
          "จำปะ",

          // consonant confusion
          "จัมภา",
          "จำภา",
          "จามภา",
          "จัมพา",
          "จำพา",
          "จามพา",

          // first syllable distortion
          "จันปา",
          "จันป่า",
          "จันป้า",
          "จันพา",
          "จันภา",

          "จางปา",
          "จางป่า",
          "จางพา",

          "จาปา",
          "จาป่า",
          "จาป้า",

          // Whisper อาจแยกพยางค์
          "จำ ปา",
          "จัม ปา",
          "จาม ปา",
          "จำ พา",
          "จำ ภา",

          "จำปลา",
          "จำป่า",
        ],

        jampa: [
          "jamba",
          "jampa",
          "jampah",
          "jamba",
          "champa",
          "chamba",
          "champaa",
        ],
      },
      fuzzyThreshold = 0.75,
      normalizer = new TextNormalizer(),
    } = {},
  ) {
    this.normalizer = normalizer;
    this.fuzzyThreshold = fuzzyThreshold;

    this.words = [
      ...new Set(
        words
          .map((word) => this.normalizer.normalizeForMatching(word))
          .filter(Boolean),
      ),
    ];

    this.aliases = aliases;
  }

  match(text) {
    const raw = String(text || "");

    if (!raw.trim()) {
      return null;
    }

    const normalized = this.normalizer.normalize(raw);
    const matchingText = this.normalizer.normalizeForMatching(raw);

    // 1. Exact
    const exact = this.matchExact(matchingText);

    if (exact) {
      return this.buildResult({
        normalized,
        ...exact,
        method: "exact",
        score: 1,
      });
    }

    // 2. Alias
    const alias = this.matchAlias(matchingText);

    if (alias) {
      return this.buildResult({
        normalized,
        ...alias,
        method: "alias",
        score: 0.95,
      });
    }

    // 3. Fuzzy
    const fuzzy = this.matchFuzzy(matchingText);

    if (fuzzy) {
      return this.buildResult({
        normalized,
        ...fuzzy,
        method: "fuzzy",
      });
    }

    return null;
  }

  shouldActivate(text) {
    return this.match(text) !== null;
  }

  matchExact(text) {
    for (const word of this.words) {
      const index = this.findWord(text, word);

      if (index !== -1) {
        return {
          word,
          matched: word,
          index,
          length: word.length,
        };
      }
    }

    return null;
  }

  matchAlias(text) {
    for (const word of this.words) {
      const aliases = this.aliases[word] ?? [];

      for (const aliasRaw of aliases) {
        const alias = this.normalizer.normalizeForMatching(aliasRaw);

        const index = this.findWord(text, alias);

        if (index !== -1) {
          return {
            word,
            matched: alias,
            index,
            length: alias.length,
          };
        }
      }
    }

    return null;
  }

  matchFuzzy(text) {
    const candidates = this.createCandidates(text);

    let best = null;

    for (const candidate of candidates) {
      for (const word of this.words) {
        // ป้องกัน candidate ยาว/สั้นต่างจาก wake word มากเกินไป
        if (Math.abs(candidate.value.length - word.length) > 2) {
          continue;
        }

        const score = this.similarity(candidate.value, word);

        if (score >= this.fuzzyThreshold && (!best || score > best.score)) {
          best = {
            word,
            matched: candidate.value,
            index: candidate.index,
            length: candidate.value.length,
            score,
          };
        }
      }
    }

    return best;
  }

  findWord(text, word) {
    const escaped = escapeRegExp(word);
    const latin = /^[\x00-\x7F]+$/.test(word);

    const pattern = new RegExp(
      latin ? `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])` : escaped,
      latin ? "iu" : "u",
    );

    const match = pattern.exec(text);

    return match?.index ?? -1;
  }

  createCandidates(text) {
    const candidates = [];
    const regex = /\S+/gu;

    let match;

    while ((match = regex.exec(text)) !== null) {
      const value = match[0];

      if (value.length > 10) {
        continue;
      }

      candidates.push({
        value,
        index: match.index,
      });
    }

    return candidates;
  }

  buildResult({ normalized, word, matched, index, length, method, score }) {
    // รักษา behavior ของ implementation เดิม:
    // เอา wake word ออก แต่เก็บข้อความทั้งก่อนและหลังไว้
    const content = [
      normalized.slice(0, index),
      normalized.slice(index + length),
    ]
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();

    return {
      word,
      content,
      matched,
      method,
      score,
    };
  }

  similarity(a, b) {
    if (a === b) {
      return 1;
    }

    if (!a.length || !b.length) {
      return 0;
    }

    const distance = this.levenshteinDistance(a, b);

    return 1 - distance / Math.max(a.length, b.length);
  }

  levenshteinDistance(a, b) {
    const previous = Array.from({ length: b.length + 1 }, (_, index) => index);

    const current = new Array(b.length + 1);

    for (let i = 1; i <= a.length; i++) {
      current[0] = i;

      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;

        current[j] = Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + cost,
        );
      }

      for (let j = 0; j <= b.length; j++) {
        previous[j] = current[j];
      }
    }

    return previous[b.length];
  }
}
