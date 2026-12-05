from django.urls import path

from .views import (
    ChangePasswordView,
    CookieTokenRefreshView,
    CurrentUserView,
    EmailVerifyView,
    GoogleLoginView,
    LoginView,
    LogoutView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    RegisterView,
    ResendOtpView,
    VerifyOtpView,
)

urlpatterns = [
    path("register/", RegisterView.as_view(), name="auth-register"),
    path("verify-otp/", VerifyOtpView.as_view(), name="auth-verify-otp"),
    path("resend-otp/", ResendOtpView.as_view(), name="auth-resend-otp"),
    path("google/", GoogleLoginView.as_view(), name="auth-google"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("refresh/", CookieTokenRefreshView.as_view(), name="auth-refresh"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("me/", CurrentUserView.as_view(), name="auth-me"),
    path("change-password/", ChangePasswordView.as_view(), name="auth-change-password"),
    path("password-reset/", PasswordResetRequestView.as_view(), name="auth-password-reset"),
    path("password-reset-confirm/", PasswordResetConfirmView.as_view(), name="auth-password-reset-confirm"),
    path("verify-email/", EmailVerifyView.as_view(), name="auth-verify-email"),
]
