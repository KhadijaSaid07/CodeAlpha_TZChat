import mimetypes
import os
import time
import urllib.error
import urllib.request
import uuid

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.core.cache import cache
from django.db.models import Count, Max, Q
from django.http import FileResponse, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import permissions, status
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.authentication import JWTAuthentication

from accounts.models import User
from follows.models import are_friends
from privacy.models import BlockedUser, PrivacySetting, is_blocked_between

from .models import (
    Conversation,
    ConversationMember,
    Message,
    MessageAttachment,
    MessageReaction,
    MessageRequest,
    PushSubscription,
    UserPublicKey,
)
from .serializers import (
    ALLOWED_AUDIO_EXTS,
    ALLOWED_DOC_EXTS,
    ALLOWED_IMAGE_EXTS,
    ALLOWED_VIDEO_EXTS,
    MAX_DOC_BYTES,
    MAX_IMAGE_BYTES,
    MAX_VIDEO_BYTES,
    ConversationSerializer,
    MessageRequestCreateSerializer,
    MessageRequestSerializer,
    MessageSerializer,
    SendMessageSerializer,
)
from .webpush import send_web_push_to_users


def _get_or_create_direct_conversation(user_a: User, user_b: User) -> Conversation:
    conv = (
        Conversation.objects.filter(conversation_type=Conversation.TYPE_DIRECT)
        .filter(members__user=user_a)
        .filter(members__user=user_b)
        .annotate(num_members=Count("members"))
        .filter(num_members=2)
        .first()
    )
    if conv:
        return conv
    conv = Conversation.objects.create(conversation_type=Conversation.TYPE_DIRECT)
    ConversationMember.objects.create(conversation=conv, user=user_a)
    ConversationMember.objects.create(conversation=conv, user=user_b)
    return conv


def _can_direct_message(sender: User, recipient: User) -> tuple[bool, str]:
    if is_blocked_between(sender, recipient):
        return False, "Messaging is blocked between these users."
    privacy, _ = PrivacySetting.objects.get_or_create(user=recipient)
    if privacy.messaging_permission == PrivacySetting.VISIBILITY_NOBODY:
        return False, "This user does not accept messages."
    if privacy.messaging_permission == PrivacySetting.VISIBILITY_FRIENDS and not are_friends(sender, recipient):
        return False, "Only friends can message this user directly. Send a message request instead."
    return True, ""


class DirectConversationStartView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Start or retrieve a 1-to-1 conversation with a user",
        request=None,
        responses={200: ConversationSerializer, 403: OpenApiResponse(description="Restricted by privacy or block")},
    )
    def post(self, request, username):
        target = get_object_or_404(User, username=username.strip().lower(), is_active=True, is_suspended=False)
        if target.pk == request.user.pk:
            return Response({"detail": "You cannot message yourself."}, status=status.HTTP_400_BAD_REQUEST)

        allowed, reason = _can_direct_message(request.user, target)
        if not allowed:
            return Response({"detail": reason}, status=status.HTTP_403_FORBIDDEN)

        conv = _get_or_create_direct_conversation(request.user, target)
        return Response(
            ConversationSerializer(conv, context={"request": request}).data,
            status=status.HTTP_200_OK,
        )


class ConversationListView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="List current user's conversations with unread counts",
        responses={200: ConversationSerializer(many=True)},
    )
    def get(self, request):
        cache.set(f"user_online_{request.user.id}", True, timeout=240)
        convs = (
            Conversation.objects.filter(members__user=request.user)
            .select_related("group")
            .prefetch_related("members__user__profile")
            .distinct()
            .order_by("-updated_at")
        )
        # Deduplicate direct conversations so one person never appears more than once
        seen_direct_peers = set()
        unique_convs = []
        for c in convs:
            if c.conversation_type == Conversation.TYPE_DIRECT:
                peer_ids = sorted(
                    m.user_id for m in c.members.all() if m.user_id != request.user.id
                )
                peer_key = tuple(peer_ids) if peer_ids else (request.user.id,)
                if peer_key in seen_direct_peers:
                    continue
                seen_direct_peers.add(peer_key)
            unique_convs.append(c)

        # Batched queries eliminate N+1 queries for last_message and unread_count
        conv_ids = [c.id for c in unique_convs]
        last_messages_map = {}
        unread_counts_map = {}
        if conv_ids:
            latest_ids = list(
                Message.objects.filter(conversation_id__in=conv_ids)
                .values("conversation_id")
                .annotate(last_id=Max("id"))
                .values_list("last_id", flat=True)
            )
            if latest_ids:
                for msg in (
                    Message.objects.filter(id__in=latest_ids)
                    .select_related("sender", "sender__profile")
                    .prefetch_related("attachments")
                ):
                    last_messages_map[msg.conversation_id] = msg

            for row in (
                Message.objects.filter(conversation_id__in=conv_ids)
                .exclude(sender=request.user)
                .exclude(status=Message.STATUS_READ)
                .values("conversation_id")
                .annotate(cnt=Count("id"))
            ):
                unread_counts_map[row["conversation_id"]] = row["cnt"]

        return Response(
            ConversationSerializer(
                unique_convs,
                many=True,
                context={
                    "request": request,
                    "last_messages_map": last_messages_map,
                    "unread_counts_map": unread_counts_map,
                },
            ).data
        )


