import json
import os
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import send_mail
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from .models import User
from .serializers import (
    ChangePasswordSerializer,
    EmailVerifySerializer,
    LoginSerializer,
    LogoutSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
    RegisterSerializer,
    TokenRefreshInputSerializer,
    UserAccountSerializer,
)

REFRESH_COOKIE_NAME = "tzchat_refresh_token"


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    """Store refresh token in an HttpOnly cookie for web clients."""
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=not settings.DEBUG,
        samesite="Lax" if settings.DEBUG else "None",
        max_age=7 * 24 * 60 * 60,
        path="/api/auth/",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path="/api/auth/",
        samesite="Lax" if settings.DEBUG else "None",
    )


OTP_TTL_SECONDS = 10 * 60
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_COOLDOWN = 45


def _otp_cache_key(email: str) -> str:
    return f"tzchat_email_otp:{email.strip().lower()}"


def _otp_cooldown_key(email: str) -> str:
    return f"tzchat_email_otp_cd:{email.strip().lower()}"


def _issue_verification_otp(user: User):
    """Generate a 6-digit one-time activation OTP and email ONLY the verification code (no welcome email)."""
    code = f"{secrets.randbelow(900000) + 100000}"
    cache.set(
        _otp_cache_key(user.email),
        {"code": code, "attempts": 0},
        timeout=OTP_TTL_SECONDS,
    )
    cache.set(_otp_cooldown_key(user.email), True, timeout=OTP_RESEND_COOLDOWN)
    html_body = (
        f"<div style='font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px;'>"
        f"<h2 style='margin:0 0 8px;color:#111827;'>TZChat Activation Code</h2>"
        f"<p style='color:#4b5563;font-size:14px;'>Use this 6-digit code to activate your account for the first time:</p>"
        f"<div style='font-size:32px;font-weight:700;letter-spacing:8px;color:#1d4ed8;padding:16px 0;text-align:center;'>{code}</div>"
        f"<p style='color:#6b7280;font-size:12px;'>This code expires in 10 minutes. You will not need it again once activated.</p>"
        f"</div>"
    )
    sent = send_mail(
        subject="TZChat Account Activation Code",
        message=(
            f"Your TZChat 6-digit activation code is: {code}\n\n"
            f"Enter this code once to activate your account. This code expires in 10 minutes."
        ),
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[user.email],
        html_message=html_body,
        fail_silently=True,
    )
    return code, sent > 0


class RegisterView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Register a new user account and send 6-digit email OTP",
        request=RegisterSerializer,
        responses={
            201: UserAccountSerializer,
            400: OpenApiResponse(description="Validation error (duplicate or invalid fields)"),
        },
    )
    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        user.is_verified = False
        user.save(update_fields=["is_verified"])

        otp_code, email_sent = _issue_verification_otp(user)
        payload = {
            "message": (
                "Enter the 6-digit activation code sent to your email."
                if email_sent
                else "Account created, but email delivery failed. Please check email settings or tap Resend Code."
            ),
            "requires_verification": True,
            "email_sent": email_sent,
            "email": user.email,
            "user": UserAccountSerializer(user).data,
        }
        if settings.DEBUG and settings.EMAIL_BACKEND.endswith("console.EmailBackend"):
            payload["dev_otp"] = otp_code
        return Response(payload, status=status.HTTP_201_CREATED)


