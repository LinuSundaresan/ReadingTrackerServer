export const LEVEL_DEFINITIONS = [
  { level: 1, minXp: 0, title: 'Apprentice Reader' },
  { level: 2, minXp: 500, title: 'Story Seeker' },
  { level: 3, minXp: 1500, title: 'Shelf Curator' },
  { level: 4, minXp: 3000, title: 'Cozy Scholar' },
  { level: 5, minXp: 6000, title: 'Library Archivist' },
  { level: 6, minXp: 10000, title: 'Master Bibliophile' },
];

/**
 * Derive level rank and progress deterministically from total XP across immutable ledger entries.
 * Thresholds: 0 / 500 / 1500 / 3000 / 6000 / 10000 XP.
 * @param {number} netXp
 */
export function computeLevelProgress(netXp = 0) {
  const safeXp = Math.max(0, Math.round(Number(netXp) || 0));

  let current = LEVEL_DEFINITIONS[0];
  let next = null;

  for (let i = 0; i < LEVEL_DEFINITIONS.length; i += 1) {
    if (safeXp >= LEVEL_DEFINITIONS[i].minXp) {
      current = LEVEL_DEFINITIONS[i];
      next = LEVEL_DEFINITIONS[i + 1] || null;
    } else {
      break;
    }
  }

  const currentLevelMinXp = current.minXp;
  const nextLevelMinXp = next ? next.minXp : null;
  const xpIntoCurrentLevel = safeXp - currentLevelMinXp;
  const levelSpan = nextLevelMinXp !== null ? nextLevelMinXp - currentLevelMinXp : 0;
  const xpToNextLevel = nextLevelMinXp !== null ? Math.max(0, nextLevelMinXp - safeXp) : 0;
  const progressPercent =
    nextLevelMinXp === null
      ? 100
      : Math.min(100, Math.max(0, Math.round((xpIntoCurrentLevel / levelSpan) * 100)));

  return {
    totalXp: safeXp,
    netXp: Math.round(Number(netXp) || 0),
    level: current.level,
    title: current.title,
    currentLevelMinXp,
    nextLevelMinXp,
    xpIntoCurrentLevel,
    xpToNextLevel,
    progressPercent,
    isMaxLevel: nextLevelMinXp === null,
    levels: LEVEL_DEFINITIONS,
  };
}
