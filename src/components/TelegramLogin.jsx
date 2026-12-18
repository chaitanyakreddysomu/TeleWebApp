import { useEffect, useState } from 'react';
import { setWebInitData } from '../api.js';
import GoogleButton from './GoogleButton.jsx';

// Shown only when the app is opened in a plain browser (not inside Telegram),
// where there's no WebApp bridge and so no initData at all. Uses Telegram's
// Login.auth() popup API rather than the declarative data-telegram-login
// widget - that widget relies on document.currentScript to auto-insert its
// own iframe, which is unreliable once the script tag is added dynamically
// by React instead of being present in the static HTML from page load.
export default function TelegramLogin({ onLoggedIn }) {
  const [botId, setBotId] = useState(null);
  const [ready, setReady] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    fetch('/api/bot-info')
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok || !data?.id) {
          setError(`bot-info failed: ${res.status} ${JSON.stringify(data)}`);
          return;
        }
        setBotId(data.id);
      })
      .catch((err) => !cancelled && setError(`bot-info request failed: ${err.message}`));

    if (window.Telegram?.Login) {
      setReady(true);
    } else {
      const script = document.createElement('script');
      script.src = 'https://telegram.org/js/telegram-widget.js?22';
      script.async = true;
      script.onload = () => !cancelled && setReady(true);
      script.onerror = () => !cancelled && setError('Could not load the Telegram login script (telegram-widget.js failed to load).');
      document.body.appendChild(script);
    }

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleGoogleCredential(credential) {
    setError('');
    setLoggingIn(true);
    try {
      const res = await fetch('/api/google-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'Login failed');
      setWebInitData(body.initData);
      onLoggedIn();
    } catch (err) {
      setLoggingIn(false);
      setError(err.message);
    }
  }

  function handleLogin() {
    setError('');
    if (!window.Telegram?.Login || !botId) {
      setError('Still loading - try again in a moment.');
      return;
    }
    setLoggingIn(true);
    window.Telegram.Login.auth({ bot_id: botId, request_access: 'write' }, async (data) => {
      if (!data) {
        setLoggingIn(false);
        setError('Login was cancelled.');
        return;
      }
      try {
        const res = await fetch('/api/web-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || 'Login failed');
        setWebInitData(body.initData);
        onLoggedIn();
      } catch (err) {
        setLoggingIn(false);
        setError(err.message);
      }
    });
  }

  return (
    <div className="login-screen">
      <img src="/logo.jpg" alt="" className="login-logo" />
      <h1 className="login-title">Telugu Podcast</h1>
      <p className="login-subtitle">Log in with Telegram to continue</p>
      <button
        type="button"
        className="login-telegram-btn"
        onClick={handleLogin}
        disabled={!ready || !botId || loggingIn}
      >
        {loggingIn ? 'Opening Telegram...' : 'Log in with Telegram'}
      </button>
      <div className="login-or-divider">or</div>
      <GoogleButton onCredential={handleGoogleCredential} />
      {error && <div className="status">{error}</div>}
      <div className="login-debug">
        script ready: {String(ready)} · bot id: {String(botId)} · Telegram.Login present: {String(!!window.Telegram?.Login)}
      </div>
    </div>
  );
}
