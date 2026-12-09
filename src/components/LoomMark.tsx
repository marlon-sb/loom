interface LoomMarkProps {
  className?: string;
}

export function LoomMark({ className = 'brand-mark' }: LoomMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="16"
        cy="20"
        r="9.2"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle
        cx="24"
        cy="20"
        r="9.2"
        stroke="var(--accent)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M18.8 11.2A9.2 9.2 0 0 1 25.2 20"
        stroke="currentColor"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
