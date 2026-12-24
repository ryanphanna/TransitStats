// Profile first-name check: tidy the text, enforce a length limit and turn away
// common profanity and slurs. Client-side only (firestore.rules checks length).
//
// Real names that happen to collide with rude words (Dick, Fanny, Gaylord,
// Scunthorpe-style substrings) are allowed on purpose: short or ambiguous
// words only match as a whole word, and only long, unmistakable stems match
// inside a longer word.

export const NAME_MAX_LENGTH = 30;

// Unmistakable stems: blocked anywhere inside a word.
const STEMS = ['fuck', 'shit', 'bitch', 'nigg', 'faggot', 'retard', 'motherf', 'dildo', 'asshole', 'arsehole', 'wanker', 'whore'];

// Blocked only as a whole word (plain plural/-y forms are matched too).
const WORDS = [
    'cunt', 'twat', 'slut', 'cock', 'pussy', 'piss', 'ass', 'arse', 'cum', 'tits', 'porn',
    'fag', 'fags', 'tranny', 'spic', 'chink', 'kike', 'coon', 'paki', 'gook', 'wetback',
    'rape', 'rapist', 'nazi', 'hitler', 'bastard', 'bollocks', 'prick',
];

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };

// "fuuuck" -> "fuck". Only used for list entries that stay at least 4 letters
// long, so "ass" never matches a real name like "As".
const squash = s => s.replace(/(.)\1+/g, '$1');

const WORD_SET = new Set(WORDS);
const SQUASHED_WORD_SET = new Set(WORDS.map(squash).filter(w => w.length >= 4));
const SQUASHED_STEMS = STEMS.map(squash);

function tokensOf(text) {
    const raw = text
        .normalize('NFD').replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[\s._\-*,+/\\|~^]+/u)
        .filter(Boolean);

    const tokens = raw
        .map(t => {
            // Digits and symbols only stand in for letters inside a word that has letters.
            if (!/\p{L}/u.test(t)) return '';
            return t.replace(/[0-9@$]/g, c => LEET[c] || '').replace(/[^\p{L}]/gu, '');
        })
        .filter(Boolean);

    // "f u c k": also check runs of single letters joined into one word.
    const joined = [];
    let run = '';
    for (const t of tokens) {
        if (t.length === 1) { run += t; continue; }
        if (run) { joined.push(run); run = ''; }
        joined.push(t);
    }
    if (run) joined.push(run);
    return [...joined, ...tokens];
}

function wordIsRude(token) {
    const bases = [token];
    for (const suf of ['s', 'es', 'y', 'ing', 'ed', 'er']) {
        if (token.endsWith(suf) && token.length > suf.length + 2) bases.push(token.slice(0, -suf.length));
    }
    if (bases.some(b => WORD_SET.has(b))) return true;
    const sq = squash(token);
    if (SQUASHED_WORD_SET.has(sq) || (sq.length >= 4 && SQUASHED_STEMS.some(s => sq.includes(s)))) return true;
    return STEMS.some(s => token.includes(s));
}

export function containsProfanity(text) {
    return tokensOf(String(text || '')).some(wordIsRude);
}

/** What to tell someone whose name was turned away. */
export const nameProblem = reason => ({
    empty: 'Add your first name.',
    'too-long': `Keep it under ${NAME_MAX_LENGTH} characters`,
}[reason] || 'Pick a different name');

// Returns { ok: true, name } with the tidied name, or { ok: false, reason }.
export function checkFirstName(input) {
    const name = String(input ?? '').replace(/\s+/g, ' ').trim();
    if (!name) return { ok: false, reason: 'empty' };
    if ([...name].length > NAME_MAX_LENGTH) return { ok: false, reason: 'too-long' };
    if (containsProfanity(name)) return { ok: false, reason: 'profanity' };
    return { ok: true, name };
}
