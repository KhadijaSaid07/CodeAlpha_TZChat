import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api/client";
import PasswordInput from "../components/PasswordInput";
import TZLogo from "../components/TZLogo";
import { useToast } from "../context/ToastContext";

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const initialUid = (searchParams.get("uid") || "").trim();
  const initialToken = (searchParams.get("token") || "").trim();

  const [step, setStep] = useState(initialUid && initialToken ? "confirm" : "request");
  const [email, setEmail] = useState("");
  const [uid, setUid] = useState(initialUid);
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleRequestReset(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      const data = await apiRequest("/api/auth/password-reset/", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setMessage(data.message || "Reset link sent! Check your email inbox (or Spam folder).");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReset(e) {
    e.preventDefault();
    setError("");
    setMessage("");
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await apiRequest("/api/auth/password-reset-confirm/", {
        method: "POST",
        body: JSON.stringify({
          uid: uid.trim(),
          token: token.trim(),
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      showToast(data.message || "Password updated successfully! Please login.");
      navigate("/login", {
        state: { successMessage: "Your password has been reset! You can now login with your new password." },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <Link to="/login" className="btn btn-ghost btn-sm" style={{ padding: "6px 10px" }}>
            ← Login
          </Link>
          <TZLogo size={40} />
        </div>

        <h2 style={{ fontSize: "1.35rem", marginBottom: 6 }}>
          {step === "confirm" ? "Set New Password" : "Reset Password"}
        </h2>
        <p style={{ color: "var(--muted)", fontSize: "0.88rem", marginBottom: 16 }}>
          {step === "confirm"
            ? "Enter your new password below to update your account."
            : "Enter your registered email address to receive a password reset link."}
        </p>

        {error && <div className="alert alert-error">{error}</div>}
        {message && <div className="alert alert-success">{message}</div>}

        {step === "request" ? (
          <form onSubmit={handleRequestReset} style={{ display: "grid", gap: 12 }}>
            <input
              className="input"
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Sending..." : "Send Reset Link"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setError("");
                setMessage("");
                setStep("confirm");
              }}
            >
              Already have a UID &amp; Token from your email? Enter it here
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirmReset} style={{ display: "grid", gap: 12 }}>
            {!(initialUid && initialToken) && (
              <>
                <input
                  className="input"
                  type="text"
                  placeholder="UID (from email)"
                  value={uid}
                  onChange={(e) => setUid(e.target.value)}
                  required
                />
                <input
                  className="input"
                  type="text"
                  placeholder="Token (from email)"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                />
              </>
            )}
            <PasswordInput
              placeholder="New Password (min 8 characters)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
            <PasswordInput
              placeholder="Confirm New Password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
            />
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Updating Password..." : "Update Password"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setError("");
                setMessage("");
                setStep("request");
              }}
            >
              ← Request a new reset email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
