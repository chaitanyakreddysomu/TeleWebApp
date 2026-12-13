import { useEffect, useState } from 'react';
import { Lock, Coins } from 'lucide-react';
import { api } from '../api.js';

export default function EpisodeBuyModal({ episode, coins, buying, onBuy, onBuyCoins, onClose }) {
  // `coins` was loaded at app start - ask for the current balance.
  const [balance, setBalance] = useState(null);
  useEffect(() => {
    api('/api/coin-history').then((r) => setBalance(r.coins)).catch(() => {});
  }, []);

  const current = balance ?? coins;
  const price = episode.price_coins;
  const name = episode.file_name ? episode.file_name.replace(/\.[^./\\]+$/, '') : episode.title;

  return (
    <div className="paywall-backdrop" onClick={buying ? undefined : onClose}>
      <div className="paywall-sheet episode-buy-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="episode-buy-balance" aria-label={`You have ${current} coins`}>
          <Coins size={16} /> {current}
        </div>
        <div className="paywall-icon"><Lock size={22} /></div>
        <div className="paywall-title">Advanced episode</div>
        <div className="paywall-subtitle">{name}</div>
        <div className="series-lock-text">Unlock this episode for {price} coin{price === 1 ? '' : 's'}</div>
        {current >= price ? (
          <button type="button" className="episode-buy-primary" onClick={onBuy} disabled={buying}>
            <Coins size={16} /> {buying ? 'Purchasing…' : `Purchase for ${price} coin${price === 1 ? '' : 's'}`}
          </button>
        ) : (
          <button type="button" className="episode-buy-primary" onClick={onBuyCoins}>Buy coins</button>
        )}
        <button type="button" className="episode-buy-cancel" onClick={onClose} disabled={buying}>Not now</button>
      </div>
    </div>
  );
}
