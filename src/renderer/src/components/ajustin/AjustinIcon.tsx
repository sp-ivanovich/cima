/** Mini Ajustín (flat SVG): the wrench with its face and the blue worm screw, leaning like the 3D mascot. */
import { useId } from 'react'

export function AjustinIcon({ size = 20, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg className={`ajt-icon ${className ?? ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <linearGradient id={`${id}-steel`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f2f5f9" />
          <stop offset="0.55" stopColor="#c4cbd5" />
          <stop offset="1" stopColor="#8f98a5" />
        </linearGradient>
      </defs>
      <g transform="rotate(12 12 13)">
        <path
          fillRule="evenodd"
          fill={`url(#${id}-steel)`}
          d="M10.3 7.3V3.3Q10.3 1.9 8.9 1.9H7.6Q5.9 1.9 5.9 3.7V9.4Q5.9 12.2 9 13.4Q10.6 14 10.6 15.5V20.6Q10.6 22.1 12 22.1Q13.4 22.1 13.4 20.6V15.5Q13.4 14 15 13.4Q18.1 12.2 18.1 9.4V4.4Q18.1 2.7 16.5 2.7H15.3Q13.9 2.7 13.9 4.1V7.3ZM12 19.6A0.85 0.85 0 1 0 12 21.3A0.85 0.85 0 1 0 12 19.6Z"
        />
        <ellipse cx="10.2" cy="9.3" rx="1.05" ry="1.35" fill="#0d1014" />
        <ellipse cx="13.8" cy="9.3" rx="1.05" ry="1.35" fill="#0d1014" />
        <circle cx="9.85" cy="8.8" r="0.38" fill="#fff" />
        <circle cx="13.45" cy="8.8" r="0.38" fill="#fff" />
        <path d="M11.1 11.3Q12 12.1 12.9 11.3" fill="none" stroke="#0d1014" strokeWidth="0.75" strokeLinecap="round" />
        <rect x="10.35" y="14.6" width="3.3" height="1.7" rx="0.7" fill="#4f8cff" />
      </g>
    </svg>
  )
}
