function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function CoinHistory({ items }) {
  if (!items.length) return null;
  return (
    <div className="coin-history">
      {items.map((item) => (
        <div className="coin-history-row" key={item.id}>
          <div className="coin-history-info">
            <div className="coin-history-title">{item.title}</div>
            <div className="coin-history-date">{fmtDate(item.at)}</div>
          </div>
          <div className={`coin-history-amount ${item.coins > 0 ? 'plus' : 'minus'}`}>
            {item.coins > 0 ? '+' : '-'}{Math.abs(item.coins)} Coins
          </div>
        </div>
      ))}
    </div>
  );
}
