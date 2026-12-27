import type { Profile } from "./portrait/profile";
export function Egret({ p }: { p: Profile }) {
  return (
    <g transform="translate(1 1) scale(1.36)" fill="none">
      <path
        d="M28 81l-6 3m6-3 4 3m24-3-4 3m4-3 6 2"
        stroke="#a26839"
        strokeWidth="3"
      />
      <g className="egret-feathers">
        <path
          d="M23 58Q15 70 7 70q11 9 21 6"
          stroke="#34584e"
          strokeWidth="2"
          fill="#c0d9d1"
        />
        <path
          d="M28 40C6 68 23 83 41 83c23 1 32-16 19-37"
          fill={p.coat}
          stroke="#34584e"
          strokeWidth="2.3"
        />
        <path d="M22 65q9 16 34 11-8 8-21 5-11-2-13-16" fill="#dae9df" />
        <path
          d="M30 46 12 63l16-4-3 9 16-16"
          fill={p.cloth}
          stroke="#234d46"
          strokeWidth="1.7"
        />
        {p.wear !== "plain" && (
          <>
            <path
              d="M29 42q4 10 32 3l1 7q-15 12-39-1z"
              fill={p.cloth}
              stroke="#274d42"
              strokeWidth="2"
            />
            <circle cx="51" cy="53" r="3.2" fill="#eaa055" />
          </>
        )}
        <g className="doll-head">
          <path
            d="M23 24Q19 16 7 16q5 7 12 10C5 34 18 53 45 51c15-1 26-6 24-21C67 16 49 9 37 16Q34 8 20 7l10 10z"
            fill={p.coat}
            stroke="#2b5049"
            strokeWidth="2.4"
          />
          <path d="M18 31q0 20 33 18-32-4-33-18" fill="#dcebe4" />
          <path
            d="m65 33 19 5-19 3q-4-5 0-8"
            fill="#eca04f"
            stroke="#815635"
            strokeWidth="1.9"
          />
          <path d="m68 37 12 1" stroke="#9b6940" strokeWidth="1.3" />
          <ellipse
            cx="41"
            cy="39"
            rx="5"
            ry="2.7"
            fill="#eeab86"
            opacity=".65"
          />
          <g className="doll-eyes">
            <circle cx="49" cy="32" r="4.3" fill={p.eyes} />
            <circle cx="50.5" cy="30.7" r="1.35" fill="white" />
          </g>
          <path
            className="doll-lid"
            d="M44 32Q49 37 54 32"
            stroke="#284d49"
            strokeWidth="2.4"
          />
          {p.glasses && (
            <g stroke="#765938" strokeWidth="2">
              <circle cx="49" cy="32" r="9" />
              <path d="M40 30L26 26M58 32L66 34" />
            </g>
          )}
          <path d="M29 22q-4-3-8-2" stroke="#aecfc1" strokeWidth="1.6" />
        </g>
        <g className="doll-hand">
          <path
            d="M71 51 53 79l-5 3 .4-6L66 48z"
            fill="#895b38"
            stroke="#594832"
            strokeWidth="1.7"
          />
          <path d="m68 56-6-4m4 6-5-3" stroke="#efbe77" strokeWidth="1.8" />
          <path d="M66 48c1-8 11-5 13-14 1 8 1 17-8 18z" fill="#25463c" />
          <path
            d="M26 59q6 16 28 11c9-2 6-10 1-10-15 4-16-5-22-3"
            fill={p.coat}
            stroke="#355f51"
            strokeWidth="2.1"
          />
        </g>
      </g>
    </g>
  );
}
