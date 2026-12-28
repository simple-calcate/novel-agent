import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import type { Transcript } from "./transcript";
import type { Profile, Scene } from "./portrait/profile";
import type { WorkView, Activity } from "./agents/routing";
import type { Mode } from "./agents/plan";
import type { DesignTurn } from "./portrait/designer";
export interface MessageView extends DesignTurn {
  id: string;
  question: string;
  answer?: string;
  error?: string;
  uses: string[];
  drafts: number;
  work?: WorkView;
  follow?: "items" | "check";
  feedback?: string;
}
export interface ConversationView extends Transcript {
  conversation: string;
  live: Profile;
  scene: Scene;
  book: string;
  model: string;
  theme: "night" | "paper";
  disabled: boolean;
  waiting: boolean;
  designing: boolean;
  reviewLabel: string;
  reviewAlert: boolean;
  hasBook: boolean;
  active: Activity[];
  received?: { token: string; ok: boolean };
  review: boolean;
  scope: string;
}
export type DesktopAction = {
  type: "ready" | "closed" | "stop" | "return" | "ask" | "wear" | "retry";
  job?: string;
  token?: string;
  mode?: Mode;
  session?: string;
  turn?: string;
  text?: string;
};
export function control(action: string, data?: unknown) {
  return invoke<void>("companion_control", { action, data: data ?? null });
}
export function observe<T>(
  event: string,
  fn: (payload: T) => void,
  onError: (e: unknown) => void,
  registered?: () => void,
) {
  let active = true;
  const subscription = getCurrentWebviewWindow().listen<T>(event, (e) => {
    if (active) fn(e.payload);
  });
  void subscription
    .then(() => {
      if (active) registered?.();
    })
    .catch(onError);
  return () => {
    active = false;
    void subscription.then((off) => off()).catch(() => {});
  };
}
