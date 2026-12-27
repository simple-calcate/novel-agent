import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import type { Profile, Scene } from "./portrait/profile";
import type { DesignTurn } from "./portrait/designer";
export interface MessageView extends DesignTurn {
  id: string;
  question: string;
  answer?: string;
  error?: string;
  uses: string[];
  drafts: number;
}
export interface ConversationView {
  live: Profile;
  scene: Scene;
  session: string;
  book: string;
  model: string;
  theme: "night" | "paper";
  disabled: boolean;
  waiting: boolean;
  review: boolean;
  scope: string;
  turns: MessageView[];
}
export type DesktopAction = {
  type: "ready" | "closed" | "stop" | "return" | "ask" | "wear";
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
