import { useEffect, useState } from 'react';
import { setWebInitData } from '../api.js';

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
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setBotId(data.id);
      })
      .catch(() => !cancelled && setError('Could not load login info.'));

    if (window.Telegram?.Login) {
      setReady(true);
    } else {
      const script = document.createElement('script');
      script.src = 'https://telegram.org/js/telegram-widget.js?22';
      script.async = true;
      script.onload = () => !cancelled && setReady(true);
      script.onerror = () => !cancelled && setError('Could not load the Telegram login script.');
      document.body.appendChild(script);
    }

    return () => {
      cancelled = true;
    };
  }, []);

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
      {error && <div className="status">{error}</div>}
    </div>
  );
}
