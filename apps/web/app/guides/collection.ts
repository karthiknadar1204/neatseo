export const guides = [
  {
    slug: "update-or-write",
    topic: "update existing content or write a new article",
    category: "Research",
    example: {
      monthlySearches: 260,
      difficulty: 19,
      day: "Monday",
      clicks: 191,
      impressions: 4130,
      position: 6.8,
    },
    title: "Should you update a page or write a new one?",
    summary:
      "Start with the question behind the search. Two keywords can describe the same problem, and one keyword can hide two very different jobs.",
    sections: [
      {
        heading: "Write down the result a reader wants",
        text: "Imagine you run a time tracking app. Someone looking for a weekly timesheet template wants a blank sheet they can fill in. Someone searching for a printable timesheet probably wants the same thing on paper. A single page with a useful template and a print option serves both readers.",
      },
      {
        heading: "Look for a page that already answers the question",
        text: "Find the relevant search queries in Search Console and see which pages appear for them. Open each page and try to complete the task. If the worksheet already exists but the print option is buried, add the print link beside the download button. Use the existing address so people who bookmarked it benefit from the change too.",
      },
      {
        heading: "Give a different task its own page",
        text: "A manager searching for how to approve a timesheet needs a different answer. They need to know who can approve hours, how to flag a mistake and where to find the final record. That deserves a guide with screenshots. Link to it from the template at the point where a reader is ready to submit their work.",
      },
      {
        heading: "Record what changed",
        text: "Save the query, the page address and the date of the change. Once you have enough search data, compare similar periods before and after the edit. Check that the intended page is appearing for the query and that visitors can complete the task.",
      },
    ],
  },
  {
    slug: "review-a-blog-pull-request",
    topic: "how to review a blog post on GitHub",
    category: "Publishing",
    example: {
      monthlySearches: 110,
      difficulty: 12,
      day: "Wednesday",
      clicks: 76,
      impressions: 2120,
      position: 9.3,
    },
    title: "How to review a blog post in a GitHub pull request",
    summary:
      "A pull request gives you two views of an article. The file changes show exactly what will ship, and the preview shows what your readers will see.",
    sections: [
      {
        heading: "Check the scope first",
        text: "Suppose you asked for a guide to exporting an invoice. Start in Files changed. Look for the article, any illustrations and the link from your blog index. If a change also touches the checkout flow, ask why before merging it. A small change is easier to understand and reverse.",
      },
      {
        heading: "Follow the instructions as a reader",
        text: "Open the preview and export an invoice using the instructions. Try it from the role the article is written for. A button that appears in an administrator account might be missing for a teammate. Replace vague directions with the exact menu name and say which role can use it.",
      },
      {
        heading: "Read the page on a narrow screen",
        text: "Look at the navigation, title and first paragraph together. Check that screenshots remain readable, that code and tables stay inside the page, and that links work. Visit the blog index and follow the new article link to catch missing or duplicate listings.",
      },
      {
        heading: "Verify the live address",
        text: "After the build checks pass and the change is merged, wait for the deployment. Open the public page in a signed-out window. Confirm the article title, the main instructions and the next step are present. Record the live URL alongside the pull request.",
      },
    ],
  },
  {
    slug: "first-search-impressions",
    topic: "how to interpret search impressions",
    category: "Analytics",
    example: {
      monthlySearches: 720,
      difficulty: 26,
      day: "Friday",
      clicks: 222,
      impressions: 5050,
      position: 5.7,
    },
    title: "What to look for in your first search impressions",
    summary:
      "Your first search impressions can tell you which questions a page is starting to answer. Here’s how to decide what to investigate next.",
    sections: [
      {
        heading: "Start with a single page",
        text: "Filter the performance report to the published address. Choose a period entirely after publication and note the end date. A sitewide chart includes other pages, so a spike there can have little to do with your new guide.",
      },
      {
        heading: "Read the searches behind the total",
        text: "Imagine a guide to exporting invoices has started appearing for the query “download invoice PDF”. If the guide only explains spreadsheet exports, the search tells you something specific. Check whether the product supports PDFs and explain the correct option or limitation near the top.",
      },
      {
        heading: "Compare like with like",
        text: "Use the same country, device and number of days for both periods. A page with 40 impressions and one click has a click-through rate of 2.5%. A single additional click would double that rate. With so few observations, keep the actual counts beside the percentage.",
      },
      {
        heading: "Pick one change to follow",
        text: "Once a relevant query appears consistently, compare the article title and introduction with the question readers ask. Make one specific improvement and record the date. Return to the same report after another comparable period to see whether the pattern holds.",
      },
    ],
  },
];

export function guidePath(slug: string) {
  return "/guides/" + encodeURIComponent(slug);
}
