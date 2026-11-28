import { describe, expect, it } from "vitest";
import { splitGeminiNarrative } from "../lib/gemini-narrative";

describe("Gemini report narratives", () => {
  it("organizes inline numbered steps and preserves their wording", () => {
    const text = "The seed recorded 5000.0 ETH. Step 1: Upstream funds arrived. Step 2: The seed transfer sent 5000.0 ETH. Step 3: Downstream funds moved.";
    expect(splitGeminiNarrative(text)).toEqual({
      introduction: "The seed recorded 5000.0 ETH.",
      steps: [
        { number: "1", text: "Upstream funds arrived." },
        { number: "2", text: "The seed transfer sent 5000.0 ETH." },
        { number: "3", text: "Downstream funds moved." },
      ],
    });
  });

  it("preserves plain findings and handles a formatted step marker", () => {
    expect(splitGeminiNarrative("Review the transaction receipt.")).toEqual({
      introduction: "Review the transaction receipt.", steps: [],
    });
    expect(splitGeminiNarrative("**Step 2:** Check the receipt.").steps).toEqual([
      { number: "2", text: "Check the receipt." },
    ]);
  });
});
