function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class WakeWordDetector {
  constructor(words) {
    this.words = [...new Set(words.map(word => word.normalize('NFKC').trim()).filter(Boolean))];
    this.patterns = this.words.map(word => {
      const escaped = escapeRegExp(word);
      const latin = /^[\x00-\x7F]+$/.test(word);
      return { word, pattern: new RegExp(latin ? `(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])` : escaped, latin ? 'iu' : 'u') };
    });
  }

  match(text) {
    const normalized = String(text || '').normalize('NFKC');
    for (const entry of this.patterns) {
      const match = entry.pattern.exec(normalized);
      if (match) return { word: entry.word, content: `${normalized.slice(0, match.index)} ${normalized.slice(match.index + match[0].length)}`.replace(/\s+/gu, ' ').trim() };
    }
    return null;
  }

  shouldActivate(text) { return this.match(text) !== null; }
}
