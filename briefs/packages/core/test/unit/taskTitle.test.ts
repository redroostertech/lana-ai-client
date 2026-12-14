import { describe, expect, it } from "vitest";
import { copiesTranscript, namesForLabels, ownerHint, taskTitle } from "../../src/summarizer/labelNames.js";

const speakers = [{ id: "S1", name: "Avery Whitfield" }, { id: "S2" }];

describe("taskTitle (2026-12-07 demo: narration filed as the task)", () => {
  it.each([
    ["Speaker 1 stated they will prepare and record a new deed to move the house into the trust", "Prepare and record a new deed to move the house into the trust"],
    ["Speaker 2 agreed to get the forms by Friday", "Get the forms by Friday"],
    ["S2 will send the beneficiary forms.", "Send the beneficiary forms"],
    ["Avery Whitfield said that she will schedule the signing", "Schedule the signing"],
    ["Avery stated she is going to draft the trust and will", "Draft the trust and will"],
    // 2026-12-07 take d: the model narrated with roles instead of labels.
    ["The firm agreed to prepare and record a new deed to move the house into the trust", "Prepare and record a new deed to move the house into the trust"],
    ["The client agreed to send the current beneficiary forms by Friday", "Send the current beneficiary forms by Friday"],
    ["We will send the engagement letter today", "Send the engagement letter today"],
    // Notes are written before the speakers are named: a name the model heard.
    ["Jordan agreed to send the beneficiary forms by Friday", "Send the beneficiary forms by Friday"],
    ["Taylor Ellis said she will bring the current deed", "Bring the current deed"],
    ["The clients confirmed ownership of the Maple Ridge Drive home and agreed to move it into the trust via a new deed", "Move it into the trust via a new deed"],
  ])("%s", (narration, task) => {
    expect(taskTitle(narration, speakers)).toBe(task);
  });

  it.each([
    "Send beneficiary forms",
    "Add Chris Avery as backup trustee",
    "Confirm Jordan will send the forms",
    "Speaker 1 will go",
    "The clients have term life insurance policies of 500,000 each and agreed to review the beneficiaries",
  ])("keeps a title that is already a task: %s", (title) => {
    expect(taskTitle(title, speakers)).toBe(title);
  });
});

describe("namesForLabels", () => {
  it("names a speaker written out as Speaker N, like the bare label", () => {
    expect(namesForLabels("Speaker 1 and S1 and Speaker 2", speakers)).toBe("Avery Whitfield and Avery Whitfield and Speaker 2");
  });
});

describe("ownerHint", () => {
  it("keeps a label or a name and drops a sentence", () => {
    expect(ownerHint("Speaker 1")).toBe("Speaker 1");
    expect(ownerHint("Jordan Ellis")).toBe("Jordan Ellis");
    expect(ownerHint("Send the current 401k beneficiary forms by Friday")).toBeUndefined();
    expect(ownerHint(undefined)).toBeUndefined();
  });
});

describe("copiesTranscript (2026-12-07 demo finding #15)", () => {
  const line = "We have my sister Casey Ellis in Fisher's. If she can't do it, Taylor's brother Chris Avery.";
  it("finds a key point that repeats its line", () => {
    expect(copiesTranscript("We have my sister Casey Ellis in Fisher's. If she can't do it, Taylor's brother Chris Avery.", [line])).toBe(true);
    expect(copiesTranscript("You own the home on Maple Ridge Drive in Carmel, is that correct? Yes, we bought it in 2018.", ["You own the home on Maple Ridge Drive in Carmel, is that correct?", "Yes, we bought it in 2018."])).toBe(true);
    expect(copiesTranscript("We can add language so any inheritance can go straight into the trust. I'll confirm the best approach before the draft.", ["It's a good question, and I'm going to note it as an open question. We can add language so any inheritance can go straight into the trust. I'll confirm the best approach before the draft."])).toBe(true);
  });
  it("keeps a summary of the line", () => {
    expect(copiesTranscript("The guardians are Casey Ellis, then Chris Avery as the backup.", [line])).toBe(false);
    expect(copiesTranscript("Anything", [])).toBe(false);
    expect(copiesTranscript("The retainer is 2,500 dollars.", ["The retainer is 2,500 dollars."])).toBe(false);
  });
});
