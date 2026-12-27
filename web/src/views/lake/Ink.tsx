import { memo } from "react";

// The same four-point star is echoed in the sky, the rim and the compass.
export function Star({ size = 12 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0" />
    </svg>
  );
}

// A brush, a handscroll, a portrait, a sundial and a flight of steps.
const marks = {
  write: (
    <>
      <path
        d="M26 38c-8-1-8 10-18 12 13 2 20-1 21-9l-3-3Z"
        fill="currentColor"
        stroke="none"
      />
      <path d="M26 37 50.6 7q3-3 5.6-.8 2.6 2.4-.4 5.9L30 41Zm3-3 4 3m-1-6 4 3M51 9l2 2.1M49.5 7.5l4.8 4.7M5 54q8-4 21-.9t24-1.4q-4 3-10 3.7" />
      <path d="M12 41q2-8 11-10M40 49q8.5-3 11.5-11" opacity=".55" />
    </>
  ),
  outline: (
    <>
      <path d="M14 17c-7 0-8 12-1 13h4M21 11h27c-5 0-6 9 0 9h4v-4c0-7-12-7-12 0v31c0 9-13 9-13 0V18c0-9-10-9-10 0v26c0 6-2 8-5 9h22" />
      <path d="M31 22v10m4-10v19M9 36h3m-5 5h5M47 26v11m4-11v8" />
      <path d="M17 18v23m-6-23q-3-8 9-7" />
    </>
  ),
  person: (
    <>
      <path d="M10 49c1-4 6-6 12-8l3-6c-4-4-5-11-2-16q3-6 10-5c11 2 11 15 6 21l3 6q12 3 13 10" />
      <path d="M24 38l13 14m3-15L29 53M17 43l10 11m20-11-9 11M22 26c4-2 8-5 10-8 1 4 6 8 10 8M28 14q-3-8 4-8t4 8m-11-4 16 1" />
      <path
        d="M10 36A23 23 0 0 1 20 13M45 14a23 23 0 0 1 10 21"
        opacity=".65"
      />
    </>
  ),
  time: (
    <>
      <circle cx="32" cy="32" r="22" />
      <path d="M10 32h5m34 0h5M32 10v5m0 34v5M16.5 16.5 20 20m24 24 3.5 3.5M18 46l9-19 19-9-9 19-19 9ZM27 27l10 10" />
      <path d="m27 27 19-9-9 19Z" fill="currentColor" opacity=".45" />
      <path d="M32 5v2m27 25h-2M32 57v2M7 32H5" />
    </>
  ),
  world: (
    <>
      <circle cx="32" cy="32" r="23" />
      <path d="M9 32h46M14 18q16 11 36 0M14 46q16-11 36 0M32 9q-25 23 0 46 25-23 0-46Z" />
    </>
  ),
  idea: (
    <>
      <path d="M21 42v-4a17 17 0 1 1 22 0v4ZM24 48h16m-13 6h10M32 41V26m-7 0 7 7 7-7" />
    </>
  ),
  publish: (
    <>
      <path d="M7 26 54 8 38 55 27 35 7 26ZM27 35 54 8M8 43l8-8M10 54l13-13m-1 15 6-6" />
    </>
  ),
  other: (
    <>
      <path d="M11 12q11-4 21 3 9-7 21-3v38q-10-3-21 4-10-7-21-4V12Zm21 3v39m-14-33 8 1m-8 8 8 1m12-9 8-1m-8 10 8-1" />
    </>
  ),
  history: (
    <>
      <path d="M14 43a21 21 0 0 1 29-29m7 7a21 21 0 0 1-29 29" />
      <circle cx="46.5" cy="17.5" r="4.4" />
      <circle cx="17.5" cy="46.5" r="4.4" />
      <path d="M17 31a15 15 0 0 1 14-14M47 33a15 15 0 0 1-14 14M33 22v10l6 4M6 15l7 1 1 7" />
    </>
  ),
};
export function Sign({ name }: { name: keyof typeof marks }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="lake-sign"
    >
      {marks[name]}
    </svg>
  );
}

export const Orbit = memo(function Orbit() {
  return (
    <svg
      className="ink-orbit"
      viewBox="-300 -300 600 600"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      <circle r="224" opacity=".54" />
      <circle r="212" opacity=".32" strokeDasharray="1 7" strokeWidth="2" />
      <circle r="136" opacity=".55" />
      <circle r="127" opacity=".9" />
      {[0, 90, 180, 270].map((angle) => (
        <g key={angle} transform={"rotate(" + angle + ")"}>
          <path d="M-77-217A230 230 0 0 1 77-217" opacity=".72" />
          <path
            d="M-99-176A202 202 0 0 1 99-176M-41-139A145 145 0 0 1 41-139"
            opacity=".42"
          />
          <path d="M0-268v28m0 32v23m0 34v22M-6-224l6-10 6 10-6 10z" />
          <circle cy="-224" r="2.2" fill="currentColor" />
          <path
            d="M0-278q0 7 7 8-7 0-7 8 0-8-7-8 7-1 7-8"
            fill="currentColor"
            stroke="none"
          />
          <path
            d="M0-181q1 14 11 15-10 1-11 15-1-14-11-15 10-1 11-15"
            fill="currentColor"
            stroke="none"
          />
          {[-30, -20, -10, 10, 20, 30].map((a) => (
            <path
              key={a}
              transform={"rotate(" + a + ")"}
              d="M0-218v-6"
              opacity=".74"
            />
          ))}
          <g transform="rotate(45)">
            <path d="M0-109v-49m0-5v-3" />
            <path d="M0-140l5 5-5 5-5-5z" fill="currentColor" />
          </g>
        </g>
      ))}
      <g className="ink-tide" fill="currentColor">
        <circle r="3" cy="-224" transform="rotate(21)" />
        <circle r="2" cy="-224" transform="rotate(198)" />
        <circle r="2.8" cy="-136" transform="rotate(305)" />
      </g>
    </svg>
  );
});

// Widely spaced contour lines become wavelets towards the lower shore.
export const Ripples = memo(function Ripples() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 880 350"
      preserveAspectRatio="none"
      className="ink-water"
      fill="none"
      stroke="currentColor"
    >
      {Array.from({ length: 25 }, (_, i) => (
        <path
          key={i}
          d={`M-30 ${215 + i * 7} C200 ${155 + i * 9},290 ${350 + i * 2},510 ${205 + i * 9} S840 ${42 + i * 11},991 ${143 + i * 5}`}
          strokeWidth={i % 6 === 0 ? 1.4 : 0.75}
        />
      ))}
      {Array.from({ length: 18 }, (_, i) => (
        <path
          key={i}
          opacity=".72"
          d={`M-10 ${178 + i * 11} Q275 ${67 + i * 10},540 ${222 + i * 7} T955 ${102 + i * 14}`}
          strokeWidth=".9"
        />
      ))}
    </svg>
  );
});
