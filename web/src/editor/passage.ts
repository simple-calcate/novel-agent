import type { ChangeSet, Text } from "@codemirror/state";
import { count, number } from "../host/text";
import { proseLine } from "./notation";

type Span = { from: number; to: number };

// Keep source coordinates, not another log of keystrokes. Map unchanged
// ranges through every transaction, even a paste in the middle of a name.
export function mapWritten(
  ranges: Span[],
  delta: ChangeSet,
  authored: boolean,
) {
  const kept: Span[] = [];
  let index = 0;
  delta.iterGaps((a, b, length) => {
    while (index < ranges.length && ranges[index].to <= a) index++;
    for (let i = index; i < ranges.length && ranges[i].from < a + length; i++) {
      const r = ranges[i];
      kept.push({
        from: b + Math.max(0, r.from - a),
        to: b + Math.min(length, r.to - a),
      });
    }
  });
  if (authored)
    delta.iterChangedRanges((_a, _b, from, to) => {
      if (from < to) kept.push({ from, to });
    });
  const merged: Span[] = [];
  for (const range of kept.sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && last.to >= range.from) last.to = Math.max(last.to, range.to);
    else merged.push(range);
  }
  return merged;
}

function details() {
  return {
    characters: new Map<string, number>(),
    guesses: new Map<string, number>(),
    sentences: 0,
    longest: 0,
    questions: 0,
    quotes: 0,
    quoted: 0,
    words: 0,
    paragraphs: 0,
  };
}
type Details = ReturnType<typeof details>;
function add(map: Map<string, number>, key: string, n = 1) {
  map.set(key, (map.get(key) ?? 0) + n);
}

// Only infer a repeated phrase in a subject position. It is shown as a
// literal occurrence count, never promoted to a character or a story fact.
const subject =
  /(?:^|[。！？“”「」…，,：:；—]\s*)([\p{Script=Han}]{2,3}?)(?=说道|说[着完了，。：“]|问[了道，。：“]|答[道应了，。：“]|笑[了着道，。]|喊|低声|轻声|开口|小声|喃喃|抬头|回头|摇头|点头|转身|望着|推开|皱眉|走进|走到|接过|看着|看见|停下|沉默|叹了|站在|伸手|起身|拿起|道[：“])/gu;
const unlikely =
  /^(?:我们|你们|他们|她们|大家|有人|无人|没人|一个|自己|只是|终于|忽然|突然|这时|那人|那时|不禁|轻轻|缓缓|默默|低头|抬头|转身|回头|又|也|却|正|就|还|便|才|再|不|他|她|我|你|只|在|从|那|这)/u;

function analyze(doc: Text, ranges: Span[], names: Iterable<string>) {
  const data = details();
  const lexicon = new Map<string, string[]>();
  for (const name of new Set(names)) {
    const key = name.trim();
    if (!key || key.length > 48) continue;
    const group = lexicon.get(key[0]) ?? [];
    group.push(key);
    lexicon.set(key[0], group);
  }
  for (const values of lexicon.values())
    values.sort((a, b) => b.length - a.length);
  const paragraphs = new Set<number>();
  const excerpts: string[] = [];
  for (const r of ranges) {
    let at = r.from;
    while (at < r.to) {
      const line = doc.lineAt(at);
      const body = proseLine(line.text);
      const value = body?.slice(at - line.from, r.to - line.from).trim();
      at = line.to + 1;
      if (!value) continue;
      excerpts.push(value);
      paragraphs.add(line.number);
      data.words += count(value);
      for (let i = 0; i < value.length;) {
        const found = lexicon
          .get(value[i])
          ?.find((name) => value.startsWith(name, i));
        if (found) add(data.characters, found);
        i += found?.length ?? 1;
      }
      for (const m of value.matchAll(subject)) {
        if (!unlikely.test(m[1])) add(data.guesses, m[1]);
      }
      for (const m of value.matchAll(
        /“([^“”]+)”|「([^「」]+)」|『([^『』]+)』|"([^"]+)"/gu,
      )) {
        const length = count(m[0].slice(1, -1));
        if (length) {
          data.quotes++;
          data.quoted += length;
        }
      }
      for (const m of value.matchAll(/[^。！？!?]+[。！？!?]+/gu)) {
        const length = count(m[0]);
        if (length < 2) continue;
        data.sentences++;
        if (/[?？]/u.test(m[0])) data.questions++;
        data.longest = Math.max(data.longest, length);
      }
    }
  }
  // Require independent evidence from more than one phrase. Never display
  // the surrounding sentences or names solely from a thought or card.
  const choices = [...data.guesses]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  data.guesses.clear();
  for (const [key] of choices) {
    let times = 0;
    for (const text of excerpts) {
      let start = 0;
      for (;;) {
        const pos = text.indexOf(key, start);
        if (pos < 0) break;
        times++;
        start = pos + key.length;
      }
    }
    data.guesses.set(key, times);
  }
  data.paragraphs = paragraphs.size;
  return data;
}

