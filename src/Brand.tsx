/** Símbolo de EquisDos: la X del 1X2 con un balón como cuarto brazo. Toma el color del texto; el balón, el de `ball`. */
export const BrandMark = ({ size = 32, ball = 'var(--brand)' }: { size?: number; ball?: string }) => (
  <svg width={size * .92} height={size} viewBox="0 0 92 100" aria-hidden="true" style={{ flex: 'none' }}>
    <path fill="currentColor" d="M0 0H30L46 25.8A26.64 26.64 0 0 0 63.87 45.37L61 50L92 100H62L46 74.2L30 100H0L31 50Z" />
    <circle cx="72" cy="19.5" r="19.5" fill={ball} />
  </svg>
);
