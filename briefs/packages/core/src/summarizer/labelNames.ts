import type { Speaker } from "../intent/meetingParts.js";
import { normalizedWords } from "./textNormalizer.js";

/**
 * Speaker labels in text LANA writes (Amendment 9, notes and Find more, both platforms): a bare
 * label (S1, S2 ... as a whole word) becomes the speaker's name when the speaker is named, and
 * "Speaker 1" style text when not. Transcript text and speaker fields (decided by, sources) keep
 * their labels.
 */
export function namesForLabels(text: string, speakers: readonly Speaker[]): string {
  // The model sometimes writes the label out ("Speaker 1") instead of the bare label (S1);
  // both name the same speaker (2026-12-07 demo: "Speaker 1 stated..." while S1 was named).
  return text.replace(/\b(?:S|Speaker\s+)(\d+)\b/gu, (_whole, number: string) => {
    const name = speakers.find((speaker) => speaker.id === `S${number}`)?.name?.trim();
    return name === undefined || name === "" ? `Speaker ${number}` : name;
  });
}

const REPORTING = "stated|said|mentioned|noted|confirmed|agreed|promised|committed|offered|explained|indicated|added";
const WILL = "will|would|shall|can|is going to|are going to|am going to|plans to|needs to|to";

function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * An action title written as narration ("Speaker 1 stated they will prepare and record a new
 * deed", "Jordan agreed to get the forms by Friday") becomes the task itself ("Prepare and
 * record a new deed", "Get the forms by Friday"). The narration must start with one of this
 * meeting's speakers (a label, "Speaker N", a name or a first name) or a role ("The firm",
 * "The client", "We"), so a task that names
 * someone ("Confirm Jordan will send the forms") is kept. Who does it stays in the action's
 * owner. Any other title is returned as written.
 */
export function taskTitle(title: string, speakers: readonly Speaker[] = []): string {
  const names = speakers.flatMap((speaker) => {
    const name = speaker.name?.trim();
    if (name === undefined || name === "") return [];
    const first = name.split(/\s+/u)[0]!;
    return first === name ? [name] : [name, first];
  });
  const roles = "(?:The|Our|Their)\\s+(?:clients?|firm|attorneys?|lawyers?|team|couple|family)|They|We|He|She|I";
  const subject = ["S\\d+", "Speaker\\s+\\d+", roles, ...names.map(escapeForPattern)].join("|");
  const narration = new RegExp(
    `^(?:${subject})\\s+(?:(?:${REPORTING})(?:\\s+that)?\\s+(?:(?:they|he|she|I|we)\\s+)?(?:${WILL})|will|is going to|plans to|needs to)\\s+(\\p{Ll}.*)$`,
    "u",
  );
  // Before the speakers are named, the model may still narrate with a name it heard
  // ("Jordan agreed to send the forms"): any name followed by a reporting verb.
  const heard = new RegExp(
    `^\\p{Lu}[\\p{L}'.-]*(?:\\s+\\p{Lu}[\\p{L}'.-]*){0,2}\\s+(?:${REPORTING})(?:\\s+that)?\\s+(?:(?:they|he|she|I|we)\\s+)?(?:${WILL})\\s+(\\p{Ll}.*)$`,
    "u",
  );
  // "The clients confirmed they own the home and agreed to move it into the trust": the promise after "and".
  const joined = new RegExp(`^(?:${subject})\\s+(?:${REPORTING})\\b.*?\\s+and\\s+(?:agreed|promised|committed|offered)\\s+to\\s+(\\p{Ll}.*)$`, "u");
  const match = narration.exec(title.trim()) ?? heard.exec(title.trim()) ?? joined.exec(title.trim());
  if (match === null) return title;
  const task = match[1]!.replace(/[.\s]+$/u, "");
  if (task.split(/\s+/u).length < 2) return title;
  return task.charAt(0).toUpperCase() + task.slice(1);
}

/** An owner is a person: a label or a name. A sentence there (the model shifted the fields) is no owner. */
export function ownerHint(owner: string | undefined): string | undefined {
  if (owner === undefined) return undefined;
  return owner.trim().split(/\s+/u).length > 4 ? undefined : owner;
}

/** A spoken key point whose words come this much from its cited lines only repeats them. */
export const COPIED_WORDS_SHARE = 0.9;

/** Words that mark a sentence as someone talking (first or second person), or a question. */
const SPOKEN = /\b(?:I|I'm|I'll|I've|me|my|we|we're|we'll|we've|us|our|you|you're|you'll|your)\b|\?/i;

/**
 * Whether `text` is pasted conversation: it reads as speech (I, we, you, a question) and nearly all
 * its words come from the cited transcript lines (a whole line, part of one, or several joined).
 * A plain statement that happens to match its line ("The retainer is 2,500 dollars.") stays a key point.
 */
export function copiesTranscript(text: string, citedLines: readonly string[]): boolean {
  if (citedLines.length === 0 || !SPOKEN.test(text)) return false;
  const words = new Set(normalizedWords(text));
  if (words.size === 0) return false;
  const said = new Set(citedLines.flatMap((line) => normalizedWords(line)));
  let shared = 0;
  for (const word of words) if (said.has(word)) shared += 1;
  return shared / words.size >= COPIED_WORDS_SHARE;
}
