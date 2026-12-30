import { expect, test } from "bun:test";
import { pageDifference } from "../src/editorial-publish";

test("page previews compare metadata even when the Markdown stays the same", () => {
  const page = {
    body: "Read the [guide](/guide).",
    title: "Account setup",
    description: "First steps.",
  };
  const preview = pageDifference("https://example.org/help", page, {
    ...page,
    title: "Setting up an account",
    description: "Verify settings.",
  });
  expect(preview.metadata).toEqual({
    title: { before: page.title, after: "Setting up an account" },
    description: { before: page.description, after: "Verify settings." },
  });
  expect(preview.internalLinks).toEqual({ added: [], removed: [] });
});

test("page previews compare rendered internal destinations including anchors and reference links", () => {
  const page = {
    title: "Setup",
    description: "First steps.",
    body: "[Guide](../guide) [Sign in](#login) [Sign in again](#login)",
  };
  const preview = pageDifference("https://example.org/help/access", page, {
    ...page,
    body: [
      "[Guide](/guide) [Help][1] [Sign up](#signup)",
      "[External](https://example.org.invalid/) [Contact](mailto:info@example.org)",
      "`[Code](/not-a-link)` ![Image](/cover.png)",
      '<a href="/new?a=1&amp;b=2">Page</a>',
      "[1]: /contact",
    ].join("\n\n"),
  });
  expect(preview.metadata).toEqual({});
  expect(preview.patch).toContain("+[Guide](/guide)");
  expect(preview.internalLinks).toEqual({
    added: [
      "https://example.org/contact",
      "https://example.org/help/access#signup",
      "https://example.org/new?a=1&b=2",
    ],
    removed: ["https://example.org/help/access#login"],
  });
});
