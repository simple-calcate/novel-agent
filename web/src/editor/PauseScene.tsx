import { memo } from "react";

// A small ink landscape, with fixed detail so reopening the same passage
// doesn't flicker. Keep the texture off the editor and the waterline still.
function noise(seed: number) {
  let state = seed;
  return () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}
type Point = [number, number];
function ridge(points: Point[], seed: number) {
  const random = noise(seed);
  const segment = ([x, y]: Point, [a, b]: Point): string => {
    if (a - x < 1.6) return "L" + a.toFixed(1) + " " + b.toFixed(1);
    const middle: Point = [
      (x + a) / 2,
      (y + b) / 2 + (random() - 0.5) * Math.sqrt(a - x) * 1.55,
    ];
    return segment([x, y], middle) + segment(middle, [a, b]);
  };
  return (
    "M" +
    points[0].join(" ") +
    points
      .slice(1)
      .map((end, i) => segment(points[i], end))
      .join("")
  );
}
const ridges = [
  ridge(
    [
      [0, 63],
      [65, 40],
      [95, 44],
      [145, 22],
      [183, 34],
      [244, 49],
      [276, 40],
      [305, 43],
      [362, 66],
      [410, 64],
      [488, 37],
      [526, 53],
      [590, 38],
      [651, 18],
      [686, 32],
      [760, 51],
    ],
    17,
  ),
  ridge(
    [
      [0, 65],
      [73, 38],
      [119, 49],
      [142, 42],
      [178, 54],
      [212, 43],
      [247, 58],
      [267, 55],
      [298, 64],
      [327, 62],
      [361, 73],
      [400, 71],
      [454, 61],
      [496, 65],
      [542, 46],
      [571, 52],
      [636, 29],
      [667, 40],
      [731, 55],
      [760, 51],
    ],
    27,
  ),
  ridge(
    [
      [0, 34],
      [52, 19],
      [92, 28],
      [135, 47],
      [158, 45],
      [210, 66],
      [240, 62],
      [282, 73],
      [320, 76],
      [412, 77],
      [495, 67],
      [515, 70],
      [548, 66],
      [601, 49],
      [639, 58],
      [680, 39],
      [760, 57],
    ],
    32,
  ),
  ridge(
    [
      [0, 54],
      [47, 35],
      [86, 43],
      [109, 57],
      [145, 61],
      [177, 74],
      [222, 77],
      [401, 78],
      [514, 76],
      [557, 71],
      [593, 73],
      [664, 56],
      [698, 35],
      [738, 26],
      [760, 33],
    ],
    87,
  ),
];
function shine(seed: number, x: number, width: number, n: number) {
  const random = noise(seed);
  let lines = "";
  for (let i = 0; i < n; i++) {
    const f = random(),
      y = 78 + f * 36;
    const a = x + (random() - 0.5) * width * (1 - 0.34 * f);
    const w = random() * Math.min(48, width * 0.25) * (1 - 0.7 * f) + 1;
    lines +=
      "M" +
      (a - w / 2).toFixed(1) +
      " " +
      y.toFixed(1) +
      "l" +
      w.toFixed(1) +
      " -.15";
  }
  return lines;
}
const glints = shine(23, 395, 79, 76),
  water = shine(147, 380, 684, 121),
  wake = shine(24, 0, 18, 17);
const birds = "M0 0Q5 -2 8 2Q10 -3 18 -3Q11 -1 8 4Q5 0 0 0";

