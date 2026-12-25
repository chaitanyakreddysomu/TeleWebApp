import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import AdminDashboard from './components/AdminDashboard.jsx';
import './index.css';

// No router in this app (it's a single Telegram Mini App screen) - /admin is
// the one plain URL path carved out for a browser-only admin dashboard, kept
// out of App.jsx entirely so it can't affect the Mini App bundle/behaviour.
const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin';

createRoot(document.getElementById('root')).render(isAdminRoute ? <AdminDashboard /> : <App />);
