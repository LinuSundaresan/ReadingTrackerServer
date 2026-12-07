export const MOOD_DEFINITIONS = {
  cozy: {
    key: 'cozy',
    label: 'Cozy & Comforting',
    description: 'Warm, gentle stories for calm evenings.',
    genreKeywords: ['cozy', 'slice of life', 'humor', 'romance', 'contemporary', 'comfort'],
  },
  reflective: {
    key: 'reflective',
    label: 'Reflective & Literary',
    description: 'Thoughtful prose, memoirs, and quiet depth.',
    genreKeywords: ['literary', 'memoir', 'poetry', 'philosophy', 'classic', 'drama'],
  },
  adventurous: {
    key: 'adventurous',
    label: 'Adventurous & Expansive',
    description: 'Journeys, quests, and richly imagined worlds.',
    genreKeywords: ['adventure', 'fantasy', 'sci-fi', 'science fiction', 'travel', 'historical'],
  },
  suspenseful: {
    key: 'suspenseful',
    label: 'Suspenseful & Gripping',
    description: 'Mysteries, thrillers, and page-turning tension.',
    genreKeywords: ['mystery', 'thriller', 'crime', 'detective', 'suspense', 'horror'],
  },
  inspiring: {
    key: 'inspiring',
    label: 'Inspiring & Uplifting',
    description: 'Biographies, resilience, and hopeful non-fiction.',
    genreKeywords: ['biography', 'self-help', 'inspirational', 'essay', 'creative'],
  },
  scholarly: {
    key: 'scholarly',
    label: 'Scholarly & Deep Dive',
    description: 'History, science, essays, and analytical craft.',
    genreKeywords: ['history', 'science', 'technology', 'economics', 'non-fiction', 'nonfiction'],
  },
};

export function matchesBookMood(book, moodKey) {
  if (!moodKey) return true;
  const def = MOOD_DEFINITIONS[moodKey];
  if (!def) return false;
  const bookMoods = Array.isArray(book?.moods) ? book.moods : [];
  if (bookMoods.includes(moodKey)) return true;

  const genresLower = (Array.isArray(book?.genres) ? book.genres : []).map((g) =>
    String(g || '').toLowerCase(),
  );
  return def.genreKeywords.some((kw) =>
    genresLower.some((g) => g.includes(kw) || kw.includes(g)),
  );
}

export function buildMoodMongoQuery(moodKey) {
  const def = MOOD_DEFINITIONS[moodKey];
  if (!def) return {};
  const regexes = def.genreKeywords.map((kw) => new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  return {
    $or: [{ moods: moodKey }, { genres: { $in: regexes } }],
  };
}