export const PauseScene = memo(function PauseScene({
  compact,
  progress,
}: {
  compact: boolean;
  progress?: number;
}) {
  const x =
    progress === undefined
      ? 343
      : (compact ? 318 : 252) + (compact ? 129 : 252) * Math.min(1, progress);
  return (
    <svg
      className="rest-painting"
      aria-hidden="true"
      viewBox={compact ? "252 0 268 120" : "0 0 760 120"}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient id="ink-mist">
          {[
            [0, 0],
            [0.15, 0.66],
            [0.32, 0.95],
            [0.5, 1],
            [0.7, 0.9],
            [0.87, 0.63],
            [1, 0],
          ].map(([p, a]) => (
            <stop key={p} offset={p} stopColor="white" stopOpacity={a} />
          ))}
        </linearGradient>
        <mask id="ink-feather">
          <path fill="url(#ink-mist)" d="M0 0H760V120H0Z" />
        </mask>
        <linearGradient id="ink-moon" x2="0" y2="1">
          <stop stopColor="var(--gold-sky)" />
          <stop offset="1" stopColor="var(--gold-water)" stopOpacity=".3" />
        </linearGradient>
        <linearGradient id="ink-pool" x2="0" y2="1">
          <stop stopColor="var(--water)" stopOpacity=".44" />
          <stop offset=".68" stopColor="var(--water)" stopOpacity=".08" />
          <stop offset="1" stopColor="var(--water)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ink-forest" x1=".35" x2=".4" y2="1">
          <stop stopColor="var(--peak)" />
          <stop offset="1" stopColor="var(--far)" />
        </linearGradient>
      </defs>
      <g mask="url(#ink-feather)">
        <g className="rest-sun">
          <circle cx="395" cy="44" r="33" fill="url(#ink-moon)" />
          <path
            d="M359 44A36 36 0 0 1 431 44"
            stroke="var(--gold-sky)"
            opacity=".72"
            strokeWidth=".7"
            fill="none"
          />
        </g>
        <g className="rest-hills">
          {ridges.map((d, i) => (
            <g key={i}>
              <path
                d={d + "V78H0Z"}
                fill={
                  [
                    "var(--far)",
                    "var(--middle)",
                    "url(#ink-forest)",
                    "var(--peak)",
                  ][i]
                }
                opacity={[0.35, 0.66, 0.9, 0.88][i]}
              />
              <path
                d={d}
                fill="none"
                stroke="var(--gold-water)"
                opacity={0.38 + i * 0.09}
                strokeWidth={i === 3 ? 0.95 : 0.68}
              />
            </g>
          ))}
          <path
            d="M95 59Q195 57 288 63T472 60L371 66L290 65Z M435 56L515 50L566 49L533 53Z M114 41L189 43L263 41L198 45Z"
            fill="var(--paper)"
            opacity=".64"
          />
        </g>
        <path d="M0 77H760V118H0Z" fill="url(#ink-pool)" />
        <path d={water} stroke="var(--water)" opacity=".42" strokeWidth=".6" />
        <path
          d="M0 77H760M74 86H158M513 84H691M185 96H310"
          stroke="var(--gold-water)"
          strokeWidth=".65"
        />
        <path
          className="rest-glints"
          d={glints}
          stroke="var(--gold-water)"
          strokeLinecap="round"
          strokeWidth="1.05"
        />
        <g transform={"translate(" + x + " 0)"}>
          <g className="rest-boat">
            <path
              d={wake}
              stroke="var(--sail)"
              opacity=".67"
              transform="translate(0 62) scale(1 .4)"
            />
            <path
              d="M-52 92H25M-33 94H8"
              stroke="var(--gold-water)"
              strokeWidth=".75"
            />
            <path
              d="M-22 87Q-9 91 19 87L15 91L-13 92Q-18 91 -22 87M-12 88L-10 84L-5 84L-2 89"
              fill="var(--hull)"
            />
            <path
              d="M-1 89V53M-4 88L-1 64"
              stroke="var(--hull)"
              strokeWidth=".9"
            />
            <path d="M0 55Q16 65 13 84L0 85Q3 69 0 55" fill="var(--sail)" />
            <path
              d="M1 64L8 66M1 70L12 72M1 76H14M0 81L14 80"
              stroke="var(--hull)"
              opacity=".74"
              strokeWidth=".65"
            />
          </g>
        </g>
        <g className="rest-birds" fill="var(--peak)">
          <path
            d={birds}
            transform="translate(306 28) rotate(-12) scale(.74)"
          />
          <path d={birds} transform="translate(326 20) rotate(-4) scale(.54)" />
          <path d={birds} transform="translate(339 24) rotate(6) scale(.36)" />
        </g>
      </g>
    </svg>
  );
});
