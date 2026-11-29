import json

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.utils import timezone

from .models import ConversationMember, Message
from .webpush import send_web_push_to_users


class ChatConsumer(AsyncWebsocketConsumer):
    """Real-time WebSocket consumer for 1-to-1 and group conversations."""

    async def connect(self):
        self.conversation_id = self.scope["url_route"]["kwargs"]["conversation_id"]
        self.room_group_name = f"chat_{self.conversation_id}"
        user = self.scope.get("user")

        if not user or not user.is_authenticated:
            await self.close(code=4001)
            return

        is_member = await self._is_conversation_member(user.id, self.conversation_id)
        if not is_member:
            await self.close(code=4003)
            return

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        await self.channel_layer.group_discard(self.room_group_name, self.channel_name)

    async def receive(self, text_data):
        data = json.loads(text_data)
        event_type = data.get("type", "chat_message")
        user = self.scope["user"]

        if event_type == "typing":
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "typing_event",
                    "username": user.username,
                    "is_typing": bool(data.get("is_typing", False)),
                },
            )
        elif event_type == "read_receipt":
            await self._mark_messages_read(user.id, self.conversation_id)
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "read_event",
                    "username": user.username,
                },
            )
        elif event_type == "chat_message":
            content = (data.get("content") or "").strip()
            reply_to_id = data.get("reply_to")
            if not content:
                return
            msg = await self._save_message(
                user.id, self.conversation_id, content, reply_to_id
            )
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "chat_message_event",
                    "message": msg,
                },
            )
        elif event_type in ("call_ring", "call_join", "call_offer", "call_answer", "call_ice", "call_leave", "call_invite_user"):
            signal_payload = {
                "signal": event_type,
                "from_user_id": user.id,
                "from_username": user.username,
                "from_name": user.full_name or user.username,
                "target_user_id": data.get("target_user_id"),
                "call_type": data.get("call_type", "video"),
                "sdp": data.get("sdp"),
                "candidate": data.get("candidate"),
            }
            await self.channel_layer.group_send(
                self.room_group_name,
                {"type": "call_signal_event", "payload": signal_payload},
            )
            if event_type == "call_ring":
                member_ids = await self._get_other_member_ids(user.id, self.conversation_id)
                call_label = "Video Call" if signal_payload["call_type"] == "video" else "Audio Call"
                ring_payload = {
                    "event": "incoming_call",
                    "call_type": signal_payload["call_type"],
                    "conversation_id": int(self.conversation_id),
                    "caller_name": signal_payload["from_name"],
                    "caller_username": user.username,
                    "title": f"Incoming {call_label}",
                    "body": f"{signal_payload['from_name']} is calling you...",
                    "url": f"/chat/{self.conversation_id}?call={signal_payload['call_type']}&autojoin=1",
                }
                for uid in member_ids:
                    await self.channel_layer.group_send(
                        f"user_notif_{uid}",
                        {"type": "notification_event", "payload": ring_payload},
                    )
                await database_sync_to_async(send_web_push_to_users)(member_ids, ring_payload)
            elif event_type == "call_invite_user" and data.get("target_user_id"):
                target_uid = int(data["target_user_id"])
                await self._ensure_member_for_call(target_uid, self.conversation_id)
                call_label = "Video Call" if signal_payload["call_type"] == "video" else "Audio Call"
                invite_payload = {
                    "event": "incoming_call",
                    "call_type": signal_payload["call_type"],
                    "conversation_id": int(self.conversation_id),
                    "caller_name": signal_payload["from_name"],
                    "caller_username": user.username,
                    "title": f"Call Invite ({call_label})",
                    "body": f"{signal_payload['from_name']} invited you to join a call",
                    "url": f"/chat/{self.conversation_id}?call={signal_payload['call_type']}&autojoin=1",
                }
                await self.channel_layer.group_send(
                    f"user_notif_{target_uid}",
                    {"type": "notification_event", "payload": invite_payload},
                )
                await database_sync_to_async(send_web_push_to_users)([target_uid], invite_payload)

    async def call_signal_event(self, event):
        await self.send(text_data=json.dumps({"type": "call_signal", "payload": event["payload"]}))

    async def chat_message_event(self, event):
        await self.send(text_data=json.dumps({"type": "chat_message", "message": event["message"]}))

    async def message_updated_event(self, event):
        await self.send(text_data=json.dumps({"type": "message_updated", "message": event["message"]}))

    async def message_deleted_event(self, event):
        await self.send(text_data=json.dumps({"type": "message_deleted", "message_id": event["message_id"]}))

    async def message_reaction_event(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "message_reaction",
                    "message_id": event["message_id"],
                    "reactions": event["reactions"],
                }
            )
        )

    async def typing_event(self, event):
        await self.send(
            text_data=json.dumps(
                {
                    "type": "typing",
                    "username": event["username"],
                    "is_typing": event["is_typing"],
                }
            )
        )

    async def read_event(self, event):
        await self.send(
            text_data=json.dumps({"type": "read_receipt", "username": event["username"]})
        )

    @database_sync_to_async
    def _is_conversation_member(self, user_id: int, conversation_id: int) -> bool:
        return ConversationMember.objects.filter(
            conversation_id=conversation_id, user_id=user_id
        ).exists()

    @database_sync_to_async
    def _get_other_member_ids(self, user_id: int, conversation_id: int) -> list[int]:
        return list(
            ConversationMember.objects.filter(conversation_id=conversation_id)
            .exclude(user_id=user_id)
            .values_list("user_id", flat=True)
        )

    @database_sync_to_async
    def _ensure_member_for_call(self, target_user_id: int, conversation_id: int):
        ConversationMember.objects.get_or_create(
            conversation_id=conversation_id, user_id=target_user_id
        )

    @database_sync_to_async
    def _save_message(self, user_id: int, conversation_id: int, content: str, reply_to_id=None):
        reply_to = None
        if reply_to_id:
            reply_to = Message.objects.filter(
                pk=reply_to_id, conversation_id=conversation_id
            ).first()
        msg = Message.objects.create(
            conversation_id=conversation_id,
            sender_id=user_id,
            content=content,
            reply_to=reply_to,
        )
        sender = msg.sender
        return {
            "id": msg.id,
            "conversation": msg.conversation_id,
            "sender": {
                "id": sender.id,
                "username": sender.username,
                "full_name": sender.full_name,
                "is_verified": sender.is_verified,
                "profile_picture_url": None,
                "is_online": True,
            },
            "sender_id": msg.sender_id,
            "sender_username": sender.username,
            "content": msg.content,
            "reply_to": msg.reply_to_id,
            "status": msg.status,
            "is_deleted": False,
            "is_edited": False,
            "edited_at": None,
            "client_id": msg.client_id,
            "attachments": [],
            "created_at": msg.created_at.isoformat(),
            "updated_at": msg.updated_at.isoformat(),
        }

    @database_sync_to_async
    def _mark_messages_read(self, user_id: int, conversation_id: int):
        Message.objects.filter(conversation_id=conversation_id).exclude(
            sender_id=user_id
        ).exclude(status=Message.STATUS_READ).update(status=Message.STATUS_READ)
        ConversationMember.objects.filter(
            conversation_id=conversation_id, user_id=user_id
        ).update(last_read_at=timezone.now())


class NotificationConsumer(AsyncWebsocketConsumer):
    """Per-user WebSocket channel for real-time in-app & OS push notifications."""

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=4001)
            return
        self.user_group_name = f"user_notif_{user.id}"
        await self.channel_layer.group_add(self.user_group_name, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        if hasattr(self, "user_group_name"):
            await self.channel_layer.group_discard(self.user_group_name, self.channel_name)

    async def notification_event(self, event):
        await self.send(text_data=json.dumps({"type": "notification", "payload": event["payload"]}))
