import { Achievement } from '../achievements/achievement.model.js';
import { Book } from '../catalogue/book.model.js';
import { User } from '../users/user.model.js';
import { Post } from './post.model.js';

function resolveOptInFeedAudience(user, categoryKey) {
  const privacy = user?.preferences?.privacy;
  const socialSettings = user?.socialSettings;
  if (!privacy) return null;
  if (!privacy.showReadingActivity) return null;
  if (socialSettings?.suppressAutomatedActivity) return null;
  if (privacy.profileVisibility === 'private') return null;

  const settings = socialSettings?.automatedActivitySettings || {};
  if (categoryKey === 'finished_book' && settings.finishedBook === false) return null;
  if (categoryKey === 'milestone' && settings.milestone === false) return null;
  if (categoryKey === 'review' && settings.review === false) return null;

  return privacy.profileVisibility === 'followers' ? 'followers' : 'public';
}

async function createIdempotentActivityPost(doc) {
  try {
    return await Post.create(doc);
  } catch (err) {
    if (err?.code === 11000) return null;
    return null;
  }
}

export async function maybePublishCycleCompletedActivity(userId, cycle) {
  try {
    if (!userId || !cycle?._id) return null;
    const user = await User.findById(userId).select('username preferences.privacy socialSettings');
    const audience = resolveOptInFeedAudience(user, 'finished_book');
    if (!audience) return null;

    const book = cycle.bookId
      ? await Book.findById(cycle.bookId).select('title reviewStatus')
      : null;
    if (!book || book.reviewStatus === 'rejected') return null;

    const title = book.title || cycle.editionSnapshot?.title || 'a book';
    return await createIdempotentActivityPost({
      authorId: user._id,
      type: 'finished_book',
      audience,
      text: `Finished reading "${title}".`,
      bookId: book._id,
      metadata: { bookTitle: title },
      activityKey: `cycle:${String(cycle._id)}`,
      moderationStatus: 'active',
    });
  } catch {
    return null;
  }
}

export async function maybePublishMilestoneActivity(userId, unlockedKeys = []) {
  try {
    if (!userId || !Array.isArray(unlockedKeys) || unlockedKeys.length === 0) return [];
    const user = await User.findById(userId).select('username preferences.privacy socialSettings');
    const audience = resolveOptInFeedAudience(user, 'milestone');
    if (!audience) return [];

    const achievements = await Achievement.find({ key: { $in: unlockedKeys } }).select(
      'key title',
    );
    const created = [];
    for (const ach of achievements) {
      const post = await createIdempotentActivityPost({
        authorId: user._id,
        type: 'milestone',
        audience,
        text: `Unlocked reading milestone: ${ach.title}.`,
        achievementKey: ach.key,
        metadata: {
          badgeKey: ach.key,
          badgeTitle: ach.title,
        },
        activityKey: `milestone:${ach.key}`,
        moderationStatus: 'active',
      });
      if (post) created.push(post);
    }
    return created;
  } catch {
    return [];
  }
}

export async function maybePublishReviewActivity(userId, book, review) {
  try {
    if (!userId || !book?._id || !review?._id) return null;
    if (book.reviewStatus === 'rejected') return null;

    const user = await User.findById(userId).select('username preferences.privacy socialSettings');
    const audience = resolveOptInFeedAudience(user, 'review');
    if (!audience) return null;

    const snippet = review.containsSpoiler
      ? `Published a ${review.rating}/5 spoiler-flagged review of "${book.title}".`
      : review.text
        ? `Rated "${book.title}" ${review.rating}/5: "${review.text.slice(0, 180)}"`
        : `Rated "${book.title}" ${review.rating}/5.`;

    return await createIdempotentActivityPost({
      authorId: user._id,
      type: 'review',
      audience,
      text: snippet,
      bookId: book._id,
      reviewId: review._id,
      metadata: {
        bookTitle: book.title,
        rating: review.rating,
        containsSpoiler: Boolean(review.containsSpoiler),
      },
      activityKey: `review:${String(review._id)}`,
      moderationStatus: 'active',
    });
  } catch {
    return null;
  }
}
