import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Heart, PenLine, RotateCcw } from "lucide-react";
import { Avatar } from "./Avatar";
import type { Offer } from "./designer";
import {
  anatomy,
  scenes,
  motions,
  movement,
  type Scene,
  type Profile,
} from "./profile";
import "./fitting.css";

// The log keeps previous versions editable. Only animate the ones in view.
let visible: IntersectionObserver | undefined;
export function Vignette({ p, scene }: { p: Profile; scene?: Scene }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = (visible ??= new IntersectionObserver((rows) => {
      for (const row of rows)
        row.target.toggleAttribute("data-paused", !row.isIntersecting);
    }));
    observer.observe(el);
    return () => observer.unobserve(el);
  }, []);
  return (
    <div ref={frame} className="vignette">
      <svg viewBox="0 0 130 130" fill="none" aria-hidden>
        <circle cx="65" cy="65" r="54" fill={p.cloth} opacity=".10" />
        <circle
          cx="65"
          cy="65"
          r="59"
          stroke="currentColor"
          opacity=".22"
          strokeDasharray="195 17 36 11"
          strokeWidth=".9"
        />
        <ellipse
          transform="rotate(-23 65 65)"
          cx="65"
          cy="65"
          rx="70"
          ry="31"
          stroke="currentColor"
          opacity=".38"
          strokeWidth=".7"
        />
        <path
          d="M19 17Q20 25 26 25Q20 26 19 33Q18 26 12 25Q18 24 19 17ZM112 89Q113 96 118 96Q113 97 112 103Q111 97 106 96Q111 96 112 89Z"
          fill="#c99854"
        />
        <circle cx="112" cy="28" r="2.4" fill="currentColor" />
      </svg>
      <Avatar p={p} scene={scene} />
    </div>
  );
}

export function Fitting({
  offer,
  worn,
  saved,
  locked,
  wear,
  save,
  edit,
  undo,
  extra,
}: {
  offer: Offer;
  worn: boolean;
  saved?: boolean;
  locked: boolean;
  wear: () => void;
  save?: () => void;
  edit?: () => void;
  undo?: () => void;
  extra?: ReactNode;
}) {
  const { p, source } = offer;
  const [scene, act] = useState<Scene>("idle");
  return (
    <section className="try-on" aria-label="搭档预览">
      <div className="try-title">
        <Vignette p={p} scene={scene} />
        <div>
          <small>
            {source}
            {source === "本书人物" && p.form === "human"
              ? ""
              : " · " + anatomy(p)}
          </small>
          <h3>{p.name}</h3>
          <p>{p.voice}</p>
        </div>
      </div>
      <div className="scene-switch" role="group" aria-label="试动作">
        {(Object.keys(scenes) as Scene[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === scene}
            aria-label={"试试" + scenes[key]}
            onClick={() => act(key)}
          >
            <span>{scenes[key]}</span>
            <b>{motions[movement(p, key)]}</b>
          </button>
        ))}
      </div>
      <p className="audition">“{p.sample}”</p>
      {p.photo && (
        <small className="book-only">
          画稿以整张图片做动作，换回动画造型可单独动耳朵和尾巴。
        </small>
      )}
      {p.book && !worn && (
        <small className="book-only">
          只在这本书陪写。换上后，名字和口吻会随提问发给模型。
        </small>
      )}
      <div className="fitting-actions">
        {save && (
          <button
            type="button"
            className="love"
            disabled={locked}
            title={saved ? "取消收藏" : "收藏搭档"}
            aria-label={saved ? "取消收藏" : "收藏搭档"}
            aria-pressed={saved}
            onClick={save}
          >
            <Heart size={16} fill={saved ? "currentColor" : "none"} />
          </button>
        )}
        {extra}
        <span style={{ flex: 1 }} />
        {edit && (
          <button type="button" disabled={locked} onClick={edit}>
            <PenLine size={13} />
            继续改
          </button>
        )}
        {worn && undo ? (
          <button type="button" disabled={locked} onClick={undo}>
            <RotateCcw size={13} />
            撤回
          </button>
        ) : null}
        {worn ? (
          <span className="wearing">
            <Check size={14} />
            正在陪写
          </span>
        ) : (
          <button
            type="button"
            className="put-on"
            disabled={locked}
            onClick={wear}
          >
            换上
          </button>
        )}
      </div>
    </section>
  );
}
