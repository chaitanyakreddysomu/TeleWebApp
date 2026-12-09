import { useEffect, useRef, useState } from 'react';
import { setWebInitData } from '../api.js';

// Shown only when the app is opened in a plain browser (not inside Telegram),
// where there's no WebApp bridge and so no initData at all. Renders
// Telegram's own "Log in with Telegram" widget, which requires the bot to
// have a domain set via @BotFather -> /setdomain pointing at this site.
export default function TelegramLogin({ onLoggedIn }) {
  const widgetRef = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    window.onTelegramAuth = async (user) => {
      setError('');
      try {
        const res = await fetch('/api/web-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(user),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Login failed');
        setWebInitData(data.initData);
        onLoggedIn();
      } catch (err) {
        setError(err.message);
      }
    };

    let cancelled = false;
    fetch('/api/bot-info')
      .then((res) => res.json())
      .then(({ username }) => {
        if (cancelled || !username || !widgetRef.current) return;
        const script = document.createElement('script');
        script.src = 'https://telegram.org/js/telegram-widget.js?22';
        script.async = true;
        script.setAttribute('data-telegram-login', username);
        script.setAttribute('data-size', 'large');
        script.setAttribute('data-onauth', 'onTelegramAuth(user)');
        script.setAttribute('data-request-access', 'write');
        widgetRef.current.appendChild(script);
      })
      .catch(() => setError('Could not load the login widget.'));

    return () => {
      cancelled = true;
      delete window.onTelegramAuth;
    };
  }, [onLoggedIn]);

  return (
    <div className="login-screen">
      <img src="/logo.jpg" alt="" className="login-logo" />
      <h1 className="login-title">Telugu Podcast</h1>
      <p className="login-subtitle">Log in with Telegram to continue</p>
      <div ref={widgetRef} className="login-widget" />
      {error && <div className="status">{error}</div>}
    </div>
  );
}
