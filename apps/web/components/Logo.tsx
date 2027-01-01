/** Parallax mark, shared by the navigation and the footer. */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <svg className={`text-net ${className}`} viewBox="0 0 100 100" fill="none" aria-hidden>
      <circle cx="50" cy="50" r="44" fill="#00B07A" fillOpacity="0.15" />
      <circle cx="50" cy="50" r="40" stroke="#00B07A" strokeWidth="6" strokeDasharray="140 30" strokeLinecap="round" />
      <path d="M 50 16 C 68 34, 68 66, 50 84 C 32 66, 32 34, 50 16 Z" stroke="#00B07A" strokeWidth="6" strokeLinejoin="round" />
      <path d="M 16 50 C 34 68, 66 68, 84 50 C 66 32, 34 32, 16 50 Z" stroke="#00B07A" strokeWidth="6" strokeLinejoin="round" />
      <circle cx="50" cy="50" r="7" fill="#F4EFE5" />
      <circle cx="50" cy="50" r="3.5" fill="#16130E" />
    </svg>
  );
}
