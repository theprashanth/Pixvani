export function LogoMark({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="px-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F472B6" />
          <stop offset="0.45" stopColor="#A855F7" />
          <stop offset="1" stopColor="#6D28D9" />
        </linearGradient>
        <linearGradient id="px-logo-lens" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FDBA74" />
          <stop offset="1" stopColor="#F472B6" />
        </linearGradient>
      </defs>
      <path d="M17 8h14l3 5h5a5 5 0 0 1 5 5v17a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V18a5 5 0 0 1 5-5h5l3-5z" fill="url(#px-logo-g)" />
      <circle cx="24" cy="26" r="10" fill="#191727" />
      <circle cx="24" cy="26" r="7" fill="url(#px-logo-lens)" />
      <circle cx="24" cy="26" r="3.2" fill="#191727" />
      <circle cx="21.5" cy="23.5" r="1.4" fill="#fff" opacity="0.85" />
    </svg>
  )
}