export type Observation = {
  kind: "characters" | "dialogue" | "sentences" | "paragraphs";
  text: string;
};
export function observations(pieces: Details[]) {
  const combined = details();
  for (const p of pieces) {
    for (const [name, n] of p.characters) add(combined.characters, name, n);
    for (const [name, n] of p.guesses) add(combined.guesses, name, n);
    combined.sentences += p.sentences;
    combined.longest = Math.max(combined.longest, p.longest);
    combined.questions += p.questions;
    combined.quotes += p.quotes;
    combined.quoted += p.quoted;
    combined.words += p.words;
    combined.paragraphs += p.paragraphs;
  }
  const d = combined;
  const facts: Observation[] = [];
  function fact(kind: Observation["kind"], text: string) {
    facts.push({ kind, text });
  }
  const cast = [...d.characters].sort((a, b) => b[1] - a[1]);
  const most = cast[0]?.[1] ?? 0;
  const tied = cast.filter(([, n]) => n === most);
  if (most >= 3 && tied.length <= 2 && tied.every(([s]) => s.length <= 12)) {
    fact(
      "characters",
      tied.length === 1
        ? "写到最多的人物是" + tied[0][0] + "，共 " + number(most) + " 次"
        : tied[0][0] + "和" + tied[1][0] + "各出现了 " + number(most) + " 次",
    );
  } else if (!cast.length) {
    const repeated = [...d.guesses].sort((a, b) => b[1] - a[1])[0];
    if (repeated?.[1] >= 3)
      fact(
        "characters",
        "「" + repeated[0] + "」在这段里出现了 " + number(repeated[1]) + " 次",
      );
  }
  if (cast.length >= 3)
    fact("characters", "这次写到了 " + number(cast.length) + " 位人物");
  if (d.quotes >= 2)
    fact(
      "dialogue",
      "有 " +
        number(d.quotes) +
        " 处引语，约占正文的 " +
        Math.round((d.quoted / d.words) * 100) +
        "%",
    );
  if (d.questions >= 2)
    fact("sentences", "写下了 " + number(d.questions) + " 个问句");
  if (d.sentences >= 3 && d.longest >= 12)
    fact(
      "sentences",
      "这 " +
        number(d.sentences) +
        " 句里，最长的一句有 " +
        number(d.longest) +
        " 字",
    );
  if (d.paragraphs >= 3)
    fact("paragraphs", "这一回写了 " + number(d.paragraphs) + " 段");
  return facts;
}

type Chapter = { ranges: Span[]; details: Details };
// Only the active chapter points into the editor's existing immutable
// document. On navigation the outgoing chapter keeps counts and ranges.
export class Passage {
  private chapters = new Map<string, Chapter>();
  private active?: { chapter: Chapter; doc: Text };
  private dirty = false;
  private names?: () => Iterable<string>;
  bind(names: () => Iterable<string>) {
    this.names = names;
  }
  track(id: string, after: Text, delta: ChangeSet, authored: boolean) {
    let chapter = this.chapters.get(id);
    if (!chapter) {
      if (!authored) return;
      chapter = { ranges: [], details: details() };
      this.chapters.set(id, chapter);
    }
    if (this.active && this.active.chapter !== chapter) this.finish();
    chapter.ranges = mapWritten(chapter.ranges, delta, authored);
    this.active = { chapter, doc: after };
    this.dirty = true;
  }
  private evaluate() {
    if (this.active && this.dirty) {
      const { chapter, doc } = this.active;
      chapter.details = analyze(doc, chapter.ranges, this.names?.() ?? []);
      this.dirty = false;
    }
  }
  finish() {
    this.evaluate();
    this.active = undefined;
  }
  facts() {
    this.evaluate();
    return observations([...this.chapters.values()].map((ch) => ch.details));
  }
  remove(id: string) {
    if (this.active?.chapter === this.chapters.get(id)) this.active = undefined;
    this.chapters.delete(id);
  }
  clear() {
    this.chapters.clear();
    this.active = undefined;
    this.dirty = false;
  }
}