class VerifyOtpView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Verify 6-digit email OTP and sign in",
    )
    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        code = (request.data.get("otp") or request.data.get("code") or "").strip()

        if not email or not code:
            return Response(
                {"detail": "Email and 6-digit verification code are required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = User.objects.filter(email=email).first()
        if not user:
            return Response({"detail": "Account not found."}, status=status.HTTP_404_NOT_FOUND)

        record = cache.get(_otp_cache_key(email))
        if not record:
            return Response(
                {"detail": "Verification code has expired. Please request a new code."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if record.get("attempts", 0) >= OTP_MAX_ATTEMPTS:
            cache.delete(_otp_cache_key(email))
            return Response(
                {"detail": "Too many incorrect attempts. Please request a new code."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not secrets.compare_digest(str(record.get("code", "")), code):
            record["attempts"] = record.get("attempts", 0) + 1
            cache.set(_otp_cache_key(email), record, timeout=OTP_TTL_SECONDS)
            return Response(
                {"detail": "Invalid verification code. Please try again."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cache.delete(_otp_cache_key(email))
        user.is_verified = True
        user.save(update_fields=["is_verified"])

        refresh = RefreshToken.for_user(user)
        response = Response(
            {
                "message": "Email verified successfully.",
                "user": UserAccountSerializer(user).data,
                "access": str(refresh.access_token),
                "refresh": str(refresh),
            },
            status=status.HTTP_200_OK,
        )
        _set_refresh_cookie(response, str(refresh))
        return response


class ResendOtpView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Resend 6-digit email verification OTP",
    )
    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        if not email:
            return Response({"detail": "Email is required."}, status=status.HTTP_400_BAD_REQUEST)

        user = User.objects.filter(email=email).first()
        if not user:
            return Response({"message": "If the account exists, a new verification code was sent."})

        if user.is_verified:
            return Response({"message": "This email is already verified. You can sign in."})

        if cache.get(_otp_cooldown_key(email)):
            return Response(
                {"detail": "Please wait a moment before requesting another code."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        otp_code, email_sent = _issue_verification_otp(user)
        payload = {
            "message": (
                "A new 6-digit activation code has been sent to your email."
                if email_sent
                else "Could not deliver email right now. Please verify your email provider configuration."
            ),
            "email_sent": email_sent,
        }
        if settings.DEBUG and settings.EMAIL_BACKEND.endswith("console.EmailBackend"):
            payload["dev_otp"] = otp_code
        return Response(payload, status=status.HTTP_200_OK)


class GoogleLoginView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Sign in or register safely using a verified Google ID token",
    )
    def post(self, request):
        credential = (request.data.get("credential") or request.data.get("id_token") or "").strip()
        if not credential:
            return Response({"detail": "Google credential token is required."}, status=status.HTTP_400_BAD_REQUEST)

        # Verify Google ID token directly with Google's tokeninfo endpoint
        url = f"https://oauth2.googleapis.com/tokeninfo?id_token={urllib.parse.quote(credential)}"
        try:
            with urllib.request.urlopen(url, timeout=10) as resp:
                token_info = json.loads(resp.read().decode("utf-8"))
        except Exception:
            return Response(
                {"detail": "Could not verify Google sign-in token. Please try again."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        expected_aud = getattr(settings, "GOOGLE_CLIENT_ID", "").strip()
        if expected_aud and token_info.get("aud") != expected_aud:
            return Response(
                {"detail": "Invalid Google client audience."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if str(token_info.get("email_verified", "")).lower() != "true":
            return Response(
                {"detail": "Your Google email address is not verified."},
                status=status.HTTP_403_FORBIDDEN,
            )

        email = (token_info.get("email") or "").strip().lower()
        full_name = (token_info.get("name") or email.split("@")[0] or "TZChat User").strip()
        picture_url = (token_info.get("picture") or "").strip()
        if not email:
            return Response({"detail": "Google account did not provide an email."}, status=status.HTTP_400_BAD_REQUEST)

        user = User.objects.filter(email=email).first()
        if user:
            if user.is_suspended:
                return Response(
                    {"detail": "Your account has been suspended. Contact support."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            update_fields = []
            if not user.is_verified:
                user.is_verified = True
                update_fields.append("is_verified")
            if full_name and (not user.full_name or user.full_name == "TZChat User"):
                user.full_name = full_name[:150]
                update_fields.append("full_name")
            if update_fields:
                user.save(update_fields=update_fields)
        else:
            base_username = re.sub(r"[^a-z0-9_]", "", email.split("@")[0].lower())
            if not base_username or not base_username[0].isalpha():
                base_username = f"u{base_username}"
            base_username = base_username[:22] or "tzuser"
            username = base_username
            while User.objects.filter(username=username).exists():
                username = f"{base_username[:18]}_{secrets.randbelow(9000) + 1000}"

            placeholder_phone = f"+000{secrets.randbelow(900000000) + 100000000}"
            while User.objects.filter(phone_number=placeholder_phone).exists():
                placeholder_phone = f"+000{secrets.randbelow(900000000) + 100000000}"

            user = User(
                username=username,
                email=email,
                full_name=full_name[:150],
                phone_number=placeholder_phone,
                is_verified=True,
            )
            user.set_unusable_password()
            user.save()

        # Sync real Google profile picture if the user does not have a profile photo yet
        if picture_url:
            try:
                profile = getattr(user, "profile", None)
                if profile and not profile.profile_picture:
                    with urllib.request.urlopen(picture_url, timeout=6) as img_resp:
                        img_bytes = img_resp.read(2 * 1024 * 1024)
                        if img_bytes:
                            profile.profile_picture.save(
                                f"google_{user.id}.jpg",
                                ContentFile(img_bytes),
                                save=True,
                            )
            except Exception:
                pass

        refresh = RefreshToken.for_user(user)
        response = Response(
            {
                "message": "Signed in with Google.",
                "user": UserAccountSerializer(user).data,
                "access": str(refresh.access_token),
                "refresh": str(refresh),
            },
            status=status.HTTP_200_OK,
        )
        _set_refresh_cookie(response, str(refresh))
        return response


class LoginView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Login with username or email",
        request=LoginSerializer,
        responses={
            200: OpenApiResponse(description="Login successful; returns access token and sets HttpOnly refresh cookie"),
            400: OpenApiResponse(description="Invalid credentials"),
            403: OpenApiResponse(description="Account is suspended or email not verified"),
        },
    )
    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_401_UNAUTHORIZED)

        user = serializer.validated_data["user"]
        if user.is_suspended:
            return Response(
                {"detail": "Your account has been suspended. Contact support."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if not user.is_verified and not user.is_superuser and user.role == User.ROLE_USER:
            if not cache.get(_otp_cache_key(user.email)):
                _issue_verification_otp(user)
            return Response(
                {
                    "detail": "Please verify your email with the 6-digit code sent to your inbox.",
                    "requires_verification": True,
                    "email": user.email,
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        refresh = RefreshToken.for_user(user)
        response = Response(
            {
                "message": "Login successful.",
                "user": UserAccountSerializer(user).data,
                "access": str(refresh.access_token),
                "refresh": str(refresh),
            },
            status=status.HTTP_200_OK,
        )
        _set_refresh_cookie(response, str(refresh))
        return response


class CookieTokenRefreshView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Refresh access token",
        request=TokenRefreshInputSerializer,
        responses={
            200: OpenApiResponse(description="New access token returned and refresh cookie rotated"),
            401: OpenApiResponse(description="Missing or invalid refresh token"),
        },
    )
    def post(self, request):
        raw_refresh = request.COOKIES.get(REFRESH_COOKIE_NAME) or request.data.get("refresh")
        if not raw_refresh:
            return Response(
                {"detail": "Refresh token not provided."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        try:
            old_refresh = RefreshToken(raw_refresh)
            user = User.objects.get(pk=old_refresh["user_id"])
            if not user.is_active or user.is_suspended:
                return Response(
                    {"detail": "Account is inactive or suspended."},
                    status=status.HTTP_403_FORBIDDEN,
                )

            # Blacklist old refresh token and issue a fresh pair
            old_refresh.blacklist()
            new_refresh = RefreshToken.for_user(user)
        except (TokenError, User.DoesNotExist):
            return Response(
                {"detail": "Invalid or expired refresh token."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        response = Response(
            {
                "access": str(new_refresh.access_token),
                "refresh": str(new_refresh),
            },
            status=status.HTTP_200_OK,
        )
        _set_refresh_cookie(response, str(new_refresh))
        return response


class LogoutView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Authentication"],
        summary="Logout and blacklist refresh token",
        request=LogoutSerializer,
        responses={200: OpenApiResponse(description="Logged out successfully")},
    )
    def post(self, request):
        raw_refresh = request.COOKIES.get(REFRESH_COOKIE_NAME) or request.data.get("refresh")
        if raw_refresh:
            try:
                token = RefreshToken(raw_refresh)
                token.blacklist()
            except TokenError:
                pass

        response = Response({"message": "Logged out successfully."}, status=status.HTTP_200_OK)
        _clear_refresh_cookie(response)
        return response


class CurrentUserView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Accounts"],
        summary="Get current authenticated user",
        responses={200: UserAccountSerializer},
    )
    def get(self, request):
        cache.set(f"user_online_{request.user.id}", True, timeout=240)
        return Response(UserAccountSerializer(request.user).data, status=status.HTTP_200_OK)


class PasswordResetRequestView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Request a password reset token",
        request=PasswordResetRequestSerializer,
        responses={200: OpenApiResponse(description="Reset instructions sent if account exists")},
    )
    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        user = User.objects.filter(email=email).first()
        if user:
            uid = urlsafe_base64_encode(force_bytes(user.pk))
            token = default_token_generator.make_token(user)
            frontend_url = os.getenv("FRONTEND_URL", "https://tzchat-theta.vercel.app").rstrip("/")
            reset_link = f"{frontend_url}/forgot-password?uid={uid}&token={token}"
            send_mail(
                subject="Reset Your TZChat Password",
                message=(
                    f"Dear {user.full_name or user.username},\n\n"
                    f"We received a request to reset the password for your TZChat account (@{user.username}).\n\n"
                    f"Click the secure link below to choose a new password:\n"
                    f"{reset_link}\n\n"
                    f"If you did not request a password reset, you can safely ignore this email and your password will remain unchanged.\n\n"
                    f"Best regards,\n"
                    f"The TZChat Team\n"
                    f"Connect. Chat. Share."
                ),
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[user.email],
                fail_silently=True,
            )
        return Response(
            {"message": "If an account with that email exists, reset instructions have been sent."},
            status=status.HTTP_200_OK,
        )


class PasswordResetConfirmView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Authentication"],
        summary="Confirm password reset with uid and token",
        request=PasswordResetConfirmSerializer,
        responses={
            200: OpenApiResponse(description="Password updated successfully"),
            400: OpenApiResponse(description="Invalid token or validation error"),
        },
    )
    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            user_id = force_str(urlsafe_base64_decode(serializer.validated_data["uid"]))
            user = User.objects.get(pk=user_id)
        except (TypeError, ValueError, OverflowError, User.DoesNotExist):
            return Response({"detail": "Invalid reset link."}, status=status.HTTP_400_BAD_REQUEST)

        if not default_token_generator.check_token(user, serializer.validated_data["token"]):
            return Response({"detail": "Invalid or expired reset token."}, status=status.HTTP_400_BAD_REQUEST)

        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        return Response({"message": "Password has been reset successfully."}, status=status.HTTP_200_OK)


class EmailVerifyView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(
        tags=["Accounts"],
        summary="Verify user email with uid and token",
        request=EmailVerifySerializer,
        responses={
            200: OpenApiResponse(description="Account verified successfully"),
            400: OpenApiResponse(description="Invalid or expired verification token"),
        },
    )
    def post(self, request):
        serializer = EmailVerifySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            user_id = force_str(urlsafe_base64_decode(serializer.validated_data["uid"]))
            user = User.objects.get(pk=user_id)
        except (TypeError, ValueError, OverflowError, User.DoesNotExist):
            return Response({"detail": "Invalid verification link."}, status=status.HTTP_400_BAD_REQUEST)

        if not default_token_generator.check_token(user, serializer.validated_data["token"]):
            return Response({"detail": "Invalid or expired verification token."}, status=status.HTTP_400_BAD_REQUEST)

        user.is_verified = True
        user.save(update_fields=["is_verified"])
        return Response({"message": "Account verified successfully."}, status=status.HTTP_200_OK)


class ChangePasswordView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(
        tags=["Authentication"],
        summary="Change current user's password",
        request=ChangePasswordSerializer,
        responses={200: OpenApiResponse(description="Password updated successfully")},
    )
    def post(self, request):
        serializer = ChangePasswordSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if not request.user.check_password(serializer.validated_data["current_password"]):
            return Response(
                {"detail": "Current password is incorrect."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        request.user.set_password(serializer.validated_data["new_password"])
        request.user.save(update_fields=["password"])
        return Response({"message": "Password changed successfully."}, status=status.HTTP_200_OK)
