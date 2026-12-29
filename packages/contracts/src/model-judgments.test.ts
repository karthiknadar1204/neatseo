import { expect, test } from "bun:test";
import { modelTask } from "./model-judgments";

test("visual review accepts both article viewports, live references, listing and home", () => {
  const order = [
    ...["desktop", "mobile"].flatMap((width) =>
      ["top", "body", "reference"].map((view) => width + " " + view),
    ),
    "desktop listing",
    "desktop home",
  ];
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const task = {
    kind: "generate",
    instructions: "Compare the article to the live reference.",
    format: "json",
    search: false,
    maxOutputTokens: 1600,
    state: { order },
    images: order.map(() => png),
  };
  expect(modelTask.safeParse(task).success).toBe(true);
  expect(
    modelTask.safeParse({ ...task, images: [...task.images, png] }).success,
  ).toBe(false);
});
