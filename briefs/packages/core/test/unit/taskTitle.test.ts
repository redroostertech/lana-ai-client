import { describe, expect, it } from "vitest";
import { namesForLabels, taskTitle } from "../../src/summarizer/labelNames.js";

const speakers = [{ id: "S1", name: "Avery Whitfield" }, { id: "S2" }];

describe("taskTitle (2026-12-07 demo: narration filed as the task)", () => {
  it.each([
    ["Speaker 1 stated they will prepare and record a new deed to move the house into the trust", "Prepare and record a new deed to move the house into the trust"],
    ["Speaker 2 agreed to get the forms by Friday", "Get the forms by Friday"],
    ["S2 will send the beneficiary forms.", "Send the beneficiary forms"],
    ["Avery Whitfield said that she will schedule the signing", "Schedule the signing"],
    ["Avery stated she is going to draft the trust and will", "Draft the trust and will"],
  ])("%s", (narration, task) => {
    expect(taskTitle(narration, speakers)).toBe(task);
  });

  it.each([
    "Send beneficiary forms",
    "Add Chris Avery as backup trustee",
    "Confirm Jordan will send the forms",
    "Speaker 1 will go",
  ])("keeps a title that is already a task: %s", (title) => {
    expect(taskTitle(title, speakers)).toBe(title);
  });
});

describe("namesForLabels", () => {
  it("names a speaker written out as Speaker N, like the bare label", () => {
    expect(namesForLabels("Speaker 1 and S1 and Speaker 2", speakers)).toBe("Avery Whitfield and Avery Whitfield and Speaker 2");
  });
});
