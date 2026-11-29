from follows.models import Follow, are_friends
from privacy.models import PrivacySetting, is_blocked_between

from .models import Post


def can_view_post(viewer, post: Post) -> bool:
    """Check whether `viewer` has permission to view `post`."""
    if post.is_removed:
        return False
    if viewer and viewer.is_authenticated and viewer.pk == post.author_id:
        return True
    if is_blocked_between(viewer, post.author):
        return False
    if post.visibility == Post.VISIBILITY_PUBLIC:
        return True
    if post.visibility == Post.VISIBILITY_FRIENDS:
        return are_friends(viewer, post.author)
    if post.visibility == Post.VISIBILITY_FOLLOWERS:
        if not viewer or not viewer.is_authenticated:
            return False
        return Follow.objects.filter(
            follower=viewer,
            following_id=post.author_id,
            status=Follow.STATUS_ACCEPTED,
        ).exists()
    return False


def can_repost_post(viewer, post: Post) -> bool:
    """Check whether `viewer` is allowed to repost `post` based on post & author privacy settings."""
    if not viewer or not viewer.is_authenticated:
        return False
    if not can_view_post(viewer, post):
        return False
    if viewer.pk == post.author_id:
        return True

    perm = post.repost_permission
    if not perm or perm == Post.REPOST_DEFAULT:
        privacy, _ = PrivacySetting.objects.get_or_create(user=post.author)
        perm = privacy.repost_permission

    if perm == Post.REPOST_EVERYONE:
        return True
    if perm == Post.REPOST_FRIENDS:
        return are_friends(viewer, post.author)
    if perm == Post.REPOST_FOLLOWERS:
        return Follow.objects.filter(
            follower=viewer,
            following_id=post.author_id,
            status=Follow.STATUS_ACCEPTED,
        ).exists()
    return False
