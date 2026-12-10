/* Readings for the Grammar 119 pattern line, shared by the card renderer and the
   speaker. A pattern is stored with kanji + ruby, a ～ slot marker, circled
   numbers and ・ between two forms; these helpers turn it into the kana it is
   actually said with. */

const RUBY = /<ruby>[^<]*<rt>([^<]*)<\/rt><\/ruby>/g;
const stripRuby = s => String(s || '').replace(RUBY, '$1').replace(/<[^>]+>/g, '').replace(/\n/g, ' ');

// Plain reading: ruby -> kana, ～ dropped (it marks the slot, it is not a sound).
export function patternKana(patternRuby = '', fallback = '') {
  const kana = stripRuby(patternRuby).replace(/[～~]/g, '');
  return kana || String(fallback || '').replace(/[～~()（）]/g, '');
}

// Reading for the romaji line: the particle は is said "wa", so it is written わ
// and spaced the way the example romaji is ("koto wa nai"). The only
// word-internal は in the 119-point deck is はじめ- (てはじめて, はじめる).
export function patternRomajiKana(patternRuby = '') {
  return stripRuby(patternRuby)
    .replace(/[～~…]/g, ' ')
    .replace(/(?<=[ぁ-ゖー ])は(?![じめ])(?=[ぁ-ゖ ]|$)/g, ' わ ')
    .replace(/は(?!じめ)/g, 'わ')
    .replace(/\s*([・、])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

// Reading for the speaker: the particle は as わ, so no engine can read a bare
// pattern fragment as "ha"; circled numbers are not spoken; ・ and / become
// commas so the two forms are read separately, … just holds a slot.
export function patternSpeech(patternRuby = '', fallback = '') {
  return patternKana(patternRuby, fallback)
    .replace(/は(?!じめ)/g, 'わ')
    .replace(/[①-⑳]/g, '')
    .replace(/[・/／]/g, '、')
    .replace(/…/g, '')
    .replace(/[()（）]/g, '')
    .replace(/、{2,}/g, '、')
    .replace(/\s+/g, ' ')
    .replace(/^[、\s]+|[、\s]+$/g, '');
}
