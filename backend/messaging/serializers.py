import json
import os

from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from accounts.models import User
from accounts.profile_permissions import can_view_avatar
from accounts.validators import validate_image_file

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
ALLOWED_VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v"}
ALLOWED_AUDIO_EXTS = {".webm", ".mp3", ".wav", ".m4a", ".ogg", ".aac"}
ALLOWED_DOC_EXTS = {
    ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx",
    ".txt", ".csv", ".zip", ".rtf", ".odt", ".ods", ".odp",
}
MAX_IMAGE_BYTES = 10 * 1024 * 1024   # 10 MB
MAX_DOC_BYTES = 25 * 1024 * 1024     # 25 MB
MAX_VIDEO_BYTES = 50 * 1024 * 1024   # 50 MB

from .models import (
    Conversation,
    ConversationMember,
    Message,
    MessageAttachment,
    MessageRequest,
)


class ChatUserSerializer(serializers.ModelSerializer):
    profile_picture_url = serializers.SerializerMethodField()
    is_online = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ("id", "username", "full_name", "is_verified", "profile_picture_url", "is_online")

    def get_is_online(self, obj):
        if not cache.get(f"user_online_{obj.id}"):
            return False
        request = self.context.get("request")
        viewer = request.user if request and request.user.is_authenticated else None
        if viewer and viewer.id == obj.id:
            return True
        from privacy.models import PrivacySetting

        privacy = getattr(obj, "privacy_settings", None)
        if privacy is None:
            privacy = PrivacySetting.objects.filter(user=obj).first()
        vis = privacy.online_status_visibility if privacy else PrivacySetting.VISIBILITY_EVERYONE
        if vis == PrivacySetting.VISIBILITY_NOBODY:
            return False
        if vis == PrivacySetting.VISIBILITY_FRIENDS:
            if not viewer:
                return False
            from follows.models import are_friends

            return are_friends(viewer, obj)
        return True

    def get_profile_picture_url(self, obj):
        request = self.context.get("request")
        viewer = request.user if request else None
        profile = getattr(obj, "profile", None)
        if not profile or not profile.profile_picture or not can_view_avatar(viewer, obj):
            return None
        url = f"/api/profiles/{obj.username}/avatar/"
        return request.build_absolute_uri(url) if request else url


class MessageAttachmentSerializer(serializers.ModelSerializer):
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = MessageAttachment
        fields = (
            "id",
            "file",
            "file_type",
            "original_name",
            "file_size",
            "mime_type",
            "download_url",
            "uploaded_at",
        )

    def get_download_url(self, obj):
        request = self.context.get("request")
        url = f"/api/messaging/attachments/{obj.id}/download/"
        return request.build_absolute_uri(url) if request else url


class MessageSerializer(serializers.ModelSerializer):
    sender = ChatUserSerializer(read_only=True)
    attachments = MessageAttachmentSerializer(many=True, read_only=True)
    reactions = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = (
            "id",
            "conversation",
            "sender",
            "reply_to",
            "message_type",
            "content",
            "metadata",
            "status",
            "is_deleted",
            "is_edited",
            "is_encrypted",
            "edited_at",
            "client_id",
            "attachments",
            "reactions",
            "created_at",
            "updated_at",
        )

    def get_reactions(self, obj):
        request = self.context.get("request")
        viewer_id = request.user.id if (request and request.user.is_authenticated) else None
        grouped = {}
        for r in obj.reactions.all():
            bucket = grouped.setdefault(
                r.emoji, {"emoji": r.emoji, "count": 0, "reacted_by_me": False, "users": []}
            )
            bucket["count"] += 1
            if r.user_id == viewer_id:
                bucket["reacted_by_me"] = True
            bucket["users"].append(r.user.username)
        return list(grouped.values())


