import { useState, useEffect, useRef, SyntheticEvent, KeyboardEvent } from 'react';
import { useClickRipple } from './Motion';
import { motion, AnimatePresence, useReducedMotion, useAnimate } from 'motion/react';
import { Eye, EyeOff, AlertCircle, CheckCircle, ChevronLeft } from 'lucide-react';
import { Employee } from '../types';
import { loginRequest, requestPasswordResetOtp, verifyPasswordResetOtp, resetPasswordWithOtp, ApiError } from '../lib/api';
import { LoginBackdrop, LoginIntro, HalftoneMark } from './login/LoginScene';
import { BrandMark, Wordmark } from './brand/Brand';

const REMEMBER_USERNAME_KEY = 'wongworkpath_remembered_username';

// Plays once per browser tab: the first mount of any session gets the full logo -> brand ->
// form choreography; every subsequent visit (a re-render after logout, a refresh) skips
// straight to the form so routine sign-ins never wait through the splash a second time.
const INTRO_SEEN_KEY = 'wongworkpath_intro_seen';
const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];
// iOS-style spring for anything that should feel physical rather than timed (scale changes,
// the card's arrival) — a duration-based ease reads mechanical for those, a spring reads alive.
const SPRING = { type: 'spring', stiffness: 120, damping: 20, mass: 0.8 } as const;
// `whileTap` only fires for an actual pointer press — submitting by pressing Enter in a text
// field never touches the button, so it silently skipped the press feedback. Every submit
// handler below triggers this imperatively instead, so the button visibly reacts either way.
const PRESS_FEEDBACK = { scale: [1, 0.94, 1] };
const PRESS_TRANSITION = { duration: 0.25, ease: EASE };

// Orchestrates the login card's own fields: title -> banners -> username -> password -> submit
// reveal in sequence instead of popping in together, each just enough behind the last to read
// as one continuous motion rather than a list.
const FIELD_STAGGER = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.15 } },
} as const;
const FIELD_ITEM = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE } },
} as const;
// The focus micro-interaction shared by every text input on this page.
const INPUT_FOCUS = { scale: 1.01 };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 bg-rose-50 border border-rose-100 text-rose-700 text-sm px-3 py-2 rounded-lg">
      <AlertCircle size={16} className="shrink-0" />
      <span>{message}</span>
    </div>
  );
}

function SuccessBanner({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-100 text-emerald-700 text-sm px-3 py-2 rounded-lg">
      <CheckCircle size={16} className="shrink-0" />
      <span>{message}</span>
    </div>
  );
}

// Cross-fades + tilts between the two eye states instead of a hard icon swap — shared by every
// password field's show/hide toggle on this page (login, and both fields on the reset screen).
function AnimatedEyeIcon({ shown }: { shown: boolean }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={shown ? 'on' : 'off'}
        initial={{ opacity: 0, rotate: -20, scale: 0.7 }}
        animate={{ opacity: 1, rotate: 0, scale: 1 }}
        exit={{ opacity: 0, rotate: 20, scale: 0.7 }}
        transition={{ duration: 0.18, ease: EASE }}
        className="block"
      >
        {shown ? <EyeOff size={18} /> : <Eye size={18} />}
      </motion.span>
    </AnimatePresence>
  );
}

interface LoginProps {
  onLogin: (employee: Employee) => void;
}

// AppDataContext sets this when the server rejects a stored session (expired, or the account was
// removed) so the login page can say why the user was sent back here.
const SESSION_EXPIRED_KEY = 'wongworkpath_session_expired';

function consumeSessionExpiredNotice(): string {
  try {
    if (sessionStorage.getItem(SESSION_EXPIRED_KEY)) {
      sessionStorage.removeItem(SESSION_EXPIRED_KEY);
      return 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง';
    }
  } catch {
    /* storage blocked — no notice */
  }
  return '';
}

