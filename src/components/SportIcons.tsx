// Iconos de balón dibujados en SVG (no emoji): fútbol y baloncesto.
export function FootballIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="#f4f6f8" stroke="#0b1016" strokeWidth="2" />
      <polygon points="16,9.5 21,13.2 19.1,19 12.9,19 11,13.2" fill="#0b1016" />
      <g stroke="#0b1016" strokeWidth="1.6" fill="none">
        <line x1="16" y1="9.5" x2="16" y2="3" /><line x1="21" y1="13.2" x2="27.5" y2="11" />
        <line x1="19.1" y1="19" x2="23" y2="25.5" /><line x1="12.9" y1="19" x2="9" y2="25.5" /><line x1="11" y1="13.2" x2="4.5" y2="11" />
      </g>
    </svg>
  );
}

export function BasketballIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="#f08a24" stroke="#0b1016" strokeWidth="2" />
      <g stroke="#0b1016" strokeWidth="1.6" fill="none">
        <line x1="2" y1="16" x2="30" y2="16" /><line x1="16" y1="2" x2="16" y2="30" />
        <path d="M6 6.5 Q13 16 6 25.5" /><path d="M26 6.5 Q19 16 26 25.5" />
      </g>
    </svg>
  );
}
