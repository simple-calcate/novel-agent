import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { WritingBuffer } from "../../../editor/buffer";
import { Egret } from "../Egret";
import { movement, type Profile, type Scene, type Motion } from "./profile";
import "./avatar.css";

const outline = "#302c3c";
const gold = "#f9d078";
const paper = "#fff6dc";
function lightness(hex: string) {
  const c = parseInt(hex.slice(1), 16);
  return (c >> 16) * 0.299 + ((c >> 8) & 255) * 0.587 + (c & 255) * 0.114;
}
function Star({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${s})`}
      d="M0 -6 Q.8 -1 5 0Q.8 1 0 6Q-.8 1 -5 0Q-.8 -1 0 -6Z"
      fill={gold}
      stroke="none"
    />
  );
}
function Ornament({ p }: { p: Profile }) {
  switch (p.ornament) {
    case "moon":
      return (
        <g transform="translate(88 37) rotate(26)" strokeWidth="1.4">
          <path
            fill={gold}
            d="M3 -9C-12 -11 -12 11 3 9Q9 8 10 2C3 8 -4 0 3 -9Z"
          />
          <Star x={7} y={-5} s={0.74} />
          <path d="M2 10V20" fill="none" stroke="#d59a57" />
          <path d="M2 16 5 21 2 26 -1 21Z" fill={gold} />
        </g>
      );
    case "flower":
      return (
        <g transform="translate(90 37) rotate(20)" strokeWidth="1.25">
          <path d="M-2 6Q-2 17 6 20L7 5M2 3Q7 13 12 14L10 1" fill={p.cloth} />
          {[0, 72, 144, 216, 288].map((a) => (
            <path
              key={a}
              transform={`rotate(${a})`}
              d="M0 2C-14 -9 -3 -14 0 -9C4 -14 13 -8 0 2Z"
              fill="#ffb8a9"
            />
          ))}
          <circle r="3.5" fill={gold} />
        </g>
      );
    case "crown":
      return (
        <g transform="translate(64 25) rotate(5)">
          <path
            d="M-12 1 -16 -15 -6 -9 0 -20 7 -9 16 -15 12 1Q0 4 -12 1Z"
            fill={gold}
          />
          <path
            d="M-10 -3Q0 -1 10 -3"
            fill="none"
            stroke="#c2773f"
            strokeWidth="2"
          />
          <circle cy="-8" r="3" fill={p.cloth} strokeWidth="1.3" />
        </g>
      );
    case "ribbon":
      return (
        <g transform="translate(88 31) rotate(26)">
          <path
            d="M0 0Q-20 -16 -16 5Q-16 10 0 0Q10 14 15 7Q19 -10 14 -8L0 0Z"
            fill={p.cloth}
          />
          <circle r="4" fill={gold} strokeWidth="1.5" />
        </g>
      );
    case "hat":
      return (
        <g transform="translate(60 26) rotate(-8)">
          <path
            d="M-26 1Q-31 -13 -10 -20Q10 -24 21 -5L25 6Q-5 9 -26 1Z"
            fill={p.cloth}
          />
          <path d="M-33 -2Q-9 7 31 3Q37 5 32 10Q-9 16 -34 3Z" fill={p.cloth} />
          <Star x={12} y={-6} />
        </g>
      );
    case "headphones":
      return (
        <g fill={p.cloth}>
          <path d="M23 56C18 1 107 1 105 56" fill="none" strokeWidth="5" />
          <rect x="13" y="49" width="15" height="26" rx="7" />
          <rect x="100" y="49" width="15" height="26" rx="7" />
          <Star x={108} y={62} s={0.8} />
        </g>
      );
    default:
      return null;
  }
}
type Paint = { p: Profile; fur: string; dress: string };
function Ears({ p, fur }: Paint) {
  const inner = lightness(p.coat) < 115 ? "#be8381" : "#ffa996";
  function ear(right: boolean) {
    switch (p.form) {
      case "rabbit":
        return (
          <g transform={right ? "rotate(8 42 30)" : "rotate(-16 42 30)"}>
            <path d="M33 40C15 -5 44 -10 49 15L51 32Z" fill={fur} />
            <path
              d="M37 34Q26 10 36 8Q43 7 45 31Z"
              fill={inner}
              stroke="none"
            />
          </g>
        );
      case "dog":
        return (
          <g>
            <path d="M41 31Q24 14 13 42Q0 70 16 73Q25 74 33 53Z" fill={fur} />
            <path
              d="M35 36Q26 58 14 70Q27 76 33 49Z"
              fill="#321833"
              stroke="none"
              opacity=".25"
            />
          </g>
        );
      case "fox":
      case "cat":
        return (
          <g>
            <path
              d={
                p.form === "fox"
                  ? "M24 54Q8 25 17 6Q39 9 51 33Z"
                  : "M24 52Q14 28 21 13Q24 8 49 30Z"
              }
              fill={p.coat}
            />
            <path
              d={
                p.form === "fox"
                  ? "M27 42Q20 28 21 16Q32 21 41 33Z"
                  : "M28 40Q23 32 25 20Q33 24 40 34Z"
              }
              fill={inner}
              stroke="none"
            />
            <path
              d="M26 42L25 32L32 37L32 32L38 39"
              fill={paper}
              stroke="none"
              opacity=".75"
            />
          </g>
        );
      case "dragon":
        return (
          <g>
            <path
              d="M37 33Q23 31 19 12Q20 5 26 11L31 18L33 7Q36 1 40 8L40 21L48 29Z"
              fill={gold}
            />
            <path d="M34 35Q29 39 10 29Q11 50 27 51Z" fill={fur} />
            <path
              d="M34 35Q24 44 14 35"
              fill="none"
              stroke="#315660"
              strokeWidth="1.6"
            />
          </g>
        );
      case "spirit":
        return <path d="M36 42Q15 42 8 27Q6 54 27 56Z" fill={p.cloth} />;
      default:
        return null;
    }
  }
  return (
    <>
      {ear(false)}
      <g transform="translate(128 0) scale(-1 1)">
        <g className="doll-ear">{ear(true)}</g>
      </g>
    </>
  );
}
function Tail({ p, fur }: Paint) {
  if (p.form === "rabbit")
    return <circle className="doll-tail" cx="94" cy="97" r="12" fill={paper} />;
  if (p.form === "fox" || p.form === "dog")
    return (
      <g className="doll-tail">
        <path
          d="M80 92Q92 92 99 77Q111 60 121 65Q116 68 120 87Q123 120 75 108Z"
          fill={fur}
        />
        <path
          d="M100 78Q111 60 120 65Q116 70 119 89L109 83L108 89Z"
          fill={paper}
          stroke="none"
        />
        <path
          d="M83 105Q113 108 117 88"
          strokeWidth="4"
          stroke="#47253a"
          opacity=".15"
          fill="none"
        />
      </g>
    );
  if (p.form === "cat" || p.form === "dragon")
    return (
      <g className="doll-tail">
        <path d="M80 104C135 112 101 67 118 70" strokeWidth="14" fill="none" />
        <path
          d="M80 104C135 112 101 67 118 70"
          stroke={p.coat}
          strokeWidth="9"
          fill="none"
        />
        {p.form === "dragon" ? (
          <path
            d="M115 76Q102 59 117 51Q113 59 125 55Q126 66 115 76Z"
            fill={gold}
          />
        ) : (
          <path
            d="M108 81L115 80M108 88L116 87"
            stroke={gold}
            strokeWidth="3"
          />
        )}
      </g>
    );
  return null;
}
function BackHair({ p, fur }: Paint) {
  return (
    <g>
      {p.hair === "bun" && (
        <>
          <circle fill={fur} cx="64" cy="21" r="17" />
          <path d="M41 22L90 16" stroke={gold} strokeWidth="4" />
          <path d="M78 16Q76 9 88 7L96 13Z" fill={gold} />
        </>
      )}
      {p.hair === "pony" && (
        <g className="doll-tail">
          <path
            fill={fur}
            d="M77 28Q112 9 114 49Q109 93 122 90Q113 108 93 94L82 60Z"
          />
          <path
            d="M94 29Q106 30 105 57"
            stroke="#fff"
            opacity=".26"
            fill="none"
          />
          <path d="M84 28L99 14L95 33L114 38L88 45Z" fill={p.cloth} />
        </g>
      )}
      {p.hair !== "short" && (
        <path
          fill={fur}
          d={
            p.hair === "long"
              ? "M22 49C15 68 32 88 10 100Q33 114 51 95L74 103Q109 116 118 99C93 87 111 59 103 45Z"
              : "M24 49Q12 78 23 87Q42 97 64 88Q92 94 106 84Q100 73 104 48Z"
          }
        />
      )}
    </g>
  );
}
function Fringe({ p, fur }: Paint) {
  return (
    <g fill={fur}>
      <path
        d={
          p.hair === "short"
            ? "M23 67Q14 43 31 31Q28 26 25 24L44 24Q61 10 82 23L97 20L93 28Q116 38 103 71L91 57L85 42L77 48L75 38Q61 51 47 51L52 43L36 51L32 64Z"
            : "M22 65C10 41 28 17 53 20Q61 14 67 20C94 16 115 36 103 67L95 71Q95 51 77 37Q72 46 60 49L65 37Q52 50 35 50L30 70Z"
        }
      />
      {p.hair === "long" && (
        <>
          <path d="M29 49Q38 67 29 86Q47 77 35 45M95 45Q83 70 99 87Q93 67 101 50" />
        </>
      )}
      <path
        d="M34 38Q39 32 46 31M52 29L57 28M84 30L90 35"
        fill="none"
        stroke="white"
        opacity=".35"
        strokeWidth="3.2"
      />
    </g>
  );
}

function Face({ p }: { p: Profile }) {
  const human = p.form === "human",
    ink =
      human || lightness(p.coat) > 116 || p.form === "fox"
        ? outline
        : "#ffe6c0";
  const eye = (right: boolean) => (
    <g transform={right ? "translate(128 0) scale(-1 1)" : undefined}>
      <ellipse
        fill="#fb8880"
        opacity={p.face === "shy" ? 0.86 : 0.59}
        cx="37"
        cy="71"
        rx={p.face === "shy" ? 9 : 6}
        ry="3.3"
        stroke="none"
      />
      <g className="doll-eyes">
        <ellipse
          cx="45"
          cy="60"
          rx="6"
          ry={p.face === "cool" ? 5.7 : 8}
          fill={p.eyes}
          strokeWidth="2.1"
        />
        <ellipse
          cx="45"
          cy="59"
          rx="3.6"
          ry={p.face === "cool" ? 4 : 5.7}
          fill="#241f32"
          stroke="none"
        />
        <circle cx="43" cy="56.6" r="2.15" fill="white" stroke="none" />
        <circle cx="47" cy="64" r=".95" fill={paper} stroke="none" />
        <path
          d={
            p.face === "cool"
              ? "M36 53L51 56"
              : "M36 52Q41 55 44 52Q51 52 51 58"
          }
          fill="none"
          stroke={ink}
          strokeWidth="2.8"
        />
      </g>
      <path
        className="doll-lid"
        d={p.face === "merry" ? "M39 61Q44 53 51 61" : "M38 59Q44 66 51 60"}
        stroke={ink}
        strokeWidth="2.9"
        fill="none"
      />
    </g>
  );
  return (
    <>
      {eye(false)}
      {eye(true)}
      {p.form !== "human" && p.form !== "spirit" && (
        <path
          d="M61 66Q64 64 67 66L64 69Z"
          fill="#9e5052"
          stroke={ink}
          strokeWidth="1.2"
        />
      )}
      <path
        d={
          p.face === "merry"
            ? "M58 69Q64 70 70 69Q68 82 58 69Z"
            : human
              ? "M60 70Q64 73 68 70"
              : "M57 71Q61 75 64 70Q67 75 71 71"
        }
        stroke={ink}
        strokeWidth="2.2"
        fill={p.face === "merry" ? "#ee9282" : "none"}
      />
      <ellipse
        className="doll-mouth"
        cx="64"
        cy="72"
        rx="4"
        ry="3.3"
        fill="#ed8b80"
        strokeWidth="1.6"
      />
      {p.glasses && (
        <g
          stroke={lightness(p.coat) > 110 || human ? outline : "#ffcf85"}
          fill="none"
          strokeWidth="2.8"
        >
          <circle cx="44" cy="60" r="13.5" />
          <circle cx="84" cy="60" r="13.5" />
          <path d="M58 59Q64 55 70 59M31 56L23 51M97 56L104 51" />
          <path
            d="M35 59Q35 54 39 53M75 59Q75 54 79 53"
            stroke="white"
            opacity=".7"
            strokeWidth="1.8"
          />
        </g>
      )}
    </>
  );
}
function Body({ p, fur, dress }: Paint) {
  const robe = p.wear === "robe",
    suit = p.wear === "suit",
    cloak = ["stars", "cloak"].includes(p.wear);
  const clothed = robe || suit || cloak;
  const paw = p.form === "human" ? p.skin : p.coat;
  return (
    <g>
      <g fill={p.form === "human" ? outline : fur}>
        <ellipse cx="49" cy="110" rx="11" ry="6" />
        <ellipse cx="79" cy="110" rx="11" ry="6" />
      </g>
      <path
        d="M42 75Q31 88 36 106Q53 115 92 107Q97 88 86 75Z"
        fill={clothed ? dress : fur}
      />
      {clothed ? (
        <g>
          <path d="M46 79L65 103L81 79Z" fill={paper} strokeWidth="1.6" />
          {robe && (
            <>
              <path
                d="M50 84L63 98L81 78M81 88L65 105L65 109"
                fill="none"
                strokeWidth="3"
                stroke={gold}
              />
              <path
                d="M39 101Q67 105 90 100L91 106Q67 111 38 106Z"
                fill={p.cloth}
              />
              <circle cx="64" cy="105" r="3.4" fill={gold} strokeWidth="1.1" />
            </>
          )}
          {suit && (
            <path
              fill="#b96645"
              d="M59 84L68 84L65 92L68 99L64 103L60 99L63 92Z"
              strokeWidth="1.4"
            />
          )}
        </g>
      ) : (
        <ellipse
          cx="64"
          cy="95"
          rx="15"
          ry="13"
          fill={paper}
          opacity=".8"
          stroke="none"
        />
      )}
      {cloak && (
        <g>
          <path
            d="M37 74Q31 88 17 102Q27 112 48 106L63 88L78 106Q96 112 111 103Q94 91 91 74Z"
            fill={dress}
          />
          <path
            d="M20 99Q30 108 46 102L63 85L80 103Q96 107 108 100"
            stroke={gold}
            strokeWidth="2"
            fill="none"
          />
          {p.wear === "stars" && (
            <>
              <Star x={36} y={94} s={1} />
              <Star x={49} y={89} s={0.66} />
              <Star x={87} y={95} />
              <Star x={98} y={100} s={0.55} />
              <Star x={79} y={89} s={0.45} />
            </>
          )}
        </g>
      )}
      {p.wear === "scarf" && (
        <g fill={dress}>
          <path d="M45 78Q25 91 11 85L15 94L10 97Q27 103 45 87Z" />
          <path d="M35 76Q49 84 92 76L92 86Q67 97 34 85Z" />
        </g>
      )}
      {(cloak || p.wear === "scarf") && (
        <circle cx="64" cy="88" r="4.5" fill={gold} strokeWidth="1.6" />
      )}
      <g fill={paw} className="doll-paws">
        <path d="M53 90Q41 88 41 100Q44 109 55 104Q61 98 53 90Z" />
        <g className="doll-hand">
          <path d="M76 90Q86 87 88 99Q85 110 74 104Q68 98 76 90Z" />
          <path
            d="M76 95Q80 91 83 96Q83 101 77 100Z"
            fill="#ed9985"
            stroke="none"
            opacity={p.form === "human" ? 0 : 0.65}
          />
        </g>
      </g>
    </g>
  );
}
function Puppet({ p }: { p: Profile }) {
  const id = useId().replace(/[^a-z0-9]/giu, "");
  const paint = {
    p,
    fur: "url(#fur" + id + ")",
    dress: "url(#dress" + id + ")",
  };
  const human = p.form === "human";
  return (
    <g stroke={outline} strokeWidth="2.65" fill="none">
      <defs>
        {(["fur", "dress"] as const).map((key) => (
          <linearGradient key={key} id={key + id} x1="0" x2=".2" y1="0" y2="1">
            <stop stopColor={key === "fur" ? p.coat : p.cloth} />
            <stop offset=".68" stopColor={key === "fur" ? p.coat : p.cloth} />
            <stop
              offset="1"
              stopColor={key === "fur" ? p.coat : p.cloth}
              stopOpacity=".79"
            />
          </linearGradient>
        ))}
      </defs>
      <Tail {...paint} />
      {human && <BackHair {...paint} />}
      <Body {...paint} />
      <g className="doll-head">
        <Ears {...paint} />
        {human && (
          <g fill={p.skin}>
            <circle cx="24" cy="62" r="8" />
            <circle cx="104" cy="62" r="8" />
          </g>
        )}
        <path
          d={
            p.form === "fox"
              ? "M25 51Q29 25 64 25Q99 25 103 51L111 61L104 62L110 68Q91 85 64 84Q37 85 18 68L24 62L17 61Z"
              : "M22 57C22 33 44 24 64 24C85 24 106 33 106 57C109 79 88 84 64 84C40 84 19 79 22 57Z"
          }
          fill={human ? p.skin : paint.fur}
        />
        {p.form === "fox" && (
          <path
            fill={paper}
            stroke="none"
            d="M22 68Q39 64 54 68Q64 62 74 68Q88 64 106 68Q91 83 64 83Q37 83 22 68Z"
          />
        )}
        {p.form === "dog" && (
          <ellipse cx="64" cy="69" rx="15" ry="12" fill={paper} stroke="none" />
        )}
        {p.form === "cat" && (
          <path
            d="M55 31L58 37M64 29V38M73 31L70 37"
            strokeWidth="3.7"
            opacity=".3"
            stroke={lightness(p.coat) > 110 ? outline : paper}
          />
        )}
        {p.form === "dragon" && (
          <path
            d="M53 33L59 38L64 32L69 38L75 33"
            fill="none"
            stroke={paper}
            strokeWidth="3.6"
          />
        )}
        {p.form === "spirit" && (
          <>
            <path d="M51 26Q55 10 77 9Q67 14 72 26" fill={p.coat} />
            <Star x={57} y={37} />
          </>
        )}
        <path
          d="M26 66Q34 79 65 79Q93 80 103 65C99 87 32 90 26 66Z"
          fill="#5b2e42"
          opacity=".12"
          stroke="none"
        />
        <Face p={p} />
        {human && <Fringe {...paint} />}
        {p.form === "cat" && (
          <path
            d="M28 66L15 63M29 70L16 73M100 66L113 63M99 70L112 73"
            strokeWidth="2.5"
            stroke={lightness(p.coat) > 116 ? outline : "#efbd87"}
          />
        )}
        <Ornament p={p} />
      </g>
    </g>
  );
}

function Prop({ p, motion }: { p: Profile; motion: Motion }) {
  if (motion === "read")
    return (
      <g stroke={outline} strokeWidth="2.1" strokeLinejoin="round">
        <path
          d="M32 84Q49 82 64 90Q81 81 96 84L94 111Q79 110 64 116Q50 111 34 111Z"
          fill={p.cloth}
        />
        <path
          d="M35 80Q49 80 64 87Q79 80 93 80L91 106Q76 105 64 112Q52 105 37 106Z"
          fill={paper}
        />
        <path d="M64 87V111" stroke="#987354" />
        <path
          d="M45 90L58 94M45 96L55 99M72 94L84 89M72 99L82 95"
          stroke="#a88562"
        />
        <path
          className="doll-sheet"
          fill="#f9ecd0"
          d="M64 87Q77 74 88 78L88 101Q74 99 64 112Z"
          stroke="#a88562"
          strokeWidth="1.2"
        />
        <circle
          cx="36"
          cy="99"
          r="6"
          fill={p.form === "human" ? p.skin : p.coat}
        />
        <circle
          cx="92"
          cy="99"
          r="6"
          fill={p.form === "human" ? p.skin : p.coat}
        />
      </g>
    );
  if (motion === "write")
    return (
      <g stroke={outline} strokeWidth="2.1">
        <path d="M31 101L79 98L95 116L24 119Z" fill={paper} />
        <path d="M39 108L52 107M36 113L48 112" stroke="#a17855" />
        <path
          className="doll-ink"
          d="M57 107Q59 103 61 107T65 106T69 106T73 106"
          stroke={p.cloth}
          fill="none"
        />
        <g className="doll-pen">
          <path d="M56 108L59 98L91 65L97 70L65 104Z" fill="#e4ac57" />
          <path d="M56 108L58 101L63 105Z" fill={outline} />
          <path d="M85 72L90 77M81 76L86 81" strokeWidth="3" />
          <ellipse
            cx="73"
            cy="95"
            rx="8"
            ry="7"
            fill={p.form === "human" ? p.skin : p.coat}
          />
        </g>
      </g>
    );
  if (motion === "tea")
    return (
      <g stroke={outline} strokeWidth="2.1" className="doll-cup">
        <path
          fill="none"
          opacity=".72"
          className="doll-steam"
          d="M73 84C67 78 78 75 73 68M81 84C86 80 78 77 82 73"
          stroke="#fff4db"
          strokeWidth="3"
        />
        <path d="M87 89C104 82 100 105 88 100Z" fill={paper} />
        <path d="M59 88L63 104Q75 110 87 104L92 88Z" fill={p.cloth} />
        <ellipse cx="75.5" cy="88" rx="16.5" ry="4" fill={paper} />
        <ellipse
          cx="75.5"
          cy="89"
          rx="12"
          ry="2.3"
          fill="#bf7435"
          stroke="none"
        />
        <Star x={75} y={99} s={0.7} />
        <circle
          cx="60"
          cy="99"
          r="6"
          fill={p.form === "human" ? p.skin : p.coat}
        />
      </g>
    );
  return null;
}

// Use the same articulated figure for previews, the editor, and the second
// window. A practice movement never changes the live companion.
export const Avatar = memo(function Avatar({
  p,
  scene = "idle",
  quiet = false,
}: {
  p: Profile;
  scene?: Scene;
  quiet?: boolean;
}) {
  const motion = movement(p, scene);
  const sleep = motion === "sleep";
  const duration = p.speed === "fast" ? 1.05 : p.speed === "slow" ? 2.9 : 1.78;
  return (
    <svg
      aria-hidden
      viewBox="0 0 128 128"
      className="egret doll"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-figure={p.photo ? "portrait" : p.form}
      data-dark={!p.photo && lightness(p.coat) < 100 ? true : undefined}
      data-motion={motion}
      data-scene={scene}
      data-still={quiet || motion === "still" ? true : undefined}
      style={{ "--beat": duration + "s" } as CSSProperties}
    >
      <ellipse fill="#203c40" cx="64" cy="116" rx="39" ry="4.6" opacity=".16" />
      <g className="doll-body">
        {p.photo ? (
          <g className="doll-head">
            <image
              href={p.photo}
              width="109"
              height="109"
              x="9.5"
              y="7"
              preserveAspectRatio="xMidYMid slice"
              className="doll-photo"
            />
          </g>
        ) : p.form === "egret" ? (
          <>
            <Egret p={p} />
            <g transform="translate(-23 -10) scale(1.4)">
              <Ornament p={p} />
            </g>
          </>
        ) : (
          <Puppet p={p} />
        )}
        <Prop p={p} motion={motion} />
      </g>
      {!quiet && sleep && (
        <g className="doll-zzz" stroke={p.cloth} fill="none" strokeWidth="3.9">
          <path d="M96 24H105L97 33H106M107 8H120L109 19H121" />
        </g>
      )}
      {!quiet && !sleep && scene === "thinking" && (
        <g className="doll-dots" fill={gold} stroke={outline} strokeWidth="1.2">
          <circle cx="99" cy="20" r="2.6" />
          <circle cx="107" cy="14" r="3.1" />
          <circle cx="117" cy="9" r="3.8" />
        </g>
      )}
      {!quiet && !sleep && scene === "greeting" && (
        <g className="doll-stars">
          <Star x={14} y={24} s={1.35} />
          <Star x={111} y={16} />
          <Star x={119} y={27} s={0.7} />
        </g>
      )}
    </svg>
  );
});
export function useScene(
  waiting: boolean,
  reply: string | undefined,
  p: Profile,
  open: boolean,
  buffer?: WritingBuffer,
) {
  const [writing, mark] = useState(false);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!buffer || p.writing === "idle") return;
    // Only the transition into/out of editing changes React state. No
    // text, keys or timestamps are sent to the companion.
    let doc = buffer.view?.state.doc;
    let timer: number | undefined;
    const off = buffer.subscribe(() => {
      const view = buffer.view;
      if (view?.state.doc === doc) return;
      doc = view?.state.doc;
      if (!view?.hasFocus) return;
      if (timer === undefined) mark(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        mark(false);
      }, 3000);
    });
    return () => {
      off();
      window.clearTimeout(timer);
      mark(false);
    };
  }, [buffer, p.writing]);
  const [scene, set] = useState<Scene>("idle");
  const last = useRef(reply);
  const previous = useRef(p);
  useEffect(() => {
    const fresh = reply && last.current !== reply;
    const changed = previous.current !== p || (open && !wasOpen.current);
    wasOpen.current = open;
    last.current = reply;
    previous.current = p;
    if (waiting) {
      set("thinking");
      return;
    }
    if (fresh || changed) {
      set(fresh ? "speaking" : "greeting");
      const handle = window.setTimeout(() => set("idle"), fresh ? 4800 : 2500);
      return () => window.clearTimeout(handle);
    }
    set("idle");
  }, [waiting, reply, p, open]);
  return waiting ? "thinking" : writing && scene === "idle" ? "writing" : scene;
}