export default function Login({ onLogin }: LoginProps) {
  useClickRipple();
  const prefersReducedMotion = useReducedMotion();
  // Like the mockup: the intro plays every time the login page opens ("ข้าม" or a click skips it), and
  // "เล่นอินโทรอีกครั้ง" replays it. Only "reduce motion" on the device turns it off.
  const [introPhase, setIntroPhase] = useState<'intro' | 'form'>('intro');
  const [introRun, setIntroRun] = useState(0);
  const skipIntro = introPhase === 'form' || !!prefersReducedMotion;
  const [introGone, setIntroGone] = useState(skipIntro);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const markIntroSeen = () => { try { sessionStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* private-browsing storage block */ } };

  useEffect(() => {
    if (skipIntro) { markIntroSeen(); setIntroPhase('form'); setIntroGone(true); }
    // Intentionally runs once — the intro owns its own timers (LoginIntro).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [view, setView] = useState<'login' | 'forgot' | 'otp' | 'reset' | 'loading'>('login');
  const [pendingEmployee, setPendingEmployee] = useState<Employee | null>(null);
  const [username, setUsername] = useState(() => localStorage.getItem(REMEMBER_USERNAME_KEY) || '');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => !!localStorage.getItem(REMEMBER_USERNAME_KEY));
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(consumeSessionExpiredNotice);
  const [shakeError, setShakeError] = useState(false);
  const [loginSuccess, setLoginSuccess] = useState('');
  // Proof from /verify-otp that lets the reset step change the password — see server auth route.
  const [resetToken, setResetToken] = useState('');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotEmailError, setForgotEmailError] = useState('');
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [otpError, setOtpError] = useState('');
  const [resendCooldown, setResendCooldown] = useState(59);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [resetError, setResetError] = useState('');
  const [isRequestingOtp, setIsRequestingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  const isLoginFilled = username.trim() !== '' && password.trim() !== '';

  // A tiny imperative pop the instant the form becomes submittable — separate from the button's
  // declarative mount/stagger animation (useAnimate drives the DOM directly, so it can't fight
  // the variants-driven entrance the way a second `animate` prop on the same element would).
  const [submitScope, animateSubmit] = useAnimate();
  const wasLoginFilledRef = useRef(isLoginFilled);
  useEffect(() => {
    if (isLoginFilled && !wasLoginFilledRef.current) {
      animateSubmit(submitScope.current, { scale: [1, 1.03, 1] }, { duration: 0.3, ease: EASE });
    }
    wasLoginFilledRef.current = isLoginFilled;
  }, [isLoginFilled, animateSubmit, submitScope]);

  // One imperative scope per submit button (forgot / OTP / reset — login reuses submitScope
  // above) so Enter-key submission gets the same press feedback as a real click everywhere.
  const [forgotSubmitScope, animateForgotSubmit] = useAnimate();
  const [otpSubmitScope, animateOtpSubmit] = useAnimate();
  const [resetSubmitScope, animateResetSubmit] = useAnimate();

  const rejectLogin = (message: string) => {
    setError(message);
    setShakeError(true);
    setTimeout(() => setShakeError(false), 300);
  };

  const handleSubmit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!isLoginFilled) return;
    animateSubmit(submitScope.current, PRESS_FEEDBACK, PRESS_TRANSITION);

    try {
      const result = await loginRequest(username.trim(), password);

      if (rememberMe) {
        localStorage.setItem(REMEMBER_USERNAME_KEY, username.trim());
      } else {
        localStorage.removeItem(REMEMBER_USERNAME_KEY);
      }

      setError('');
      setPendingEmployee(result.employee);
      setView('loading');
    } catch (err) {
      rejectLogin(err instanceof ApiError ? err.message : 'ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง');
    }
  };

  const isForgotEmailValid = EMAIL_PATTERN.test(forgotEmail.trim());

  const handleRequestOtp = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!isForgotEmailValid || isRequestingOtp) {
      if (!isForgotEmailValid) setForgotEmailError('กรุณากรอกอีเมลให้ถูกต้อง');
      return;
    }
    animateForgotSubmit(forgotSubmitScope.current, PRESS_FEEDBACK, PRESS_TRANSITION);

    setForgotEmailError('');
    setIsRequestingOtp(true);
    try {
      await requestPasswordResetOtp(forgotEmail.trim());
      setOtpDigits(['', '', '', '', '', '']);
      setOtpError('');
      setResendCooldown(59);
      setView('otp');
    } catch (err) {
      setForgotEmailError(err instanceof ApiError ? err.message : 'ส่งรหัส OTP ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsRequestingOtp(false);
    }
  };

  const handleBackToLogin = () => {
    setView('login');
    setForgotEmail('');
    setForgotEmailError('');
    setNewPassword('');
    setConfirmPassword('');
    setResetError('');
    setLoginSuccess('');
  };

  const handleBackToForgot = () => {
    setView('forgot');
    setOtpDigits(['', '', '', '', '', '']);
    setOtpError('');
  };

  const isOtpValid = otpDigits.every((d) => d !== '');

  const handleOtpChange = (index: number, value: string) => {
    const digit = value.replace(/[^0-9]/g, '').slice(-1);
    const updated = [...otpDigits];
    updated[index] = digit;
    setOtpDigits(updated);

    if (digit && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!isOtpValid || isVerifyingOtp) {
      if (!isOtpValid) setOtpError('กรุณากรอกรหัส OTP ให้ครบ 6 หลัก');
      return;
    }
    animateOtpSubmit(otpSubmitScope.current, PRESS_FEEDBACK, PRESS_TRANSITION);

    setOtpError('');
    setIsVerifyingOtp(true);
    try {
      setResetToken(await verifyPasswordResetOtp(forgotEmail.trim(), otpDigits.join('')));
      setNewPassword('');
      setConfirmPassword('');
      setResetError('');
      setView('reset');
    } catch (err) {
      setOtpError(err instanceof ApiError ? err.message : 'ยืนยันรหัส OTP ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const isResetFilled = newPassword.trim() !== '' && confirmPassword.trim() !== '';

  const handleChangePassword = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (newPassword.trim().length < 6) {
      setResetError('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร');
      return;
    }

    if (newPassword !== confirmPassword) {
      setResetError('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
      return;
    }
    if (isResettingPassword) return;
    animateResetSubmit(resetSubmitScope.current, PRESS_FEEDBACK, PRESS_TRANSITION);

    setResetError('');
    setIsResettingPassword(true);
    try {
      await resetPasswordWithOtp(forgotEmail.trim(), newPassword, resetToken);
      handleBackToLogin();
      setLoginSuccess('เปลี่ยนรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบอีกครั้ง');
    } catch (err) {
      setResetError(err instanceof ApiError ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsResettingPassword(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isRequestingOtp) return;
    try {
      await requestPasswordResetOtp(forgotEmail.trim());
      setResendCooldown(59);
      setOtpDigits(['', '', '', '', '', '']);
      setOtpError('');
      otpInputRefs.current[0]?.focus();
    } catch (err) {
      setOtpError(err instanceof ApiError ? err.message : 'ส่งรหัส OTP ใหม่ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  };

  useEffect(() => {
    if (view !== 'otp') return;
    otpInputRefs.current[0]?.focus();
  }, [view]);

  useEffect(() => {
    if (view !== 'otp' || resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [view, resendCooldown > 0]);

  useEffect(() => {
    if (view !== 'loading' || !pendingEmployee) return;
    const timer = setTimeout(() => {
      onLogin(pendingEmployee);
    }, 1500);
    return () => clearTimeout(timer);
  }, [view, pendingEmployee, onLogin]);

  return (
    <div
      className="sz-day relative h-screen overflow-hidden flex flex-col items-center justify-center gap-4 p-3 sm:p-6"
      id="login-page"
      onPointerMove={(e) => {
        const el = e.currentTarget; const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
        if (!prefersReducedMotion) setTilt({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
      }}
    >
      <LoginBackdrop live={introPhase === 'form'} px={tilt.x} py={tilt.y} />
      {/* Stays mounted through the fly-through (introPhase flips to 'form' mid-flight) until it reports gone. */}
      {!introGone && !prefersReducedMotion && (
        <LoginIntro key={introRun} onReady={() => { markIntroSeen(); setIntroPhase('form'); }} onGone={() => setIntroGone(true)} />
      )}
      {introGone && !prefersReducedMotion && view !== 'loading' && (
        <button
          type="button"
          onClick={() => { setIntroRun((n) => n + 1); setIntroPhase('intro'); setIntroGone(false); }}
          className="absolute z-30 right-4 bottom-4 rounded-full border border-line-2 bg-white/75 backdrop-blur px-3.5 py-1.5 text-[12px] text-ink-2 hover:text-ink hover:border-brand cursor-pointer transition-colors"
        >
          เล่นอินโทรอีกครั้ง
        </button>
      )}

      {/* The card settles out of the fly-through: large + blurred → in place. */}
      <motion.div
        className="sz-panel"
        initial={skipIntro ? false : { opacity: 0, scale: 1.18, filter: 'blur(16px)' }}
        animate={introPhase === 'form' ? { opacity: 1, scale: 1, filter: 'blur(0px)' } : { opacity: 0, scale: 1.18, filter: 'blur(16px)' }}
        transition={{ opacity: { duration: 0.7, ease: EASE }, scale: { duration: 0.9, ease: [0.15, 0.8, 0.2, 1] }, filter: { duration: 0.8, ease: EASE } }}
        inert={introPhase !== 'form'}
      >
      <div className="sz-auth relative flex flex-col justify-center px-6 py-8 sm:px-12 sm:py-11">
        {/* Form views: the lockup sits on the form's left edge. The signing-in view has its own centred lockup. */}
        {view !== 'loading' && (
        <div className="flex items-center gap-3 mb-5">
          <BrandMark className="sz-bob w-[46px] h-[46px] drop-shadow-[0_0_14px_rgba(0,140,255,.55)]" alt="SYNCZAG" />
          <Wordmark className="text-[22px]" />
        </div>
        )}
      <div className="w-full">
        {view === 'login' && (
        <motion.form
          onSubmit={handleSubmit}
          variants={FIELD_STAGGER}
          initial={skipIntro ? false : 'hidden'}
          animate="visible"
          className={`relative flex flex-col ${shakeError ? 'shake-login' : ''}`}
          id="login-form"
        >
          {/* A line of brand light runs along the card's top edge as it arrives. */}
          {!prefersReducedMotion && (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute top-0 left-0 h-[3px] w-1/2 bg-gradient-to-r from-transparent via-[#0066FF] to-transparent"
              initial={{ x: '-100%', opacity: 0 }}
              animate={{ x: ['-100%', '200%'], opacity: [0, 1, 0] }}
              transition={{ duration: 1.6, ease: 'easeInOut', delay: skipIntro ? 0.3 : 2.9 }}
            />
          )}
          <motion.div variants={FIELD_STAGGER} className="space-y-5">
          <motion.div variants={FIELD_ITEM}>
            <h2 className="text-3xl font-bold">ยินดีต้อนรับ</h2>
            <p className="text-sm text-slate-500 mt-1">เข้าสู่ระบบด้วยบัญชีพนักงานของคุณ</p>
          </motion.div>

          {error && <motion.div variants={FIELD_ITEM}><ErrorBanner message={error} /></motion.div>}
          {!error && loginSuccess && <motion.div variants={FIELD_ITEM}><SuccessBanner message={loginSuccess} /></motion.div>}

          <motion.div variants={FIELD_ITEM} className="space-y-1.5">
            <label htmlFor="login-username" className="text-sm font-semibold text-slate-700">ชื่อผู้ใช้</label>
            <motion.input
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => { setUsername(e.target.value); setLoginSuccess(''); }}
              placeholder="กรุณากรอกชื่อผู้ใช้"
              className="w-full text-sm px-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
              autoComplete="username"
              whileFocus={INPUT_FOCUS}
              transition={{ duration: 0.2, ease: EASE }}
            />
          </motion.div>

          <motion.div variants={FIELD_ITEM} className="space-y-1.5">
            <label htmlFor="login-password" className="text-sm font-semibold text-slate-700">รหัสผ่าน</label>
            <div className="relative">
              <motion.input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setLoginSuccess(''); }}
                placeholder="กรุณากรอกรหัสผ่าน"
                className="w-full text-sm px-4 py-3 pr-11 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
                autoComplete="current-password"
                whileFocus={INPUT_FOCUS}
                transition={{ duration: 0.2, ease: EASE }}
              />
              <motion.button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword(!showPassword)}
                whileTap={{ scale: 0.85 }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                id="btn-toggle-password"
                aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              >
                <AnimatedEyeIcon shown={showPassword} />
              </motion.button>
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[12px] text-slate-500 cursor-pointer select-none" htmlFor="remember-me">
                <motion.input
                  id="remember-me"
                  type="checkbox"
                  tabIndex={-1}
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0066FF] focus:outline-none cursor-pointer"
                  whileTap={{ scale: 0.85 }}
                />
                จดจำรหัสผ่าน
              </label>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setView('forgot')}
                className="text-[12px] text-slate-500 hover:text-[#0066FF] underline cursor-pointer"
                id="btn-forgot-password"
              >
                ลืมรหัสผ่าน?
              </button>
            </div>
          </motion.div>
          </motion.div>

          <motion.button
            ref={submitScope}
            variants={FIELD_ITEM}
            type="submit"
            disabled={!isLoginFilled}
            whileHover={isLoginFilled ? { scale: 1.02 } : undefined}
            whileTap={isLoginFilled ? { scale: 0.97 } : undefined}
            transition={{ duration: 0.15, ease: EASE }}
            className={`w-full text-white text-base font-semibold py-3.5 rounded-xl mt-8 transition-colors ${
              isLoginFilled
                ? 'bg-[#0066FF] cursor-pointer hover:bg-[#0041B8] hover:shadow-[0_4px_12px_rgba(0,90,230,0.3)]'
                : 'bg-[#5AA8FF] cursor-not-allowed'
            }`}
            id="btn-login-submit"
          >
            เข้าสู่ระบบ
          </motion.button>
        </motion.form>
        )}

        {view === 'forgot' && (
        <form
          onSubmit={handleRequestOtp}
          className="relative flex flex-col min-h-80"
          id="forgot-password-form"
        >
          <motion.button
            type="button"
            onClick={handleBackToLogin}
            whileTap={{ scale: 0.85 }}
            className="absolute -left-1 top-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            id="btn-back-to-login"
            aria-label="กลับไปหน้าเข้าสู่ระบบ"
          >
            <ChevronLeft size={22} />
          </motion.button>

          <div className="space-y-5">
          <div className="text-center mb-2">
            <h2 className="text-3xl font-extrabold text-[#0066FF]">ลืมรหัสใช่ไหม?</h2>
            <p className="text-sm text-slate-500 mt-1">กรุณากรอกอีเมลที่ลงทะเบียนไว้ เพื่อรับรหัส OTP</p>
          </div>

          {forgotEmailError && <ErrorBanner message={forgotEmailError} />}

          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="text-sm font-semibold text-slate-700">อีเมล</label>
            <input
              id="forgot-email"
              type="email"
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full text-sm px-4 py-3 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
              autoComplete="email"
            />
          </div>
          </div>

          <motion.button
            ref={forgotSubmitScope}
            type="submit"
            disabled={!isForgotEmailValid || isRequestingOtp}
            whileHover={isForgotEmailValid && !isRequestingOtp ? { scale: 1.02 } : undefined}
            whileTap={isForgotEmailValid && !isRequestingOtp ? { scale: 0.97 } : undefined}
            transition={{ duration: 0.15, ease: EASE }}
            className={`w-full text-white text-base font-semibold py-3.5 rounded-xl transition-colors mt-auto ${
              isForgotEmailValid && !isRequestingOtp ? 'bg-[#0066FF] hover:opacity-90 cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
            }`}
            id="btn-request-otp"
          >
            {isRequestingOtp ? 'กำลังส่ง...' : 'รับ OTP'}
          </motion.button>
        </form>
        )}

        {view === 'otp' && (
        <form
          onSubmit={handleVerifyOtp}
          className="relative flex flex-col min-h-80"
          id="otp-form"
        >
          <motion.button
            type="button"
            onClick={handleBackToForgot}
            whileTap={{ scale: 0.85 }}
            className="absolute -left-1 top-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            id="btn-back-to-forgot"
            aria-label="กลับไปหน้ากรอกอีเมล"
          >
            <ChevronLeft size={22} />
          </motion.button>

          <div className="space-y-5">
          <div className="text-center mb-2">
            <h2 className="text-3xl font-extrabold text-[#0066FF]">รหัส OTP</h2>
            <p className="text-sm text-slate-500 mt-1">
              กรุณากรอกรหัส OTP 6 หลักที่ส่งไปที่อีเมล {forgotEmail}
            </p>
          </div>

          {otpError && <ErrorBanner message={otpError} />}

          <div className="flex justify-center gap-2.5" id="otp-inputs">
            {otpDigits.map((digit, i) => (
              <input
                key={i}
                ref={(el) => { otpInputRefs.current[i] = el; }}
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={digit}
                onChange={(e) => handleOtpChange(i, e.target.value)}
                onKeyDown={(e) => handleOtpKeyDown(i, e)}
                className="w-11 h-14 text-center text-lg font-semibold border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
                aria-label={`หลักที่ ${i + 1}`}
              />
            ))}
          </div>

          <p className="text-center text-xs text-slate-500 mt-4">
            หากไม่ได้รับรหัส?{' '}
            {resendCooldown > 0 ? (
              <span className="text-slate-500">ส่งอีกครั้ง ( 00:{String(resendCooldown).padStart(2, '0')} )</span>
            ) : (
              <button
                type="button"
                onClick={handleResendOtp}
                className="text-[#0066FF] font-semibold cursor-pointer"
                id="btn-resend-otp"
              >
                ส่งอีกครั้ง
              </button>
            )}
          </p>
          </div>

          <motion.button
            ref={otpSubmitScope}
            type="submit"
            disabled={!isOtpValid || isVerifyingOtp}
            whileHover={isOtpValid && !isVerifyingOtp ? { scale: 1.02 } : undefined}
            whileTap={isOtpValid && !isVerifyingOtp ? { scale: 0.97 } : undefined}
            transition={{ duration: 0.15, ease: EASE }}
            className={`w-full text-white text-base font-semibold py-3.5 rounded-xl transition-colors mt-auto ${
              isOtpValid && !isVerifyingOtp ? 'bg-[#0066FF] hover:opacity-90 cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
            }`}
            id="btn-verify-otp"
          >
            {isVerifyingOtp ? 'กำลังยืนยัน...' : 'ยืนยัน'}
          </motion.button>
        </form>
        )}

        {view === 'reset' && (
        <form
          onSubmit={handleChangePassword}
          className="relative flex flex-col min-h-80"
          id="reset-password-form"
        >
          <div className="space-y-5">
          <div className="text-center">
            <h2 className="text-3xl font-extrabold text-[#0066FF]">ตั้งรหัสผ่านใหม่</h2>
            <p className="text-sm text-slate-500 mt-1">กรุณากำหนดรหัสผ่านใหม่สำหรับเข้าสู่ระบบ</p>
          </div>

          {resetError && <ErrorBanner message={resetError} />}

          <div className="space-y-1.5">
            <label htmlFor="new-password" className="text-sm font-semibold text-slate-700">รหัสผ่านใหม่</label>
            <div className="relative">
              <input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="กรุณากรอกรหัสผ่านใหม่"
                className="w-full text-sm px-4 py-3 pr-11 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
                autoComplete="new-password"
              />
              <motion.button
                type="button"
                tabIndex={-1}
                onClick={() => setShowNewPassword(!showNewPassword)}
                whileTap={{ scale: 0.85 }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                id="btn-toggle-new-password"
                aria-label={showNewPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              >
                <AnimatedEyeIcon shown={showNewPassword} />
              </motion.button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirm-password" className="text-sm font-semibold text-slate-700">รหัสผ่านใหม่อีกครั้ง</label>
            <div className="relative">
              <input
                id="confirm-password"
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="กรุณากรอกรหัสผ่านอีกครั้ง"
                className="w-full text-sm px-4 py-3 pr-11 border border-slate-300 rounded-xl focus:outline-none focus:border-[#0066FF]"
                autoComplete="new-password"
              />
              <motion.button
                type="button"
                tabIndex={-1}
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                whileTap={{ scale: 0.85 }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                id="btn-toggle-confirm-password"
                aria-label={showConfirmPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              >
                <AnimatedEyeIcon shown={showConfirmPassword} />
              </motion.button>
            </div>
          </div>
          </div>

          <motion.button
            ref={resetSubmitScope}
            type="submit"
            disabled={isResettingPassword}
            whileHover={isResetFilled && !isResettingPassword ? { scale: 1.02 } : undefined}
            whileTap={isResetFilled && !isResettingPassword ? { scale: 0.97 } : undefined}
            transition={{ duration: 0.15, ease: EASE }}
            className={`w-full text-white text-base font-semibold py-3.5 rounded-xl transition-colors mt-[70px] ${
              isResetFilled && !isResettingPassword ? 'bg-[#0066FF] hover:opacity-90 cursor-pointer' : 'bg-[#5AA8FF] cursor-not-allowed'
            }`}
            id="btn-change-password"
          >
            {isResettingPassword ? 'กำลังบันทึก...' : 'เปลี่ยนรหัสผ่าน'}
          </motion.button>
        </form>
        )}

        {view === 'loading' && (
        <div className="flex flex-col items-center text-center" id="login-loading" role="status" aria-live="polite">
          <div className="sz-sync sz-rise">
            <svg className="sz-sync-ring" viewBox="0 0 96 96" aria-hidden="true">
              <defs>
                <linearGradient id="sz-sync-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#0066FF" />
                  <stop offset="100%" stopColor="#00B3B3" />
                </linearGradient>
              </defs>
              <circle cx="48" cy="48" r="44" fill="none" stroke="#E6ECF4" strokeWidth="3" />
              <circle cx="48" cy="48" r="44" fill="none" stroke="url(#sz-sync-grad)" strokeWidth="3" strokeLinecap="round" strokeDasharray="96 180" />
            </svg>
            <BrandMark className="sz-bob w-[50px] h-[50px] drop-shadow-[0_0_14px_rgba(0,140,255,.45)]" alt="" />
          </div>
          <Wordmark className="sz-rise mt-5 text-[24px] [animation-delay:.08s]" />
          <p className="sz-rise mt-2 text-[13px] text-ink-3 [animation-delay:.16s]">รอสักครู่...</p>
        </div>
        )}
      </div>
      </div>
      <HalftoneMark still={!!prefersReducedMotion} />
      </motion.div>

      <motion.p
        initial={skipIntro ? false : { opacity: 0 }}
        animate={{ opacity: introPhase === 'form' && view !== 'loading' ? 1 : 0 }}
        transition={{ duration: 0.5, ease: EASE, delay: skipIntro ? 0 : 0.4 }}
        className="relative text-center text-xs text-ink-3"
      >
        © 2026 SYNCZAG · Version 1.0.0
      </motion.p>
    </div>
  );
}
