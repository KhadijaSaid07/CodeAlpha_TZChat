import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import GoogleSignInButton from "../components/GoogleSignInButton";
import PasswordInput from "../components/PasswordInput";
import TZLogo from "../components/TZLogo";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function LoginPage() {
  const { login, verifyOtp, resendOtp, loginWithGoogle } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const regSuccess = location.state?.successMessage || "";
  const nextUrl = location.state?.from || sessionStorage.getItem("tzchat_next") || "";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Unverified email OTP flow
  const [verifyEmail, setVerifyEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resending, setResending] = useState(false);

  function finishNavigation(loggedIn) {
    if (loggedIn?.role === "admin" || loggedIn?.role === "super_admin") {
      sessionStorage.removeItem("tzchat_next");
      navigate("/admin/dashboard");
    } else if (nextUrl) {
      sessionStorage.removeItem("tzchat_next");
      navigate(nextUrl, { replace: true });
    } else {
      navigate("/home");
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const loggedIn = await login(identifier, password);
      showToast("Welcome back to TZChat!");
      finishNavigation(loggedIn);
    } catch (err) {
      if (err?.data?.requires_verification && err?.data?.email) {
        setVerifyEmail(err.data.email);
        setInfoMsg("Please enter the 6-digit verification code sent to your email.");
      } else {
        setError(err.message || "Login failed. Please check your credentials.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    setError("");
    const cleaned = otpCode.replace(/\D/g, "").trim();
    if (cleaned.length !== 6) {
      setError("Please enter the 6-digit verification code.");
      return;
    }
    setSubmitting(true);
    try {
      const loggedIn = await verifyOtp(verifyEmail, cleaned);
      showToast("Email verified! Welcome to TZChat.");
      finishNavigation(loggedIn);
    } catch (err) {
      setError(err.message || "Invalid or expired verification code.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    setError("");
    setInfoMsg("");
    setResending(true);
    try {
      const res = await resendOtp(verifyEmail);
      setInfoMsg(res?.message || "A new verification code has been sent.");
    } catch (err) {
      setError(err.message || "Could not resend code.");
    } finally {
      setResending(false);
    }
  }

  async function handleGoogleCredential(credential) {
    setError("");
    setSubmitting(true);
    try {
      const loggedIn = await loginWithGoogle(credential);
      showToast("Signed in with Google!");
      finishNavigation(loggedIn);
    } catch (err) {
      setError(err.message || "Google sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <Link to="/" className="btn btn-ghost btn-sm" style={{ padding: "6px 10px" }}>
            ← Home
          </Link>
          <TZLogo size={40} />
        </div>

        {verifyEmail ? (
          <>
            <h2 style={{ fontSize: "1.4rem", marginBottom: 4 }}>Verify Your Email</h2>
            <p style={{ color: "var(--muted)", fontSize: "0.88rem", marginBottom: 16 }}>
              Enter the 6-digit code sent to <strong>{verifyEmail}</strong> to activate your account.
            </p>
            {infoMsg && <div className="alert alert-success">{infoMsg}</div>}
            {error && <div className="alert alert-error">{error}</div>}
            <form onSubmit={handleVerifyOtp} style={{ display: "grid", gap: 12 }}>
              <input
                className="input"
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                style={{ textAlign: "center", letterSpacing: "0.35em", fontSize: "1.2rem", fontWeight: 700 }}
                autoFocus
                required
              />
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Verifying..." : "Verify & Sign In"}
              </button>
              <button type="button" className="btn btn-outline" onClick={handleResendOtp} disabled={resending}>
                {resending ? "Resending..." : "Resend Code"}
              </button>
            </form>
          </>
        ) : (
          <>
            <h2 style={{ fontSize: "1.4rem", marginBottom: 4 }}>Welcome Back</h2>
            <p style={{ color: "var(--muted)", fontSize: "0.88rem", marginBottom: 18 }}>
              Sign in to continue to TZChat.
            </p>

            {nextUrl.includes("/groups?join=") && !regSuccess && (
              <div className="alert alert-success">
                Please login or create an account to join this group.
              </div>
            )}
            {regSuccess && <div className="alert alert-success">{regSuccess}</div>}
            {error && <div className="alert alert-error">{error}</div>}

            <form onSubmit={handleSubmit} style={{ display: "grid", gap: 12 }}>
              <input
                className="input"
                type="text"
                name="username"
                autoComplete="username"
                placeholder="Username or Email"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
              <PasswordInput
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                autoComplete="current-password"
              />
              <div style={{ textAlign: "right", fontSize: "0.84rem" }}>
                <Link to="/forgot-password">Forgot Password?</Link>
              </div>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Logging in..." : "Login"}
              </button>
            </form>

            <GoogleSignInButton
              label="signin_with"
              onCredential={handleGoogleCredential}
              onError={(msg) => setError(msg)}
            />

            <p style={{ textAlign: "center", marginTop: 16, fontSize: "0.88rem", color: "var(--muted)" }}>
              Don&apos;t have an account?{" "}
              <Link to="/register" state={{ from: nextUrl }} style={{ fontWeight: 600 }}>
                Sign up
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
