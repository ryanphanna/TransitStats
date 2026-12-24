/**
 * TransitStats - Triple Emoji Identity System
 * Maps emojis to keywords for unique, URL-safe usernames.
 */
export const Identity = {
    LIBRARY: {
        // --- Transit ---
        'bus': '🚌', 'train': '🚆', 'subway': '🚇', 'streetcar': '🚋', 'lightrail': '🚈',
        'rocket': '🚀', 'bike': '🚲', 'scooter': '🛴', 'walk': '🚶', 'ferry': '🚢',
        'station': '🚉', 'map': '🗺️', 'ticket': '🎫', 'stop': '🛑', 'bridge': '🌉',
        'cablecar': '🚠', 'helicopter': '🚁', 'airplane': '✈️', 'sailing': '⛵', 'taxi': '🚕',
        'truck': '🚚', 'anchor': '⚓', 'fuel': '⛽', 'traffic': '🚥', 'auto': '🚗',
        'monorail': '🚝', 'bullettrain': '🚅', 'tram': '🚊', 'minibus': '🚐', 'motorcycle': '🏍️',
        'scooter2': '🛵', 'busstop': '🚏', 'motorway': '🛣️', 'tracks': '🛤️',
        'v_traffic': '🚦', 'construction': '🚧', 'rowboat': '🚣', 'speedboat': '🚤', 'ship2': '🛳️',
        'departure': '🛫', 'arrival': '🛬', 'aerialtram': '🚡', 'mountainrail': '🚞',
        
        // --- Animals ---
        'panda': '🐼', 'fox': '🦊', 'koala': '🐨', 'lion': '🦁', 'tiger': '🐯',
        'frog': '🐸', 'octopus': '🐙', 'butterfly': '🦋', 'owl': '🦉', 'dino': '🦖',
        'whale': '🐋', 'crab': '🦀', 'bee': '🐝', 'cat': '🐱', 'dog': '🐶',
        
        // --- Food ---
        'taco': '🌮', 'pizza': '🍕', 'burger': '🍔', 'ramen': '🍜', 'sushi': '🍣',
        'icecream': '🍦', 'donut': '🍩', 'coffee': '☕', 'beer': '🍺', 'apple': '🍎',
        'cookie': '🍪', 'cake': '🍰', 'bread': '🍞', 'pretzel': '🥨', 'avocado': '🥑',
        
        // --- Sports & Hobby ---
        'soccer': '⚽', 'basketball': '🏀', 'baseball': '⚾', 'tennis': '🎾', 'volleyball': '🏐',
        'football': '🏈', 'pool': '🎱', 'pingpong': '🏓', 'skate': '🛹', 'surf': '🏄',
        'cycle': '🚴', 'climb': '🧗', 'game': '🎮', 'guitar': '🎸', 'camera': '📷',
        
        // --- Nature & Objects ---
        'tree': '🌳', 'cactus': '🌵', 'flower': '🌻', 'moon': '🌙', 'sun': '☀️',
        'cloud': '☁️', 'fire': '🔥', 'star': '⭐', 'mountain': '⛰️', 'ocean': '🌊',
        'crystal': '🔮', 'robot': '🤖', 'alien': '👽', 'ghost': '👻', 'heart': '❤️',
        'gift': '🎁', 'crown': '👑', 'gem': '💎', 'key': '🔑', 'lock': '🔒'
    },

    /**
     * Convert slug (bus_taco_panda) to emojis (🚌🌮🐼)
     */
    toEmojis(slug) {
        if (!slug) return '';
        return slug.split(/[-_]/)
            .map(key => this.LIBRARY[key] || '')
            .join('');
    },

    /**
     * Convert array of keys to slug
     */
    toSlug(keys) {
        return keys.join('-');
    },

    /**
     * Get all available emojis for a picker. Not 'v_traffic': links are read back by splitting on
     * '-' and '_', so a link with it would never be recognized as an emoji link.
     */
    getLibrary() {
        return Object.entries(this.LIBRARY)
            .filter(([key]) => !key.includes('_'))
            .map(([key, emoji]) => ({ key, emoji }));
    }
};
