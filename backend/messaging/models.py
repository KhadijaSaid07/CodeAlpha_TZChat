import os
import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q


def message_attachment_upload_path(instance, filename):
    ext = os.path.splitext(filename)[1].lower() or ".bin"
    return f"messages/attachments/{uuid.uuid4().hex}{ext}"


class Conversation(models.Model):
    """Container for 1-to-1 direct chats or group chats."""

    TYPE_DIRECT = "direct"
    TYPE_GROUP = "group"
    TYPE_CHOICES = [
        (TYPE_DIRECT, "Direct"),
        (TYPE_GROUP, "Group"),
    ]

    conversation_type = models.CharField(
        max_length=20, choices=TYPE_CHOICES, default=TYPE_DIRECT
    )
    group = models.OneToOneField(
        "groups.Group",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="conversation",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return f"Conversation({self.id}, {self.conversation_type})"


class ConversationMember(models.Model):
    """Participant in a Conversation."""

    conversation = models.ForeignKey(
        Conversation, on_delete=models.CASCADE, related_name="members"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="conversation_memberships",
    )
    joined_at = models.DateTimeField(auto_now_add=True)
    last_read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "user"],
                name="unique_conversation_member",
            )
        ]

    def __str__(self):
        return f"{self.user.username} in Conv({self.conversation_id})"


class Message(models.Model):
    """Message inside a Conversation."""

    STATUS_SENT = "sent"
    STATUS_DELIVERED = "delivered"
    STATUS_READ = "read"
    STATUS_CHOICES = [
        (STATUS_SENT, "Sent"),
        (STATUS_DELIVERED, "Delivered"),
        (STATUS_READ, "Read"),
    ]

    TYPE_TEXT = "text"
    TYPE_STICKER = "sticker"
    TYPE_CONTACT = "contact"
    MESSAGE_TYPE_CHOICES = [
        (TYPE_TEXT, "Text"),
        (TYPE_STICKER, "Sticker"),
        (TYPE_CONTACT, "Contact"),
    ]

    conversation = models.ForeignKey(
        Conversation, on_delete=models.CASCADE, related_name="messages"
    )
    sender = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sent_messages",
    )
    reply_to = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="replies",
    )
    message_type = models.CharField(
        max_length=20, choices=MESSAGE_TYPE_CHOICES, default=TYPE_TEXT
    )
    content = models.TextField(blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_SENT
    )
    is_deleted = models.BooleanField(default=False)
    is_edited = models.BooleanField(default=False)
    is_encrypted = models.BooleanField(default=False)
    edited_at = models.DateTimeField(null=True, blank=True)
    client_id = models.CharField(max_length=64, blank=True, default="", db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at"]
        indexes = [
            models.Index(fields=["conversation", "-created_at"], name="msg_conv_created_idx"),
            models.Index(fields=["conversation", "status"], name="msg_conv_status_idx"),
        ]

    def __str__(self):
        return f"Msg({self.id}) by {self.sender.username}"


class MessageAttachment(models.Model):
    """Image or file attached to a Message."""

    TYPE_IMAGE = "image"
    TYPE_VIDEO = "video"
    TYPE_AUDIO = "audio"
    TYPE_FILE = "file"
    TYPE_CHOICES = [
        (TYPE_IMAGE, "Image"),
        (TYPE_VIDEO, "Video"),
        (TYPE_AUDIO, "Audio"),
        (TYPE_FILE, "File"),
    ]

    message = models.ForeignKey(
        Message, on_delete=models.CASCADE, related_name="attachments"
    )
    file = models.FileField(upload_to=message_attachment_upload_path)
    file_type = models.CharField(max_length=20, choices=TYPE_CHOICES, default=TYPE_IMAGE)
    original_name = models.CharField(max_length=255, blank=True, default="")
    file_size = models.PositiveBigIntegerField(default=0)
    mime_type = models.CharField(max_length=120, blank=True, default="")
    uploaded_at = models.DateTimeField(auto_now_add=True)


class MessageReaction(models.Model):
    """Emoji reaction on an individual message."""

    message = models.ForeignKey(
        Message, on_delete=models.CASCADE, related_name="reactions"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="message_reactions",
    )
    emoji = models.CharField(max_length=16)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["message", "user", "emoji"],
                name="unique_message_user_reaction",
            )
        ]

    def __str__(self):
        return f"{self.user.username} reacted {self.emoji} on Msg({self.message_id})"


class UserPublicKey(models.Model):
    """Stores a user's ECDH P-256 public key (JWK) for end-to-end encryption.

    The corresponding private key is generated on-device in IndexedDB and NEVER
    sent to or stored on the server.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="e2ee_public_key",
    )
    public_key_jwk = models.JSONField()
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"E2EEKey({self.user.username})"


class PushSubscription(models.Model):
    """Stores a browser/Android PWA Web Push subscription (VAPID) for a user."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="push_subscriptions",
    )
    endpoint = models.URLField(max_length=500, unique=True)
    p256dh = models.CharField(max_length=255)
    auth = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"PushSub({self.user.username})"


class MessageRequest(models.Model):
    """Message request from a user who cannot directly message the recipient."""

    STATUS_PENDING = "pending"
    STATUS_ACCEPTED = "accepted"
    STATUS_DECLINED = "declined"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_ACCEPTED, "Accepted"),
        (STATUS_DECLINED, "Declined"),
    ]

    sender = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sent_message_requests",
    )
    receiver = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="received_message_requests",
    )
    initial_message = models.TextField()
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=~Q(sender=F("receiver")),
                name="prevent_self_message_request",
            ),
            models.UniqueConstraint(
                fields=["sender", "receiver"],
                name="unique_message_request_pair",
            ),
        ]
        ordering = ["-created_at"]

    def __str__(self):
        return f"MsgReq({self.sender.username} -> {self.receiver.username}: {self.status})"
