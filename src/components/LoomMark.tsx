interface LoomMarkProps {
  className?: string;
}

export function LoomMark({ className = 'brand-mark' }: LoomMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
    >
      <rect x="7.5" y="4" width="8.2" height="17.6" rx="4.1" fill="currentColor" />
      <rect x="7.5" y="23.8" width="21" height="8.2" rx="4.1" fill="var(--accent)" />
    </svg>
  );
}
