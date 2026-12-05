import json
import logging
import urllib.error
import urllib.request

from django.conf import settings
from django.core.mail.backends.base import BaseEmailBackend

logger = logging.getLogger(__name__)


class ResendAPIEmailBackend(BaseEmailBackend):
    """Send real emails via Resend HTTPS API (https://api.resend.com/emails)."""

    API_URL = "https://api.resend.com/emails"

    def send_messages(self, email_messages):
        api_key = getattr(settings, "RESEND_API_KEY", "").strip()
        if not api_key:
            logger.warning("RESEND_API_KEY is not set; skipping email delivery.")
            return 0

        sender_email = getattr(settings, "DEFAULT_FROM_EMAIL", "").strip()
        sender_name = getattr(settings, "DEFAULT_FROM_NAME", "TZChat").strip() or "TZChat"
        if not sender_email or sender_email.endswith(".local"):
            sender_email = "onboarding@resend.dev"
        from_header = f"{sender_name} <{sender_email}>"
        sent_count = 0

        for msg in email_messages:
            if not msg.to:
                continue
            payload = {
                "from": from_header,
                "to": list(msg.to),
                "subject": msg.subject or "TZChat Verification",
                "text": msg.body or "",
            }
            if getattr(msg, "alternatives", None):
                for content, mimetype in msg.alternatives:
                    if mimetype == "text/html":
                        payload["html"] = content
                        break

            req = urllib.request.Request(
                self.API_URL,
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "User-Agent": "TZChat-Backend/1.0",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    if 200 <= resp.status < 300:
                        sent_count += 1
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="ignore")
                logger.error("Resend API HTTP %s: %s", exc.code, err_body)
                if not self.fail_silently:
                    raise
            except Exception as exc:
                logger.error("Resend API send failed: %s", exc)
                if not self.fail_silently:
                    raise

        return sent_count


class BrevoAPIEmailBackend(BaseEmailBackend):
    """Send real emails via Brevo HTTPS API (works on Render Free Tier with zero SMTP port blocks)."""

    API_URL = "https://api.brevo.com/v3/smtp/email"

    def send_messages(self, email_messages):
        api_key = getattr(settings, "BREVO_API_KEY", "").strip()
        if not api_key:
            logger.warning("BREVO_API_KEY is not set; skipping email delivery.")
            return 0

        sender_email = getattr(settings, "DEFAULT_FROM_EMAIL", "").strip()
        sender_name = getattr(settings, "DEFAULT_FROM_NAME", "TZChat").strip() or "TZChat"
        sent_count = 0

        for msg in email_messages:
            if not msg.to:
                continue
            from_addr = sender_email or msg.from_email
            if not from_addr or from_addr.endswith(".local"):
                logger.warning("DEFAULT_FROM_EMAIL must be a verified real email address.")
                continue

            payload = {
                "sender": {"name": sender_name, "email": from_addr},
                "to": [{"email": addr} for addr in msg.to],
                "subject": msg.subject or "TZChat Notification",
                "textContent": msg.body or "",
            }
            if getattr(msg, "alternatives", None):
                for content, mimetype in msg.alternatives:
                    if mimetype == "text/html":
                        payload["htmlContent"] = content
                        break

            req = urllib.request.Request(
                self.API_URL,
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "accept": "application/json",
                    "api-key": api_key,
                    "content-type": "application/json",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    if 200 <= resp.status < 300:
                        sent_count += 1
            except urllib.error.HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="ignore")
                logger.error("Brevo API HTTP %s: %s", exc.code, err_body)
                if not self.fail_silently:
                    raise
            except Exception as exc:
                logger.error("Brevo API send failed: %s", exc)
                if not self.fail_silently:
                    raise

        return sent_count


class GoogleAppsScriptEmailBackend(BaseEmailBackend):
    """Send real emails via a free Google Apps Script Web App (HTTPS, no credit card, works on Render)."""

    def send_messages(self, email_messages):
        script_url = getattr(settings, "GMAIL_SCRIPT_URL", "").strip()
        if not script_url:
            logger.warning("GMAIL_SCRIPT_URL is not set; skipping email delivery.")
            return 0

        secret = getattr(settings, "GMAIL_SCRIPT_SECRET", "").strip()
        sender_name = getattr(settings, "DEFAULT_FROM_NAME", "TZChat").strip() or "TZChat"
        sent_count = 0

        for msg in email_messages:
            if not msg.to:
                continue
            payload = {
                "secret": secret,
                "to": ", ".join(msg.to),
                "subject": msg.subject or "TZChat Notification",
                "body": msg.body or "",
                "name": sender_name,
            }
            req = urllib.request.Request(
                script_url,
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=15) as resp:
                    if 200 <= resp.status < 300:
                        sent_count += 1
            except Exception as exc:
                logger.error("Google Apps Script email send failed: %s", exc)
                if not self.fail_silently:
                    raise

        return sent_count