class SendMessageSerializer(serializers.Serializer):
    content = serializers.CharField(required=False, allow_blank=True, default="")
    reply_to = serializers.IntegerField(required=False, allow_null=True)
    client_id = serializers.CharField(required=False, allow_blank=True, max_length=64, default="")
    is_encrypted = serializers.BooleanField(required=False, default=False)
    message_type = serializers.ChoiceField(
        choices=["text", "sticker", "contact"], required=False, default="text"
    )
    metadata = serializers.JSONField(required=False, default=dict)
    attachment = serializers.FileField(required=False)
    cloudinary_ref = serializers.CharField(required=False, allow_blank=True, max_length=100, default="")
    original_name = serializers.CharField(required=False, allow_blank=True, max_length=255, default="")
    file_size = serializers.IntegerField(required=False, min_value=0, default=0)
    mime_type = serializers.CharField(required=False, allow_blank=True, max_length=120, default="")
    file_type = serializers.ChoiceField(
        choices=["image", "video", "audio", "file"], required=False, default="image"
    )

    def validate_metadata(self, value):
        if isinstance(value, str):
            try:
                parsed = json.loads(value)
                return parsed if isinstance(parsed, dict) else {}
            except Exception:
                return {}
        return value if isinstance(value, dict) else {}

    def validate(self, attrs):
        msg_type = attrs.get("message_type", "text")
        meta = attrs.get("metadata") or {}
        if (
            msg_type == "text"
            and not (attrs.get("content") or "").strip()
            and not attrs.get("attachment")
            and not (attrs.get("cloudinary_ref") or "").strip()
        ):
            raise serializers.ValidationError("Message must contain text or an attachment.")
        if msg_type == "contact" and not (meta.get("name") or "").strip():
            raise serializers.ValidationError("Shared contact must include a contact name.")
        if msg_type == "sticker" and not (meta.get("emoji") or meta.get("label")):
            raise serializers.ValidationError("Sticker payload is required.")

        upload = attrs.get("attachment")
        if upload:
            ext = os.path.splitext(upload.name or "")[1].lower()
            ftype = attrs.get("file_type", "file")
            size = getattr(upload, "size", 0) or 0

            if ftype == "image":
                if ext and ext not in ALLOWED_IMAGE_EXTS:
                    raise serializers.ValidationError({"attachment": f"Unsupported image format ({ext})."})
                if size > MAX_IMAGE_BYTES:
                    raise serializers.ValidationError({"attachment": "Image exceeds maximum size of 10 MB."})
                try:
                    validate_image_file(upload)
                except DjangoValidationError as exc:
                    raise serializers.ValidationError({"attachment": exc.messages})
            elif ftype == "video":
                if ext not in ALLOWED_VIDEO_EXTS:
                    raise serializers.ValidationError({"attachment": f"Unsupported video format ({ext}). Use MP4 or WEBM."})
                if size > MAX_VIDEO_BYTES:
                    raise serializers.ValidationError({"attachment": "Video exceeds maximum size of 50 MB."})
            elif ftype == "audio":
                if ext and ext not in ALLOWED_AUDIO_EXTS:
                    raise serializers.ValidationError({"attachment": f"Unsupported audio format ({ext})."})
                if size > MAX_DOC_BYTES:
                    raise serializers.ValidationError({"attachment": "Audio file exceeds maximum size of 25 MB."})
            else:
                if ext not in ALLOWED_DOC_EXTS:
                    raise serializers.ValidationError(
                        {"attachment": f"File type ({ext or 'unknown'}) is not allowed for security reasons."}
                    )
                if size > MAX_DOC_BYTES:
                    raise serializers.ValidationError({"attachment": "Document exceeds maximum size of 25 MB."})
                if ext == ".pdf":
                    pos = upload.tell() if hasattr(upload, "tell") else 0
                    header = upload.read(5)
                    if hasattr(upload, "seek"):
                        upload.seek(pos)
                    if header != b"%PDF-":
                        raise serializers.ValidationError({"attachment": "Invalid PDF file header."})
        return attrs


class ConversationSerializer(serializers.ModelSerializer):
    participants = serializers.SerializerMethodField()
    last_message = serializers.SerializerMethodField()
    unread_count = serializers.SerializerMethodField()
    group_id = serializers.IntegerField(source="group.id", read_only=True, default=None)
    group_name = serializers.CharField(source="group.name", read_only=True, default=None)
    group_image = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = (
            "id",
            "conversation_type",
            "group_id",
            "group_name",
            "group_image",
            "participants",
            "last_message",
            "unread_count",
            "created_at",
            "updated_at",
        )

    def get_group_image(self, obj):
        if not obj.group or not obj.group.group_image:
            return None
        request = self.context.get("request")
        url = obj.group.group_image.url
        return request.build_absolute_uri(url) if request else url

    def get_participants(self, obj):
        # Use prefetched members when available to avoid N+1 queries
        members = obj.members.all()
        users = [m.user for m in members]
        return ChatUserSerializer(users, many=True, context=self.context).data

    def get_last_message(self, obj):
        last_map = self.context.get("last_messages_map")
        if last_map is not None:
            msg = last_map.get(obj.id)
        else:
            msg = (
                obj.messages.select_related("sender", "sender__profile")
                .prefetch_related("attachments")
                .order_by("-created_at")
                .first()
            )
        return MessageSerializer(msg, context=self.context).data if msg else None

    def get_unread_count(self, obj):
        unread_map = self.context.get("unread_counts_map")
        if unread_map is not None:
            return unread_map.get(obj.id, 0)
        request = self.context.get("request")
        if not request or not request.user.is_authenticated:
            return 0
        return (
            obj.messages.exclude(sender=request.user)
            .exclude(status=Message.STATUS_READ)
            .count()
        )


class MessageRequestCreateSerializer(serializers.Serializer):
    initial_message = serializers.CharField(min_length=1)


class MessageRequestSerializer(serializers.ModelSerializer):
    sender = ChatUserSerializer(read_only=True)
    receiver = ChatUserSerializer(read_only=True)

    class Meta:
        model = MessageRequest
        fields = (
            "id",
            "sender",
            "receiver",
            "initial_message",
            "status",
            "created_at",
            "updated_at",
        )
