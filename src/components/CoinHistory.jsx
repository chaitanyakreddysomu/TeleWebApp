function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function CoinHistory({ items, onOpenSeries }) {
  if (!items.length) return null;
  return (
    <div className="coin-history">
      {items.map((item) => {
        // A spend row is a series or episode unlock, so tapping it opens that
        // series. Purchases have nothing to open.
        const opensSeries = item.coins < 0 && !!item.playlistId;
        const Row = opensSeries ? 'button' : 'div';
        return (
        <Row
          className="coin-history-row"
          key={item.id}
          {...(opensSeries ? { type: 'button', onClick: () => onOpenSeries(item.playlistId) } : {})}
        >
          <div className="coin-history-info">
            <div className="coin-history-title">{item.title}</div>
            <div className="coin-history-date">{fmtDate(item.at)}</div>
          </div>
          <div className={`coin-history-amount ${item.coins > 0 ? 'plus' : 'minus'}`}>
            {item.coins > 0 ? '+' : '-'}{Math.abs(item.coins)} Coins
          </div>
        </Row>
        );
      })}
    </div>
  );
}
