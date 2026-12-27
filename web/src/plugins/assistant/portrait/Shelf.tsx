import { useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ImagePlus,
  PenLine,
  Heart,
  ChevronRight,
} from "lucide-react";
import { explain } from "../../../host/bridge";
import { useStudio, type Props } from "../../../host/studio";
import { Vignette } from "./Fitting";
import { Avatar } from "./Avatar";
import { anatomy, original, same, type Profile } from "./profile";
import {
  castOf,
  animatedVersion,
  named,
  personOffer,
  starter,
  exampleFor,
  type Offer,
  type Person,
} from "./designer";
import { thumbnail } from "./wardrobe";
export function Cast({
  studio,
  pick,
  locked,
  question = "",
}: {
  question?: string;
  pick: (person: Person) => void;
  locked: boolean;
} & Props) {
  const refs = studio.buffer.references;
  useSyncExternalStore(refs.subscribe, refs.notes);
  useStudio(studio);
  const [query, write] = useState("");
  const [limit, show] = useState(5);
  const people = castOf(studio);
  const mentioned = named(people, question);
  const matches = query.trim()
    ? people.filter((c) => c.name.includes(query.trim()))
    : mentioned.length
      ? mentioned
      : people;
  if (!people.length)
    return (
      <p className="dress-tip">
        在人物素材或随文思路里写下「@阿照：银发、红衣、性格沉稳」，再来请他陪写。
      </p>
    );
  return (
    <div className="local-cast">
      {(people.length > 5 || !!mentioned.length) && (
        <input
          type="search"
          className="field"
          aria-label="查找书中人"
          placeholder="搜人物名"
          value={query}
          onChange={(e) => {
            write(e.target.value);
            show(5);
          }}
        />
      )}
      {matches.slice(0, limit).map((c, i) => (
        <button
          type="button"
          className="person-row"
          key={i}
          onClick={() => pick(c)}
          disabled={locked}
        >
          <b>{c.name}</b>
          <small>{c.source}</small>
          <ChevronRight size={14} />
          {c.text && <span>{c.text.slice(0, 98)}</span>}
        </button>
      ))}
      {!matches.length && <small>没有找到这个名字。</small>}
      {matches.length > limit && (
        <button type="button" className="link" onClick={() => show(limit + 10)}>
          再看几位
        </button>
      )}
    </div>
  );
}
export function Shelf({
  studio,
  live,
  base,
  saved,
  close,
  show,
  edit,
  save,
}: Props & {
  live: Profile;
  base: Profile;
  saved: Profile[];
  close: () => void;
  show: (offer: Offer, label: string, excerpt?: string) => void;
  edit: (p: Profile, suggestion?: string) => void;
  save: (p: Profile) => void;
}) {
  const { project } = useStudio(studio);
  const [cast, pick] = useState(false);
  const [busy, wait] = useState(false);
  const [error, tell] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const upload = async (f: File) => {
    wait(true);
    tell("");
    try {
      const photo = await thumbnail(f);
      if (file.current)
        show(
          { p: { ...base, photo }, source: "我的画稿" },
          "试试用这张画做头像",
        );
    } catch (e) {
      tell(explain(e));
    } finally {
      wait(false);
    }
  };
  return (
    <div className="conversation wardrobe">
      <button className="link back-chat" type="button" onClick={close}>
        <ArrowLeft size={14} />
        回到对话
      </button>
      <div className="try-title">
        <Vignette p={base} />
        <div>
          <small>{same(live, base) ? "正在陪写" : "上一版试装"}</small>
          <h3>
            {base.name}
            {!same(base, original) && !saved.some((f) => same(f, base)) && (
              <button
                type="button"
                className="link pin-current"
                onClick={() => save(base)}
                aria-label="收藏当前搭档"
                title="收藏当前搭档"
              >
                <Heart size={15} />
              </button>
            )}
          </h3>
          <button className="link" type="button" onClick={() => edit(base)}>
            <PenLine size={14} />
            说说想怎么改
          </button>
        </div>
      </div>
      <button
        type="button"
        className="dress-example"
        onClick={() => edit(base, exampleFor(base))}
      >
        {exampleFor(base)}
        <ArrowUpRight size={15} />
      </button>
      <div className="dress-tools">
        {project && (
          <button
            type="button"
            aria-expanded={cast}
            onClick={() => pick(!cast)}
          >
            <BookOpen size={15} />
            请书中人陪写
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          <ImagePlus size={15} />
          {busy ? "正在载入…" : "导入画稿"}
        </button>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="选择搭档图片"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      {base.photo && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => show(animatedVersion(base), "换回动画造型")}
        >
          试试{base.name}的动画造型
        </button>
      )}
      {error && (
        <p role="alert" className="connection-error">
          {error}
        </p>
      )}
      {cast && (
        <Cast
          studio={studio}
          locked={busy}
          pick={(person) =>
            show(
              personOffer(person),
              "请「" + person.name + "」来陪写",
              person.text.slice(0, 1800),
            )
          }
        />
      )}
      <small className="dress-tip">
        人物原文和图片留在本机。名字、口吻和示例会随提问发给连接的模型。
      </small>
      <h4>我的搭档</h4>
      {[
        starter,
        ...saved
          .filter((p) => !same(p, original))
          .map((p) => ({ p, source: "我的收藏" }) as Offer),
      ].map((offer, i) => {
        const p = offer.p;
        return (
          <div className="saved-pet" key={i}>
            <button
              type="button"
              className="saved-preview"
              aria-label={"试穿" + p.name}
              onClick={() => show(offer, "试试" + p.name)}
            >
              <Avatar p={p} quiet />
              <span>
                <b>{p.name}</b>
                <small>
                  {anatomy(p)} · {p.voice}
                </small>
              </span>
              {same(live, p) && <Check size={13} />}
            </button>
            {i > 0 && (
              <button
                type="button"
                className="save-toggle"
                onClick={() => save(p)}
                title="取消收藏"
                aria-label={"取消收藏" + p.name}
              >
                <Heart fill="currentColor" size={15} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
