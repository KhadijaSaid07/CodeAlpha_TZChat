"""Background VAPID Web Push dispatcher for Android & Desktop browser-closed alerts."""

import json
import os
import threading

from .models import PushSubscription


def _dispatch_sync(subscriptions: list[dict], payload_json: str, private_key: str, claims_sub: str):
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        return

    stale_ids = []
    for sub in subscriptions:
        try:
            webpush(
                subscription_info={
                    "endpoint": sub["endpoint"],
                    "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
                },
                data=payload_json,
                vapid_private_key=private_key,
                vapid_claims={"sub": claims_sub},
                ttl=120,
            )
        except WebPushException as exc:
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            if status_code in (404, 410):
                stale_ids.append(sub["id"])
        except Exception:
            continue

    if stale_ids:
        PushSubscription.objects.filter(id__in=stale_ids).delete()


def send_web_push_to_users(user_ids: list[int], payload: dict):
    """Non-blocking VAPID Web Push delivery to all saved subscriptions for user_ids."""
    private_key = (os.getenv("VAPID_PRIVATE_KEY") or "").strip()
    if not private_key or not user_ids:
        return

    claims_sub = (os.getenv("VAPID_CLAIMS_SUB") or "mailto:admin@tzchat.app").strip()
    subs = list(
        PushSubscription.objects.filter(user_id__in=user_ids).values(
            "id", "endpoint", "p256dh", "auth"
        )
    )
    if not subs:
        return

    payload_json = json.dumps(payload)
    threading.Thread(
        target=_dispatch_sync,
        args=(subs, payload_json, private_key, claims_sub),
        daemon=True,
    ).start()
