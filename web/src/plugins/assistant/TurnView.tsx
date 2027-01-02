import { memo, useRef, useLayoutEffect, type RefObject } from "react";
import { Check, LoaderCircle, ListChecks, Puzzle } from "lucide-react";
import { backendName, type Installed } from "./plugins/session";
import type { Props } from "../../host/studio";
import type { Model } from "./connection";
import type { Target, WorkView } from "./agents/routing";
import type { FollowPage } from "./follow/commands";
import type { DisplayReply } from "./rhythm";
import type { Suggestion, Place } from "./tools";
import { WorkLog } from "./agents/Work";
import { Answer, Proposal } from "./Draft";
import {
  personOffer,
  type LocalDesignTurn,
  type Offer,
} from "./portrait/designer";
import { same, original, type Profile } from "./portrait/profile";
import { Fitting } from "./portrait/Fitting";
import { Cast } from "./portrait/Shelf";
import {
  Illustration,
  type Canvas,
  type Reference,
} from "./portrait/Illustration";

export type Turn = LocalDesignTurn & {
  installed?: Installed;
  designing: boolean;
  id: string;
  question: string;
  answer?: string;
  error?: string;
  uses: string[];
  drafts: Suggestion[];
  place?: Place;
  work?: WorkView;
  archived?: string;
  resolving?: boolean;
  follow?: FollowPage;
  feedback?: string;
  display?: Pick<DisplayReply, "scope" | "change">;
};

type Actions = {
  plugins: () => void;
  direct: (target: Target) => void;
  handle: (job: string, action: "stop" | "retry", answer?: string) => void;
  rememberAnswer: (text: string) => void;
  quote: (source: string, label: "原问" | "答复") => void;
  openPanel: (page?: FollowPage) => void;
  preview: (offer: Offer, question: string, excerpt?: string) => void;
  edit: (p: Profile) => void;
  prompt: (question: string, label: string) => void;
  undoDisplay: () => void;
  shelf: () => void;
  wear: (p: Profile) => void;
  save: (p: Profile) => void;
  undoWear: () => void;
  draw: (canvas: Canvas | Reference) => void;
};

// A long conversation should not be redrawn for each keystroke. Event
// handlers still need the *current* selection, draft and access settings.
export function useTurnActions(actions: Actions) {
  const ref = useRef(actions);
  useLayoutEffect(() => {
    ref.current = actions;
  });
  return ref;
}

export const TurnView = memo(function TurnView({
  studio,
  model,
  turn,
  actions,
  project,
  canUndoDisplay,
  designing,
  locked,
  worn,
  saved,
  canUndoWear,
}: Props & {
  model: Model;
  turn: Turn;
  actions: RefObject<Actions>;
  project: boolean;
  canUndoDisplay: boolean;
  designing: boolean;
  locked: boolean;
  worn: boolean;
  saved: boolean;
  canUndoWear: boolean;
}) {
  return (
    <section data-turn={turn.id} className="conversation-turn">
      <p className="author-question">{turn.question}</p>
      {turn.resolving && <span className="assistant-wait">正在整理话题…</span>}
      {turn.archived && (
        <div className="topic-quote">
          <button
            type="button"
            className="link"
            onClick={() => actions.current.quote(turn.question, "原问")}
          >
            引用原问
          </button>
          {turn.answer && (
            <button
              type="button"
              className="link"
              onClick={() => actions.current.quote(turn.answer!, "答复")}
            >
              引用答复
            </button>
          )}
        </div>
      )}
      {turn.work && (
        <WorkLog
          work={turn.work}
          quote={{
            question: turn.question,
            answer: turn.answer,
            put: (source, label) => actions.current.quote(source, label),
          }}
          guide={(target) => actions.current.direct(target)}
          stop={(job) => actions.current.handle(job, "stop")}
          retry={(job) => actions.current.handle(job, "retry")}
          answer={(job, text) => actions.current.handle(job, "retry", text)}
          details={(job) => (
            <Answer
              studio={studio}
              content={job.answer!}
              place={turn.place}
              follow={(text) => actions.current.rememberAnswer(text)}
            />
          )}
        />
      )}
      {!turn.work && turn.uses.length > 0 && (
        <div className="assistant-steps">
          {turn.uses.map((text, i) => (
            <span key={i}>
              <Check size={13} />
              {text}
            </span>
          ))}
        </div>
      )}
      {turn.drafts.map((item, i) => (
        <Proposal studio={studio} key={i} item={item} />
      ))}
      {turn.note && <p className="tailor-note">{turn.note}</p>}
      {turn.installed && (
        <button
          className="follow-shortcut plugin-receipt"
          type="button"
          onClick={() => actions.current.plugins()}
        >
          <Puzzle size={15} />
          <span>
            已启用「{turn.installed.title}」
            <small>
              {turn.installed.tests} 项测试通过 ·{" "}
              {backendName(turn.installed.backend)} · 管理插件
            </small>
          </span>
        </button>
      )}
      {turn.display && (
        <div className="display-actions">
          {canUndoDisplay && turn.display.change && (
            <button
              className="link"
              type="button"
              onClick={() => actions.current.undoDisplay()}
            >
              撤销设置
            </button>
          )}
          <button
            className="link"
            type="button"
            onClick={() => studio.show({ type: "settings", tab: "writing" })}
          >
            写作偏好
          </button>
        </div>
      )}
      {turn.feedback && <p className="follow-feedback">{turn.feedback}</p>}
      {turn.follow && (
        <button
          className="follow-shortcut"
          type="button"
          onClick={() => actions.current.openPanel(turn.follow)}
        >
          <ListChecks size={14} />
          {turn.follow === "check" ? "查看停笔检查" : "查看创作跟进"}
        </button>
      )}
      {turn.choose === "cast" && project && (
        <Cast
          studio={studio}
          question={turn.question}
          locked={locked}
          pick={(c) =>
            actions.current.preview(
              personOffer(c, turn.question),
              "请「" + c.name + "」来陪写",
              c.text.slice(0, 1800),
            )
          }
        />
      )}
      {turn.choose === "shelf" && (
        <button
          className="link"
          type="button"
          onClick={() => actions.current.shelf()}
        >
          我的搭档
        </button>
      )}
      {turn.offer && (
        <Fitting
          offer={turn.offer}
          locked={locked}
          worn={worn}
          saved={saved}
          wear={() => actions.current.wear(turn.offer!.p)}
          save={
            same(turn.offer.p, original)
              ? undefined
              : () => actions.current.save(turn.offer!.p)
          }
          edit={() => actions.current.edit(turn.offer!.p)}
          undo={canUndoWear ? () => actions.current.undoWear() : undefined}
          extra={
            model.endpoint &&
            (model.painter || turn.excerpt) && (
              <Illustration
                model={model}
                excerpt={turn.excerpt}
                p={turn.offer.p}
                disabled={locked}
                draw={(canvas) => actions.current.draw(canvas)}
              />
            )
          }
        />
      )}
      {turn.answer && (
        <Answer
          studio={studio}
          content={turn.answer}
          follow={(text) => actions.current.rememberAnswer(text)}
          place={turn.drafts.length ? undefined : turn.place}
        />
      )}
      {turn.error && (
        <div className="connection-error" role="alert">
          {turn.error}{" "}
          <button
            className="link"
            onClick={() => actions.current.prompt(turn.question, "讨论写作")}
          >
            重新编辑
          </button>
        </div>
      )}
      {designing && (
        <span className="assistant-wait">
          <LoaderCircle className="spin" size={14} />
          正在想…
        </span>
      )}
    </section>
  );
});