class ConversationDetailView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Get conversation metadata (participants or group name)",
        responses={200: ConversationSerializer},
    )
    def get(self, request, conversation_id):
        conv = get_object_or_404(Conversation.objects.select_related("group"), pk=conversation_id)
        if not ConversationMember.objects.filter(conversation=conv, user=request.user).exists():
            return Response(
                {"detail": "You are not a participant in this conversation."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(ConversationSerializer(conv, context={"request": request}).data)


class ConversationMessagesView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _get_member_conversation(self, user, conversation_id):
        conv = get_object_or_404(Conversation, pk=conversation_id)
        if not ConversationMember.objects.filter(conversation=conv, user=user).exists():
            return None
        return conv

    @extend_schema(
        tags=["Messaging"],
        summary="Retrieve paginated messages in a conversation",
        responses={200: MessageSerializer(many=True), 403: OpenApiResponse(description="Not a participant")},
    )
    def get(self, request, conversation_id):
        cache.set(f"user_online_{request.user.id}", True, timeout=240)
        conv = self._get_member_conversation(request.user, conversation_id)
        if not conv:
            return Response({"detail": "You are not a participant in this conversation."}, status=status.HTTP_403_FORBIDDEN)

        # Mark incoming sent messages as delivered
        conv.messages.exclude(sender=request.user).filter(status=Message.STATUS_SENT).update(
            status=Message.STATUS_DELIVERED
        )

        # Cursor-based pagination (?before=<id>&limit=30) + incremental sync (?after=<id>)
        try:
            limit = int(request.query_params.get("limit", 30))
        except (TypeError, ValueError):
            limit = 30
        limit = max(1, min(limit, 100))

        base_qs = conv.messages.select_related("sender", "sender__profile").prefetch_related(
            "attachments", "reactions__user"
        )
        before_id = request.query_params.get("before")
        after_id = request.query_params.get("after")

        if after_id and str(after_id).isdigit():
            # Lightweight incremental fetch for new messages after a known ID
            newer = list(base_qs.filter(id__gt=int(after_id)).order_by("id")[:limit])
            data = MessageSerializer(newer, many=True, context={"request": request}).data
            return Response({"count": len(data), "has_more": False, "oldest_id": None, "results": data})

        if before_id and str(before_id).isdigit():
            base_qs = base_qs.filter(id__lt=int(before_id))

        batch = list(base_qs.order_by("-id")[: limit + 1])
        has_more = len(batch) > limit
        if has_more:
            batch = batch[:limit]
        batch.reverse()

        data = MessageSerializer(batch, many=True, context={"request": request}).data
        oldest_id = batch[0].id if batch else None
        return Response({"count": len(data), "has_more": has_more, "oldest_id": oldest_id, "results": data})

    @extend_schema(
        tags=["Messaging"],
        summary="Send a text or media message to a conversation",
        request=SendMessageSerializer,
        responses={201: MessageSerializer, 403: OpenApiResponse(description="Not a participant")},
    )
    def post(self, request, conversation_id):
        conv = self._get_member_conversation(request.user, conversation_id)
        if not conv:
            return Response({"detail": "You are not a participant in this conversation."}, status=status.HTTP_403_FORBIDDEN)

        if conv.conversation_type == Conversation.TYPE_DIRECT:
            other_member = (
                ConversationMember.objects.filter(conversation=conv)
                .exclude(user=request.user)
                .select_related("user")
                .first()
            )
            if other_member:
                if is_blocked_between(request.user, other_member.user):
                    return Response(
                        {"detail": "Messaging is blocked between these users."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                other_privacy, _ = PrivacySetting.objects.get_or_create(user=other_member.user)
                if other_privacy.messaging_permission == PrivacySetting.VISIBILITY_NOBODY:
                    return Response(
                        {"detail": "This user has disabled incoming messages in their privacy settings."},
                        status=status.HTTP_403_FORBIDDEN,
                    )

        if conv.conversation_type == Conversation.TYPE_GROUP and conv.group and conv.group.only_admins_can_send:
            from groups.models import GroupMember

            is_admin = GroupMember.objects.filter(
                group=conv.group,
                user=request.user,
                role__in=[GroupMember.ROLE_OWNER, GroupMember.ROLE_ADMIN],
            ).exists()
            if not is_admin:
                return Response(
                    {"detail": "Only group admins can send messages in this group."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        serializer = SendMessageSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        client_id = (data.get("client_id") or "").strip()
        if client_id:
            existing = (
                Message.objects.filter(conversation=conv, sender=request.user, client_id=client_id)
                .select_related("sender", "sender__profile")
                .prefetch_related("attachments")
                .first()
            )
            if existing:
                return Response(
                    MessageSerializer(existing, context={"request": request}).data,
                    status=status.HTTP_200_OK,
                )

        reply_to = None
        if data.get("reply_to"):
            reply_to = get_object_or_404(Message, pk=data["reply_to"], conversation=conv)

        msg = Message.objects.create(
            conversation=conv,
            sender=request.user,
            message_type=data.get("message_type", Message.TYPE_TEXT),
            content=data.get("content", ""),
            metadata=data.get("metadata") or {},
            is_encrypted=bool(data.get("is_encrypted", False)),
            reply_to=reply_to,
            client_id=client_id,
        )
        if data.get("attachment"):
            uploaded = data["attachment"]
            orig_name = os.path.basename(getattr(uploaded, "name", "") or "attachment")[:255]
            mime = getattr(uploaded, "content_type", "") or mimetypes.guess_type(orig_name)[0] or ""
            MessageAttachment.objects.create(
                message=msg,
                file=uploaded,
                file_type=data.get("file_type", "image"),
                original_name=orig_name,
                file_size=getattr(uploaded, "size", 0) or 0,
                mime_type=mime[:120],
            )
        elif (data.get("cloudinary_ref") or "").strip():
            # Direct Browser -> Cloudinary upload: save compact reference directly (no Render double-hop!)
            ref = data["cloudinary_ref"].strip()[:100]
            orig_name = os.path.basename(data.get("original_name") or "attachment")[:255]
            mime = (data.get("mime_type") or mimetypes.guess_type(orig_name)[0] or "")[:120]
            att = MessageAttachment(
                message=msg,
                file_type=data.get("file_type", "file"),
                original_name=orig_name,
                file_size=int(data.get("file_size") or 0),
                mime_type=mime,
            )
            att.file.name = ref
            att.save()
        conv.save(update_fields=["updated_at"])

        serialized = MessageSerializer(msg, context={"request": request}).data
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"chat_{conv.id}",
                {"type": "chat_message_event", "message": serialized},
            )
            # Push real-time notification to all other participants in the conversation
            recipient_ids = list(
                ConversationMember.objects.filter(conversation=conv)
                .exclude(user=request.user)
                .values_list("user_id", flat=True)
            )
            is_group_conv = conv.conversation_type == Conversation.TYPE_GROUP and conv.group_id
            title = conv.group.name if is_group_conv else request.user.full_name
            if msg.is_encrypted:
                preview = "🔒 Encrypted message"
            else:
                preview = msg.content.strip()[:90] if msg.content.strip() else "Sent an attachment"
            if is_group_conv:
                preview = f"{request.user.full_name}: {preview}"
            notif_payload = {
                "event": "new_message",
                "title": title,
                "body": preview,
                "conversation_id": conv.id,
                "sender_name": request.user.full_name,
                "sender_username": request.user.username,
                "is_group": bool(is_group_conv),
                "url": f"/chat/{conv.id}",
                "created_at": msg.created_at.isoformat(),
            }
            for uid in recipient_ids:
                async_to_sync(channel_layer.group_send)(
                    f"user_notif_{uid}",
                    {"type": "notification_event", "payload": notif_payload},
                )
            send_web_push_to_users(recipient_ids, notif_payload)
        return Response(serialized, status=status.HTTP_201_CREATED)


class ConversationMarkReadView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Mark all incoming messages in a conversation as read",
        request=None,
        responses={200: OpenApiResponse(description="Marked as read")},
    )
    def post(self, request, conversation_id):
        member = get_object_or_404(
            ConversationMember, conversation_id=conversation_id, user=request.user
        )
        Message.objects.filter(conversation_id=conversation_id).exclude(
            sender=request.user
        ).exclude(status=Message.STATUS_READ).update(status=Message.STATUS_READ)
        member.last_read_at = timezone.now()
        member.save(update_fields=["last_read_at"])
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"chat_{conversation_id}",
                {"type": "read_event", "username": request.user.username},
            )
        return Response({"message": "Conversation marked as read."})


def _is_group_moderator(user: User, conv: Conversation) -> bool:
    if user.role in (User.ROLE_ADMIN, User.ROLE_SUPER_ADMIN):
        return True
    if conv.conversation_type == Conversation.TYPE_GROUP and conv.group_id:
        from groups.models import GroupMember

        return GroupMember.objects.filter(
            group_id=conv.group_id,
            user=user,
            role__in=[GroupMember.ROLE_OWNER, GroupMember.ROLE_ADMIN],
        ).exists()
    return False


class MessageDeleteView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Edit own message text (sets edited indicator)",
        responses={200: MessageSerializer},
    )
    def patch(self, request, message_id):
        msg = get_object_or_404(
            Message.objects.select_related("conversation", "sender", "sender__profile").prefetch_related("attachments"),
            pk=message_id,
        )
        if msg.sender_id != request.user.id:
            return Response(
                {"detail": "You can only edit your own messages."},
                status=status.HTTP_403_FORBIDDEN,
            )
        if msg.is_deleted:
            return Response(
                {"detail": "Deleted messages cannot be edited."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        new_content = (request.data.get("content") or "").strip()
        if not new_content:
            return Response(
                {"detail": "Message content cannot be empty."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        msg.content = new_content
        msg.is_edited = True
        msg.edited_at = timezone.now()
        msg.save(update_fields=["content", "is_edited", "edited_at", "updated_at"])
        serialized = MessageSerializer(msg, context={"request": request}).data
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"chat_{msg.conversation_id}",
                {"type": "message_updated_event", "message": serialized},
            )
        return Response(serialized)

    @extend_schema(
        tags=["Messaging"],
        summary="Delete own message (or any message if Group Owner/Admin)",
        responses={200: OpenApiResponse(description="Message deleted")},
    )
    def delete(self, request, message_id):
        msg = get_object_or_404(Message.objects.select_related("conversation"), pk=message_id)
        if msg.sender_id != request.user.id and not _is_group_moderator(request.user, msg.conversation):
            return Response(
                {"detail": "You can only delete your own messages."},
                status=status.HTTP_403_FORBIDDEN,
            )
        msg.is_deleted = True
        msg.content = ""
        msg.save(update_fields=["is_deleted", "content", "updated_at"])
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"chat_{msg.conversation_id}",
                {"type": "message_deleted_event", "message_id": msg.id},
            )
        return Response({"message": "Message deleted."})


class MessageReactionToggleView(APIView):
    """Toggle an emoji reaction on a message and broadcast live to participants."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Add or remove an emoji reaction on a message",
        responses={200: OpenApiResponse(description="Updated reactions list")},
    )
    def post(self, request, message_id):
        msg = get_object_or_404(Message.objects.select_related("conversation"), pk=message_id)
        if not ConversationMember.objects.filter(conversation_id=msg.conversation_id, user=request.user).exists():
            return Response(
                {"detail": "You are not a participant in this conversation."},
                status=status.HTTP_403_FORBIDDEN,
            )
        emoji = (request.data.get("emoji") or "").strip()[:16]
        if not emoji:
            return Response({"detail": "Emoji is required."}, status=status.HTTP_400_BAD_REQUEST)

        existing = MessageReaction.objects.filter(message=msg, user=request.user, emoji=emoji).first()
        if existing:
            existing.delete()
        else:
            MessageReaction.objects.create(message=msg, user=request.user, emoji=emoji)

        # Build grouped reactions summary
        all_reactions = list(msg.reactions.select_related("user").all())
        grouped_public = {}
        for r in all_reactions:
            b = grouped_public.setdefault(
                r.emoji, {"emoji": r.emoji, "count": 0, "users": []}
            )
            b["count"] += 1
            b["users"].append(r.user.username)
        public_list = list(grouped_public.values())

        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"chat_{msg.conversation_id}",
                {
                    "type": "message_reaction_event",
                    "message_id": msg.id,
                    "reactions": public_list,
                },
            )

        viewer_list = [
            {**item, "reacted_by_me": request.user.username in item["users"]}
            for item in public_list
        ]
        return Response({"message_id": msg.id, "reactions": viewer_list})


class MessageForwardView(APIView):
    """Forward any text, image, video, audio, or document message to one or more conversations."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Forward a message (including attachments) to one or more chats/groups",
        responses={201: OpenApiResponse(description="Message forwarded")},
    )
    def post(self, request, message_id):
        orig = get_object_or_404(
            Message.objects.select_related("conversation").prefetch_related("attachments"),
            pk=message_id,
        )
        if not ConversationMember.objects.filter(conversation_id=orig.conversation_id, user=request.user).exists():
            return Response({"detail": "You do not have access to this message."}, status=status.HTTP_403_FORBIDDEN)
        if orig.is_deleted:
            return Response({"detail": "Deleted messages cannot be forwarded."}, status=status.HTTP_400_BAD_REQUEST)

        target_ids = request.data.get("target_conversation_ids")
        if not isinstance(target_ids, list) or not target_ids:
            single = request.data.get("target_conversation_id")
            target_ids = [single] if single else []
        if not target_ids:
            return Response({"detail": "Select at least one conversation to forward to."}, status=status.HTTP_400_BAD_REQUEST)

        # Allow client to pass decrypted text if forwarding an encrypted 1-to-1 message
        forward_content = request.data.get("content")
        if forward_content is None:
            forward_content = "" if orig.is_encrypted else orig.content

        base_meta = dict(orig.metadata or {})
        base_meta["forwarded"] = True

        created_msgs = []
        channel_layer = get_channel_layer()

        for cid in target_ids[:10]:
            try:
                cid_int = int(cid)
            except (TypeError, ValueError):
                continue
            if not ConversationMember.objects.filter(conversation_id=cid_int, user=request.user).exists():
                continue
            target_conv = Conversation.objects.select_related("group").filter(pk=cid_int).first()
            if not target_conv:
                continue

            new_msg = Message.objects.create(
                conversation=target_conv,
                sender=request.user,
                message_type=orig.message_type,
                content=forward_content,
                metadata=base_meta,
            )
            for att in orig.attachments.all():
                dup = MessageAttachment(
                    message=new_msg,
                    file_type=att.file_type,
                    original_name=att.original_name,
                    file_size=att.file_size,
                    mime_type=att.mime_type,
                )
                dup.file.name = att.file.name
                dup.save()

            target_conv.save(update_fields=["updated_at"])
            serialized = MessageSerializer(new_msg, context={"request": request}).data
            created_msgs.append(serialized)

            if channel_layer:
                async_to_sync(channel_layer.group_send)(
                    f"chat_{target_conv.id}",
                    {"type": "chat_message_event", "message": serialized},
                )
                recipient_ids = list(
                    ConversationMember.objects.filter(conversation=target_conv)
                    .exclude(user=request.user)
                    .values_list("user_id", flat=True)
                )
                is_group_conv = target_conv.conversation_type == Conversation.TYPE_GROUP and target_conv.group_id
                title = target_conv.group.name if is_group_conv else request.user.full_name
                preview = new_msg.content.strip()[:90] if new_msg.content.strip() else "Forwarded an attachment"
                notif_payload = {
                    "event": "new_message",
                    "title": title,
                    "body": f"{request.user.full_name}: {preview}" if is_group_conv else preview,
                    "conversation_id": target_conv.id,
                    "url": f"/chat/{target_conv.id}",
                    "created_at": new_msg.created_at.isoformat(),
                }
                for uid in recipient_ids:
                    async_to_sync(channel_layer.group_send)(
                        f"user_notif_{uid}",
                        {"type": "notification_event", "payload": notif_payload},
                    )
                send_web_push_to_users(recipient_ids, notif_payload)

        return Response({"forwarded_count": len(created_msgs), "messages": created_msgs}, status=status.HTTP_201_CREATED)


class MyPublicKeyView(APIView):
    """Publish or retrieve the authenticated user's ECDH P-256 public key."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["Messaging"], summary="Get own E2EE public key")
    def get(self, request):
        key_obj = UserPublicKey.objects.filter(user=request.user).first()
        if not key_obj:
            return Response({"public_key_jwk": None})
        return Response({"user_id": request.user.id, "public_key_jwk": key_obj.public_key_jwk})

    @extend_schema(tags=["Messaging"], summary="Publish or update own E2EE public key (JWK)")
    def put(self, request):
        jwk = request.data.get("public_key_jwk")
        if not isinstance(jwk, dict) or jwk.get("kty") != "EC" or jwk.get("crv") != "P-256" or not jwk.get("x") or not jwk.get("y"):
            return Response(
                {"detail": "Valid ECDH P-256 public key JWK is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        # Never accept private key component 'd' on the server!
        if "d" in jwk:
            return Response(
                {"detail": "Private keys must never be uploaded to the server."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        safe_jwk = {"kty": "EC", "crv": "P-256", "x": jwk["x"], "y": jwk["y"]}
        key_obj, _ = UserPublicKey.objects.update_or_create(
            user=request.user, defaults={"public_key_jwk": safe_jwk}
        )
        return Response({"user_id": request.user.id, "public_key_jwk": key_obj.public_key_jwk})


class PeerPublicKeyView(APIView):
    """Retrieve a peer user's E2EE public key for deriving a shared conversation secret."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["Messaging"], summary="Get another user's E2EE public key")
    def get(self, request, user_id):
        key_obj = UserPublicKey.objects.filter(user_id=user_id).first()
        if not key_obj:
            return Response({"user_id": user_id, "public_key_jwk": None})
        return Response({"user_id": user_id, "public_key_jwk": key_obj.public_key_jwk})


class CloudinaryUploadSignView(APIView):
    """Sign a direct Browser -> Cloudinary upload so large videos/docs skip the backend hop."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["Messaging"], summary="Generate a signed direct Cloudinary upload payload")
    def post(self, request):
        if not os.getenv("CLOUDINARY_URL"):
            return Response({"direct_upload": False})

        import cloudinary
        import cloudinary.utils

        file_name = (request.data.get("file_name") or "file").strip()
        file_type = (request.data.get("file_type") or "file").strip().lower()
        try:
            file_size = int(request.data.get("file_size") or 0)
        except (TypeError, ValueError):
            file_size = 0

        ext = os.path.splitext(file_name)[1].lower()
        if file_type == "image":
            if ext and ext not in ALLOWED_IMAGE_EXTS:
                return Response({"detail": f"Unsupported image format ({ext})."}, status=status.HTTP_400_BAD_REQUEST)
            if file_size > MAX_IMAGE_BYTES:
                return Response({"detail": "Image exceeds maximum size of 10 MB."}, status=status.HTTP_400_BAD_REQUEST)
            resource_type = "image"
            public_id = uuid.uuid4().hex[:14]
        elif file_type == "video":
            if ext and ext not in ALLOWED_VIDEO_EXTS:
                return Response({"detail": f"Unsupported video format ({ext})."}, status=status.HTTP_400_BAD_REQUEST)
            if file_size > MAX_VIDEO_BYTES:
                return Response({"detail": "Video exceeds maximum size of 50 MB."}, status=status.HTTP_400_BAD_REQUEST)
            resource_type = "video"
            public_id = uuid.uuid4().hex[:14]
        elif file_type == "audio":
            if ext and ext not in ALLOWED_AUDIO_EXTS:
                return Response({"detail": f"Unsupported audio format ({ext})."}, status=status.HTTP_400_BAD_REQUEST)
            if file_size > MAX_DOC_BYTES:
                return Response({"detail": "Audio exceeds maximum size of 25 MB."}, status=status.HTTP_400_BAD_REQUEST)
            resource_type = "video"
            public_id = uuid.uuid4().hex[:14]
        else:
            if ext not in ALLOWED_DOC_EXTS:
                return Response({"detail": f"File type ({ext or 'unknown'}) is not allowed."}, status=status.HTTP_400_BAD_REQUEST)
            if file_size > MAX_DOC_BYTES:
                return Response({"detail": "Document exceeds maximum size of 25 MB."}, status=status.HTTP_400_BAD_REQUEST)
            resource_type = "raw"
            public_id = f"{uuid.uuid4().hex[:14]}{ext}"

        cfg = cloudinary.config()
        if not cfg.cloud_name or not cfg.api_key or not cfg.api_secret:
            return Response({"direct_upload": False})

        timestamp = int(time.time())
        params_to_sign = {
            "folder": "tzchat",
            "public_id": public_id,
            "timestamp": timestamp,
        }
        signature = cloudinary.utils.api_sign_request(params_to_sign, cfg.api_secret)
        return Response(
            {
                "direct_upload": True,
                "upload_url": f"https://api.cloudinary.com/v1_1/{cfg.cloud_name}/{resource_type}/upload",
                "cloud_name": cfg.cloud_name,
                "api_key": cfg.api_key,
                "timestamp": timestamp,
                "signature": signature,
                "folder": "tzchat",
                "public_id": public_id,
                "resource_type": resource_type,
            }
        )


class PushSubscriptionView(APIView):
    """Manage browser/Android PWA VAPID Web Push subscriptions for browser-closed alerts."""

    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(tags=["Messaging"], summary="Get server VAPID public key for Web Push")
    def get(self, request):
        return Response({"vapid_public_key": (os.getenv("VAPID_PUBLIC_KEY") or "").strip()})

    @extend_schema(tags=["Messaging"], summary="Save a browser Web Push subscription")
    def post(self, request):
        endpoint = (request.data.get("endpoint") or "").strip()
        keys = request.data.get("keys") or {}
        p256dh = (keys.get("p256dh") or "").strip()
        auth = (keys.get("auth") or "").strip()
        if not endpoint or not p256dh or not auth:
            return Response({"detail": "Invalid push subscription payload."}, status=status.HTTP_400_BAD_REQUEST)
        PushSubscription.objects.update_or_create(
            endpoint=endpoint,
            defaults={"user": request.user, "p256dh": p256dh, "auth": auth},
        )
        return Response({"message": "Push subscription saved."}, status=status.HTTP_201_CREATED)

    @extend_schema(tags=["Messaging"], summary="Remove a browser Web Push subscription")
    def delete(self, request):
        endpoint = (request.data.get("endpoint") or "").strip()
        if endpoint:
            PushSubscription.objects.filter(user=request.user, endpoint=endpoint).delete()
        return Response({"message": "Push subscription removed."})


class AttachmentDownloadView(APIView):
    """Authenticated proxy for private chat attachments (fixes Cloudinary PDF 401 ACL)."""

    permission_classes = [permissions.AllowAny]

    def _authenticate(self, request):
        if request.user and request.user.is_authenticated:
            return request.user
        raw_token = request.query_params.get("token", "").strip()
        if not raw_token:
            return None
        try:
            jwt_auth = JWTAuthentication()
            validated = jwt_auth.get_validated_token(raw_token)
            return jwt_auth.get_user(validated)
        except Exception:
            return None

    @extend_schema(
        tags=["Messaging"],
        summary="Securely preview or download a chat attachment (participants only)",
        responses={200: OpenApiResponse(description="File bytes"), 403: OpenApiResponse(description="Forbidden")},
    )
    def get(self, request, attachment_id):
        user = self._authenticate(request)
        if not user or not user.is_active or getattr(user, "is_suspended", False):
            return Response({"detail": "Authentication required."}, status=status.HTTP_401_UNAUTHORIZED)

        att = get_object_or_404(
            MessageAttachment.objects.select_related("message", "message__conversation"),
            pk=attachment_id,
        )
        is_member = ConversationMember.objects.filter(
            conversation_id=att.message.conversation_id, user=user
        ).exists()
        if not is_member:
            return Response(
                {"detail": "You do not have permission to access this attachment."},
                status=status.HTTP_403_FORBIDDEN,
            )

        force_download = request.query_params.get("dl") in ("1", "true", "yes")
        filename = att.original_name or os.path.basename(att.file.name or "attachment")
        # Strip any Cloudinary prefix (e.g. r:tzchat/abc.pdf -> abc.pdf)
        if ":" in filename:
            filename = os.path.basename(filename.split(":", 1)[1])
        safe_filename = filename.replace('"', "").replace("\r", "").replace("\n", "")
        content_type = att.mime_type or mimetypes.guess_type(safe_filename)[0] or "application/octet-stream"
        disposition = "attachment" if force_download else "inline"

        storage = att.file.storage
        # 1. Cloudinary backend: fetch using signed private_download_url (bypasses /raw/upload/ 401 ACL!)
        if hasattr(storage, "get_signed_download_url"):
            signed_url = storage.get_signed_download_url(att.file.name, attachment=force_download)
            candidate_urls = [u for u in (signed_url, att.file.url) if u and u.startswith("http")]
            for target_url in candidate_urls:
                try:
                    req = urllib.request.Request(target_url, headers={"User-Agent": "TZChat-MediaProxy/1.0"})
                    with urllib.request.urlopen(req, timeout=30) as upstream:
                        payload = upstream.read()
                        upstream_ct = upstream.headers.get("Content-Type")
                        final_ct = content_type if content_type != "application/octet-stream" else (upstream_ct or content_type)
                    resp = HttpResponse(payload, content_type=final_ct)
                    resp["Content-Disposition"] = f'{disposition}; filename="{safe_filename}"'
                    resp["Cache-Control"] = "private, max-age=3600"
                    resp["X-Content-Type-Options"] = "nosniff"
                    return resp
                except (urllib.error.URLError, OSError):
                    continue
            return Response(
                {"detail": "Attachment file could not be retrieved from cloud storage."},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        # 2. Local filesystem storage fallback
        try:
            fh = att.file.open("rb")
            resp = FileResponse(fh, content_type=content_type)
            resp["Content-Disposition"] = f'{disposition}; filename="{safe_filename}"'
            resp["Cache-Control"] = "private, max-age=3600"
            return resp
        except (FileNotFoundError, OSError):
            return Response({"detail": "Attachment file not found."}, status=status.HTTP_404_NOT_FOUND)


class ConversationClearMessagesView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Clear one, multiple selected, or all permitted messages in a conversation",
        responses={200: OpenApiResponse(description="Messages cleared")},
    )
    def post(self, request, conversation_id):
        conv = get_object_or_404(Conversation, pk=conversation_id)
        if not ConversationMember.objects.filter(conversation=conv, user=request.user).exists():
            return Response(
                {"detail": "You are not a participant in this conversation."},
                status=status.HTTP_403_FORBIDDEN,
            )
        can_delete_all = _is_group_moderator(request.user, conv)
        qs = conv.messages.filter(is_deleted=False)
        if not can_delete_all:
            qs = qs.filter(sender=request.user)

        ids = request.data.get("message_ids")
        if isinstance(ids, list) and len(ids) > 0:
            qs = qs.filter(id__in=ids)

        cleared_ids = list(qs.values_list("id", flat=True))
        qs.update(is_deleted=True, content="", updated_at=timezone.now())
        return Response(
            {
                "message": f"Cleared {len(cleared_ids)} message(s).",
                "cleared_ids": cleared_ids,
            }
        )


# ---------------------------------------------------------------------------
# Message Requests
# ---------------------------------------------------------------------------


class SendMessageRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Send a message request to another user",
        request=MessageRequestCreateSerializer,
        responses={201: MessageRequestSerializer},
    )
    def post(self, request, username):
        target = get_object_or_404(User, username=username.strip().lower(), is_active=True, is_suspended=False)
        if target.pk == request.user.pk:
            return Response({"detail": "You cannot send a message request to yourself."}, status=status.HTTP_400_BAD_REQUEST)
        if is_blocked_between(request.user, target):
            return Response({"detail": "You cannot message this user."}, status=status.HTTP_403_FORBIDDEN)

        privacy, _ = PrivacySetting.objects.get_or_create(user=target)
        if privacy.messaging_permission == PrivacySetting.VISIBILITY_NOBODY:
            return Response({"detail": "This user does not accept message requests."}, status=status.HTTP_403_FORBIDDEN)

        if MessageRequest.objects.filter(sender=request.user, receiver=target, status=MessageRequest.STATUS_PENDING).exists():
            return Response({"detail": "A pending message request already exists."}, status=status.HTTP_400_BAD_REQUEST)

        serializer = MessageRequestCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        req, _ = MessageRequest.objects.update_or_create(
            sender=request.user,
            receiver=target,
            defaults={
                "initial_message": serializer.validated_data["initial_message"],
                "status": MessageRequest.STATUS_PENDING,
            },
        )
        # Notify recipient in real time so Messages -> Requests updates immediately
        req_payload = {
            "event": "message_request",
            "title": f"Message Request from {request.user.full_name}",
            "body": req.initial_message[:90],
            "url": "/messages?tab=requests",
            "created_at": req.created_at.isoformat(),
        }
        channel_layer = get_channel_layer()
        if channel_layer:
            async_to_sync(channel_layer.group_send)(
                f"user_notif_{target.id}",
                {"type": "notification_event", "payload": req_payload},
            )
        send_web_push_to_users([target.id], req_payload)
        return Response(MessageRequestSerializer(req, context={"request": request}).data, status=status.HTTP_201_CREATED)


class IncomingMessageRequestsView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="List incoming pending message requests",
        responses={200: MessageRequestSerializer(many=True)},
    )
    def get(self, request):
        reqs = (
            MessageRequest.objects.filter(receiver=request.user, status=MessageRequest.STATUS_PENDING)
            .select_related("sender", "sender__profile", "receiver", "receiver__profile")
        )
        return Response(MessageRequestSerializer(reqs, many=True, context={"request": request}).data)


class OutgoingMessageRequestsView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="List outgoing pending message requests",
        responses={200: MessageRequestSerializer(many=True)},
    )
    def get(self, request):
        reqs = (
            MessageRequest.objects.filter(sender=request.user, status=MessageRequest.STATUS_PENDING)
            .select_related("sender", "sender__profile", "receiver", "receiver__profile")
        )
        return Response(MessageRequestSerializer(reqs, many=True, context={"request": request}).data)


class CancelMessageRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Cancel an outgoing pending message request",
        responses={200: OpenApiResponse(description="Request cancelled")},
    )
    def delete(self, request, pk):
        msg_req = get_object_or_404(
            MessageRequest, pk=pk, sender=request.user, status=MessageRequest.STATUS_PENDING
        )
        msg_req.delete()
        return Response({"message": "Message request cancelled."})


class AcceptMessageRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Accept a message request and open a conversation",
        request=None,
        responses={200: ConversationSerializer},
    )
    def post(self, request, pk):
        msg_req = get_object_or_404(
            MessageRequest, pk=pk, receiver=request.user, status=MessageRequest.STATUS_PENDING
        )
        msg_req.status = MessageRequest.STATUS_ACCEPTED
        msg_req.save(update_fields=["status", "updated_at"])

        conv = _get_or_create_direct_conversation(msg_req.sender, msg_req.receiver)
        Message.objects.create(
            conversation=conv,
            sender=msg_req.sender,
            content=msg_req.initial_message,
        )
        conv.save(update_fields=["updated_at"])
        return Response(ConversationSerializer(conv, context={"request": request}).data)


class DeclineMessageRequestView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Decline a message request",
        request=None,
        responses={200: MessageRequestSerializer},
    )
    def post(self, request, pk):
        msg_req = get_object_or_404(
            MessageRequest, pk=pk, receiver=request.user, status=MessageRequest.STATUS_PENDING
        )
        msg_req.status = MessageRequest.STATUS_DECLINED
        msg_req.save(update_fields=["status", "updated_at"])
        return Response(MessageRequestSerializer(msg_req, context={"request": request}).data)


class BlockMessageRequestSenderView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Messaging"],
        summary="Decline a message request and block the sender",
        request=None,
        responses={200: OpenApiResponse(description="Sender blocked")},
    )
    def post(self, request, pk):
        msg_req = get_object_or_404(
            MessageRequest, pk=pk, receiver=request.user, status=MessageRequest.STATUS_PENDING
        )
        msg_req.status = MessageRequest.STATUS_DECLINED
        msg_req.save(update_fields=["status", "updated_at"])
        BlockedUser.objects.get_or_create(blocker=request.user, blocked=msg_req.sender)
        return Response({"message": "Message request declined and sender blocked."})
