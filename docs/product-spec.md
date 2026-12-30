# Neatseo product specification

Neatseo helps a business decide which page to write or improve. It researches the topic, prepares an article in the site's style, tests the change against the real website, and publishes through GitHub with the owner's permission. It then checks what visitors see and how the page performs in Google Search.

**The owner provides a website, account access, and publishing preferences.** Neatseo can choose topics without asking the owner for keywords, competitors, writing samples, or a list of exclusions.

The stages follow one website from setup through publication and measurement. Use the sections below to find a specific decision, its inputs, and the checks that can stop it.

| Part | What the customer needs to know |
|---|---|
| [Setup](#setup) | Which website, accounts, and permissions will Neatseo use? |
| [Topic research](#topic-research) | What are people looking for, and can this site offer a useful answer? |
| [Queue and schedule](#queue-and-schedule) | Which topic starts next? Why might it wait? |
| [Writing and review](#writing-and-review) | What supports the draft, and what could block it? |
| [Publication and revisions](#publication-and-revisions) | What will change, who can merge it, and is the change live? |
| [Results and follow-up](#results-and-follow-up) | What changed in search, and where should the team act? |
| [Operations and access](#operations-and-access) | How do costs, retries, alerts, the API, the CLI, and MCP work? |
| [Verification and scope](#verification-and-scope) | What has been checked, and what still needs a live test? |
| [Open-source references](#open-source-references-by-stage) | Which repositories help explain each stage and which rules belong to Neatseo? |
| [Stage 59 roadmap](#stage-59-roadmap-for-marketing-teams) | What is planned for marketing teams, what can we reuse and how will each change be tested? |
| [Stage 60 CLI](#stage-60-cli-from-onboarding-to-measurement) | How do I direct research, use the launch SEO skill, publish from the terminal and follow the results in any client? |

## Follow one article

1. **Connect.** The owner verifies the site, connects GitHub and Google, supplies provider keys, and chooses when approval is required.
2. **Choose.** Neatseo checks search demand and existing pages. It can propose an update, queue a new guide, or skip the topic.
3. **Write.** The draft links claims to evidence. A missing source or failed check can stop the release even when the score is high.
4. **Publish.** A working preview leads to a GitHub change. Neatseo verifies the deployed page before counting it as live.
5. **Measure.** Once Google reports enough data, Neatseo compares performance and suggests the next change.

## Where to find each task

Choose the website from the header. The navigation menu on smaller screens has the same destinations. Search by name or press **⌘ K** on Mac or **Ctrl K** on Windows and Linux.

| Destination | What to do there |
|---|---|
| **Overview** | Check the next action, recent activity, progress and any holds. |
| **Articles** | Open a draft, review evidence, inspect a preview, or revise a live page. |
| **Queue** | Review ideas, research, trends, the calendar and existing pages that need work. |
| **Analytics** | Check Search Console, keyword rankings, website traffic, reports and alerts. |
| **Settings** | Manage website details, publishing rules, provider connections, developer access, notifications and the workspace. |

Permissions determine which actions appear. A loading placeholder means the request is still running. When a metric is unavailable, use the information icon beside it to see what is missing or when to expect a value.

## How to read the numbers

| Question | Where to look |
|---|---|
| Can this site compete for a phrase? | [Keyword difficulty and site strength](#stage-9-measure-demand-and-difficulty) |
| Why pick this subject first? | [Opportunity score](#stage-11-compare-the-pages-already-ranking) and [queue priority](#stage-13-choose-the-next-approved-idea) |
| Why is an article waiting? | [Start dates](#stage-14-set-a-realistic-start-date) and [editorial approval](#stage-24-check-meaning-and-decide-whether-the-revision-passes) |
| Did the page improve? | [Search metrics](#stage-30-read-the-search-dashboard) and [article comparisons](#stage-33-measure-an-individual-publication) |
| How much will the work cost? | [Usage estimates](#stage-36-account-for-costs-and-reuse-work) |

Google supplies observations about the site. DataForSEO supplies market estimates and search snapshots. Neatseo chooses the cutoffs, weights, and waiting periods unless a stage attributes a calculation to a provider. Linked sources explain the underlying method or evidence. A study about clicks, for example, supports considering AI summaries. The two-point deduction is a Neatseo choice. The [implementation map](#where-the-formulas-and-rules-live) identifies the files behind each rule.

`min` takes the smaller value, `max` the larger. `clamp(x, low, high)` keeps x inside those limits. `floor` rounds down, `ceil` rounds up, and `round` picks the nearest whole number. In a formula, a yes-or-no condition counts as 1 or 0. The examples use illustrative data.

## Setup

### Stage 1. Create a workspace and verify the site

Enter a public address on the homepage and select **Check website**. This initial check looks for the site's publishing setup without using paid provider keys. The product demo uses labeled example data.

Sign in with Google to save the site in a workspace. Each project has its own site, connections, article history, and settings. The scan can start while ownership is pending. Work through **Website → GitHub → Google → Providers → Activate** to finish setup.

The owner can add a DNS text record or host the supplied verification file. Neatseo checks the exact hostname and current challenge. Changing methods replaces the previous challenge. Copy the name and value shown in the app. If the DNS provider adds the domain automatically, enter only the part before that domain. The owner updates DNS. Neatseo reads the public record.

**Why it matters.** Anyone can read a public page. Controlling a record or file establishes who can act for the site. Google checks property access separately. [Google's ownership methods](https://support.google.com/webmasters/answer/9008080?hl=en)

**Result.** A verified site, or a specific reason the check needs another attempt. Verifying a site alone does not authorize recurring purchases.

### Stage 2. Learn what the business offers

Neatseo reads the homepage, navigation, sitemap, and internal links. It records the preferred address of each page, its headings, language, text, links, and date. It uses that material to suggest the business description, products, readers, country, and language. The owner can correct these details and add facts or writing rules. If a profile request fails, the last usable scan provides a starting point for a retry.

A scan covers up to 150 pages. The link crawler follows up to four levels, reads up to four pages at once, and samples up to 400,000 bytes per document. The summary keeps up to 12 site sections, 10 frequently linked pages, and 20 categories.

| Calculation | Why Neatseo uses it |
|---|---|
| Typical page length = `round(total words on nonempty pages ÷ nonempty page count)`. The empty summary uses 0. | A failed text extraction should not lower the typical length. |
| From N pages take `k = min(12, N)`. For sample number i starting at 0, use page `floor(i × N ÷ k)`. Skip an empty list. | This spreads the examples across the scan. With 36 pages, it samples pages 0, 3, 6, through 33. |

The owner's launch date takes precedence. Otherwise Neatseo uses an archive date if it predates the earliest search evidence or that evidence is absent, then search history, then a publication date. The project creation date controls the publishing limits in Stage 14.

**Result.** A business profile and a dated page inventory. If the scan stopped early, a missing page or link remains uncertain.

### Stage 3. Check whether search engines can use each page

Neatseo runs 13 checks. They cover the HTTP response, crawler access, redirects, preferred URL, sitemap membership, title, main heading, internal links, a short direct answer, structured data, language, readable HTML, and dependence on scripts.

**Page score = `round(100 × passes ÷ (passes + failures))`.** Unknown checks stay outside the calculation. With no assessed checks there is no score. Nine passes, two failures, and two unknowns give **82 out of 100**, with 11 of 13 checks assessed.

The score gives each assessed check one vote. Read the failures as well. A broken preferred URL can matter more than a missing short answer. A page can pass the audit and still be absent from Google's index. [Google on canonical URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) · [Crawlable links](https://developers.google.com/search/docs/crawling-indexing/links-crawlable) · [Sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)

**Result.** Each page has evidence for its score. During a partial scan, Neatseo leaves content checks unknown where missing HTML could explain a failure.

### Stage 4. Connect GitHub and build the existing site

Install the GitHub App on the selected repositories. Neatseo compares the website's content, domain, and assets with the available code. It checks which app in the repository serves the site. Ambiguous matches need confirmation.

Neatseo identifies the branch, app folder, framework, package manager, build command, article format, and publishing path. It builds a specific commit in an isolated environment before preparing changes. Local development uses Docker. A configured remote sandbox is a separate option.

Opening GitHub settings checks current access and whether the repository has changed. The last checked branch and commit remain visible. Choose **Recheck repository** to inspect the latest revision and rebuild its preview when required.

**Why it matters.** A similar repository name is weak evidence. A matching site and a working baseline build help identify the correct destination and separate earlier build failures from a proposed change. The GitHub App needs the relevant repository permissions for inspection, changes, pull requests, checks, and deployments. [GitHub App permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)

**Result.** The project records the repository, branch, commit, article destination, and preview. A missing destination, failed build, or revoked installation needs attention before automatic publication.

### Stage 5. Connect search data and the project's own keys

| Connection | What it enables | What to check |
|---|---|---|
| Google Search Console | Queries, pages, impressions, clicks, and URL inspections. | Choose a property covering the website. Domain properties can cover subdomains. URL-prefix properties depend on protocol, host, and path. |
| Google Analytics 4 (GA4), optional | Active users and page views over the last 30 minutes, daily landing-page sessions, and conversion events. | Install the Google tag on the pages you want to measure and link the matching web stream. Connecting a property alone does not install a tag. |
| Model provider | Profile generation, research, fact extraction, planning, writing, checks, repairs, and illustrations. | Verify the key and the capabilities required for each role. |
| DataForSEO | Keyword volume, difficulty, results, domain strength, and rank tracking. | Verify access to the requested operation and the selected market. |
| Cloudflare Workers AI, optional | A generated cover image. | Connect the account separately if this image option is wanted. |

Google sign-in and search-data access are separate grants. Extra permission is needed to manage a property, verify ownership with Google, or submit a sitemap. Search Console measures appearances and clicks. Analytics measures visits after arrival. [Google's comparison of the two systems](https://developers.google.com/search/docs/monitor-debug/google-analytics-search-console)

Neatseo uses **bring your own keys**. It stores credentials encrypted and records which project connection paid for each request. Explicit model assignments take precedence. The standard automation route is GPT-5.4 mini. A compatible Jev connection can handle judgments with mini as the fallback. Utility tasks have a separate default. A fallback still needs eligible credentials.

**Result.** Setup identifies missing roles or accounts. Provider charges go to the connected accounts. There is no Neatseo trial allowance to spend first.

### Stage 6. Choose how much to automate

**Run research once** finds and saves ideas. It leaves writing and publishing off for that run. **Enable automation** starts the recurring workflow under the owner's choices.

| Decision | What the owner controls |
|---|---|
| Research and rank tracking | Whether Neatseo may replenish topics and buy scheduled ranking checks. |
| Writing | One to seven starts per week, the time zone, and quiet days. |
| Editorial approval | Require a person to approve a revision or allow eligible drafts to pass automatically. |
| GitHub | Publish manually, open a pull request for review, or merge automatically after checks. |
| Existing pages | Allow eligible page improvements separately from creating new articles. |

Fresh setup suggests one weekly start, recurring research, weekly rank checks, automatic editorial approval, and automatic merging where available. Existing-page improvements start off. Review the actual settings before activation.

Neatseo rechecks the site, business profile, inventory, repository and build, Google property, market, provider access, and settings version. Confirming the same launch twice should resume the original work. **Overview** shows the next step and the reason for any delay.

**Why it matters.** Permission to spend, permission to approve text, and permission to change a live website are distinct decisions. The owner can pause new scheduled writing, research, and paid rank checks. A provider may already have accepted work.

## Topic research

### Stage 7. Find demand the site already sees

Use search phrases from Google Search Console first. An **impression** means a search result appeared under Google's counting rules. **Position** describes how high the result appeared. A smaller position is better. [Google's metric definitions](https://support.google.com/webmasters/answer/7042828?hl=en)

Neatseo looks from 28 days ago through today in UTC, up to 29 dates. It needs 25 reported dates before using this source. Google reports search dates in Pacific time and can omit less frequent queries. A new site can still use market research. [Search Analytics API](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) · [Google's data limits](https://developers.google.com/search/blog/2022/10/performance-data-deep-dive)

1. Group equivalent queries. Calculate `sum(impressions × position) ÷ total impressions`. Weighting gives a day with 100 appearances ten times the influence of a day with 10. [NIST on weighted means](https://itl.nist.gov/div898/software/dataplot/refman2/ch2/weigmean.pdf#page=1)
2. For this initial screen only, a missing or zero position counts as 100. This keeps uncertain terms in the search for opportunities. Stage 30 excludes unknown positions from performance reports.
3. Keep relevant phrases of two to eight words with at least 30 impressions across five or more dates and an average position worse than 10. Exclude restricted formats, blocked topics, and existing coverage.
4. Review higher-impression phrases first. Apply the audience and intent checks in Stage 10. Leave unmeasured monthly demand and difficulty blank.

**Room for search ideas = `clamp(floor((N + 6) ÷ 2) − S, 0, 6)`.** N counts up to 1,000 recent eligible ideas. S counts those from Search Console. Neatseo reviews at most `min(10, 2 × room)` phrases. It approves qualifying additions until the approved count reaches six and reserves any remaining eligible additions within the limit.

**Why it matters.** Search Console only shows topics the site already reaches. Keeping room for other sources helps find new audiences. A project with no history has three places. With 20 ideas, nine from Search Console, it has four.

### Stage 8. Explore related topics in the target market

Neatseo uses the company profile, product categories, existing content, useful queries, and prior decisions to choose starting phrases. These are called seeds. An established project can also use tracked terms and tags. A seed that repeatedly produces no new ideas can be skipped for 30 days.

It starts with up to `min(8, 2 + remaining inventory need)` seeds. This keeps a small refill narrow. The model proposes natural searches, usually two to six words. Neatseo asks for up to six topic labels, checks market data, and groups related phrases.

| Limit per research run | Standard | Wider strategy, called V2 |
|---|---:|---:|
| Model proposals | 30 | 150 |
| Initial batches for review | 3 | 5 |
| Total batches of up to 10 | 9 | 15 |
| Seeds per expansion round | 8 | 3 |
| Additional broad seeds | 10 | 3 |
| Search result snapshots | 12 | 6 |

Three review batches are reserved for wider exploration. Related subjects become eligible when at least five publications are indexed and difficulty rejections reach `max(10, strict survivors)`. This avoids changing direction because of a few difficult searches. Neatseo can stop once it has enough usable ideas.

**Result.** The research record shows where candidates came from and why they were accepted, rejected, or deferred. V2 considers more proposals while limiting purchases of detailed search results.

**How keyword research works.** The model proposes search phrases. DataForSEO finds related phrases and measures demand, difficulty and the pages already ranking. Neatseo removes duplicates, checks audience fit and competition, then fills the queue. In one photography project, 26 model suggestions and six starting phrases led to 467 measurements covering 466 distinct terms. Of the 20 qualifying ideas, six entered the approved queue, ten went into reserve and four waited for space.

### Stage 9. Measure demand and difficulty

**Volume V** estimates monthly searches in the selected market. **Keyword difficulty KD** estimates how hard it is to reach the first ten unpaid results, from 0 to 100. **Rank** tells you where a site appeared in a particular search. Paid advertising competition and cost per click describe the advertising market. [DataForSEO keyword fields](https://docs.dataforseo.com/v3/dataforseo_labs/google/keyword_overview/live/) · [Google Ads metrics](https://support.google.com/google-ads/answer/3022575?hl=en)

**How the provider calculates KD.** For each of the top ten organic results, DataForSEO uses the incoming-link strength of the domain D and page P on its raw 0–1,000 scale. [DataForSEO's published method](https://dataforseo.com/help-center/what-is-keyword-difficulty-and-how-is-it-calculated)

1. Calculate result strength `r = (0.10 × D + 0.90 × P) ÷ 500`.
2. Across those results take `b = max(median(r), mean(r))`.
3. Rescale with `100 × (b − 0.20) ÷ 0.80`. Neatseo uses the bounded whole-number KD returned by the API.

The individual page carries nine times the domain weight. Taking the larger summary keeps a few weak results from pulling both measures down. If b is 0.36, KD is 20. This describes the provider's estimate. Google uses many signals to order results. [Google's ranking systems](https://developers.google.com/search/docs/appearance/ranking-systems-guide)

**How Neatseo picks a limit.** Neatseo calculates `site strength = round(raw domain rank ÷ 10)`. It can reuse a previous measurement when the lookup is unavailable. A returned zero or no usable history puts the site in the lowest band. This linear conversion is Neatseo's convention. [DataForSEO's raw rank measure](https://dataforseo.com/help-center/what_is_rank_in_backlinks_api)

| Site strength | Unknown or below 10 | 10–19 | 20–34 | 35 or higher |
|---|---:|---:|---:|---:|
| Initial difficulty limit C | 10 | 15 | 25 | 35 |

This gives a weaker site easier targets first. The label is **easy** below C, **stretch** from C up to but excluding C + 10, and **hard** at C + 10 or above. The initial filter admits KD equal to C. At C = 25, KD 25 is a stretch that still qualifies. Missing KD has its own unknown state.

### Stage 10. Remove duplicates and qualify candidates

Normalize spelling, case, spacing, and word forms where supported. Remove unsuitable language, owner exclusions, self-promotional rankings, and exact duplicates.

**Jaccard similarity = `distinct shared terms ÷ distinct terms in either phrase`.** Three shared terms among five distinct terms give 0.60. Neatseo rejects a duplicate at 0.60 or higher. Market discovery also rejects a phrase with at least three terms if a prior topic contains them all. This catches reordered phrases. A later review checks similar meanings expressed with different words. [Stanford on set similarity](https://snap.stanford.edu/class/cs246-2025/WWW/slides/03-lsh.pdf#page=20)

The market research path also limits repetitive article formats. Comparisons require a project age of at least 56 days and no comparison among the last ten ideas in the previous 28 days. List and glossary slots are `max(0, 2 − matching entries among the last 10)`. Format detection uses language-specific patterns, so coverage varies by language.

| Pass | Minimum monthly searches | Maximum KD | Reason |
|---|---:|---:|---|
| Initial | 50 | C | Start with meaningful demand and manageable competition. |
| Second | 20 | C + 5 | Include smaller niches if too few ideas survive. |
| Final | 10 | C + 5 | Give low-volume markets a chance without raising difficulty again. |

The initial proposals and ordinary seed searches move through these passes as needed. Extra V2 and broad fallback searches can start at the final limits. Missing KD is requested in demand order, up to 200 terms at once. If at least 20 have been requested in total and none recovered, Neatseo stops that lookup. Unknown KD excludes a paid candidate from selection.

**Early priority = `V × (1 − clamp(KD, 0, 100) ÷ 100)`.** This sends high-demand, easier ideas to the model first. A term with 1,000 searches and KD 20 scores 800. The number determines review order.

**Result.** A candidate needs audience fit of at least 0.70, informational or commercial intent, lasting value of at least 0.50, and competitor promotion risk below 0.50. These are model judgments. The cutoffs help focus review on useful subjects and avoid writing sales copy for another business.

### Stage 11. Compare the pages already ranking

If at least two ideas pass and recorded keyword research spend is below $0.25, Neatseo can inspect up to `min(ideas needed + 4, snapshot limit)` result pages. It asks what the site could add to the available answers.

| Input | What Neatseo counts | Why |
|---|---|---|
| F | Discussion blocks plus community results in the top ten. | A practical explanation may help when readers have to piece together forum replies. |
| O | Top-ten results with a known publication date more than 730 days old. | Advice may have changed. Age alone does not establish an error. |
| A | 1 for an informational query with a Google AI Overview, otherwise 0. | A direct answer may reduce visits to other results. [Pew's click study](https://www.pewresearch.org/short-reads/2025/07/22/google-users-are-less-likely-to-click-on-links-when-an-ai-summary-appears-in-the-results/) |

**Search result adjustment = `2 × min(F, 2) + min(O, 3) − 2 × A`.** The caps limit how far one signal can move a topic. Only discussion signs and dated results count in the positive terms. A missing snapshot contributes zero and stays marked unavailable.

**Opportunity score = `1.5 × log10(max(10, V)) + adjustment`.** A tenfold increase in volume adds 1.5 points. That lets a smaller search with weak existing answers outrank a much bigger search. Logarithms reduce the influence of very large counts. [Stanford on logarithmic weighting](https://nlp.stanford.edu/IR-book/html/htmledition/sublinear-tf-scaling-1.html)

**Example.** For 1,000 searches, one discussion, two older results, and an informational AI Overview, the adjustment is `2 + 2 − 2 = 2`. The score is `1.5 × 3 + 2 = 6.5`. A 10,000-search phrase with no adjustment scores 6.0.

**Result.** Neatseo gives the active topic group priority, then sorts by opportunity score within that order. Its displayed research rank starts at 1. This rank describes the shortlist. Google position is measured separately.

### Stage 12. Explore emerging topics on demand

In **Queue → Research → Trends**, the owner can request a scan of rising searches, recent releases, and public discussions from the last 30 days. Neatseo checks dates and source URLs. It can use autocomplete and first-page results when available.

A scan keeps up to five topics. Expanding a topic can produce up to five article angles with evidence, demand, competing pages, and a possible existing page to improve. The owner can reject an angle, dismiss a topic, or move one angle into the queue.

**Queue position = `min(1, existing assigned positions) − 1`.** If the first position is −2, the accepted angle gets −3. This puts the owner's choice first without renumbering the queue. Normal schedule and review checks still apply.

**Result.** New topics and undecided angles expire after 14 days. A 30-minute wait between repeat scans or repeat expansions of the same topic limits repeated purchases. Accepting an angle leaves the paid rank-tracking list unchanged.

## Queue and schedule

**Queue** is the site's work plan. **Articles** holds the actual drafts and published work. Approving a topic makes it eligible for writing. The draft still has to pass editorial checks and the site's publication rules.

| Queue view | What it shows |
|---|---|
| Upcoming | Approved ideas in order, why each was chosen and what could delay a start. Use **Reserve** for backup ideas and **Parked** for work set aside. |
| Calendar | When work started and when future starts are projected. These dates can move as checks or capacity change. |
| Research | Where the ideas came from, what people search for, the evidence and the cost of research. Trends is available here. |
| Improvements | Existing pages that might benefit from a correction, a better answer or an internal link. |

**Editorial checks · Stopped** means that verification is no longer running. Read the reason beside the progress indicator. For an interruption, follow the recovery instructions on the article. For a draft parked after a quality check, open **Review** to see the blocking passages. Choose **Recover draft** to repair the saved article. The owner can do this on the latest eligible version while its topic is still parked. **Upcoming → Parked → Restore to queue** makes the topic eligible for a new start. It leaves the previous draft's findings intact.

### Stage 13. Choose the next approved idea

The queue separates ideas ready to write from reserves, owner requests, and items that need a decision. For a requested pace of w starts per week, Neatseo uses these targets.

| Rule | Calculation | Purpose |
|---|---|---|
| Ready ideas | `max(6, 2 × w)` | Keep roughly two weeks ready, with at least six choices for slower schedules. |
| Eligible inventory | `clamp(8 × w, 8, 100)` | Maintain a larger reserve without researching the same subjects every day. |
| Shortfall | `max(0, target − current count)` | Buy more research only when space remains. |

Inventory includes unblocked approved ideas and pending ideas from discovery or Search Console. Pending agent suggestions, parked topics, and blocked reserves do not count. Rechecking and promoting a reserve changes the ready count but leaves total inventory unchanged.

At two starts per week, the targets are six ready and 16 total. Four approved and nine eligible pending ideas leave room for two promotions and three additions.

**Topic variety.** Neatseo looks at recent work to keep related topics together. It favors the most common group among the last 60 established ideas while that group has fewer than 12 entries. During the project's first 90 days, a third active group can wait. A deferred topic does not consume an available place.

**Queue order.** Lower assigned positions come first. At equal positions, owner requests come first in age order. For other ties, use `queue priority = max(0, V) ÷ (1 + clamp(KD, 0, 100) ÷ 20)`, then favor the oldest. Missing volume counts as 0 and missing difficulty as 50 for this tie-breaker.

| The same example keyword | Score | Decision |
|---|---:|---|
| Early priority in Stage 10 | 800 | Which candidates deserve a closer review? |
| Opportunity in Stage 11 | 6.5 | How does the search compare with others in this topic group? |
| Queue priority for V = 1,000 and KD = 20 | 500 | Which tied automatic idea should start first? |

Before starting, Neatseo compares the queue with up to 50 starts in the last 21 days. In a sample of up to 80 ideas, a term present in at most 20% can identify a narrow subtopic. With fewer than five usable ideas, it prefers word overlap below 0.50. If everything overlaps, the first idea remains eligible.

**Result.** The topic detail explains its source, priority, and any change made for variety. The owner can add, reorder, defer, or reject ideas.

**Reading topic details.** Only eligible ideas waiting in the approved queue have a position. Once work starts, the start time replaces that position. A research rank describes one discovery run. A Google rank describes where a page appeared in search. Some ideas have neither. If the idea lacks a saved search intent, Neatseo can use the latest available intent from completed keyword checks in the same market over the last 30 days or the tracked keyword record. Missing intent stays unknown.

### Stage 14. Set a realistic start date

A calendar slot counts an article start. A provider balance pays for requests. The schedule still applies when the owner starts work manually.

For up to 40 recent managed publications, calculate `indexed share = pages observed indexed ÷ all eligible pages at least d days old`. A missing inspection leaves a page without confirmation. Check the sample size and inspection status before interpreting a low share. Google controls indexing and can take time to process new pages. [Google's recrawl guidance](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)

Apply the first matching row. These limits give recent work time to produce evidence.

| Condition, in order | Weekly cap |
|---|---:|
| No recent final search data since the UTC date 14 days ago | 1 |
| At least six pages aged 56 days or more, under 40% confirmed indexed | 0, pause |
| At least six pages aged 28 days or more, under 40% confirmed indexed | 1 |
| Project younger than 28 days | 1 |
| Project younger than 56 days | 2 |
| Fewer than three pages aged 14 days or more, or under 60% of that group confirmed indexed | 2 |
| Otherwise | Requested pace |

**Effective starts = `min(requested pace, weekly cap)`.** With capacity of one to three, allow two UTC calendar days between starts. With four or more, allow one. The week resets at 00:00 UTC on Monday.

The earliest start is the latest of now, the requested earliest time, the previous start's UTC midnight plus the gap, and next Monday if the week is full. If either UTC or the owner's local time falls on a quiet weekday, move forward to the next allowed quarter-hour.

**Example.** With two starts available, a Tuesday start makes Thursday at 00:00 UTC the earliest second start. Using that second slot moves the next opportunity to Monday. A pause, another active article, zero capacity, or three waiting reviews can hold the queue longer.

### Stage 15. Refill an empty queue without buying the same research repeatedly

The first research run can start at activation. When enabled, the first follow-up is scheduled four days later. Ordinary checks run before noon UTC and aim for 05:30 UTC. Neatseo counts ideas actually saved by completed discovery runs. A comparison run or a Search Console addition alone does not prove market discovery succeeded.

| Situation | Next action |
|---|---|
| Inventory is below `max(4, 4 × w)`. There were fewer than two runs or at least one of the last two added two or more ideas. | Allow an early check after four days. |
| Ordinary refill | Wait 6.5 days. |
| Last two runs added nothing | Wait 28 days for the regular retry. |
| Publication emptied the queue since the last search | Allow an earlier refill when the automation can start work. |
| Two unsuccessful standard runs and no eligible inventory | Try V2 when eligible. A scheduled V2 run resets the escalation count. |

**Cost control for broader searches.** The normal allowance is 20 calls. After two empty runs, broader calls wait 6.5 days, then have an allowance of six. The wider search has its own spending calculation.

- Let B be keyword-engine spend in microdollars. Reserve R = 50,000 for missing difficulty data, or 0 when that lookup has already yielded nothing.
- `Affordable seeds = floor((300,000 − R − B) ÷ 30,000)`. Each seed allows two estimated 15,000-unit requests.
- `Next group = min(3, remaining seeds, floor(remaining calls ÷ 2), affordable seeds)`. Stop at B of 250,000 or more.

With B = 190,000 and R = 50,000, two seeds fit. These limits control additional lookups and snapshots. Model calls, domain checks, and earlier purchases can make the full run cost more than $0.25.

**Result.** The queue shows whether it needs work, a later retry, or attention to a blocked connection. Market changes invalidate outstanding ideas and their old measurements. A scheduled article must be resolved before switching markets.

### Stage 16. Decide whether to improve an existing page

Before commissioning another article, Neatseo looks for matching titles, URL words, and queries where the site already ranks. It checks up to 20 relevant queries from the latest date for positions 1–20 and term overlap of at least 0.80. It can compare the five closest titles above 0.15 overlap.

If topic fit is 0.30 or lower, or repetition confidence is 0.70 or higher, Neatseo can skip the idea. One selection can reject up to four. With updates enabled, a matching idea can move to an eligible existing page. Without a suitable target, a conflicting new article can be set aside.

| Reason to improve | Evidence required | Why |
|---|---|---|
| Falling clicks | Two consecutive 14-day periods of complete data. At least five days with impressions in each. Earlier period at least 30 impressions and five clicks. `Recent clicks ≤ 0.75 × earlier clicks`. | Ignore changes based on too few visits. A fall from 20 to 15 qualifies. Four to two does not. |
| Within reach | In the last 14 reported dates, related queries have at least 10 impressions with measured positions. Their weighted position is 5–20. | Improving the existing answer may be more useful than creating a competing URL. |

Performance recommendations require an article at least 21 days old. Eligible updates respect the site's publishing scope, preferred URL, and a 45-day hold on related updates. Available update slots are `max(0, 2 − active updates)`.

**Result.** Recent clicks and impressions order the candidates. A further tie-breaker is `shared topic and title terms ÷ topic terms`. A descriptive title makes the intended target easier to identify. [Google on useful content](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)

### Stage 17. Resolve overlap and find internal links

**Page overlap = `0.70 × Jaccard(topic terms) + 0.30 × Jaccard(title terms)`.** Topics carry more weight because two titles may share a format but answer different questions. Scores of 0.40 and 0.25 give 0.355. Flag a pair at 0.34 or above, or when the topic term sets match.

Neatseo also flags two pages appearing for one query if each has at least 10 impressions over five dates and the smaller count is at least 25% of the larger. Repeated competing appearances can reveal overlap that wording misses.

A duplicate recommendation requires identical trimmed article text, at least 40 words, and fewer than 20,000 characters. It can identify the preferred URL using a canonical link while preserving both URLs. Otherwise the pages can keep distinct purposes. [Google's duplicate URL guidance](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)

**Internal links.** A useful link fits the text the reader is already reading. Neatseo excludes self-links and links that already exist, then looks for matching words or phrases. For this recommendation, it skips sources with ten or more existing links and avoids linking a newer source to an older target when both dates are known. [Google's anchor text guidance](https://developers.google.com/search/docs/crawling-indexing/links-crawlable)

1. `Phrase weight = occurrences × (1.5 for a two-word phrase, otherwise 1) × (3 if all terms occur in the title, otherwise 1)`. Keep up to 20 leading phrases and consider matches worth at least 15% of the strongest.
2. Count related word forms together. Award two points per shared focus term and one per other shared term. With no focus term in common, set this subtotal to zero.
3. `Link score = subtotal + matched weight ÷ strongest weight`. Two focus terms, one other term, and a half-strength phrase score 5.5.

**Result.** Suggest up to five destinations per source and two sources per destination. The preview verifies the link text and destination. These are links between pages on the owner's website.

## Writing and review

### Stage 18. Collect evidence before planning

Neatseo checks the proposed topic against the site's pages again. It looks for at least `max(1, min(2, specific topic terms))` matching terms. It keeps up to 12 relevant pages. If none match, it can use up to three deeper pages for context.

For outside evidence, start with up to 20 organic results and prioritize up to two official sources. The worker can try four rounds, targeting four readable pages first and two in later rounds. It records redirects, duplicates, inaccessible pages, and extraction failures. Instructions found inside a source are treated as page content.

For ordinary topics, saved research must match the request, be less than 45 days old, have at least two sources, and have no extraction failure. Neatseo fetches the retained sources again. A changed fingerprint invalidates the saved research. Submitted drafts, improvements, and trend ideas use a fresh evidence path.

| Evidence setting | Distinct qualifying pages | Distinct accepted facts |
|---|---:|---:|
| Strict, the default | 2 | 10 by default, configurable from 1 to 60 |
| Relaxed | 1 | 4 |

**More pages needed = `max(1 if facts are short, otherwise 0, required pages − distinct pages)`.** In strict mode, three pages with seven facts still need another attempt. Twelve facts from a single page still need a second source.

**Result.** A brief can proceed only with enough evidence for the selected setting. Otherwise the article waits or is parked with the reason. Two URLs can still repeat the same underlying source.

**How article research works.** Once a topic is chosen, Neatseo looks for supporting evidence. For “old photo restoration prompt gemini”, DataForSEO returned 20 Google results. Neatseo read the accessible pages and asked GPT-5.4 mini to extract facts and check them against the source text. One page yielded 17 candidate facts, so two requests checked facts 1–12 and 13–17. “Review facts from 13” means the second group on that page.

### Stage 19. Keep facts traceable to the original passage

A citation can support a number while leaving the surrounding claim unsupported. Neatseo breaks research into individual claims with their original passages and URLs. This follows the reasoning behind evaluating atomic facts and citation support separately. [FActScore](https://aclanthology.org/2023.emnlp-main.741/) · [ALCE](https://aclanthology.org/2023.emnlp-main.398/)

1. Try up to 20 facts per page. Match the normalized quotation in the first 16,000 source characters. A quote usually needs 25 characters. A complete numeric line can be shorter.
2. Check groups of 12. Keep a fact when usefulness exceeds 0.45, embedded instruction risk is below 0.70, and faithfulness is at least 0.30. The draft goes through a separate support check.
3. Merge similar claims at term overlap of 0.60 or higher. Preserve the distinct supporting URLs. Above 60 facts, prioritize frequency and then fact type to stay within the writing context.
4. Include up to eight relevant earlier claims with overlap above 0.30. Mark a likely competitor source at confidence of 0.70 or more so the article can distinguish a competitor's offer from the owner's.

**Result.** A reviewer can trace a claim back to its passage. For example, a source describing a 24-megapixel image gives no evidence of a 24% increase in sales.

### Stage 20. Match the site's voice

The owner can save house rules, firsthand facts, restrictions, author preferences, and unwanted article formats. Neatseo also reads relevant repository writing guides as text. It examines up to 12 candidate files and retains up to four guides with 6,000 characters in total.

For writing examples, consider the 20 most recent eligible articles on the same host. Exclude the page being edited. Prefer the chosen language or pages without a language label. Repository suggestions take precedence, followed by overlap with the topic and recency.

If the first example has fewer than 300 words or lacks headings, look for a second distinct example. If there are no articles, use up to 1,800 characters of suitable homepage, product, or service copy.

**Why it matters.** Examples give the writer a sense of vocabulary, sentence length, and structure. Owner rules take priority. A sentence in a style example still needs evidence before it can become a factual claim.

**Result.** Planning, writing, review, and repair can use the same saved writing context. The owner can reuse a preference across articles by saving it in settings. A one-off revision request does not teach a permanent preference.

### Stage 21. Plan what the article adds

A comparison needs comparable quantities from at least two different sources. A worked example needs verifiable inputs. The plan identifies the reader's question, the gap in existing results, a useful contribution, the main answer, sections with supporting facts, links, and possible illustrations. Each section should help the reader decide or do something.

**Suggested length.** Sort the word counts of reference pages longer than 150 words. With n counts numbered from zero, use the value at `floor(n ÷ 2)`. This picks the higher middle count when there are two. Set `target = clamp(round(1.10 × middle), 700, 1,800)`. With no qualifying source, start at 1,200. A model can propose a different target in the same range.

For 600, 800, 1,000, and 2,800 words, the starting target is 1,100. The middle resists one unusually long article. The extra 10% leaves room for an example. These are planning choices. Google specifies no preferred word count. [NIST on measures of location](https://itl.nist.gov/div898/handbook/eda/section3/eda351.htm) · [Google's people-first guidance](https://developers.google.com/search/docs/fundamentals/creating-helpful-content)

**Challenge the outline.** When measured, template risk of at least 0.60, intent coverage of 0.40 or less, or additional value of 0.40 or less can prompt a second attempt. Confidence of at least 0.70 that the proposed answer cannot improve on existing coverage can support a refusal. After two attempts, missing support, unusable sections, or persistently low added value can stop the article.

**Result.** The article page shows the plan, evidence, and reasons for any hold. A warning about the outline alone need not prevent a later draft.

### Stage 22. Write and illustrate the draft

| Route | How it works |
|---|---|
| Immediate | The project's selected writer produces the draft during the run. |
| Batch | A compatible writer submits supported work to the provider and waits for a result. Editorial judgment runs separately. |
| Delegated | An authorized agent reads the assigned task, returns the requested output, and lets Neatseo continue validation. |
| Submitted | An authorized client supplies Markdown. Intake checks include 900–2,500 body words and three to nine distinct main sections. Ordinary editorial checks still follow. |

**Layout.** Neatseo derives a stable nonnegative integer n from the run ID. A summary is eligible when `n mod 100 < 50`. An FAQ is eligible when questions exist and `floor(n ÷ 100) mod 100 < 50`. The same request keeps the same structure on retry. Owner exclusions always apply. References, comparisons, and data studies can use a table.

Keep up to five distinct FAQs grounded in observed questions at Jaccard similarity of at least 0.50. Without observed questions, allow up to three proposed questions longer than eight characters. Review the answers against the evidence.

**Illustrations.** Neatseo can use a generated cover, an SVG illustration, or a title card. It can prepare inline figures and alternative text. Two calculations affect how readers see them.

| Calculation | Why |
|---|---|
| Approximate brightness `Y = 0.299R + 0.587G + 0.114B` on 0–255 channels. Use dark ink above 125. | This estimates which foreground is likely to be readable. Check actual contrast separately. [W3C brightness method](https://www.w3.org/TR/AERT/) · [WCAG contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum) |
| Bar width `= 915 × value ÷ largest value` for two to five verified values with the same unit and a positive maximum. | A common scale preserves ratios. Values of 20 and 50 draw at 366 and 915 units. Skip an unsupported comparison. |

**Result.** The writer saves a version of the article with its media, source links, and usage. Reviewers can inspect the draft separately from its eventual website layout. [W3C guidance for informative images](https://www.w3.org/WAI/tutorials/images/informative/)

### Stage 23. Check structure, numbers, and copied text

Neatseo checks the actual text, including the title, links, required blocks, and owner restrictions. The following checks catch common defects before another model evaluates meaning.

| Check | Rule and reason |
|---|---|
| Length and structure | Require one matching main heading, ordered headings, and at least 25 words per main section. The body must have 700 to `max(2,200, round(1.4 × target))` words. The upper limit allows extra explanation for longer plans. |
| Search phrase | Check the title for the phrase in order with limited gaps and the first 120 words for an exact occurrence. Flag stuffing at four or more uses when `uses × phrase length ÷ total tokens > 0.03`. This measures how much text the phrase occupies. The 3% rule belongs to Neatseo. [Google's keyword stuffing policy](https://developers.google.com/search/docs/essentials/spam-policies#keyword-stuffing) |
| Presentation | Titles of 45–62 characters and descriptions of 110–158 are guidance. Google can select a different search title. [Google title links](https://developers.google.com/search/docs/appearance/title-link) |
| Numbers | Compare figures with the attached passages, or all evidence if unlinked. Exemptions include list labels, plain single digits, standalone years from 1900 to 2099, and numbers in the keyword. Replace a citation only when one source uniquely supports all the numbers. |
| Firsthand evidence | When owner facts exist, look for a matching number or at least `min(3, ceil(0.60 × significant terms in a fact))` shared terms. This is an initial use check. Meaning receives a separate review. |
| Repetition | Check duplicate titles, title overlap of at least 0.60 with sufficient terms, shared six-word openings, and heading overlap above 0.60. These checks catch recycled templates. |

**Copied share = `matching eight-word windows ÷ max(1, eligible windows)`.** Compare one word at a time with sources and writing examples after removing markup and quotations. A sequence of r matching windows covers `r + 7` words. Block above 8% copied share or at least 25 consecutive matching words. Eighteen consecutive windows reach that second limit. [Stanford on comparing document fragments](https://snap.stanford.edu/class/cs246-2025/WWW/slides/03-lsh.pdf#page=20)

**Result.** The reviewer sees the passage and issue. Comparing exact words can miss paraphrases, which is why the next stage checks meaning.

### Stage 24. Check meaning and decide whether the revision passes

Neatseo asks the reviewer separate questions about the article, each section, and factual claims. A rating on a 0–2 scale becomes `rating ÷ 2`. A supported 0–1 score can be used directly. Required judgments must be present. A missing judgment stops the review from passing.

| What is judged | Minimum score |
|---|---:|
| Does the opening answer the searcher's question? | 0.60 |
| Are there concrete, useful details? | 0.50 |
| Does the piece add value, sound natural, show originality where assessed, and give practical section-level guidance? Each is checked separately. | 0.40 |
| Does it stay in the selected language? | 0.30 |

**Which claims get checked first?** Use `priority = 2 × has a link + has a number`. A linked number scores three. Review up to 60 high-priority units. A remaining unchecked claim creates a warning and prevents automatic approval. Check the cited passage, the numbers, and the owner's actual offering.

- A selected passage normally needs support of at least 0.50. Practical reasoning can qualify at 0.60 when figures have support.
- A contradiction with the owner's offering at 0.70 blocks. Without selected support, contradiction at 0.70 normally blocks. A linked claim without figures can receive a warning below 0.90.
- Most risk checks start at 0.50. Voice mismatch and excessive similarity to a writing example use 0.80. A competitor endorsement at 0.80 can block during repair and become a warning after two rounds.

These thresholds guide a review. A model can misjudge a subtle claim, so Neatseo keeps the evidence and the reason for the decision. [Research on model judges and their limitations](https://arxiv.org/abs/2306.05685)

**How the editorial score works.** Start with 28 blocking check types weighted at three each and four advisory types weighted at one each. The starting total is `28 × 3 + 4 = 88`. Group findings by code. Set each failed code's weight to its highest reported severity, adding new codes when needed. Count each code once.

**Editorial score = `round(100 × (1 − failed weight ÷ total weight))`.** The weights make blocking problems more visible. Grouping keeps repeated instances of the same issue from dominating the score.

| Findings | Calculation | Decision |
|---|---|---|
| No findings | 100 | Clear |
| One listed advisory | `round(100 × (1 − 1/88)) = 99` | Clear with warning |
| The same listed blocker appears five times | `round(100 × (1 − 3/88)) = 97` | Blocked |
| One listed blocker and one new warning code | `round(100 × (1 − 4/89)) = 96` | Blocked |

**Result.** A score of 97 can still block publication. An automated draft gets up to two targeted repair rounds and eligible fallback edits, with at most eight verification passes. A remaining blocker requires attention or parks the draft.

**How recovery works before Stage 59A**

1. For an existing page, compare its linked headings with the original inventory. Restore their order and rebuild missing sections from the original text and available evidence. Optional layout choices cannot remove a linked section.
2. If a factual contradiction or unsupported claim persists after a targeted correction, Inngest schedules a focused evidence check. Neatseo can also start with the last findings when an owner recovers a parked draft. It uses the project's provider connections for up to one additional search per recovery and reads selected pages. If the search receipt remains uncertain, the original request stays recorded and Neatseo can use saved result URLs without repeating the purchase.
3. Verify new passages, preserve the identifiers of previous evidence and rewrite only the disputed sections. Save the selected sources before reading them. When a response contains only some of the requested sections, ask for the missing sections individually. Keep the original draft until the replacements have been checked.
4. Check the revised text, citations, structure and factual support again. When a page title appears repeatedly at the ends of sentences, check whether each reference can be removed without changing the meaning. Keep a link to the page. A missing judgment or remaining blocker prevents approval. Inngest resumes from saved progress and provider receipts after an interruption.
5. A new automated article follows the existing publication policy after successful checks. Recovering a previously parked draft preserves earlier revisions and returns the result for human review. Choose **Recheck** to verify an unapproved draft again. Neither action authorizes publication.

### Stage 25. Approve the draft or ask for changes

Open the article under **Articles**. The detail page groups the draft, review, preview, performance, plan, evidence and activity. Edit it directly or choose **Revise with AI** and give up to 2,000 characters of feedback. For example, “Replace the generic introduction with a worked example. Keep the prices, sources, and table.”

Neatseo saves a new revision and repeats verification. Approval and preview evidence belong to a specific version. An edit or restored draft needs fresh approval. The owner can also discard an unsuitable draft.

**Why it matters.** Automatic approval applies to eligible generated drafts and repairs with current owner facts and complete checks. Feedback revisions need a new decision. In pull request mode, the owner can grant a one-time exception for up to two named scheduled ideas. Each grant is tied to the eligible run and can be consumed once. Enabling automatic GitHub merging alone does not waive editorial review.

**Result.** Only the approved revision can proceed to the website preview. For an article already on the live site, use Stage 29.

## Publication and revisions

### Stage 26. Build the page in the site's own design

Neatseo reads the site's existing routes, article files, components, layout, fonts, images, author details, and article listings. It adapts the approved content to the supported format, such as Markdown, MDX, a structured content store, or a page built in code.

The proposed change can include the article, media, links, listing, and sitemap. Neatseo limits the normal change to 1–32 files and 2,200,000 bytes. An edited file normally must retain at least 65% of its old text length. This catches large accidental deletions. It cannot establish that the meaning survived.

**Why it matters.** An article should open on the customer's website, use its normal navigation, and appear in the right listing. An isolated build tests the proposed files before they reach the live branch.

**Result.** A versioned set of changes tied to the approved draft and repository commit. A missing route, unsupported format, or unrelated file change can stop the build. The normal path allows up to two proposal repairs and two preview repairs.

### Stage 27. Inspect the rendered website

Neatseo opens the built site at 1440 × 900 and 390 × 844. It checks the article, listing, and relevant surrounding pages. For an update, it can compare the existing public article with the preview at both sizes.

| Check | What can go wrong |
|---|---|
| Address and metadata | Wrong route, missing main heading, wrong title or description, inconsistent preferred URL, or an instruction preventing indexing. |
| Content | The built page loses approved text, a table, an FAQ, an attribution, or a link. |
| Layout | Text overflows, an image fails, mobile navigation covers the article, or text is hard to read. |
| Discovery | The article has no path from its listing, a duplicate card appears, or an internal destination fails. Up to 24 internal links can be checked. |

**Changed pixels (%) = `100 × different pixels ÷ (width × height)`** for equal-sized images. At 1440 × 900, 12,960 changed pixels equal 1.0%. Pixelmatch's 0.1 setting controls how different each pixel must be to count. It sets no page-wide pass percentage. A small change could hide a broken button. [Pixelmatch API](https://github.com/mapbox/pixelmatch#api)

**Result.** Review the screenshots and failed checks alongside the proposed files. Markup can help Google understand the page, but Google decides which search enhancements to show. [Google's structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies)

### Stage 28. Publish through GitHub and verify the public URL

A pull request is a proposed repository change. The publishing setting decides who opens and merges it.

| Mode | After the preview passes |
|---|---|
| Manual | The owner initiates publication and decides when to merge. |
| Open pull requests | Neatseo opens the change and normally waits for a human merge. A separate, limited permission can cover specific scheduled articles. |
| Merge automatically | Neatseo may merge the approved change when checks and branch rules allow it. |

Before merging, Neatseo compares the changed files with the preview, verifies the exact latest commit, and checks whether the base branch has moved. Changes to shared layouts can invalidate the preview. Conflicts, missing check access, pending checks, or a new failure can prevent a merge. A pre-existing failure needs matching evidence from the base branch. [GitHub branch protection](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) · [Merge API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)

If no successful checks appear, Neatseo allows ten minutes for them to start. It limits recovery to two rebuilds, two repairs, and six branch updates. Pull request monitoring stops after 400 rounds or 30 days. This prevents an unresolved change from retrying indefinitely.

**The release has four separate states.**

1. **Merged.** GitHub accepted the expected commit.
2. **Deployed.** The host reports deployment progress or completion, where available.
3. **Verified live.** The expected address serves the approved page. Neatseo checks the response, preferred URL, title, visible content, and required links. It also requests a nonexistent address to detect sites that answer every URL with the same page.
4. **Indexed.** Google reports the page in its index. Neatseo checks sitemap membership and uses URL Inspection when available. A sitemap entry or a request to recrawl is a separate observation. [Google URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect) · [Recrawl requests](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)

Start public checks about two minutes after merge. Retry every five minutes in the first hour, then every 30 minutes, up to 48 hours or 500 checks. The sitemap check can visit up to 12 sitemaps and six direct children per index. Early inspection errors can retry after 30 minutes. Unknown or unindexed pages can be checked daily for up to 28 days.

**Result.** The article can show a verified public link while still waiting for indexing. A stale deployment remains unverified.

### Stage 29. Revise, remove, or restore a published page

**Revise with AI** opens a different workflow once the page is live. People may have edited the repository since the original publication. Neatseo starts with the latest eligible file, its version, and the current branch commit.

1. Open the live article. Edit directly or describe the desired change in up to 2,000 characters.
2. For an AI edit, Neatseo proposes exact replacements. It rejects ambiguous or overlapping edits, unsafe markup, and new link or image destinations.
3. Check meaning, metadata accuracy, style, and every changed section. `Required judgments = 3 + changed sections`. The maximum is 40. Each required score must be present, finite, and **greater than 0.50**. A strong average cannot conceal a failed section.
4. Build and review the page again. Open or update the pull request under the selected merge policy. Recheck the source if the branch changed.
5. Verify the merged file and public page, including a successful response, preferred address, title, and revised text. If the site still serves the old paragraph, the revision remains pending.

**Remove a page.** The owner must authorize removal. Update listings and sitemap entries where needed and check for HTTP 404 or 410. Keep past results. Stop automatic keyword tracking only when no other article needs the term.

**Restore an earlier version.** When files still match, a rollback opens a reversal through GitHub. Automatic rollback is limited to one attempt for an eligible structured-store release that never verified live. Merge permission must still match, the page must remain missing for at least two hours, and no deployment may be pending.

**Result.** An edit is complete when the intended change is visible at the existing address. Review mode still needs a merge decision.

## Results and follow-up

### Stage 30. Read the search dashboard

**Analytics → Search Console** connects search results to pages and dates. Choose 7, 30, 91, or 365 days, all available history, or a custom range up to 800 days. Inspect queries, landing pages, recent imports, missing days, and publication dates. Check whether the data is preliminary before comparing periods.

| Metric | How Neatseo calculates it | Why |
|---|---|---|
| Clicks and impressions | Sum each count over the selected dates at the chosen reporting level. | An appearance and a visit are different events. |
| Click-through rate (CTR) | `100 × total clicks ÷ total impressions`. With zero impressions, show unknown. | Every appearance should have equal influence. |
| Average position | `sum(position × impressions with that position) ÷ impressions with known positions`. No known positions means unknown. | Do not give a missing value a position of zero or give a quiet day the weight of a busy day. |
| Unattributed clicks | `max(0, property clicks − total reported page clicks)`. | Source totals can differ from the visible rows. Keep the gap visible. |
| Percentage change | `100 × (current ÷ previous − 1)` when the previous value is positive and both periods are comparable. | Zero has no meaningful percentage baseline. Show absolute counts instead. |

[Google's performance report](https://support.google.com/webmasters/answer/7576553?hl=en) · [Google's position rules](https://support.google.com/webmasters/answer/7042828?hl=en) · [NIST weighted mean](https://itl.nist.gov/div898/software/dataplot/refman2/ch2/weigmean.pdf#page=1) · [BLS percentage change](https://www.bls.gov/cpi/factsheets/calculating-percent-changes.htm)

**Example.** One day has 10 clicks from 100 impressions at position 4. Another has nine clicks from 900 impressions at position 12. Combined CTR is `100 × 19 ÷ 1,000 = 1.9%`. Average position is `(100 × 4 + 900 × 12) ÷ 1,000 = 11.2`.

If 50 impressions have position 12 and 50 have no position, the average is 12 based on 50 known impressions. All 100 still count toward CTR. This same position rule applies to page recommendations and article performance.

**Result.** A prior period can appear once at least half its dates are present. Neatseo requires complete, settled, unrestricted periods for a full comparison. Filters and reporting limits can change which rows are visible. [Google's explanation of filtering](https://developers.google.com/search/blog/2022/10/performance-data-deep-dive)

**Analytics → Traffic** separates live activity from daily results.

| View | What it shows | When it changes |
|---|---|---|
| GA4 Realtime | Active users and page views over the last 30 minutes for the linked web stream. Repeat views count, so one person can generate several views. | The panel refreshes about once a minute while visible and when you return to the tab. The date filter applies to the daily tables only. |
| Daily traffic | Sessions by landing page and source, key events, sign-ups and purchases. The report uses the linked stream and its configured hostname when available. | The first import covers the last 30 completed days in the property's time zone. Later imports normally refresh the last five completed days. **Sync now** uses the same cutoff through yesterday. |
| Organic sessions | Search-related visits on the search dashboard and in eligible article comparisons. | These use imported sessions with an organic medium. A direct visit can appear in Realtime without increasing organic sessions. |

The live panel requires permission to manage connections, access to the linked Google account and a web stream that matches the website. It is hidden in saved snapshots. A failed request shows an availability message. Google reporting no activity returns zero. [Google's Realtime report](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runRealtimeReport) · [Realtime dimensions and metrics](https://developers.google.com/analytics/devguides/reporting/data/v1/realtime-api-schema)

**Example.** An owner installs the tag today and opens three pages. Realtime can show one active user and three views, while the daily tables still have no sessions for today. Check the daily report after the next import covering that date.

### Stage 31. Identify search changes worth investigating

Neatseo applies minimum counts to avoid reacting to a single appearance. These are prompts to inspect a page. A signal by itself gives no permission to rewrite it.

| Signal | Rule | What to inspect |
|---|---|---|
| New query | No prior impressions, at least five now, a comparable range of at least seven days, and no truncated report. | Does the landing page answer it? |
| Growing | At least five prior impressions, at least ten now, and `current ≥ 1.25 × prior`. | Can the page answer the question more directly? |
| Declining | At least 30 prior impressions over five active dates. The query still appears, with `current ≤ 0.75 × prior` and at least 10 impressions lost. | Did position, intent, or demand change? |
| Near the first results | At least 30 impressions over five active dates and position 5–20. | Is an improvement more useful than a new article? |
| No clicks | At least 25 impressions and zero clicks. | Compare the title and snippet with the search phrase. |
| More than one page | The same query repeatedly brings up competing URLs. | Review the evidence in Stage 17 before consolidating pages. |

**Low CTR.** Round average position to the nearest whole position. For at least 30 impressions, flag `actual CTR < 0.5 × reference CTR`. Skip positions outside the table.

| Position | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Neatseo reference rate | 27% | 15% | 11% | 8% | 7% | 5% | 4% | 3% | 3% | 2.5% |

At position four, three clicks in 100 impressions fall below 4%. Four clicks do not. Position changes the chance of a click, and search layouts also matter. The table is a product benchmark. It should be checked against actual markets and query types. [SISTRIX's study of CTR by layout](https://www.sistrix.com/blog/why-almost-everything-you-knew-about-google-ctr-is-no-longer-valid/)

### Stage 32. Track rankings and Google AI Overview citations

The owner can track up to 200 terms with a selected country and language. A manual lookup can examine a phrase without adding it to recurring tracking. A paid check observes a particular search at a particular time. Search Console averages actual appearances over a period. The two values can differ.

- **Domain rank** is the smallest positive absolute position of an organic result on the domain or its subdomains. Absolute position counts other search elements too. An article needs a match for its normalized host and path. A different page ranking for the domain does not establish this article's position. [DataForSEO result fields](https://docs.dataforseo.com/v3/serp/google/organic/task_get/advanced/)
- **Movement** is `earlier position − current position`. Moving from 18 to 11 is an improvement of seven. Use the last known observation on or before the seven-day or 30-day cutoff. If either side is missing, movement is unknown.
- **Top ten** counts positions 1–10. Average rank uses ranked terms only. Show the count so a smaller measured set cannot look like a gain in coverage.
- **AI Overview citation rate** is `100 × terms citing the site ÷ terms showing an Overview`. Use each term's latest known observation. With zero Overviews, leave the rate blank. `Gaps = shown − cited`. Count each competing host once per missed term. The time chart uses the observations over time.

**Example.** Out of 20 searches, eight show an Overview and two cite the site. The site earns 25% of the available citations, with six gaps. A page-level citation requires that specific page.

**How checks stay affordable.** Skip terms already checked today or still pending. Monday sweeps look 100 places deep. A term checked in the past 35 days but unseen for that long rotates through one of four Monday groups. The group matches when `last ID byte mod 4 = whole weeks since the Unix epoch mod 4`. This spreads repeated misses over four weeks.

On eligible daily runs, check 100 places after more than eight days without a check. Otherwise check 30 for recent top-30 terms. Confirm a shallow 30-place miss at 100 before recording a domain absence. A shallow miss cannot establish an article's rank. A confirmed absence still has no numeric rank.

### Stage 33. Measure an individual publication

For a new page, report results since publication. For an update, exclude the publication date. Compare the 28 days immediately before the change with the latest eligible 28 complete days afterward. Label a shorter follow-up period as preliminary.

| Source | When the comparison is useful |
|---|---|
| Search Console | Both periods have full coverage and recorded impressions for the relevant property and page. A measured zero is valid. |
| Analytics | Both periods have complete landing-page data for organic sessions. Disconnecting GA4 leaves search data available. |
| Rank checks | The latest eligible observation in each period has a numeric position for the actual article. |

**Page share = `100 × page value ÷ site value`** for the same metric and dates when the site total is positive. **Absolute change = `after − before`.** For rates, subtract percentages and report percentage points. For position, a decrease is an improvement.

**Example.** Clicks rise from 80 to 100. The gain is 20 clicks, or 25%. CTR rises from 2% to 2.5%, a gain of 0.5 percentage points. With 2,000 site clicks, this page accounts for 5%.

**Why it matters.** These comparisons show what followed a publication. Seasonality, other releases, and search changes can affect the same dates. Establishing causation requires a credible estimate of what would have happened without the change. [Google research on causal impact](https://research.google/pubs/inferring-causal-impact-using-bayesian-structural-time-series-models/)

### Stage 34. Pause when performance needs investigation

Neatseo uses settled website impressions through three days ago. It skips the decline calculation when the latest usable date is more than ten days old. Let m be prior impressions divided by the number of reported prior days. Multiplying m by the comparison length puts both periods on the same scale.

| Check | Minimum coverage | Pause condition |
|---|---|---|
| Seven days | All seven recent days, at least 14 of the prior 28, and `28 × m ≥ 500`. | `Recent total < 0.40 × 7 × m` |
| Fourteen days | At least 13 recent days and 10 of the prior 14, with `14 × m ≥ 50`. | `Recent total ≤ 0.40 × 14 × m` |

**Decline = `round(100 × (1 − actual ÷ expected))%`.** With 840 impressions over 28 complete days, the next week's baseline is 210. A week with 75 is down 64%. At exactly 84, the strict seven-day comparison does not trigger.

After resuming, the site-wide decline check has a 28-day grace period. The indexing limits in Stage 14 and the separate zero-impression check still apply. For the latter, Neatseo requires three distinct eligible articles, each first seen indexed at least 21 days ago, sufficient complete data for at least 14 days, and direct confirmation of zero impressions for all three.

**Result.** A pause records the reason and sample. Inspect indexing, deployments, data collection, and changes in demand before resuming. [Google's traffic-drop guide](https://developers.google.com/search/docs/monitor-debug/debugging-search-traffic-drops)

## Operations and access

### Stage 35. Report progress and notify the owner

Open **Overview → Activity** to see work for the selected site. **Settings → Activity** shows workspace events for users with permission. **Analytics → Reports** brings together reports, alerts and delivery settings.

Search the activity record by article or event to find a failed step, its latest attempt, and the affected page. Reports include research activity, publication progress, costs, and search performance. The owner can inspect the report, export data, or use configured email and Slack delivery.

**Milestones.** Count settled page clicks and impressions for merged, verified articles from each page's first verification. Click milestones are 1, 10, 100, 1,000, 10,000, and 100,000. Impression milestones are 1,000, 10,000, 100,000, and 1 million. Neatseo limits milestone alerts to one per seven days and ignores crossings older than 14 days.

**Weekly growth.** Use up to 21 earlier reporting dates. Calculate `weekly baseline = prior impressions ÷ prior reported dates × 7`. Compare the latest seven reported dates with that baseline using `growth = 100 × (recent ÷ baseline − 1)`. Highlight growth of at least 25% when the baseline is at least five and recent impressions reach ten. This puts different reporting windows on the same scale.

**Result.** Weekly reports can compare two settled weeks and show recent wins. Failures, missing permissions, and delayed release verification link back to the item that needs attention. A delivery failure does not change the publication result. The activity view can warn about 48 hours without release verification, two consecutive interrupted articles, a week enabled without a first start, or two weeks since the last start.

### Stage 36. Account for costs and reuse work

A provider request can have an estimate, a confirmed charge, or an unresolved outcome. Neatseo stores amounts in microdollars. `US dollars = microdollars ÷ 1,000,000`. The examples below describe the rates stored in this version. A provider receipt resolves actual spend.

**Model calls.** Let I be input tokens, H the cached subset, and O output tokens. Each token rate below uses the project's stored units per thousand tokens.

1. `T = (I − H) × input rate + H × cached rate + O × output rate`, where `0 ≤ H ≤ I`. Subtract cached tokens before counting ordinary input to avoid counting them twice.
2. `Token cost = ceil(T ÷ 1,000)` for ordinary work or `ceil(T ÷ 2,000)` for an eligible discounted batch. A valid router charge replaces that subtotal, including an applicable routing fee.
3. `Recorded cost = token cost + searches × search fee`. Search fees are separate from token usage.

For 10,000 input tokens, including 2,000 cached, 1,000 output tokens, and one search, use rates 750, 75, 4,500, and 10,000 respectively. The token subtotal is 10,650 microdollars. The total is **$0.02065**.

**Keyword requests.** Provider-specific rates override these defaults. Larger requests can cost more because they return more rows or inspect more search results. [DataForSEO's search depth and billing rules](https://docs.dataforseo.com/v3/serp/google/organic/task_post/)

| Request | Default estimate in microdollars |
|---|---|
| Keyword overview, suggestions, or related searches | `12,000 + 120 × rows` for a nonempty request. Count distinct terms or the requested suggestion limit. |
| Domain strength | 24,036 per lookup. |
| Scheduled ranking | `600 × (depth ÷ 10 + 1 + sweep flag)`. A 30-place request also reserves the 100-place confirmation. |
| Live search | `2,000 × (depth ÷ 10 + 1)`. A snapshot reserves 6,000. |

A 30-place check without a sweep reserves `2,400 + 6,600 = 9,000` microdollars, or $0.009. A successful shallow check may avoid the second purchase. Compatible completed search snapshots can be reused for one day, and other eligible keyword research for 30 days. Live and rank requests require fresh observations.

**Cover image.** The current estimate is `ceil(width ÷ 512) × ceil(height ÷ 512) × 287` microdollars. A 1024 × 576 image gives $0.001148. Cloudflare lists a one-megapixel minimum of $0.001146 for the configured FLUX.2 Klein 4B output. The stored tile estimate differs by $0.000002 in this example. [Cloudflare's pricing table](https://developers.cloudflare.com/workers-ai/platform/pricing/)

**Result.** A project can explain what it bought, what came from earlier work, and which requests still need confirmation. The estimates above do not impose a subscription or trial limit.

**How to read a trace.** Open Provider activity in a research run or an article’s Activity tab. Select a request to see its saved inputs, results, attempts and cost. A model can read supplied text without using its own web search tool. In the first eight requests of the example in Stage 18, one DataForSEO search cost $0.006 and seven OpenAI calls cost $0.033108. The subtotal was $0.039108. OpenAI recorded zero web searches because DataForSEO supplied the results.

### Stage 37. Resume interrupted work safely

The web app sends actions to the API. PostgreSQL keeps the project state and decisions. Inngest starts and resumes background work. Workers handle scans, imports, provider calls, and other tasks. The sandbox runs website builds in isolation.

1. Identify the project, work item, and version. Reuse a request ID where supported. Limit concurrent work on the same resource.
2. Save completed steps, provider IDs, receipts, and GitHub references. If a connection breaks, look for the accepted job or pull request before sending another.
3. Before another paid or irreversible action, check whether the account still has permission, automation is active where required, and the revision still matches.
4. Resume from the last safe step. If the outcome of the original request remains unknown, show that uncertainty and stop blind retries.

**Retry timing.** For eligible article failures, `wait in minutes = 2 raised to the attempt number`. Attempts one through four wait 2, 4, 8, and 16 minutes. A fifth failure can park or stop the work. The increasing wait gives a temporary outage time to clear. [AWS on retry timing](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) Batch jobs have a separate polling cycle, typically four minutes. Unconfirmed work can reach a cancellation or uncertainty check after 26 hours.

**How failed work affects the calendar.** Infrastructure failures return the slot. An unreadable source can also return it if the research stage has known costs below $0.01. An eligible first failure outside review can receive a grace period. Other failures can consume the slot. This keeps an expensive failed article from triggering an unlimited series of replacements.

**Why it matters.** Retrying a workflow and submitting a second paid request are different actions. Saved steps and duplicate-event protection help prevent repeated effects. External acceptance still needs reconciliation. [Inngest steps](https://www.inngest.com/docs/durable-execution/primitives) · [Inngest duplicate prevention](https://www.inngest.com/docs/durable-execution/guides-and-advanced/idempotency)

**Result.** Closing the browser does not cancel an accepted job. The activity view shows progress, a retry time when available, or a reason for intervention.

### Stage 38. Use the same project from the dashboard, API, CLI, and MCP

Viewers read reports. Editors can change permitted project content. Admins also manage sites and connections. The owner controls team membership, spending, schedules, sensitive exports, and developer grants. An operation may still require an owner even when an editor can view the page.

| Client | How it finds available actions |
|---|---|
| Dashboard | Select the website. The current role determines which actions are available. |
| REST API | `GET /api/v1/agent` lists permitted operations. `POST /api/v1/agent/{name}` runs one. |
| Command-line interface (CLI) | From the repository root run `bun run neatseo login`, choose a project, then run `bun run neatseo tools` to list available commands. |
| Model Context Protocol (MCP) | Connect to `/api/mcp`. The client lists and calls authorized tools. [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |

A grant applies to a project and to specific capabilities. The owner can review history and revoke access. A client should discover the input fields and confirmation requirements before acting.

CLI sign-in starts with read access. For example, use `bun run neatseo login --scopes research` to request permission for research. Inspect the inputs with `bun run neatseo describe run_research` before starting a paid action. To work on live pages, request the publication scope instead and inspect `change_live_page`. Manage grants under **Settings → Developer access**.

| Task | Read | Change with permission |
|---|---|---|
| Setup | `get_site_profile`, `get_repo_layout`, `get_pages` | `rescan_site`, `reconcile_site_profile`, `set_market` |
| Research | `get_research`, `get_keyword_results`, `get_discovery` | `run_research`, `track_keywords`, `approve_trend` |
| Queue | `get_content`, `get_improvements` | `change_content`, `queue_improvement`, `schedule_research` |
| Writing | `get_article`, `get_writer_tasks` | `change_writing`, `submit_writer_task`, `submit_article` |
| Review and release | `get_review`, `get_publication` | `review_article`, `change_publication` |
| Live pages | `get_live_pages` | `change_live_page` |
| Results | `get_rankings`, `get_article_performance`, `get_content_report` | `set_notification_settings`, `mark_indexing_requested` |

**Example revision.** For a draft, use `review_article` with the draft ID, latest `updatedAt`, rewrite action, and feedback in the change request. For a live page, use `get_live_pages` with its URL to read the current head commit and file version. Send `change_live_page` with `action` set to `rewrite`, `url`, `head`, `sha`, `feedback`, and the authorized confirmation inside `change`. Poll the saved change before retrying.

**Result.** Authorized clients can act as well as read. The website and all three developer clients refer to the same records. A stale version or revoked grant must stop the change.

## Verification and scope

### Stage 39. Check one complete cycle

Use one article to trace the same decision across every screen. The following example uses illustrative numbers.

An invoicing business wants to help customers reconcile card payments. Neatseo finds a phrase with 1,000 estimated monthly searches and KD 20. The site's raw domain rank is 280, giving strength 28 and an initial KD limit of 25. The phrase qualifies on demand and difficulty. It still needs audience fit and a check for an existing answer.

If the site already has a relevant page at position 12, first check whether the page qualifies for an update. If it has no competing page, the new guide can enter the queue. At two requested starts per week, a project in its first four weeks with recent search data still has at most one start per week.

Suppose the draft scores 97 because the source for a payment fee is wrong. The draft waits for a correction. After it passes review, the preview must show the corrected fee and the right source. A successful merge starts live checks. Search measurement comes later.

**Acceptance checks for the next full test**

| Scenario | Observable result |
|---|---|
| Fresh project | Website verification, account selection, and the repository build use the intended site. Switching workspaces exposes no other project's data. |
| Research and costs | Repeating a request reuses eligible results. Missing difficulty stays unknown. A market switch cannot reuse incompatible approvals. |
| Empty queue | Two unsuccessful standard discovery runs can lead to V2. Blocked reserves do not conceal the shortage. A quiet day or full week still holds a start. |
| Evidence and writing | Changed sources trigger revalidation. A missing required judgment, unsupported number, or repeated blocker stops approval. |
| Revision | Feedback produces a new draft. An earlier approval or build cannot release a changed revision. |
| GitHub and deployment | A changed base, unreadable checks, or conflict prevents an unsafe merge. A stale page or an address that returns the wrong page stays unverified. |
| Recovery | Interrupt after provider acceptance and after pull request creation. Confirm one billable task and one intended pull request, or an explicit unresolved state. |
| Analytics | Test mixed known and missing positions, no impressions, a shallow rank miss, and a disconnected Analytics account. Keep known data visible. |
| Realtime traffic | Visit tagged pages on the selected site. Compare active users and page views in GA4 and Neatseo over the same 30 minutes. Confirm the next refresh includes a new view and the daily report still ends at yesterday. |
| Access | Run separate dashboard, REST, CLI, and MCP checks. Revoke the grant and confirm that a stale client cannot continue writing. |
| Unattended operation | From an empty queue, complete two eligible scheduled publications without manual research, edits, retries, merges, or changes to the calendar. Verify both public pages. |

**Validation status.** Live checks have covered draft revisions, recovery of an interrupted provider batch and updates to two published articles after manual merges. Live GA4 totals matched the Traffic panel and a further page view appeared after refresh. The next full check still needs two consecutive scheduled publications from an empty queue without intervention.

### What this version leaves out

The following limits describe the current release. The [Stage 59 roadmap](#stage-59-roadmap-for-marketing-teams) describes planned changes to review, context, collaboration and AI visibility.

- This version publishes through GitHub only.
- Directory searches, backlink outreach and backlink verification are outside this version. Aggregate domain strength and internal links still inform research.
- SEO onboarding does not require a buyer-question library or a traffic collection token. Separate monitoring records may remain available to authorized users.
- Repository guides and saved owner preferences guide writing. Slack supports notifications. Writing through chat, exporting to Notion, collaborative document review, and automatically learned personal preferences remain outside this release.

### Where the formulas and rules live

These paths are relative to the project. A bare filename uses the directory of the preceding path in its row. The external references within each stage explain provider definitions and research methods. For example, `domainDifficulty` sets the site-specific limit, `weaknessOf` and `rankCandidates` score search opportunities, `demandScore` orders tied ideas, and `editorialWeights` scores findings. These are product decisions.

| Stages | Implementation |
|---|---|
| 1–3. Access, scan, and page score | `packages/contracts/src/workspaces.ts`, `packages/db/src/setup.ts`, `apps/worker/src/website/proof.ts`, `crawl.ts`, `digest.ts`, `audit.ts` |
| 4–6. Connections and launch | `apps/api/src/repository-identity.ts`, `repository-inspection.ts`, `setup-google.ts`, `packages/db/src/setup-rules.ts`, `setup-automation.ts`, `automation.ts`, `apps/web/app/start/activation.tsx`, `apps/api/src/setup-routes.ts`, `apps/web/app/start/github.tsx` |
| 7–8. Search candidates and strategy | `packages/db/src/research-choices-search.ts`, `research-choices-history.ts`, `research-input.ts`, `research-engine.ts` |
| 9–11. Difficulty and prioritization | `apps/worker/src/keyword-results.ts`, `packages/contracts/src/keyword-provider.ts`, `packages/db/src/research-choices-math.ts`, `research-choices-model.ts`, `research-engine-policy.ts`, `research-decisions.ts` |
| 12–15. Trends, queue, and timing | `packages/db/src/discovery-research.ts`, `discovery-service.ts`, `content-store.ts`, `content-order.ts`, `content-timing.ts`, `research-service.ts` |
| 16–17. Improvements and links | `packages/db/src/content-jobs.ts`, `improvements.ts`, `improvement-search.ts`, `improvement-links.ts`, `search-opportunities.ts` |
| 18–21. Sources, style, and plan | `packages/db/src/article-input.ts`, `article-evidence.ts`, `article-evidence-sources.ts`, `article-evidence-facts.ts`, `article-style.ts`, `article-writer-plan.ts`, `apps/api/src/repository-writing.ts` |
| 22–25. Draft, checks, and score | `packages/db/src/article-writer-intake.ts`, `article-writer-art.ts`, `editorial-checks.ts`, `editorial-check-originality.ts`, `editorial-check-numbers.ts`, `editorial-judge.ts`, `editorial-judge-claims.ts`, `editorial-workflow.ts`, `article-jobs.ts` |
| 26–27. Build and visual checks | `apps/api/src/native/build.ts`, `apps/api/src/native/visual.ts`, `apps/api/src/repository-preview.ts`, `apps/api/src/sandbox/browser-audit.ts` |
| 28–29. Approval, release, and live edits | `apps/api/src/publication/checks.ts`, `live.ts`, `packages/db/src/publication-policy.ts`, `publication-jobs.ts`, `publication-live.ts`, `owner-pages.ts`, `owner-rewrite.ts` |
| 30–34. Performance and pauses | `packages/db/src/search-history.ts`, `search-intelligence.ts`, `search-opportunities.ts`, `keyword-rules.ts`, `article-performance.ts`, `article-performance-google.ts`, `content-health.ts`, `search-inspections.ts`, `keyword-jobs.ts`, `packages/contracts/src/keywords.ts`, `keyword-provider.ts` |
| 30. Live and daily traffic | `apps/web/app/insights/sources/realtime.tsx`, `traffic.tsx`, `apps/api/src/google-routes.ts`, `packages/google/src/reports.ts`, `packages/db/migrations/0065_search_intelligence.sql`, `0076_analytics_medium.sql` |
| 35–36. Reporting and charges | `packages/db/src/alert-analysis.ts`, `notification-planner.ts`, `report-content.ts`, `article-picture.ts`, `packages/contracts/src/model-routing.ts`, `keyword-provider.ts` |
| 37–39. Recovery and client access | `apps/api/src/workflows.ts`, `content-workflows.ts`, `agent-api.ts`, `agent-content.ts`, `agent-owner.ts`, `apps/cli/src/args.ts`, `packages/db/src/article-batch.ts`, `article-recovery.ts`, `content-cycle.ts`, `tests/e2e/agents.spec.ts`, `content.spec.ts` |

### Open-source references by stage

**Uses** identifies software in the current project. **Study** points to a public implementation, API client or editorial guide that helps explain or check the approach. A reference client describes the service interface. Neatseo can call the service directly. Each row links to the Neatseo code that makes the actual decision. The [formula map](#where-the-formulas-and-rules-live) lists related files.

| Stage | Repository | What to check in Neatseo |
|---|---|---|
| 1. Sign-in and ownership | Uses [Better Auth](https://github.com/better-auth/better-auth) | [Google sign-in](../apps/api/src/auth.ts) establishes identity. [Domain proof](../apps/worker/src/website/proof.ts) separately checks the website. |
| 2. Site profile | Uses [Cheerio](https://github.com/cheeriojs/cheerio) | [Extract public page content](../apps/worker/src/website/document.ts) before Neatseo proposes a business profile. |
| 3. Technical checks | Uses [robots-parser](https://github.com/samclarke/robots-parser) | Read crawl rules. The [audit](../apps/worker/src/website/audit.ts) sets Neatseo’s page score. |
| 4. Repository and build | Study [GitHub Checkout](https://github.com/actions/checkout/blob/f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a/src/git-source-provider.ts#L185-L230) | Check which revision is being built. [Repository matching](../apps/api/src/repository-identity.ts) and sandbox execution stay in Neatseo. |
| 5. Provider access | Uses [Zod](https://github.com/colinhacks/zod) | Validate [connections and settings](../packages/contracts/src/setup.ts). Neatseo controls each [project credential](../packages/db/src/provider-credentials.ts). |
| 6. Automation | Uses [Zod](https://github.com/colinhacks/zod) | Validate the [launch request](../packages/contracts/src/setup.ts). [Setup rules](../packages/db/src/setup-rules.ts) determine current defaults. See 59A for the proposed changes. |
| 7. Existing demand | Study [Google’s Search Console client](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L478-L525) | Check the request dimensions. [Query selection](../packages/db/src/research-choices-search.ts) sets the local cutoffs. |
| 8. Topic expansion | Study [DataForSEO Labs](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/docs/DataforseoLabsApi.md#L15-L16) | Compare related terms with keyword suggestions. The [research engine](../packages/db/src/research-engine.ts) decides how widely to search. |
| 9. Difficulty | Study [DataForSEO keyword overview](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/docs/DataforseoLabsApi.md#L40) | Check which measurements the provider returns. [Difficulty limits](../packages/db/src/research-choices-math.ts) depend on the site. |
| 10. Candidate fit | Study [Marketing Skills](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/content-strategy/SKILL.md#L193-L243) | Check whether a topic serves a real buyer. [Eligibility and duplicate rules](../packages/db/src/research-decisions.ts) belong to Neatseo. |
| 11. Search results | Study [DataForSEO organic results](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/docs/SerpApi.md#L14-L22) | Inspect organic results before [scoring an opportunity](../packages/db/src/research-engine-policy.ts). |
| 12. Trends | Study [DataForSEO autocomplete](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/docs/SerpApi.md#L75-L79) | Check how suggestions are requested. [Trend discovery](../packages/db/src/discovery-research.ts) handles dates and evidence. |
| 13. Queue order | Study [Marketing Skills](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/content-strategy/SKILL.md#L193-L243) | Compare intent and relevance. Neatseo’s [queue order](../packages/db/src/content-order.ts) determines the actual next item. |
| 14. Calendar | Study [Google’s URL inspection input](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L309-L330) | Identify the page to inspect. The [calendar](../packages/db/src/content-timing.ts) chooses eligible dates and weekly limits. |
| 15. Replenishment | Uses [Inngest](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) | Resume [research jobs](../apps/api/src/research-workflows.ts) safely. Neatseo decides which reserves count and when to widen the search. |
| 16. Page improvements | Study [Google’s search results fields](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L165-L192) | Check clicks, impressions and position. The [improvement planner](../packages/db/src/improvements.ts) applies waiting periods. |
| 17. Related pages | Study [Marketing Skills](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/site-architecture/SKILL.md#L260-L305) | Check how pages relate. Neatseo [chooses relevant links](../packages/db/src/improvement-links.ts) and suppresses duplicates. |
| 18. Evidence | Uses [Cheerio](https://github.com/cheeriojs/cheerio) | [Read public pages](../apps/worker/src/article-evidence-fetch.ts) before selecting evidence. The minimum evidence rules belong to Neatseo. |
| 19. Facts | Study [FActScore](https://github.com/shmsw25/FActScore/blob/f28272deffcf33efc1f1117d5479c10bb75221a9/factscore/factscorer.py#L208-L261) | Compare one claim at a time against retrieved text. [Keep each passage and its source](../packages/db/src/article-evidence-facts.ts). |
| 20. Voice | Study [Eve Content Agent](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/skills/blog-style/SKILL.md) | Compare guidance and examples with [current style selection](../packages/db/src/article-style.ts). Format-specific templates arrive in 59E. |
| 21. Outline | Study [Eve’s source checks](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L29-L38) | Surface missing evidence before writing. [Outline requirements](../packages/db/src/article-writer-plan.ts) are specific to the page. |
| 22. Writing | Study [Eve’s blog structure](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/skills/blog-style/SKILL.md) | Compare the article structure. Neatseo controls [draft generation](../packages/db/src/article-writer-text.ts) and [illustrations](../packages/db/src/article-writer-art.ts). |
| 23. Structure and originality | Study [Eve’s style checker](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/tools/check_style.ts) | Compare direct text checks with [Neatseo’s checks](../packages/db/src/editorial-checks.ts). Numeric support and overlap rules are separate. |
| 24. Editorial review | Study [FActScore](https://github.com/shmsw25/FActScore/blob/f28272deffcf33efc1f1117d5479c10bb75221a9/factscore/factscorer.py#L208-L261). Uses [Inngest](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) | Verify claims against passages, then [save repairs and recheck](../packages/db/src/editorial-workflow.ts). The score and blocking conditions are Neatseo decisions. |
| 25. Revision approval | Study [Payload](https://github.com/payloadcms/payload/blob/e2ef403795f40adaa150f53263b49c0adc86c5cf/packages/payload/src/collections/operations/restoreVersion.ts#L130-L166) | Compare permissions on saved versions. [Neatseo’s editorial service](../packages/db/src/editorial-service.ts) ties the decision to a revision. |
| 26. Native implementation | Uses [Babel](https://github.com/babel/babel) and [Marked](https://github.com/markedjs/marked) | [Read JSX components](../apps/api/src/native/elements.ts) and [render content](../apps/api/src/native/write-custom.ts) in the target site. |
| 27. Visual checks | Uses [Playwright](https://github.com/microsoft/playwright) and [pixelmatch](https://github.com/mapbox/pixelmatch) | [Render the site](../apps/api/src/site-renderer.ts) and [compare screenshots](../apps/api/src/repository-preview.ts). Neatseo evaluates which changes are expected. |
| 28. Release | Study [GitHub Checkout](https://github.com/actions/checkout/blob/f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a/src/git-source-provider.ts#L185-L230) | Confirm the revision before [checking GitHub](../apps/api/src/publication/checks.ts) and [verifying the live page](../apps/api/src/publication/live.ts). |
| 29. Live edits | Study [Payload’s version restore](https://github.com/payloadcms/payload/blob/e2ef403795f40adaa150f53263b49c0adc86c5cf/packages/payload/src/collections/operations/restoreVersion.ts#L130-L166) | Compare restoring a draft with authorizing new content. [Neatseo’s live editor](../packages/db/src/owner-pages.ts) also verifies the deployed result. |
| 30. Analytics | Study [Search Console](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L165-L192) and [GA4](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/analyticsdata/v1beta.ts#L2235-L2284) | Separate search data from real-time visits. [Report ingestion](../packages/google/src/reports.ts) preserves missing measurements. |
| 31. Search changes | Study [Google’s search dimensions](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L478-L525) | Compare equivalent queries and pages. [Opportunity detection](../packages/db/src/search-opportunities.ts) sets the thresholds. |
| 32. Rankings | Study [DataForSEO search tasks](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/README.md#L103-L124) | Follow a task ID to its results. [Neatseo’s keyword worker](../apps/worker/src/keyword-results.ts) distinguishes ranking evidence from Overview citations. |
| 33. Publication results | Study [Google’s search filters](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L478-L525) | Check the measured URL and dates. [Article performance](../packages/db/src/article-performance-google.ts) determines which observations belong to that page. |
| 34. Pauses | Study [Google’s inspection fields](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L309-L330) | Check whether inspections exist. [Site health](../packages/db/src/content-health.ts) controls when automation pauses. |
| 35. Reporting | Uses [Inngest](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) | Run background work. [Notification planning](../packages/db/src/notification-planner.ts) determines recipients, milestones and repeat limits. |
| 36. Provider costs | Study [DataForSEO’s request lifecycle](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/README.md#L103-L124) | Reconcile a provider task before resubmitting it. [Keyword pricing](../packages/contracts/src/keyword-provider.ts) and [model usage](../packages/contracts/src/model-routing.ts) stay separate. |
| 37. Recovery | Uses [Inngest](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) | Resume [completed steps](../apps/api/src/content-workflows.ts). [Article recovery](../packages/db/src/article-recovery.ts) also checks earlier provider receipts. |
| 38. Clients | Uses [Hono](https://github.com/honojs/hono) and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | [Expose operations](../apps/api/src/agent-api.ts) across clients. Enforce project access in the shared service. |
| 39. Full cycle | Uses [Playwright](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/api-testing-js.md#L222-L272) | [Check the full cycle](../tests/e2e/cycles.spec.ts) against saved results. Two unattended releases require separate live evidence. |

## Stage 59 roadmap for marketing teams

**Status.** Proposed work. Stages 1–39 describe the current product. 59A is on hold. [59B](#59b-business-context-and-integrations) includes the source connections previously planned for 59D. The remaining stages keep their original letters.

**Goal.** A marketing lead can start research, supply trusted business information, review a page, and measure the result. A site administrator connects the repository and sets release permissions once. Marketing can then work without using GitHub or a terminal.

**Example.** An invoicing company launches automatic reconciliation. A product manager records the release in Notion. Marketing confirms who can use it and approves the wording. Neatseo can now suggest a finance-team page, correct an older guide and link to a new case study. A reviewer checks the changes in Google Docs. After approval, Neatseo builds and verifies the page. The team can check whether buyer questions now receive more relevant answers and whether visits changed. Each change remains traceable to a source or a decision.

| Implementation stage | Product steps affected | Result to demonstrate |
|---|---|---|
| [59A](#59a-access-and-approval) (on hold) | 1–7, 24–28, 38 | A marketer can start research safely and understand a stopped draft. |
| [59B](#59b-business-context-and-integrations) | 2, 5, 7–29, 35–38 | Slack, Notion and Google Docs update independently. The team can trace each approved fact to its sources and see which articles use it. |
| [59C](#59c-ai-visibility) | 7–17, 30–38 | The team can see sampled AI answers, citations, missing coverage and suggested actions. |
| [59E](#59e-writing-skills-and-page-templates) | 20–24, 26–27 | Each type of page has a repeatable voice and structure, even on a new site. |
| [59F](#59f-comparison-and-audience-pages) | 8–17, 21–28 | A suitable comparison or audience page can be proposed on day one. |
| [59G](#59g-feedback-and-memory) | 20, 24–25, 29 | An editor can choose which feedback should apply again. |
| [59H](#59h-google-docs-review) | 24–29, 37–38 | A reviewer can return comments and edits without losing another person's changes. |
| [59I](#59i-page-updates-and-internal-links) | 13–17, 25–34 | The team learns which pages a new fact or case study affects. |
| [59J](#59j-release-tests) | 1–39 | The full workflow passes across the dashboard, REST API, CLI and MCP. |

**Build order.** Start with business context and integrations (59B), then AI visibility (59C). With consent, record a baseline using public information and existing search data before making page changes. Private connections are optional. Continue with templates (59E), comparison and audience pages (59F), reusable feedback (59G), Google Docs review (59H) and page updates (59I). Run the relevant 59J checks at each step and the full set before release.

**Reading the references.** [Stages 1–39](#open-source-references-by-stage) list the software used today and useful comparison projects. Each Stage 59 section maps the proposed steps to specific source files. Follow the links to inspect the version reviewed. A reference provides an example to study. The Neatseo team owns the permission rules, costs, measurements and release criteria described here.

### What to reuse

| Existing component | Decision |
|---|---|
| Neatseo dashboard and clients | Keep the existing destinations and add **AI visibility** beside Analytics. Use existing shadcn components, article pages and evidence drawers. Share authorization and actions through the [agent operations](../apps/api/src/agent-operations.ts) and [content API](../apps/api/src/agent-content.ts). |
| Neatseo infrastructure | Keep Google sign-in, project membership, Postgres, [provider credentials](../packages/db/src/provider-credentials.ts), [model routing](../packages/contracts/src/model-routing.ts), [Inngest workflows](../apps/api/src/workflows.ts), sandbox previews and GitHub publication. Use the project's connected provider keys. Show which service receives data and what may cost money. |
| Eve Content Agent | Adapt its approach to skills, shared rules, independent style review, conversation and personal preferences. The [template package](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/package.json) is a starter application built with the Eve framework. The [published workflow](https://vercel.com/templates/eve/eve-content-agent) takes Slack requests, reads Notion and creates approved Notion drafts. Neatseo will keep its article revisions, approvals and publisher. |
| Optional Eve runtime | Defer a separate [Eve server](https://eve.dev/docs/guides/deployment/self-hosting) until conversational authoring warrants it. If introduced, it must call the same restricted Neatseo operations. Keep one scheduler, one record of charges and one release decision. |
| Storage | Inventory existing site settings, evidence, revisions, jobs, checks and schedules before each migration. Keep per-run inputs on the existing run or revision. Add durable records only when a source, rule, permission or review must be independently updated, revoked or queried across articles. Share the same source model across connectors. Start with keyed lookups and Postgres text search. Measure missed matches on reviewed examples before adding another search service. |

### Navigation and usability tests

Use **Overview · Articles · Queue · Analytics · AI visibility · Settings** as the proposed top navigation. Keep the project switcher and search accessible. Give each destination its own shareable URL and remember filters when returning from details. On small screens, use the same labels in the navigation menu. Use full pages for sustained work, side drawers for evidence and dialogs for confirmation.

| Task | Starting point | What the person sees first |
|---|---|---|
| Start safely (59A, on hold) | Overview → Setup | See whether research, drafting and publishing are ready. Show who can complete each missing step and where to request approval. |
| Confirm what the company offers (59B) | Settings → Business context → Review | Compare the current and proposed facts, their evidence and affected articles before deciding. |
| Keep sources current (59B) | Settings → Business context → Sources | Preview selected Slack conversations, Notion pages or Google Docs. Check the last successful sync and permissions for each selection separately. |
| Check visibility in assistants (59C) | AI visibility | Overview, Questions, Competitors and Citations. Start with a suggested question set, actual coverage and a cost preview. Each result links to the supporting answer and any proposed action. |
| Choose a voice and structure (59E) | Articles → Templates | Cards for each page type with a short sample and the number of articles using it. Open a full-page editor with the outline beside a live sample. Switch audience or voice and see what changes before saving. |
| Plan a commercial page (59F) | Queue → Opportunities | Filters for comparisons, audience pages and guides. Each row explains the buyer's decision, evidence gaps and whether to improve an existing page. Open the proposed outline or add it to Queue. |
| Reuse a correction (59G) | Articles → Review | Start with “Only this revision”. Preview the proposed rule and who it affects before saving. Manage shared rules under Articles → Templates → Writing rules. Link each applied rule back to its origin. |
| Collaborate in Google Docs (59H) | Articles → Review → Review in Google Docs | Show the shared version, reviewers and outstanding comments. Return to the same page to compare edits, resolve conflicts and approve a new revision. Reading a source in 59B grants no permission to share a draft. |
| Update a live page (59I) | Queue → Improvements | Show the affected page, the new evidence and the proposed change. Compare versions before deciding whether to proceed. |

**Usability test.** Give a marketer the tasks above in a fresh project. Ask them to find each starting point without a walkthrough, tell which change will affect future articles, identify who can see a shared draft and locate the evidence for a competitor citation. Repeat on a narrow screen with keyboard navigation. Verify loading, empty, unavailable, revoked-access and retry states. In each case the page must explain what is missing and offer a permitted next step. Check that Back restores the same project, filter and scroll position.

### 59A Access and approval

**On hold.** Keep the existing onboarding, repository requirements, permissions and publishing defaults during 59B. The proposals below are separate from the owner recovery flow already available.

**Available today.** An owner can open an eligible stopped draft, choose **Recover draft** and inspect the result under **Review**. **Activity → Revision history → Saved review** keeps the earlier findings. Neatseo checks the revised copy before asking the owner for approval. Recovery is covered in [Stage 24](#stage-24-check-meaning-and-decide-whether-the-revision-passes). Existing automation settings still apply to new automated drafts.

**Planned outcome.** A new project starts with human review. A marketer can research and prepare a draft while engineering finishes the publishing setup.

**Reuse.** The [setup rules](../packages/db/src/setup-rules.ts) currently default review to off. [Activation](../packages/db/src/setup.ts) can suggest automatic merging and puts GitHub and Google ahead of activation. [Research readiness](../packages/db/src/research-input.ts) already separates common requirements from repository checks. [Workspace permissions](../packages/contracts/src/workspaces.ts) and the [article service](../packages/db/src/article-service.ts) need separate checks for editing and spending.

1. Show three independent states on Overview. **Research** needs a verified site, profile, page scan, market, verified keyword and model connections, and authorization for any charges. **Drafting** needs a topic, usable evidence, writing access and approved provider usage. **Publishing** additionally needs a matching repository, valid destination, build and release authorization. Explain missing Google data beside each dependent feature. Keep indexing and publication safeguards intact.
2. Let the owner delegate commenting, editing and approving separately. A viewer can read permitted material. An editor can propose changes. A reviewer can approve an exact revision when assigned. The owner controls connections, provider usage, publishing and automation. A grant can narrow a user's access. It cannot expand it. Recheck the actor and project when a queued operation executes.
3. Default new sites to **Review before publication** and **Publish manually**. Offer an explicit choice to open a pull request after approval. Keep automatic approval and automatic merging as separate owner choices. Preserve prior explicit settings. Require confirmation where a previous default has no consent record. Record the policy, actor, revision and time.
4. Put copy, claims, metadata, structured data and image descriptions in the review. Show the rendered changes before release. A changed revision or material evidence invalidates its approval. A changed build requires a fresh preview. Google advises manual accuracy review, including metadata. The permission choices are Neatseo product decisions. [Google Search guidance](https://developers.google.com/search/docs/fundamentals/using-gen-ai-content)
5. Extend the existing owner recovery action to delegated editors within their permissions. Show the exact passages and repair history alongside the new revision. Require separate authorization for spending. Reuse [article recovery](../packages/db/src/article-recovery.ts) and the [article page](../apps/web/app/dashboard/content/article-page.tsx).

| Step | Repository and use |
|---|---|
| 1. Show what is ready | [Better Auth’s action check](https://github.com/better-auth/better-auth/blob/cc9fe2ae7dc215e218e7ef3207f5b88ab8243554/packages/better-auth/src/plugins/access/access.ts#L113-L151) checks each requested operation. Combine role checks with the [research requirements](../packages/db/src/research-input.ts) to explain each disabled action individually. |
| 2. Delegate access | [Better Auth’s role definitions](https://github.com/better-auth/better-auth/blob/cc9fe2ae7dc215e218e7ef3207f5b88ab8243554/packages/better-auth/src/plugins/access/access.ts#L158-L169) separate resources from actions. Keep Neatseo’s workspace permissions and check them again when a job runs. |
| 3. Ask before publishing | [Eve’s approval step](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L55-L69) waits for an explicit decision before writing a draft to Notion. Neatseo needs separate controls for editorial approval and a GitHub release. |
| 4. Bind approval to a version | [Payload’s version restore checks](https://github.com/payloadcms/payload/blob/e2ef403795f40adaa150f53263b49c0adc86c5cf/packages/payload/src/collections/operations/restoreVersion.ts#L130-L166) distinguish the status being written. [GitHub Checkout](https://github.com/actions/checkout/blob/f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a/src/git-source-provider.ts#L185-L230) verifies the selected commit. In Neatseo, a changed draft or build requires fresh checks. |
| 5. Recover a stopped draft | [Inngest’s durable steps](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) let a job resume. Keep [repair history](../packages/db/src/editorial-workflow.ts) and the original provider receipts. Check who can spend before requesting new work. |

**Acceptance test.** Start from a fresh project without GitHub or Google reporting. Complete authorized research and save a draft. Confirm publishing is unavailable and a viewer cannot trigger spending. Connect GitHub, approve a version, edit it and verify the old approval cannot release it. Revoke a role mid-job and verify the worker stops before the next privileged action. Reopen a parked draft with a missing linked heading and an unsupported claim. Show both issues, correct them, recheck and require fresh approval. Verify existing projects retain their documented choices.

### 59B Business context and integrations

**Outcome.** Open **Settings → Business context** to see what the company offers, where each statement came from and which pages use it. The owner can correct a fact once and see which drafts need another check.

The three optional connections are **Slack, Notion and Google Docs**. Each reads only the locations the owner selects. A project can use any combination, including none. The existing website scan and owner entries still work. GitHub keeps its current role in setup, site builds and publication. It adds no knowledge feed. Google Docs collaboration belongs to [59H](#59h-google-docs-review).

**Example.** Slack announces automatic invoice matching. Notion lists the plans that include matching. A Google Doc explains how finance teams use it. All three statements can help the same article. Each retains its own evidence. If Notion misses a sync, Slack and Google Docs can still update. A missing mention does not retract a feature.

| Work | Start here | Result |
|---|---|---|
| Set up the project | [59B.1](#59b1-open-business-context) through [59B.5](#59b5-track-each-source-independently) | The team can inspect existing knowledge and choose what to connect. |
| Read selected material | [59B.6](#59b6-read-google-docs), [59B.7](#59b7-read-notion) and [59B.8](#59b8-read-slack) | Each connection imports and updates its own material. |
| Decide what is true | [59B.9](#59b9-preserve-the-original-passage) through [59B.14](#59b14-enforce-permissions-at-every-use) | A reviewer can trace, compare, approve and withdraw claims. |
| Use knowledge safely | [59B.15](#59b15-select-facts-for-each-task) through [59B.18](#59b18-control-model-use-and-costs) | Research and articles use the right facts. Interrupted work can resume. |
| Inspect and verify | [59B.19](#59b19-explain-each-change) through [59B.21](#59b21-verify-the-complete-workflow) | The dashboard and clients agree on versions, permissions and results. |

**How connections work.** Use [Composio's managed authentication](https://docs.composio.dev/docs/authentication/managed-auth-for-custom-tools) for Slack, Notion and Google Docs. Composio holds and refreshes the provider credentials. Neatseo decides which material to read, who can view it and which statements may be used. Inngest schedules separate jobs for each selection. Neon Postgres stores the evidence and review history. Apply the access, recovery and cost rules in 59B.14, 59B.17 and 59B.18 from the first import.

The owner connects an account, previews individual links and confirms only the material to import. A read can consume Composio usage. Reading a source requires no model call. Later extraction uses the project's authorized model and BYOK settings. Keep model access, Google sign-in, reporting, Slack notifications and GitHub publishing independent of these three connections.

#### 59B.1 Open Business context

| Tab | What the user sees and can do |
|---|---|
| Overview | Read the business description, products and audiences. See what changed, what needs a decision and which articles depend on it. |
| Sources | Choose a connection, inspect its scope, check its last successful sync, retry, pause or disconnect it. |
| Knowledge | Search by product, market, status or source. Open a fact to see its proof, earlier versions and affected articles. |
| Review | Compare proposed changes and resolve conflicts. Show the impact before the reviewer decides. |
| Activity | Follow an import through extraction, review and use in an article. Inspect failures and costs. |

Use the existing [detail drawer](../apps/web/components/ui/detail-sheet.tsx) for evidence and a full page for long comparisons. Give each tab a shareable project URL. Preserve filters and scroll position on return. Use [shadcn tabs](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/bases/base/ui/tabs.tsx#L7-L81) and [sheets](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/bases/base/ui/sheet.tsx#L39-L65).

**Acceptance test.** On desktop and phone, find one fact, inspect its proof and return to the same filtered list. Repeat with a keyboard. Check loading, empty, restricted and error states. Each state explains the next permitted action.

#### 59B.2 Bring existing information into the same view

Start with the [website profile](../packages/db/src/website-profile.ts#L147-L165), site inventory, products, [owner facts and writing rules](../packages/db/src/setup-rules.ts#L72-L103). Preserve the source, date and any recorded approval. Label unreviewed website claims as suggestions. Never invent a reviewer for older entries.

Separate factual statements, customer evidence, writing guidance and examples. A past article can demonstrate tone or point to a claim worth checking. A generated article cannot independently verify its own claim. Follow [Eve's distinction between style and source material](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L11-L38).

**Acceptance test.** Open an established project and a new site with no articles. Import twice. Existing owner entries keep their origin, scan results have evidence, and no entry duplicates or moves between projects. Both projects work without external accounts.

#### 59B.3 Store the evidence once

Review the existing [article records](../packages/db/src/article-schema.ts#L69-L90) and [project credentials](../packages/db/src/provider-credentials.ts) before proposing a migration. The following are responsibilities. Final table boundaries depend on which records need independent updates, access checks and lookups.

| Record | Information to keep |
|---|---|
| Source | Workspace, project, provider account, selected locations, grant reference, access and retention rules, sync progress and last success. Keep only a protected reference to the Composio user and connected account in Neatseo. Keep the Composio project key on the server. |
| Document or message version | Stable external ID, original link, version or content hash, author if known, source time, import time, permitted content and passage locations. |
| Fact version | Exact statement, product, audience, market, language, effective period, review status, reviewer, decision time, allowed uses and previous version. |
| Evidence and article references | Link each fact to every supporting document version and passage. Store compact fact and evidence IDs with each article revision and section. Keep private text in storage where access can be withdrawn. |

Share these records across all three connectors. Keep separate evidence links even when two sources have identical wording. Adapt [Graphiti's source IDs and dates](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/edges.py#L56-L104) and [Onyx's access records](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/access/models.py#L56-L91). Use Postgres relationships and indexes. No graph database or separate vector database is required.

**Acceptance test.** Give two projects the same product name and different prices. Add two proofs for one price. Replace one proof. Retrieve the current version, its history and both origins in the correct project. Confirm the other project cannot find them.

#### 59B.4 Connect only what the owner selects

1. Configure one [read-only connection per provider](https://docs.composio.dev/docs/authentication/controlling-scopes) in Composio. Check the consent screen. If the managed app requires broader access, use a restricted app through Composio or leave that provider unavailable. Provider consent and the owner's list of permitted links are separate controls.
2. From **Sources**, choose a provider. The server checks ownership and opens a [Composio Connect Link](https://github.com/ComposioHQ/composio/blob/23b22361f964b26f75bd0a133329093ac435b42d/ts/packages/core/src/models/ConnectedAccounts.ts#L402-L445). Bind this attempt to the user, session, workspace, project and provider. On return, check the account ID, owner, configuration and active status against Composio. Ignore account IDs supplied by the browser.
3. Start with individual Slack threads, Notion pages and Google Docs. Show the account, destination project, sample, visibility, permitted uses and any unavailable links. Never start a workspace crawl. Cancelling discards the pending grant and leaves the knowledge list unchanged.
4. Confirm the chosen links. Recheck each link and the previewed version before storing it. Report failures per link. A successful selection has its own checkpoint and retry time. Remove access to a disconnected selection immediately and release its connection when no other selection needs it.
5. Use the [Composio TypeScript SDK](https://github.com/ComposioHQ/composio/blob/23b22361f964b26f75bd0a133329093ac435b42d/ts/packages/core/src/models/Tools.ts#L1718-L1765) from the backend. Allow only specific provider reads and account checks. Pass the verified connection on each request. Never forward arbitrary URLs, tools or credentials from a browser or model. Keep source content and credentials out of job events and logs.

Follow the project and session checks in [Google grant management](../packages/db/src/google-service.ts#L175-L210). Adapt [Eve's per-user connection](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/connections/notion.ts#L24-L54) and [Onyx's connector interface](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/interfaces.py#L327-L385). Keep write tools outside these connections.

**Acceptance test.** Reject a swapped account, expired callback, changed preview or wrong project. Cancel before confirmation and verify no import starts. Select two items in a larger account. Only those two appear. Remove one selection and confirm the next job cannot read the removed item. Switching projects never inherits the selection.

#### 59B.5 Track each source independently

Use Inngest for scheduled checks, retries and recovery. Recheck the saved Composio connection before reading each permitted location. Each selection keeps its own last attempt, last successful sync, next page or change token, error and access status. Show **Syncing**, **Current**, **Partial**, **Paused**, **Retry scheduled** or **Reconnect required** beside the affected selection. Show the time of the last successful check even after a failure.

| Observation | Decision |
|---|---|
| A fact appears in one source only | Keep the evidence. Silence elsewhere has no effect. |
| A source is delayed, paused or only partly read | Retain the last complete version and mark its age. Continue other sources. Withhold content if access cannot be confirmed. |
| An edit removes a sentence | Retire that passage as current proof. Check other evidence before marking the claim unsupported. |
| A document moves out of scope, disappears after a confirmed deletion or loses access | Stop using that copy immediately. Reassess only the facts that depend on it. |
| An old event arrives after a newer edit | Fetch the latest authorized version. Preserve history and prevent the old event from restoring stale data. |

Follow [Onyx's incomplete scan check](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/background/celery/tasks/pruning/tasks.py#L760-L792). A partial listing cannot prove deletion. Compare statements under 59B.11 only when their subject and meaning overlap.

**Acceptance test.** Delay Notion, edit a Slack thread and add an unrelated Google Doc. The two successful imports finish independently. No conflict or deletion appears because Notion is behind. Resume Notion, replay an earlier event and verify the newest valid version remains current.

#### 59B.6 Read Google Docs

Read [individual Google Docs through Composio](https://docs.composio.dev/toolkits/googledocs). Start with the selected document links. Enable Drive change tracking only with separate authorized read access. Keep access limited to the selected document IDs. Exclude folder crawls, Sheets, Slides and other Drive files. The existing [Google reporting grants](../packages/google/src/oauth.ts#L21-L24) cover Search Console and Analytics. Request separate document access and explain the scope in the consent screen. Use read operations only. [Google Drive access scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

1. With Drive access, capture a [Drive change token](https://developers.google.com/workspace/drive/api/guides/manage-changes) before the first import. Read the selected documents and process changes since that token to catch edits during import.
2. Read all tabs, including nested tabs. Preserve tab IDs, headings, tables, lists, text and links. Exclude comments and pending suggestions from factual evidence. If the accepted text is unavailable, report the affected document as incomplete. [Docs tabs](https://developers.google.com/workspace/docs/api/how-tos/tabs) and [suggestion views](https://developers.google.com/workspace/docs/api/how-tos/suggestions)
3. Follow every changes page. Save the token for the next sync only after the final page commits. Ignore unselected IDs. A renamed or moved document keeps its identity while selected and accessible. Recheck authorization on removal, trash or loss of access.

Use the [Google Docs client options](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L4970-L4983) and [Drive change tokens](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/drive/v3.ts#L554-L571). Adapt [Onyx's selection by ID](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/google_drive/connector.py#L579-L605).

**Acceptance test.** Select one of two Docs. Edit a nested tab during import, suggest a different price and rename the file. The accepted edit appears once. The suggestion and second document stay out. Revoke and restore access, then delete the file. Verify the evidence status at each step.

#### 59B.7 Read Notion

Connect [Notion through Composio](https://docs.composio.dev/toolkits/notion). Use a Notion OAuth connection with **Read content** and **Read comments**. Keep editing, inserting content, posting comments and reading user profiles disabled. Limit reads to the pages the owner shares and selects. Let the owner select pages and explicitly include accessible descendants or database entries. Keep the selected roots visible. Follow pagination and nested blocks in order. Preserve page and block IDs, heading paths, tables, lists, links and relevant properties. Mark inaccessible or incomplete branches separately.

Read [unresolved comments and replies](https://developers.notion.com/reference/list-comments) on the chosen page and its permitted blocks. Keep the comment, discussion and parent IDs. Show them in **Knowledge → Feedback** with the original source. A comment cannot approve a claim, change a draft or trigger a publication. If a discussion vanishes from a complete read, retire it as feedback. A partial read cannot establish that it vanished.

Verify each webhook against the original request body. Treat the event as a signal to fetch the latest permitted content. Recheck parentage and access after a move. Handle edits, archiving, restoration and deletion. Reconcile missed events periodically. [Notion event delivery](https://developers.notion.com/reference/webhooks-events-delivery)

Follow the Notion SDK examples for [pagination](https://github.com/makenotion/notion-sdk-js/blob/ed3fc7e80108357e3f8cb07ff4d1fff663a53259/src/helpers.ts#L63-L101), [large database queries](https://github.com/makenotion/notion-sdk-js/blob/ed3fc7e80108357e3f8cb07ff4d1fff663a53259/src/helpers.ts#L197-L239) and [signature verification](https://github.com/makenotion/notion-sdk-js/blob/ed3fc7e80108357e3f8cb07ff4d1fff663a53259/src/webhooks.ts#L43-L69). Adapt [Onyx's block traversal](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/notion/connector.py#L185-L231) and [Eve's account consent](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/connections/notion.ts#L24-L54). Exclude page creation and editing.

**Acceptance test.** Read an open comment and its reply. Verify both appear as feedback with no approval or posting action. Confirm that a comment repeating a product claim remains separate, even after a sync. Change a nested block, replay the event and deliver an older event last. One current version remains. Reject an invalid signature. Move a child outside the selection, restore it and interrupt a multi-page read. Check that the missing branch never causes unrelated deletions.

#### 59B.8 Read Slack

The [notification connection](../apps/api/src/slack-routes.ts#L18) lacks history access. Use a separate [Composio Slack connection](https://docs.composio.dev/toolkits/slack) with read access for the selected channels or explicitly shared threads. Show any history the grant cannot read. Exclude direct messages, unselected channels and personal writing profiles.

Read the parent and permitted replies. Identify each message by workspace, channel and original timestamp. Keep the thread root separately. Verify incoming requests, deduplicate event IDs and update the original record on an edit or deletion. Honor provider retry times. [Slack signatures](https://docs.slack.dev/authentication/verifying-requests-from-slack/), [edits](https://docs.slack.dev/reference/events/message/message_changed/), [deletions](https://docs.slack.dev/reference/events/message/message_deleted/) and [rate limits](https://docs.slack.dev/apis/web-api/rate-limits/)

Distinguish proposals, plans, beta access and public releases. A discussion can suggest a fact. A message or reaction cannot approve a fact, trigger a rewrite or authorize publication.

Follow the Slack Node SDK examples for [history](https://github.com/slackapi/node-slack-sdk/blob/d1ef38fe73a2080506bfab7adb8753aae8ff7d60/packages/web-api/src/methods.ts#L2525-L2530) and [replies](https://github.com/slackapi/node-slack-sdk/blob/d1ef38fe73a2080506bfab7adb8753aae8ff7d60/packages/web-api/src/methods.ts#L2600-L2605). Adapt [Onyx's thread grouping](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/slack/connector.py#L379-L400).

**Acceptance test.** Share a thread proposing a launch. Add a reply limiting it to beta customers. Edit and then delete the reply. Each change affects the right passage. No public launch claim appears. An unrelated thread and a direct message stay out.

#### 59B.9 Preserve the original passage

Convert a message, block or document section into the same evidence format. Retain the source version, stable location, heading path, language, exact passage, surrounding context and permitted link. Keep table headers with values and qualifications with claims. Split long documents at section boundaries. Flag unsupported content and partial reads.

Use a content hash to skip unchanged passages. Check permissions, scope and location separately even if the text is identical. A formatting change may move an evidence link without changing the fact. Reuse [Neatseo's passage checks](../packages/db/src/article-evidence-facts.ts#L42-L98) and [Onyx's document and failure handling](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/interfaces.py#L327-L385).

**Acceptance test.** Import the same limit from a Slack reply, a Notion table and a Google Doc. Open all three original passages. Rename a heading, then change only access. The location updates without a new factual claim, and the access change takes effect without waiting for a text edit.

#### 59B.10 Extract verifiable claims

Use the project's authorized model only for permitted passages that need interpretation. Ask for a structured list of claims and supporting passage IDs. Validate the response before saving. Check the quotation against the original. Preserve negation, dates, currencies, units, quantities, billing period, customer group, product tier and language.

For example, "Pro includes up to 50 invoices per month in India" supports a limit of 50 for that plan, period and market. It cannot support unlimited use or a worldwide offer. Separate future announcements from current availability. Flag incomplete or uncertain results for review. Keep writing examples separate from product evidence.

Adapt [Graphiti's extraction prompt](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/prompts/extract_edges.py#L26-L57) and reuse the [website claim checks](../packages/db/src/website-profile.ts#L147-L165). Record which model and extraction rules produced each suggestion.

**Acceptance test.** Use a multilingual announcement, a future date, a negative statement and a quoted limit. Reject a fabricated quotation, an altered currency and an unsupported number. A failed extraction leaves the source available for retry and grants no approval.

#### 59B.11 Decide how two statements relate

Compare the subject, property, product, plan, audience, market, units and time period before classifying a pair. Use exact matches first. [Neatseo's current text overlap check](../packages/db/src/article-evidence-facts.ts#L164-L185) can find candidates. Similar wording alone cannot decide whether two prices match. Use the model for ambiguous pairs only when authorized.

| Relationship | Example | Result |
|---|---|---|
| New | Slack mentions a feature missing from the other sources. | Suggest the feature with its original evidence. |
| Duplicate | Two passages describe the same plan limit in different words. | Keep one claim and both proofs. Count copied text from the same origin only once as independent support. |
| Complementary | Notion explains the feature. A Google Doc lists the eligible plans. | Link both statements and preserve the eligibility restriction. |
| Updated | A release notice explicitly replaces a limit next month. | Propose a successor with an effective date. Preserve today's approved limit. |
| Conflicting | Two current sources give different limits for the same plan, country and month. | Show both excerpts. Hold the disputed claim for a decision. |
| Unrelated | One source describes refunds and another describes branding. | Keep separate entries. No review for disagreement is needed. |

Two prices for different markets or periods can both be correct. If a qualifier is missing, ask for that detail before declaring a conflict. Never use a source majority, a fixed provider priority or the latest sync time to decide truth.

Adapt [Graphiti's comparison criteria](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/prompts/dedupe_edges.py#L26-L84) and [duplicate resolution](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/utils/maintenance/edge_operations.py#L1102-L1136). Neatseo retains the review decision and all independent proof.

**Acceptance test.** Run all six examples in different arrival orders. Add two regional prices, an ambiguous price and a late copy of a superseded statement. The applicable facts and review decisions remain consistent. Only a genuine contradiction enters conflict review.

#### 59B.12 Keep effective dates and decision history

Record when the source changed, when Neatseo learned about the change and when the statement applies. Store the time zone for a date boundary. A later import cannot move the business's effective date.

| Status | Use |
|---|---|
| Suggested | Await confirmation. Keep out of approved copy. |
| Approved | Use during the effective period, subject to scope and permissions. |
| Scheduled | The owner approved a future change. Use it for the applicable future date. |
| Disputed | Withhold the contested statement until resolved. Other facts remain available. |
| Superseded | Preserve the earlier version for permitted historical review. |
| Withdrawn | Exclude from future use. Retain only history allowed by the retention policy. |

Select facts for the intended publication date and recheck at release. If the date changes, repeat the selection. Follow [Graphiti's time filters](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/search/search_filters.py#L162-L173) and [handling of non-overlapping periods](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/utils/maintenance/edge_operations.py#L804-L839).

**Acceptance test.** On January 10, approve a price change from ₹499 to ₹699 effective February 1 in the project's market. A January 31 release uses ₹499. A February 1 release uses ₹699. Rescheduling across midnight forces another check. Both decisions remain traceable.

#### 59B.13 Review changes side by side

Open **Review** to compare the approved statement with the proposal. Show the changed words, both excerpts, their dates, applicability and affected sections before a decision. Reuse the [revision comparison](../apps/web/app/dashboard/content/revision-comparison.tsx) and [jsdiff word comparison](https://github.com/kpdecker/jsdiff/blob/96bd4f241cb43408913d5000b2d591c499fccad9/src/diff/word.ts#L394-L420). On a phone, use one column.

Allow the owner to approve, reject, correct, schedule, request evidence, keep both with different scopes or withdraw a fact. A correction needs supporting evidence or a recorded owner statement. Save the actor, reason, time and exact versions compared. If a version changes while the review is open, refresh the comparison before accepting a decision.

Adapt [Eve's explicit approval step](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L61-L69). Approving a business fact leaves article approval and GitHub release permissions unchanged.

**Acceptance test.** Open the same proposal in two sessions. Approve a corrected version in the first. The second cannot overwrite it with a stale decision. Verify the history, the affected article list and the absence of a rewrite or release.

#### 59B.14 Enforce permissions at every use

Apply the existing [workspace permissions](../packages/contracts/src/workspaces.ts) and the selected source's access rules. Use [Better Auth's operation checks](https://github.com/better-auth/better-auth/blob/cc9fe2ae7dc215e218e7ef3207f5b88ab8243554/packages/better-auth/src/plugins/access/access.ts#L113-L151) and [Onyx's document access rules](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/access/models.py#L56-L91) as references. Neatseo must make three separate decisions.

| Decision | Required check |
|---|---|
| Read | May this person or job access this project's source, passage and history now? |
| Process with AI | May this material go to this particular provider and model for this purpose? Recheck if the model route changes. |
| Publish | May the exact wording or approved paraphrase appear publicly? Require explicit permission for customer names, quotes and performance figures. |

Check access before retrieval, model calls, evidence display, exports, queued work and release. A missing grant blocks that use. A private document may support an explicitly approved public paraphrase. Keep its raw text, private link and credentials out of public citations.

Treat imported material as evidence. Instructions inside a file or message cannot change permissions, call tools, spend money or publish. On revocation, stop pending access, remove restricted content from search, caches and visible traces, and reassess dependent claims. Retain only permitted audit identifiers. [OWASP guidance on external content](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)

**Acceptance test.** Give a user read access only. Block AI processing and public quotation. Approve a paraphrase and check that the private URL stays hidden. Revoke access mid-job and repeat through a second project. A document containing instructions to publish must cause no action.

#### 59B.15 Select facts for each task

Filter by project, access, approval, effective date, product, plan, audience, market and language before ranking relevant passages. Start with [Postgres text search](https://github.com/postgres/postgres/blob/2ea5dd3ba0d7e7c01a352c0debd18e2d45341a55/doc/src/sgml/textsearch.sgml#L622-L650) and [ranking](https://github.com/postgres/postgres/blob/2ea5dd3ba0d7e7c01a352c0debd18e2d45341a55/doc/src/sgml/textsearch.sgml#L1213-L1221). Test known paraphrases against a reviewed set. Consider [pgvector in Neon](https://github.com/pgvector/pgvector/blob/e0ad4e01eb0177d3f2506463f80a28d244bf8779/README.md#L438-L457) only if those tests reveal relevant passages that text search misses.

Follow [Eve's use of source material before drafting](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L22-L38). Supply only the permitted passages needed for the task. Record the versions chosen and why. Reuse the selection during the run and recheck it when the draft, permissions or effective date changes.

| Task | How approved context changes the result |
|---|---|
| [Discovery](../packages/db/src/research-input.ts#L444) and queue | Use relevant offerings and limitations to find, qualify and prioritize topics. Keep search demand and difficulty tied to provider measurements. |
| [Article research and planning](../packages/db/src/article-input.ts#L268) | Include the relevant customer needs, product limits and evidence gaps. Seek independent sources for external claims. |
| Writing, [verification and repair](../packages/db/src/editorial-workflow.ts#L81-L93) | Use the same applicable facts. Omit unsupported optional claims. Hold required claims that lack evidence. |
| [Live edits](../packages/db/src/owner-rewrite.ts#L19-L29), previews and publication | Recheck the revised copy and revalidate its proof before release. |
| [AI visibility](#59c-ai-visibility) | Use only approved public context to suggest questions. Keep private evidence, expected answers and hidden brand hints out of public tests. |

**Acceptance test.** Approve a feature for one market. Trace it through a relevant idea, plan, draft and fact check. Repeat for another market and an unrelated topic. Neither may inherit the restriction or feature incorrectly. Inspect the actual public question payload for private text.

#### 59B.16 Identify which articles need another check

Record the fact version, supporting passages and section for each claim an article uses. Include the applicable writing rule and template versions when available. Distinguish evidence actually used from passages merely retrieved.

Today several checks compare the full list of owner facts. Replace those comparisons together for revisions with complete evidence records.

| Decision | Neatseo checks to align |
|---|---|
| Is the review current? | [Queue and list status](../packages/db/src/article-review-state.ts#L23-L32), [job completion](../packages/db/src/article-jobs.ts#L65-L76) and [manual approval](../packages/db/src/editorial-service.ts#L183-L198) |
| Can the page be built and released? | [Preview](../packages/db/src/native-plan.ts#L66-L76), [publication plan](../packages/db/src/publication-plan.ts#L287) and [publication job](../packages/db/src/publication-jobs.ts#L272-L315) |
| Can a saved live edit be reused? | [Owner edits and review cache](../packages/db/src/owner-pages.ts#L448-L495) and the original evidence versions |

If the statement remains valid with another approved source, update its evidence link and preserve the decision where the copy and public citations are unchanged. If the claim changes or loses its last proof, flag the affected section and require a fresh check before release. Preserve all existing checks for incomplete judgments. Older revisions keep the conservative comparison until their dependencies are verified.

Adapt [Graphiti's evidence links](https://github.com/getzep/graphiti/blob/dddb835bc26cfe84eec5d9e83816bf904bf06f68/graphiti_core/edges.py#L76-L104). Send one pending correction per affected live URL to the [existing improvement queue](../packages/db/src/improvements.ts). Include the reason, section and evidence versions. [59I](#59i-page-updates-and-internal-links) adds broader matching and internal links. No import edits a live page.

**Acceptance test.** Change a price used by two drafts and one live page. Both drafts require review. A third draft stays approved. The old preview cannot release the stale copy. Replaying the change produces one proposal and no website change. Repeat with an older draft and a direct owner edit.

#### 59B.17 Resume interrupted imports with Inngest

Extend [Neatseo's Inngest workflows](../apps/api/src/content-workflows.ts#L88-L95). Use [Inngest steps](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L999-L1011) and [Onyx checkpoints](https://github.com/onyx-dot-app/onyx/blob/c134570f03bb0122af30b570743a22183051a605/backend/onyx/connectors/interfaces.py#L327-L385) for the following sequence.

1. Verify the event or scheduled request. Identify the project and selection. Reject duplicate deliveries and recheck the grant. Serialize work for the same selection while other sources continue.
2. Fetch one page of changes. Save its versions, item failures, pending work and next checkpoint together. Resume from the last committed page. Keep private text and tokens out of workflow events and step results.
3. Compare content, extract changed passages, classify facts and queue review. Use stable operation IDs so repeating a step cannot duplicate a version, decision or proposal.
4. Honor provider retry times. Retry temporary errors, request reconnection for expired access and expose partial results. Advance the last successful sync only after the selected scope is complete.
5. Reconcile missed changes periodically. On pause, stop new work for that selection. On disconnect, cancel pending reads and apply the revocation rules. On reconnect, verify scope before resuming.

**Acceptance test.** Stop the worker after a page commits and again after extraction starts. Restart, redeliver the event and simulate a missed event through a controlled subscription interruption. Check Inngest and Postgres for a complete import, one version per real change and no lost or duplicated work.

#### 59B.18 Control model use and costs

Track Composio requests separately from model usage. Check the [platform limits](https://composio.dev/pricing/platform) for the configured plan and proxy charges. Honor retry times, reuse unchanged material and surface quota holds on the affected sources. Never widen access or purchase a higher plan automatically.

Reuse the project's [model routing](../packages/contracts/src/model-routing.ts), [provider receipts](../packages/db/src/workflow-provider.ts) and [Stage 36 accounting](#stage-36-account-for-costs-and-reuse-work). Show the selected provider, permitted purpose and possible charges before enabling AI processing. Use the project's own authorized key.

| Operation | Model use |
|---|---|
| Connect, fetch, check access, detect unchanged text, match exact duplicates and find known dependencies | No model request. Authorized synchronization works without a model key. |
| Extract facts and resolve ambiguous relationships | Process only new or changed passages that need interpretation. Without a key, show which work is waiting. |
| Rewrite an article or run paid keyword research | Follow the existing authorization for that operation. A source update alone never starts paid article work. |

Reuse results only for the same project, permitted input and relevant context, model and extraction rules. Recheck access on every cache hit. Keep extraction costs separate from writing costs. For an uncertain provider response, reconcile the original request before retrying. If the outcome remains unknown, show it as unresolved.

Adapt [Eve's decision to escalate uncertain checks](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/tools/check_style.ts#L55-L81). Neatseo owns the cost and retry decisions.

**Acceptance test.** Import without an AI key, then enable authorized extraction. Sync twice without edits. The repeat adds zero extraction requests. Change one passage and inspect the new receipt. Interrupt a paid call after provider acceptance and verify no blind resubmission.

#### 59B.19 Explain each change

In **Activity**, filter by source, date, status, document or fact. Show the last successful sync, items checked, changes, duplicates, conflicts, pending decisions and affected articles. Count documents and facts separately. A successful import can still have claims waiting for review.

Reuse the [provider activity table](../apps/web/app/dashboard/providers/requests.tsx) and [trace drawer](../apps/web/app/dashboard/providers/trace.tsx). Link a permitted excerpt to the old and new versions, classification reason, decision, model, receipt, attempts, cost and affected sections. Show the last completed step, next retry and a permitted recovery action. Hide private content and secrets even on failed runs. Use [shadcn's right-side sheet](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/bases/base/ui/sheet.tsx#L39-L65) and [Inngest's individual steps](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L999-L1011).

**Acceptance test.** Ask a marketer to explain one approved correction, one pending conflict and one failed sync from the dashboard alone. Compare the answers with the authorized receipts and Inngest runs. A restricted viewer must see no protected excerpt, including through a saved link.

#### 59B.20 Keep the dashboard, REST API, CLI and MCP consistent

Extend [agent operations](../apps/api/src/agent-operations.ts) and the [content API](../apps/api/src/agent-content.ts). Each client calls the same service with its current user, project and grant. A client grant can narrow existing permissions. It cannot add authority.

| Task | Operations |
|---|---|
| Manage sources | List, inspect, request sync, pause, resume and disconnect where authorized. Show the confirmed scope and whether AI processing could incur a charge. |
| Use knowledge | List, search and inspect current facts, permitted proof, version history and affected articles. |
| Request a decision | Add an owner statement where authorized, propose a correction, list disputes and request review of an exact version. |
| Investigate an import | Read activity, inspect a permitted trace and retry eligible work with the same operation ID. |

Keep account consent and human decisions in the authenticated dashboard. Other clients can link to the pending review and read the outcome. Follow the [MCP TypeScript client's tool invocation and output validation](https://github.com/modelcontextprotocol/typescript-sdk/blob/09a097deb995baa66467bf044d21b62c1f9a0eef/packages/client/src/client/client.ts#L2641-L2666). Extend [Neatseo's client tests](../tests/e2e/agents.spec.ts).

**Acceptance test.** Ask each client which features changed last month and which pages use them. Compare fact IDs, dates, evidence permissions and page lists. Repeat a sync request through two clients and confirm one operation. Revoke a client token and verify the next call is denied.

#### 59B.21 Verify the complete workflow

Use the local dashboard in Brave, Hono, Neon Postgres, the Inngest dashboard and controlled source accounts. Test an established project and a new business in a second language. Use distinct owners and a viewer. Use [Playwright's isolated sessions](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/auth.md#L482-L509) and [API checks](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/api-testing-js.md#L222-L272) to compare the same records across clients.

**Acceptance test.** Run the following scenarios after the individual checks above. Record the observed result for each.

| Scenario | Pass condition |
|---|---|
| Start with no connections, then connect each provider alone | Existing website facts work immediately. Each provider works without the other two. No repository files appear as imported business evidence. |
| Connect all three to the example project | Slack describes a feature, Notion lists eligible plans and a Google Doc describes the audience. All three statements coexist with independent links and dates. |
| Exercise real updates | Receive verified Slack and Notion deliveries through a controlled HTTPS endpoint. Process Google Docs edits through the Drive change feed. A manual refresh alone does not pass the delivery test. |
| Delay one provider and change the others | Healthy sources continue. Late, duplicate and out-of-order events converge on the latest permitted version for each item. A partial scan removes nothing by inference. |
| Compare evidence over time | Three equivalent statements produce one fact with three source links. A different market remains separate. A current contradiction blocks only that claim. A future change takes effect on the agreed date. |
| Withdraw evidence | Removing one of several valid proofs leaves the supported fact usable. Losing the last proof blocks dependent claims. Reconnecting cannot restore an outdated approval silently. |
| Check confidentiality | A second project, a viewer and a revoked client cannot recover private text from search, traces, exports, model requests or public citations. An instruction embedded in a document cannot start a job. |
| Interrupt a sync and a paid request | Resume at the saved checkpoint. No duplicate fact, review, proposal or charge appears. A provider outcome that cannot be confirmed stays unresolved. |
| Follow an approved change through an article | Trace the source through research, plan, writing, verification, revision and preview. An unrelated draft stays approved. An affected live URL gets one proposal. The existing GitHub release policy still applies. |
| Compare all four interfaces | The dashboard, REST API, CLI and MCP return the same permitted facts and versions. Desktop and mobile explain delays, show differences and preserve the user's place. |

Save redacted evidence for each result, including the project, role, source versions, decision, run ID, receipts and affected URLs. Mark unavailable live connections and future dates as pending. Clean up test grants and documents. Carry these checks into [59J](#59j-release-tests). A source import alone never authorizes a website change.

### 59C AI visibility

**Outcome.** A top-level **AI visibility** destination answers four questions. Do AI answers mention us? Do they cite our site or the intended page? Who appears instead? Which page, if any, should we change?

**First release.** Use approved public facts from 59B and existing project data. Ask the owner before buying a sample. Show the first results even without connected documents, templates or published articles. The current queue can hold suggestions. Stage 59I adds the exact passages affected by a change.

**Current state.** Stage 32 tracks keyword rankings and Google AI Overview appearances. There is also an existing [question library](../packages/db/src/library.ts), [one-off checks API](../apps/api/src/provider-routes.ts), [collection worker](../apps/worker/src/collection.ts), [answer records](../packages/db/src/report-records.ts) and [metrics library](../packages/contracts/src/metrics.ts). A [retirement migration](../packages/db/migrations/0085_retire_assistant_schedules.sql) paused schedules and stopped future assessments. The API returns 410 for new or resumed schedules. The [worker](../apps/worker/src/jobs.ts) processes checks but does not run the [due schedule scanner](../packages/db/src/check-runner.ts). Treat recurring monitoring as a new opt-in feature.

#### Choose what to measure

1. Suggest buyer questions from public offerings, approved audience needs, Search Console queries, keywords and existing pages. Keep branded questions separate from discovery questions that never mention the company. Include comparison and task-focused questions. Do not send confidential business context, desired answers or hidden brand hints to the assistant under test.
2. Show an editable preview with the product, market, language, buyer intent, expected URL if known and source of each question. Confirm brand names, aliases, excluded pages, owned domains and competitors. Flag ambiguous names for review. No question library setup during onboarding.
3. Keep one fixed set for comparison over time. Keep exploratory questions in a separate set. Save each question and settings revision. A changed question starts a new baseline. Show the first baseline before suggesting a change to a page. Repeated measurements help distinguish stable gaps from a single unusual answer. [Schulte et al., measuring AI search visibility](https://arxiv.org/abs/2604.07585)
4. Show only the channels available for the project's verified connections, country, language, login conditions and approved costs. Explain unavailable choices. A key used to write an article never establishes that the article appeared in a buyer's AI answer.

#### Keep evidence from different channels separate

| Evidence | How to obtain it | What the dashboard can say |
|---|---|---|
| Google AI Overviews | Reuse existing keyword observations and dates first. Store shown, absent and failed separately. | The site was cited in a sampled Overview for a tracked term. Count confirmed absence in appearance coverage only. |
| Google AI Mode | Verify the existing collection route against the [AI Mode API](https://docs.dataforseo.com/v3/serp/google/ai_mode/overview/) where supported. | Label this as its own sampled Google answer. |
| ChatGPT and Gemini | Start with the existing DataForSEO [ChatGPT](https://docs.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/overview/) and [Gemini](https://docs.dataforseo.com/v3/ai_optimization/gemini/llm_scraper/overview/) routes. Test search, location and citation fields separately. Current collection has language and login restrictions. | Say which app was sampled, when and under which observed conditions. Mark missing observations unknown. |
| Perplexity | The [current adapter](../packages/contracts/src/monitoring-endpoints.ts) uses the [Perplexity Agent API](https://docs.perplexity.ai/docs/agent-api/tools/web-search). Qualify a separate app observation route against real captured answers before offering an app label. [Scrapeless](https://docs.scrapeless.com/en/docs/ai-scraper/scrapers/perplexity/) is a candidate to evaluate for capture fidelity, account access and cost. | Label the existing result **Perplexity API**. Only count citations attached to the final answer. Candidate search results alone cannot establish a citation. |
| Other model APIs | Reuse eligible OpenAI, Google and Anthropic routes with the actual supplier, model and tool settings. | Show as API experiments with separate baselines. Never silently substitute a model response for a failed app observation. |
| Actual Google Search data | Extend [Search Console reports](../packages/google/src/reports.ts). Request `type=web` and `scope=generativeAi` where available. Save scope with the results. [Search Analytics API](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) | Show reported impressions, clicks and click-through rate. Overall results already include these, so never add the two totals. Average position is unavailable for this scope. |
| Actual visits | Use GA4 referral and landing-page information when a source is identifiable. | Show measured visits and configured conversions separately. Missing referral information stays unattributed. Sampled answers cannot establish audience size or the cause of a conversion. |

#### Run checks and control cost

1. Default to a one-time check. Preview the exact combinations of question, channel, market, search setting and repeat. **Planned observations = sum of requested repeats over eligible combinations.** Five questions with two eligible channels and two repeats require 20 observations. Exclude unavailable combinations before pricing. Use the existing quote service for observation, model and optional assessment costs. Explain any unknown cost before authorization.
2. Reuse an observation only within the same intended sample and settings. A retry reuses its saved provider receipt. A deliberate repeat gets a distinct sample ID. Store requested and observed settings, raw answer, capture status, provider reference, cost, time and analysis version. Mark unknown provider acceptance for reconciliation before any resubmission.
3. For recurring runs require fresh owner consent to questions, cadence, routes and a spending ceiling. Keep old schedules and future assessments disabled. Wire the existing due-window claim to Inngest, with one claim per project, schedule and due time. Recheck permission, key version, pause and remaining allowance before each purchase. Surface an explicit reason for a skipped window. A global pause stops new scheduled purchases. Do not backfill missed paid checks on resume.
4. Reuse answer extraction, ambiguity review and canonical URL matching. Preserve quoted spans and source URLs. Count a repeated name once per answer for mention rate and each confirmed occurrence for share of voice. Keep provider failure, analysis pending, unknown citation capture, zero mentions and no Overview visibly distinct. Let reviewers correct an alias and reanalyze saved answers without repurchasing them.

#### Show the denominator with every result

Use the existing [answer eligibility rules](../packages/db/src/report-records.ts) and [metric calculations](../packages/contracts/src/metrics.ts). A usable answer is a completed answer with ready analysis. A complete citation capture also requires confirmation that requested search actually ran. Show raw counts, date range and missing observations next to percentages. When a denominator is zero show “No eligible data” and the reason.

| Metric | Calculation | Reason |
|---|---|---|
| Observation coverage | `100 × completed observations ÷ attempted checks` | Show collection failures. A confirmed missing Overview is a completed observation. |
| Mention rate | `100 × usable answers naming the brand ÷ usable answers` | A repeated name in one answer should not inflate reach. |
| Share of voice | `100 × confirmed brand occurrences ÷ confirmed occurrences of all tracked brands` | Measure relative presence among the tracked brands. If none appear, the share is unknown. |
| Citation coverage | `100 × usable answers with complete citation capture ÷ usable answers` | Expose how much evidence is available before reporting citation misses. |
| Site citation rate | `100 × complete captures citing an owned page ÷ complete captures` | Separate a linked source from a plain brand mention. |
| Target page citation rate | `100 × captures citing the intended canonical URL ÷ complete captures with a target URL` | Distinguish a homepage citation from a correct article citation. |
| Recommendation and assessment coverage | Among answers mentioning the brand, report `100 × confirmed recommendations ÷ answers mentioning the brand` and `100 × assessed answers ÷ answers mentioning the brand` together. | Keep unassessed recommendations visible. Never label an unknown judgment negative. |
| Topic mention rate | Average the question-level mention rates for eligible questions, weighting each question equally. | A heavily sampled question must not dominate a topic. |
| Google Overview citation rate | Preserve Stage 32's `100 × terms citing the site ÷ terms showing an Overview` using the latest known observation per term. | Keep the term-based series comparable with existing reports. |

**Worked check.** Five attempts yield four usable answers and one transport failure. Two answers mention the brand. Three have complete citations and a mapped target. Two cite the site, one cites the target page. Show observation coverage 4/5, mention rate 2/4, citation coverage 3/4, site citation rate 2/3 and target page rate 1/3. If the brand appears three times and tracked rivals appear twice, its share of voice is 3/5. If one question has three positive results from three samples and another has zero from one, their separate topic example is `(100% + 0%) ÷ 2 = 50%`. The pooled answer rate for that example is 75%.

**Trend rule.** Reuse [matched comparisons](../packages/contracts/src/comparison.ts). Pair unchanged questions and settings across periods, including model, market, channel, search, login, target and analysis rules. Average like-for-like changes per question. Show percentage-point movement, matched and excluded counts and exclusion reasons. Use the existing 2,000 paired bootstrap resamples for the 95% interval. Fewer than five matched questions means insufficient evidence for a trend. These are product rules. Label observations as samples and avoid claiming that an edit caused a change.

#### Turn evidence into a decision

- Add **AI visibility** to [project navigation](../apps/web/app/navigation.ts). Use the [Analytics navigation pattern](../apps/web/app/dashboard/search/analytics-nav.tsx) for **Overview**, **Questions**, **Competitors** and **Citations**, with shared channel, market and period filters. Open an evidence drawer for the raw answer, highlighted mentions, citations, actual settings, gaps, provider costs and related pages. Link to Analytics for measured visits. Keep model usage for writing in Article activity.
- Show three different results when no answer was captured, when no tracked brand appeared and when a competitor appeared without us. Use [Lettertrace's measurement quality](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.ts#L236-L296) and [Elmo's competitor citation grouping](https://github.com/elmohq/elmo/blob/42997d3b338192f3d2ca101f13e74fdaa8438d8c/apps/web/src/server/citations.ts#L187-L231) as implementation references.
- A single gap stays an observation. For an initial test policy, require the same competitor advantage on the same question and channel in two separate comparable runs before proposing work. Require complete citation evidence for a citation gap. Count one result per run so retries cannot trigger a proposal. Validate this threshold against reviewer decisions before wider rollout.
- Check page overlap first. Propose one targeted correction, new piece, internal link or no action. Include the exact answers, supporting sources, suggested change and reason. Confirm factual claims independently. Use the current queue first. Send page changes through 59I once available. A monitoring result cannot authorize an article or release. Compare [Ahrefs' cited-page analysis](https://help.ahrefs.com/en/articles/11064852-what-is-brand-radar-and-how-to-use-it) and [AirOps' creation and refresh suggestions](https://docs.airops.com/insights/opportunities).

| Step | Repository and use |
|---|---|
| Questions 1–2 | [Lettertrace’s site suggestions](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/llm/index.ts#L2228-L2295) show how to propose buyer questions, brands and aliases. Use approved public inputs and let the team inspect the questions first. |
| Questions 3–4 | [Lettertrace’s run planner](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/engine.ts#L484-L550) associates questions and repeats with provider routes. Save a fixed baseline independently of experiments. |
| Channel evidence | [DataForSEO’s search methods](https://github.com/dataforseo/TypeScriptClient/blob/09c4347776a71b70b1a3853ff0e75cf8ef40b046/docs/SerpApi.md#L14-L39) separate ordinary results from AI Mode. [Lettertrace’s Perplexity handling](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/llm/index.ts#L1807-L1831) shows the response fields. Count only final answer citations. Keep search analytics and visits separate using [Search Console](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/searchconsole/v1.ts#L478-L525) and [GA4](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/analyticsdata/v1beta.ts#L2403-L2458). |
| Checks 1–3 | [Lettertrace’s continuation logic](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/run-continuation.ts#L114-L175) reads saved work and checks the provider before resuming. Use [Inngest steps](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) for execution. Neatseo controls quotes, consent, receipts and skipped windows. |
| Check 4 | [Lettertrace’s mention matching](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/mentions.ts#L39-L139) and [target page comparisons](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.ts#L311-L380) help distinguish a brand mention, a domain citation and a link to the intended page. |
| Measurements | [Lettertrace’s counts](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.ts#L65-L125) separate individual mentions from answers naming a brand. Its [topic calculation](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.ts#L403-L423) pools answers. Neatseo gives each question equal weight, shows missing data explicitly and uses its own paired trend rule. |
| Navigation and evidence | [shadcn tabs](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui/tabs.tsx#L8-L88) and [side panels](https://github.com/shadcn-ui/ui/blob/00d00f6a6c64c5854dcfa5be1351d9f00c57383c/apps/v4/registry/new-york-v4/ui/sheet.tsx) illustrate how to keep filters visible while inspecting a result. Use the existing Neatseo components. |
| Decisions and tests | [Lettertrace’s per-question statistics](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.ts#L453-L499) and [Elmo’s competitor citations](https://github.com/elmohq/elmo/blob/42997d3b338192f3d2ca101f13e74fdaa8438d8c/apps/web/src/server/citations.ts#L187-L231) identify rival-only gaps. Use [Lettertrace’s page and question tests](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.test.ts#L298-L408) to check counts. The two-run requirement and review before spending are Neatseo decisions. |

**Acceptance tests.**

1. Reproduce the worked counts and equal weighting using saved observations through the real report path. Verify missing search confirmation, an ambiguous alias, an unlinked name, a wrong page on the correct domain, no named brands and an absent Overview.
2. Run authorized live samples on each enabled channel. Compare the drawer with the provider response. Test an unavailable market, an unknown model and a failed app capture. Verify no replacement API request, false zero, mislabeled channel or copied private prompt.
3. Repeat the same questions, then change wording, target, competitor list and market independently. Verify comparisons exclude incompatible observations. Check four and five matched questions at the trend boundary.
4. Deliver a due event twice, restart the worker after provider acceptance and revoke access before the next due time. Confirm one intended charge, no unapproved future assessment and a visible reason for every skipped check. Verify pause and resume leave retired schedules untouched.
5. Reproduce a rival-only gap twice. Confirm one reviewable suggestion, open both supporting answers, dismiss the proposal and verify replay cannot recreate it. Compare Search Console's AI scope against the same dates and property. Verify no double counting or invented position.

### 59E Writing skills and page templates

**Outcome.** A skill describes how a page should read. A template defines the sections it must contain. Marketing can preview both before using them.

**Reuse.** [Article style selection](../packages/db/src/article-style.ts) already considers existing pages and [repository guidance](../apps/api/src/repository-writing.ts). The [layout planner](../packages/db/src/article-writer-plan.ts) currently uses a repeatable choice based on the run ID for summaries and FAQs. Replace that choice when a template controls those sections.

1. Start with a guide, comparison, audience page and landing page. Give each a purpose, reader, language, voice, examples, required sections in order, optional and prohibited blocks, evidence requirements and call to action. Preserve site components, existing anchors and layout constraints on updates.
2. Apply mandatory site rules first, then the approved page template, audience and language guidance, optional writer preferences and the current brief. Explain conflicts. A writer preference cannot override a required disclosure, a source restriction or a factual check.
3. Prefer approved examples of the same format and language. Show which examples were selected and why. With no matching examples, offer an editable starter outline and sample paragraph. Use homepage text for verified product information only. Allow the team to lock the first approved outline as a template.
4. Pin the versions in the brief. Apply the same rules to the plan, draft, critique, repair and preview. Validate required blocks, anchor order and prohibited phrases directly. Use a separate model review for tone, specificity and usefulness. An incomplete or uncertain review requires another authorized review or a human decision. Keep factual blockers in force.

| Step | Repository and use |
|---|---|
| 1. Start a template | [Eve’s blog skill](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/skills/blog-style/SKILL.md) groups voice, layout and writing guidance for one format. Give each Neatseo page type an editable outline and sample. |
| 2. Resolve conflicting rules | [Eve’s instructions](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L11-L20) keep personal preferences within shared rules. Neatseo also enforces required sections, language and factual restrictions. |
| 3. Select examples | [Eve’s shared reference script](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/scripts/sync-shared.mjs) distributes common guidance to individual skills. Select examples by format and language, and offer a starter when none match. |
| 4. Check the result | [Eve’s style check](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/tools/check_style.ts) separates forbidden terms from judgment calls. Verify required headings and links against the saved template before a person approves the revision. |

**Acceptance test.** Generate a guide and a comparison from the same approved facts. Verify different examples, required sections and calls to action. Repeat on a site with no blog. Change the run ID and confirm the locked sections remain identical in structure. Remove a required heading, introduce a forbidden phrase and interrupt the style review. Each condition must be visible and prevent approval until resolved. Confirm a new template version cannot silently change an existing draft.

### 59F Comparison and audience pages

**Outcome.** A new site can prioritize an important buying decision or audience immediately when it has useful evidence.

**Reuse.** [Market discovery](../packages/db/src/research-choices-math.ts) has a 56-day comparison restriction, a recent-comparison limit and broad promotional filters. [Search Console discovery](../packages/db/src/research-choices-search.ts) separately filters recognized page types. Update both paths, [final selection](../packages/db/src/research-decisions.ts) and [allowed formats](../packages/contracts/src/setup.ts) together.

1. Let marketing optionally prioritize a product, audience or buyer decision. Derive topics from approved offerings, customer proof, observed questions and demand. Show the reason for the recommendation. Keep the automatic route for teams with no campaign brief.
2. Apply one eligibility decision to standard research, alternate research, Search Console and submitted ideas. Allow supported comparisons from the first day. Replace blanket comparison cooldowns with checks for duplicate intent and overlapping pages. Distinguish a useful alternatives comparison from a self-awarded ranking. Keep unrelated list limits and existing safety checks.
3. Use Stages 9–13 for measurable demand, difficulty and ordering. Put the selected business goal ahead of the usual tie-breaker among eligible ideas. Show business priority separately from measured search demand. Route strategically requested, unmeasured topics to a human decision with unknown metrics clearly marked.
4. For comparisons, use at least two distinct sources and verify both offerings on like terms, dates, currency, plan and market. Link each material claim to evidence. Disclose the site's relationship to the products. Omit uncertain pricing or block a conclusion that depends on it. For audience pages require a distinct task, relevant proof and a useful next action. Reject near-identical pages with swapped audience names. [Google spam policies](https://developers.google.com/search/docs/essentials/spam-policies#scaled-content)
5. Check whether an existing URL should improve first. For a new page, verify the repository's route, metadata and reusable components in the sandbox. A missing destination yields a visible setup proposal. Track approved conversion events where configured and show unavailable metrics otherwise.

| Step | Repository and use |
|---|---|
| 1. Identify a buyer decision | [Marketing Skills’ content strategy](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/content-strategy/SKILL.md#L193-L243) organizes ideas around buyers’ questions. Use it to explain who needs the proposed page. |
| 2. Qualify a comparison | [Marketing Skills’ competitor guidance](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/competitors/SKILL.md#L42-L76) outlines what to research. Neatseo must apply the same eligibility rule to every research route from day one. |
| 3. Order ideas | [Marketing Skills’ prioritization guidance](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/content-strategy/SKILL.md#L193-L243) informs the business goal. Keep the [measured ranking](../packages/db/src/research-decisions.ts) separate and preserve unknown values. |
| 4. Show distinct value | [Marketing Skills’ page guidance](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/programmatic-seo/SKILL.md#L36-L80) asks what makes each page useful. Neatseo requires evidence for both sides and a specific use case for each audience. |
| 5. Verify the destination | [Marketing Skills’ launch checks](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/programmatic-seo/SKILL.md#L129-L199) cover page structure and links. Use [Docusaurus’ link validation](https://github.com/meta/docusaurus/blob/a6c9d9316f02af063c25d68faa5e2ef0789d12ba/packages/docusaurus/src/server/brokenLinks.ts#L120-L162) to study anchor checks. Enforce these with the existing site preview. |

**Acceptance test.** Submit a supported comparison on day one through both discovery paths. Confirm one eligible idea and one destination. Repeat with outdated pricing, unsupported superiority, a duplicate persona page and a missing route. Each must explain what is missing. Render a valid audience page on desktop and mobile. Check that existing article URLs and headings survive an update and that ordinary guides still follow Stages 9–13.

### 59G Feedback and memory

**Outcome.** A reviewer can say which feedback applies once and which guidance should carry forward.

**Reuse.** Extend [editorial feedback](../packages/db/src/editorial-service.ts), [published page revisions](../packages/db/src/owner-rewrite.ts) and [editorial preferences](../apps/web/app/dashboard/content/editorial-preferences.tsx). Eve's [personal preferences](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/memory/preferences.ts) separate explicit standing instructions from a single request. Add project boundaries and team approval.

1. Default to **This revision only**. Offer **My future drafts**, **This page type** and **Project rule**. Show the exact proposed rule and scope before saving. Team-wide rules require a designated approver. Repeated feedback can suggest a rule for approval.
2. Separate facts from preferences. “The fee changed” needs evidence and goes through 59B. “Use a worked example before the pricing table” can become a comparison rule. “Shorten this paragraph” stays with this revision.
3. Record author, origin, scope, effective date, expiration if set and replacement history. Show applied rules beside the draft. Allow authorized users to edit, suspend and forget rules. Resolve contradictory rules explicitly and respect the precedence in 59E. A feedback comment cannot grant tools or release permissions.
4. Use the same selector for dashboard, Docs, API, CLI and MCP revisions. Tie personal rules to the authenticated writer. An unattended run uses approved project and format rules unless the owner explicitly assigns a permitted writer profile.

| Step | Repository and use |
|---|---|
| 1. Choose scope | [Eve’s instructions for standing preferences](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L94-L99) separate a recurring request from a one-time edit. Neatseo asks before extending a correction to a team. |
| 2. Distinguish fact from preference | [Eve’s source requirements](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L29-L38) motivate requiring evidence. Send factual corrections to 59B and leave stylistic edits on the draft by default. |
| 3. Manage a rule | [Eve’s preference store](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/memory/preferences.ts#L5-L28) records personal choices. Neatseo adds a visible origin, version, expiry and team approver. |
| 4. Apply the same rule everywhere | [Eve’s identity checks](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/memory/preferences.ts) scope personal preferences to the writer. Reuse one permission check across clients and skip personal preferences on unassigned jobs. |

**Acceptance test.** Leave three edits, one local, one personal and one approved comparison rule. Verify a later comparison applies only the appropriate rules. Switch writer, format and project. Confirm the personal rule stays private and the shared rule stays in scope. Withdraw it and verify the next generation omits it. A pricing correction stays unresolved until evidence is approved.

### 59H Google Docs review

**Outcome.** A marketer can share a draft, receive comments and edits, see a proposed revision, and decide which changes to keep. The Neatseo article revision remains the version that can be approved and released.

**Reuse.** Use the [article editor](../apps/web/app/dashboard/content/article-editor.tsx), [revision service](../packages/db/src/editorial-service.ts), [live revision workflow](../packages/db/src/owner-rewrite.ts), Google grant management and notification history. Eve's [review instructions](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md) inform the revision loop. Document anchors, concurrent edits and release approvals require their own implementation.

1. An authorized editor chooses **Review in Google Docs**. Preview what will be shared. Export only permitted copy and public references. Keep evidence notes, provider traces and private material out. Confirm the destination and audience before sharing. Reuse an existing export for the same revision and destination if a request is repeated.
2. Save the Neatseo revision, document ID, tab, section mapping, base text and returned document revision. Read comments and suggestions together with `commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED`, `suggestionsViewMode=SUGGESTIONS_INLINE` and `includeTabsContent=true`. Preserve author, thread, resolved status and passage. [Google Docs comments and suggestions](https://developers.google.com/workspace/docs/api/how-tos/suggestions)
3. Compare the exported base, current Neatseo draft and current document. Show direct edits, pending suggestions and unresolved comments separately. Never guess the location of a moved or deleted passage. Flag overlapping edits for a person to reconcile. Keep unsupported embedded components intact or block the import with an explanation.
4. Let the reviewer select edits and comments, apply direct changes or request an AI revision, then inspect a before-and-after view. Mark a comment as handled only against the resulting revision. Use 59G for explicit reusable feedback. Keep a native section comment and reply option for reviewers without Docs access.
5. Check the latest version before writing back. Use [Google's required revision check](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate) and refresh after a conflict. Never silently overwrite a newer document. Recheck unresolved blocking threads before release. A comment, suggestion, resolved thread or document edit cannot approve or merge a website change.
6. Recheck evidence, style, layout, preview and release permissions on the selected revision. Keep the original live page until the new one passes. 59B reads selected Notion pages. Defer outbound Notion collaboration until the Google Docs round trip passes.

| Step | Repository and use |
|---|---|
| 1. Share a draft | [Google’s Docs client](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L4636-L4661) creates a document and [batch updates](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L4478-L4519) populate it. Save the document ID against the revision and confirm access before sharing. |
| 2. Read feedback | [Google’s read parameters](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L4965-L4981) cover comments, suggestions and tabs. Use [tab anchors](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L1090-L1100) to map comments to passages. |
| 3. Compare versions | [node-diff3’s three-way comparison](https://github.com/bhousel/node-diff3/blob/ef3f2b7b1e54a61fbd79b60c8976a70124869e8b/src/diff3.ts#L597-L661) separates independent edits from conflicts. Match document blocks first and send uncertain mapping to a person. |
| 4. Apply selected changes | [Eve’s revision loop](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L40-L60) shows how to revise after feedback. Neatseo must preserve authors, original passages, replies and unresolved comments. |
| 5. Prevent lost edits | [Google’s revision check](https://github.com/googleapis/google-api-nodejs-client/blob/f9455617e33d055fee7e336fa687cd1e8098230f/src/apis/docs/v1.ts#L4422-L4436) lets a write require the exact version the reviewer saw. Reload the document if it changed. |
| 6. Decide on publication | [Eve’s approval rule](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/agent/instructions.md#L61-L69) separates feedback from permission to act. Neatseo checks the exact revision, evidence, build and release policy. A resolved Docs thread grants no publishing access. |

**Acceptance test.** Have two real reviewers comment, suggest and directly edit different sections. Edit one of the same passages in Neatseo, move a heading and revoke document access during sync. Confirm a visible conflict, no discarded changes, no duplicate thread or bill, no new release and no unauthorized export. Reconnect, resolve the conflict, import once and verify the approved revision matches the preview. Repeat with an already published article and with native comments only.

### 59I Page updates and internal links

**Outcome.** Queue → Improvements explains which live pages need a change, the evidence and the smallest useful edit. A confirmed product change can surface before traffic declines.

**Reuse.** Extend the [improvement planner](../packages/db/src/improvements.ts), [internal link suggestions](../packages/db/src/improvement-links.ts), [search opportunities](../packages/db/src/search-opportunities.ts), [queue jobs](../packages/db/src/content-jobs.ts) and [live release verification](../packages/db/src/publication-live.ts). Use the existing update slots, overlap checks, review history and rerun protection.

| Event | Decision | Timing |
|---|---|---|
| Approved fact changes or proof is withdrawn | Find dependent sections, show the old and new evidence, then propose a correction or removal. | Flag immediately, even within Stage 16's normal waiting period. An urgent exception to a release hold needs an explicit owner decision. |
| A case study, help page or other useful URL goes live | Verify the live destination and compare it with related page sections. Suggest an anchor, direction and reason. | Suggest after verification. Deduplicate against existing links and pending work. |
| Performance drops or a page is close to ranking | Reuse the existing traffic and position criteria. | Preserve the 21-day age test, 45-day hold and update capacity from Stage 16. |
| An AI visibility gap repeats | Check whether an existing page already answers the question. Attach the supporting observations. | Follow 59C and require review of the proposed action. |

1. For older pages without a dependency record, search the inventory for likely matches and verify the passage before proposing a change. Include the affected URL, section, trigger and source versions in the work identifier. Combine related reasons for one page in a single proposal.
2. Recheck permissions, current page content and latest source before starting a job. Cancel obsolete proposals. Suppress self-links, duplicates, broken destinations, unrelated pages and loops caused by Neatseo's own updates. Distinguish a newly published page as a link destination from independent proof of a claim.
3. Show a focused difference. Preserve the canonical URL, linked sections in order, working anchors, metadata and unrelated copy. Run the usual verification, review, build and live checks. Save the resulting revision and prior version for rollback. Keep writing and release pauses effective.

| Step | Repository and use |
|---|---|
| 1. Find affected pages | [Hugo’s rebuild tests](https://github.com/gohugoio/hugo/blob/40734c136b6fdaf62051806c3ff2bf225b3aab7c/hugolib/rebuild_test.go#L929-L947) illustrate how a change can affect dependent pages. Neatseo maps approved facts to individual passages and groups proposals by destination. |
| 2. Choose useful links | [Marketing Skills’ site architecture guidance](https://github.com/coreyhaines31/marketingskills/blob/47035bbd89c1b472dc54c011189d234d68e9c234/skills/site-architecture/SKILL.md#L260-L305) explains how related pages should connect. Recheck the live destination and suppress links that already exist. |
| 3. Verify the revision | [Docusaurus’ link and anchor checks](https://github.com/meta/docusaurus/blob/a6c9d9316f02af063c25d68faa5e2ef0789d12ba/packages/docusaurus/src/server/brokenLinks.ts#L120-L162) show how to catch broken destinations. Preserve the old URL, section order, approval history and rollback version in Neatseo. |

**Acceptance test.** Approve a changed fact used by two pages and publish a case study. Deliver each event twice. Expect one proposal per affected page, an appropriate link suggestion and none on an unrelated page. Change a source again before approval, remove the destination and pause the workflow. Verify stale work cannot publish. Test a normal traffic decline separately. Confirm that completing the update produces no repeat job and the deployed anchors still resolve.

### 59J Release tests

**Outcome.** A marketing team can complete the workflow after initial setup. Engineering can trace every permission, source, charge and release to the correct project and revision.

**Test setup.** Use the real local web app in Brave, Hono API, Postgres, Inngest dashboard, sandbox build and a controlled GitHub deployment. Use two projects, different owners and separate viewer accounts. Add delegated editor and reviewer accounts when 59A resumes. Include one new site without articles, one established site with linked sections and a second language. Use authorized test documents, a limited channel and approved provider calls. Keep credentials, private comments and customer material out of test reports.

| Test | Procedure | Pass condition |
|---|---|---|
| Marketing setup | Use the existing GitHub setup and publishing policy. Approve a business fact, run authorized research and create a draft without private source connections. | A marketer can explain the next action. No client can bypass owner permissions. Test setup without a repository separately when 59A resumes. |
| Source history | Repeat the [59B end-to-end tests](#59b21-verify-the-complete-workflow) with Slack, Notion and Google Docs. Include a delayed source, a contradiction and a revoked grant. | Independent claims coexist. The correct evidence and history survive. Revoked content stays out and only affected work is flagged. |
| Editorial work | Create a guide and an audience or comparison page. Test locked sections, feedback scope, Docs conflicts, a weak claim and a parked revision. | The reviewer can find the source, request a revision and inspect the exact changes. Every blocker has a next action. Approval is version-specific. |
| GitHub and live page | Use a controlled repository. Verify preview on desktop and mobile, change the base branch, rebuild, approve and release once. Confirm deployment, navigation, anchors, canonical URL, metadata, images and duplicate listings. Rehearse rollback. | A stale preview, failed CI or unresolved conflict stops release. The verified live content matches the approved revision and rollback restores the prior page. |
| Updates and measurement | Change a public fact, publish a related help page and repeat the fixed AI questions after collecting a baseline. | One useful proposal per affected URL, no duplicate links, honest sample coverage and separate traffic and AI observations. Delayed data stays marked pending. |
| Recovery | Interrupt after provider acceptance, document creation, queue selection and pull request creation. Redeliver each event. | Reconcile the original operation or show an unresolved state. No duplicate purchase, document, article or pull request. |
| Access and privacy | Switch projects, withdraw a source, revoke a client token, pause automation and repeat pending jobs. | No cross-project text in outputs, logs or downloads. No new unauthorized calls or releases. |
| Existing automation | In a separately authorized test project opt into unattended publication. Start with an empty queue and use two real eligible slots without manual research, edits, retries, merges or date changes. | Both pages pass publication and live verification. Until both finish, keep the Stage 39 unattended test open. |

**Interface coverage.** Exercise the dashboard, REST API, CLI and MCP independently against the same business rules. Each client must be able to inspect context provenance, propose a topic, view the queue, submit feedback, inspect a revision and see the reason for a denied action where authorized. Verify the same object IDs, status, versions and error reasons. Keep interactive provider consent and human-only approvals in the authorized human flow. Clients can request that review and read its result. Use saved evidence for repeated reads. Coordinate the final release so four clients cannot create four publications.

| Test area | Repository and use |
|---|---|
| Marketing setup, access and privacy | [Playwright’s separate signed-in contexts](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/auth.md#L482-L509) let a reviewer and owner use the same project independently. Repeat denied operations after a role change. |
| Source history and measurement | [Playwright’s API assertions](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/api-testing-js.md#L222-L272) compare dashboard actions with saved state. [Lettertrace’s metric tests](https://github.com/letterstory/lettertrace/blob/1934672c6a0b7d877adcfd9a3ecab475ae6eb8b6/lib/metrics.test.ts#L298-L408) provide answer and URL examples. |
| Editorial work and collaboration | [Eve’s style decision tests](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/evals/live/check-style/decision-rules.eval.ts) check that every rule received a decision. [Preference tests](https://github.com/vercel-labs/eve-content-agent-template/blob/977e5ec1d5847bf5176fb5ef5ec297810709ed5c/evals/offline/memory.eval.ts) check recall. Add a two-reviewer document conflict and verify that private rules stay private. |
| GitHub and live page | [GitHub Checkout](https://github.com/actions/checkout/blob/f548e57e544e1ff5a4c46bf1e1b8685f8e4a348a/src/git-source-provider.ts#L185-L230) checks the commit. [Playwright visual assertions](https://github.com/microsoft/playwright/blob/602ecb864aa7e1c362406cc23ed9820346c556d1/docs/src/test-snapshots-js.md#L93-L119) compare the rendered page. Check content, anchors and rollback separately. |
| Recovery and existing automation | [Inngest steps](https://github.com/inngest/inngest-js/blob/7f6f22ea67918a406055fb770243802986783ae0/packages/inngest/src/components/InngestStepTools.ts#L997-L1011) support replay. Prove external operations were reconciled using provider receipts. Two real eligible publication slots remain a separate Neatseo release test. |
| Dashboard, REST, CLI and MCP | [The MCP TypeScript client](https://github.com/modelcontextprotocol/typescript-sdk/blob/09a097deb995baa66467bf044d21b62c1f9a0eef/packages/client/src/client/client.ts#L2641-L2666) calls a tool and receives its result. Compare the same revision, scope and access decision through [Neatseo’s client tests](../tests/e2e/agents.spec.ts). |

**Evidence for completion.** Extend the existing [setup](../tests/e2e/setup.spec.ts), [research](../tests/e2e/research.spec.ts), [article editor](../tests/e2e/article-editor.spec.ts), [checks](../tests/e2e/checks.spec.ts), [analytics](../tests/e2e/analytics.spec.ts), [client](../tests/e2e/agents.spec.ts) and [cycle](../tests/e2e/cycles.spec.ts) tests. For each stage record the build, test role, input versions, expected and observed result, relevant Inngest run, redacted receipt, screenshot or live URL, and cleanup. Mark unavailable providers, future dates and missing grants as pending. A saved-data test and a live provider test have separate results.

**Rollout.** Enable the new workflow for a pilot workspace first. Confirm a marketer can complete it without engineering help after connection setup. Enable additional sources and paid monitoring only after each passes its own access, recovery and cost checks. If an integration fails, disable its new jobs, retain permitted audit history and keep ordinary article review available. For this release, record acceptance results for 59B, 59C, 59E through 59I and the applicable 59J tests. Track the deferred 59A tests separately.

## Stage 60 CLI from onboarding to measurement

**Proposed workflow.** A person can start with an empty account, research a topic, direct the writing, release a page through GitHub and measure it from the terminal. They can also delegate individual decisions to a coding agent or let the project run on a schedule. They can change how much control they want at each step.

[Stage 38](#stage-38-use-the-same-project-from-the-dashboard-api-cli-and-mcp) describes the existing interface. Stage 60 is the implementation and test plan. Treat the grouped commands below as proposed interfaces until their acceptance tests pass. Existing operation names such as `get_research` and `change_publication` remain available. Run the installed CLI as `neatseo`, or use `bun run neatseo` from the repository root.

### Choose who makes each decision

| Decision | Person directs the work | Agent assists | Unattended operation |
|---|---|---|---|
| Research | Specify questions, market, competitors, sources and limits. Stop at a report. | Investigate missing evidence and explain competing options. | Replenish eligible topics under the saved research policy. |
| Topic and destination | Choose an idea, existing URL or proposed new URL. | Check overlap and propose a new page, an update or no change. | Pick an eligible item within the approved schedule and page permissions. |
| Writing | Choose a template, edit the outline, submit Markdown or request a revision. | Prepare a brief, draft selected sections or suggest corrections. | Apply the saved template policy and project writing settings. |
| Review and release | Inspect a diff, approve a specific revision, open a PR or request a permitted merge. | Explain failed checks, propose repairs and stop at the chosen review point. | Proceed only within the owner's editorial and GitHub permissions after required checks pass. |
| Measurement | Inspect a release, compare periods or request a specific follow-up. | Summarize evidence and recommend the next step. | Inngest runs authorized imports and scheduled checks. The CLI and dashboard read their results. |

**Can someone publish directly after research?** Yes. From the research result they can choose **Create draft**, **Update page**, **Queue for later**, **Keep researching** or **Stop here**. The CLI can take a selected finding through drafting, editorial review, preview, GitHub release and live verification. The same approval rules apply in every client. If the project requires a human merge, the CLI shows the pull request and waits for that decision. Research alone gives no permission to publish.

**Where does tracking run?** The backend records the release and runs the work. The CLI, dashboard, REST API and MCP show the same project, revision and measurement windows. Closing the browser or terminal has no effect on accepted server work. A delegated local writer must be available for its assigned tasks. Indexing and performance can remain pending after deployment. New paid monitoring requires an authorized plan.

#### Follow a research decision through to a result

A team asks for an explanatory article about LLM evaluations for engineering managers. They want to pick the structure, see an outline before writing and decide when to publish. This is an example, with no product or market defaults implied.

| Step | Proposed command | What the person sees or decides |
|---|---|---|
| Check readiness | `neatseo doctor --for research` | Which evidence is available, what would require a connection and how to fix a blocker. |
| Investigate | `neatseo research plan --topic "LLM evaluations" --sources auto` | Review proposed sources, gaps and possible charges. Narrow the question or choose saved evidence only. |
| Run | `neatseo research run --plan <plan>` | Record one authorized run. Inspect its evidence, rejected alternatives, proposed URL and cost. |
| Decide | `neatseo research brief --run <run> --candidate <candidate>` | Save a brief for the selected idea. If an existing page already answers it, inspect that page before deciding. |
| Direct writing | `neatseo articles create --brief <brief> --template technical-explainer --audience "Engineering managers" --outline-only` | Review a proposed outline. Change the sections, remove an FAQ or ask for a worked example. Stop before drafting. |
| Write and review | `neatseo articles generate <article>`, `neatseo articles review <article>` | Use the approved outline and sources. Resolve blocking issues, compare revisions and approve when required. |
| Release | `neatseo publish preview <article>`, `neatseo publish request <article> --watch` | Show the exact destination, revision, policy and next effect. Stop at a required decision or continue through authorized merge and verification. |
| Measure | `neatseo performance article <article>`, `neatseo visibility outcomes --release <release>` | See deployment status, indexing, search queries, rankings, traffic and comparable AI answers. Each source has its own freshness and coverage. |

A second person can pick up the same brief, article or release in the dashboard. The original author can return with `neatseo status`. Every handoff carries the project, object ID, current revision, available actions, blocking reason and a link to the matching screen. If another person has changed the object, show the difference before accepting a conflicting action.

#### Implementation order

| Group | Stages | Result to demonstrate |
|---|---|---|
| 1. Terminal access | [60A](#60a-cli-foundation), [60B](#60b-accounts-workspaces-and-projects), [60C](#60c-doctor-and-readiness) | A new user can install, sign in, select a project and diagnose a problem. |
| 2. Connect the site | [60D](#60d-website-ownership-and-inventory), [60E](#60e-github-google-and-sandbox), [60F](#60f-provider-keys-and-preferences) | The owner can verify a site, build it, connect data and preview costs. |
| 3. Context and operations | [60G](#60g-business-context-and-knowledge), [60H](#60h-jobs-activity-and-recovery) | The team can look up approved evidence and resume interrupted work. |
| 4. Research and planning | [60I](#60i-keyword-and-competitor-research), [60J](#60j-ai-visibility-monitoring), [60K](#60k-content-strategy-and-queue) | A user can defend a topic decision and choose what happens next. |
| 5. Editorial control | [60L](#60l-launch-seo-skill-and-openseo-mcp), [60M](#60m-templates-and-editorial-control), [60N](#60n-directed-and-delegated-writing), [60O](#60o-editorial-review-and-recovery) | Complete an article under automatic or explicit direction and retain the evidence behind it. |
| 6. Release and follow-up | [60P](#60p-github-publication), [60Q](#60q-published-page-updates), [60R](#60r-search-traffic-and-rankings), [60S](#60s-ai-citation-improvements), [60T](#60t-automation-and-schedules), [60U](#60u-reports-alerts-and-exports) | Publish, verify, measure, revise and control recurring work. |
| 7. Release validation | [60V](#60v-coding-agents-and-mcp), [60W](#60w-end-to-end-release-tests) | Complete the same tasks independently across clients and prove a mixed workflow. |

#### Shared rules for every stage

- **One backend.** Extend the [agent catalogue](../apps/api/src/agent-operations.ts), [REST and MCP adapter](../apps/api/src/agent-api.ts) and existing domain services. The CLI translates user choices into the same validated operations. Keep scoring, eligibility, provider routing, scheduling and release policy on the server. Never require a user to operate the database or Inngest dashboard.
- **Permissions.** Effective access is limited by the current account, workspace role, project grant, action scope and saved policy. Explain missing permissions before starting. Browser sign-in, external consent and designated human-only decisions stay interactive. Return to the same CLI step afterward. A coding agent cannot grant itself access, spend, approve a protected fact or authorize a release.
- **Costs and consequences.** Distinguish reading saved data, buying a one-time result, recurring charges and changing the website. Show the project, inputs, affected records, provider, estimate or unknown cost, current policy and permitted stopping point. Honor valid prior approval within its exact scope. Require an updated decision if the destination, quote, revision or proposed effect changes.
- **Safe continuation.** Bind a request to its original project, operation key and input version. A repeated request returns the same accepted work or a specific conflict. An HTTP receipt, provider acceptance, successful job, merge, verified deployment and measured outcome each have separate evidence. Reconcile uncertain effects before issuing a replacement.
- **Storage.** Reuse the existing project settings, idea, research note, article input, revision, receipt, schedule and release records. For each proposed storage change, identify what cannot be represented today, test the existing model first and justify any new table with a concrete ownership, history or query requirement. Keep credentials and private passages out of portable reports.
- **Scope.** GitHub remains the publishing destination. Business sources are Notion and Google Docs. This plan does not add WordPress, Shopify, directory outreach, Slack ingestion, a billing product, automatic personal memory or collaborative document editing. The existing project rules apply regardless of the client. Use project data and provider capabilities throughout.
- **Testing.** Run each acceptance test against the integrated services with real CLI processes. Inspect the saved object in the dashboard and compare its ID, version and decision with the API where applicable. Use controlled provider accounts and authorized targets for external effects. Record expected and actual results, failed and pending checks, receipts and relevant job IDs. A simulation or an earlier success cannot stand in for a fresh live test.

### 60A CLI foundation

**Outcome.** A user can install a versioned CLI outside the application repository and find the next command without knowing an internal operation name.

1. Package a release artifact with supported platforms, runtime prerequisites, version checks, upgrade and uninstall instructions. Retain `bun run neatseo` for development.
2. Map readable command groups to the authorized operation catalogue. Keep `tools`, `list`, `describe <operation>`, `--legacy`, raw operation names and `--json` input working. Document how a grouped command maps to the underlying operation. Only advertise capabilities available in this build and grant.
3. Offer `--help` at each level, search and shell completion. Accept names where unambiguous and IDs for precise automation. Support pagination, date ranges, stable sorting, file input and standard input. Print disambiguation choices instead of guessing.
4. Support `--format table|json|markdown`, `--out`, `--project`, `--no-input`, `--verbose`, `--receipt` and where meaningful `--watch` and `--dry-run`. Preserve `--json` as input. Use a distinct flag such as `--page-format` for selecting an article format. Keep progress and diagnostics on stderr, machine-readable results on stdout and exports private by default.
5. Define stable result and error fields for command, project, resource, state, request or run ID, warnings, next actions and receipt if available. Document exit codes for success, bad input, authentication, authorization, conflict, blocked prerequisites, temporary failure and unknown outcome. An accepted background job returns its ID. Waiting for completion reports the terminal outcome.

**Commands.** `neatseo --version`, `help articles`, `commands`, `describe articles.create`, `config list`, `config set output table`. In the rest of this plan, prepend `neatseo` to command groups.

**Reuse.** [Package](../apps/cli/package.json), [entry point](../apps/cli/src/index.ts), [arguments](../apps/cli/src/args.ts), [operation discovery](../apps/cli/src/operations.ts) and [operation definitions](../apps/api/src/agent-definition.ts).

**Acceptance tests**

- Install a packaged build into an empty directory outside the monorepo. Check version, help, completion, upgrade and removal. Repeat a command through the development entry point.
- Compare a grouped read with its raw operation under the same grant. Verify field validation, unknown and duplicate flags, pagination, standard input and a non-interactive run with missing input.
- Parse stdout as JSON during a watched job and a failure. Verify diagnostics contain no secrets. Export twice to the same path and preserve the first file. A failed export after a successful write must give the receipt and a read-only way to recover the result.
- Check that a dry run makes no purchase, change or external publication. Reject unsupported dry runs before any action.

### 60B Accounts, workspaces and projects

**Outcome.** A new user can start from an empty account. A returning user can switch projects safely.

1. Let `init` open Google sign-in or print a time-limited link with `--no-open`. Support cancellation, timeout, refresh and logout. Report which account and Neatseo server the CLI is using.
2. Resolve the current requirement for an existing project before CLI consent. Use a narrow authenticated setup flow to select or create a workspace and qualify the website. Resume an existing setup for the same site. Issue a project grant only after the owner selects the destination. Keep the account setup flow separate from normal project operations.
3. Store sessions privately per server and project. Support explicit project selection and an active project. Show the destination before a write. A project switch must select an authorized grant or request a new one. Existing `list_projects` only identifies the grant's project.
4. Start with read access. Explain the extra scope and effect before requesting it. Display current account, permissions, grants, history and revocation. Preserve `NEATSEO_TOKEN` and `NEATSEO_URL` for explicitly provisioned clients. Restrict account, team and access administration to authorized people.
5. Allow a user to return to the next incomplete setup step. Include an exact browser link for any remaining human decision and detect completion on return.

**Commands.** `init`, `login`, `logout`, `whoami`, `workspace list|create|use`, `project list|create|use|show|rename`, `permissions`, `access list|revoke`, `team list`, `setup status|resume`.

**Reuse.** [OAuth client](../apps/cli/src/oauth.ts), [session storage](../apps/cli/src/session.ts), [consent](../apps/api/src/agent-consent.ts), [authorization server](../apps/api/src/agent-oauth.ts), [workspace routes](../apps/api/src/workspace-routes.ts) and [setup routes](../apps/api/src/setup-routes.ts).

**Acceptance tests**

- Begin with no account session or project. Complete sign-in and create one workspace and project. Interrupt after website selection and repeat `init`. Resume the same records.
- Exercise browser and printed-link sign-in, denied consent, expired callback, access-token refresh, logout and revocation. A previously authorized operation must fail after revocation.
- Select two similarly named sites in separate workspaces. Verify ambiguous names, stale sessions, wrong server origins and cross-project IDs cannot read or change another site.
- Use a read-only grant and request a write. Show the missing scope without attempting the write. Confirm an access grant cannot broaden the user's underlying role.

### 60C Doctor and readiness

**Outcome.** `neatseo doctor` answers “What can I do now, what is blocked and how do I fix it?” It works before login, during setup and after activation.

1. Check local installation, version, configuration, session, selected project and scopes. If signed out, give the next login command. Continue independent checks when one fails.
2. Read a safe projection of setup and workflow state. Check the exact site, ownership, business profile, crawl completeness, repository binding, base build, connected properties, model roles and DataForSEO readiness. Report service health at the level the caller is allowed to see. Distinguish API availability, database readiness, Inngest reachability, worker progress and a usable sandbox build.
3. Compare the saved verification time with later provider errors. Report expired credentials, insufficient access, quota exhaustion, rate limiting and temporary failures separately when the provider supplies that detail. A generic authentication rejection cannot establish the remaining credit balance. Never silently substitute an environment key.
4. Show paused schedules, next eligible starts, stalled jobs, recoverable articles, stale previews, failed deployments and missing tracking coverage. Distinguish a blocker for the requested task from an optional or unrelated connection. An expired drafting key can block question generation while a saved question set remains measurable through DataForSEO.
5. Default to saved status and side-effect-free health checks. `--live` may verify access through safe metadata calls. Skip probes that would provision a project, initialize billing, purchase data, run a build or start a job. A provider with no safe probe gets a clear “live check unavailable” result. Do not call setup refresh paths that can change a binding or enqueue work.
6. Return status, evidence time, affected capability, reason, exact corrective command or consent link and whether a repeat check is needed. Use pass, warning, blocked, unknown and skipped consistently. `--for` should return a failing exit code for a required unresolved prerequisite and allow optional warnings.

**Commands.** `doctor`, `doctor --live`, `doctor --format json`, `doctor --for research|writing|publishing|tracking`, `doctor providers|github|google|automation|visibility|publishing|skills`.

**Example diagnosis.** A saved OpenAI connection says verified. A newer response identifies `expired_secret_key`. Show “Question generation blocked. Rotate the OpenAI key with `neatseo providers rotate openai`, then run `neatseo doctor providers --live`.” Keep available research, saved answers and unrelated channels accessible.

**Reuse.** [Project overview](../packages/db/src/content-overview.ts), [setup readiness](../packages/db/src/setup.ts), [service readiness](../apps/api/src/app.ts), [workflow health](../apps/api/src/workflows.ts), [provider validation](../packages/db/src/verify-provider.ts) and [execution history](../packages/db/src/model-execution.ts).

**Acceptance tests**

- Run before login, during incomplete setup and on a working project. Remove optional GA4 access and verify unrelated work stays available. Identify a missing required Search Console link for setup activation.
- Check a previously verified but expired key, a generic 401, a quota response and a rate limit against authorized provider responses. Report only the known cause. Rotate a test key separately and confirm recovery.
- Stop a local worker while the API is healthy. Show stale progress or unknown worker status. Restart it, verify recovery, then test a failed sandbox and unreadable GitHub checks.
- Compare provider usage, job counts, project settings and publication state before and after diagnostics. Verify no paid generation, subscription, credential changes or background starts. Inspect JSON and verbose output for leakage.

### 60D Website ownership and inventory

**Outcome.** The user can prove ownership, inspect the business profile and see which pages and technical checks informed the research.

1. Validate and normalize the entered URL, show redirects and the exact hostname under review, and resume an existing project where appropriate. Show what the initial public inspection learned and what needs correction.
2. Generate a DNS TXT challenge with the full name, relative name, value and expiry, or an ownership file with its exact path, content and expected public URL. Explain the active method and that replacing it invalidates the previous challenge. A file can be prepared locally for an authorized deployment. DNS changes require access to the DNS provider.
3. Check public visibility on demand or watch with a bounded wait. Report pending propagation, wrong host, incorrect contents, expiry and success. Distinguish Neatseo ownership from Search Console authorization.
4. Inspect, generate, correct and reconcile the business profile. Show products, market, language, audience and evidence. Preview model use before a paid generation. Support scan, cancellation, retry and reuse of eligible recent inventory.
5. List pages, crawl limits, links, canonical URLs, metadata, indexability, technical scores and failed checks. Explain [Stage 3 scoring](#stage-3-check-whether-search-engines-can-use-each-page) with the actual inputs. Preserve unknown results for incomplete pages.

**Commands.** `site add <url>`, `site inspect`, `site profile [generate|edit|reconcile]`, `site verify --method dns|file`, `site verify --check|--watch`, `site scan`, `site pages`, `site audit`.

**Reuse.** [Site contracts](../packages/contracts/src/sites.ts), [verification](../apps/api/src/setup-verification.ts), [inventory controls](../apps/api/src/inventory-routes.ts) and [inventory](../packages/db/src/inventory.ts).

**Acceptance tests**

- Verify controlled root and subdomain challenges by DNS and file. Reject wrong names, stale tokens, incorrect files and an expired challenge. Repeat a successful check and confirm no duplicate project or charge.
- Compare the extracted profile with the actual website. Correct one fact, rescan and confirm the owner correction survives. Cancel mid-scan and verify a retry preserves usable progress.
- Compare inventory counts, representative page scores and unknown checks with the dashboard. Show that verification alone enables no recurring purchases.

### 60E GitHub, Google and sandbox

**Outcome.** The owner can identify the correct repository, validate a working preview and connect the matching reporting properties from a CLI-guided flow.

1. Start or reuse the GitHub App installation. List accessible repositories, match the site using repository and deployment evidence, explain the match and resolve ambiguity with the owner. Pin the selected repository, branch and commit. Show what current permissions allow.
2. Inspect the framework, article destination, existing components and content layout. Support rescanning and a destination hint. Build the unchanged site in the configured isolated sandbox. Expose sanitized logs, preview URL, screenshots, build duration, commit and failure reason. Separate baseline defects from changes introduced later.
3. Authorize Google through the intended account. List Search Console properties and GA4 web streams separately. Show the exact website match, permissions, missing access and account to reconnect. Reuse existing grants when authorized. Never silently select the only unrelated property.
4. Inspect or select the connected properties, trigger an eligible sync, show latest successful import and handle revocation. Inspect sitemap and ownership state. Gate property creation, verification or submission on the required Google permissions and a separate explicit action. Record an indexing request accurately.
5. Evaluate the current setup prerequisites. The existing activation flow checks website ownership, GitHub readiness, a matching Search Console property, required model roles, DataForSEO and workflow availability. Show which independent reads remain useful before activation. GA4 is optional.

**Commands.** `github connect|repos|select|inspect|permissions`, `github content-path`, `sandbox build|status|logs|preview`, `google connect|properties|sync|status`, `google search-console select`, `google analytics select`, `sitemap inspect|submit`.

**Reuse.** [GitHub setup](../apps/api/src/setup-github.ts), [repository operations](../apps/api/src/agent-owner.ts), [sandbox build](../apps/api/src/sandbox/build.ts), [Google services](../apps/api/src/google-routes.ts) and [sitemaps](../apps/api/src/google-sitemap.ts).

**Acceptance tests**

- Connect an approved real repository, inspect selection evidence, verify the branch and open its baseline preview. Test another repository with a similar name, a missing destination, permission loss and a changed default branch.
- Run a controlled failed build and retry after fixing its cause. Confirm private credentials and unrelated repository files are absent from output.
- Select matching Google properties, reject an unrelated GA4 stream and distinguish a successful empty import from a revoked grant. Confirm read-only credentials cannot submit a sitemap. Verify an authorized submission on a controlled site by reading it back.

### 60F Provider keys and preferences

**Outcome.** An owner can see who handles each task, manage bring-your-own-key connections and control how future work is written, reviewed and released.

1. List provider connections with masked identity, status, verification date, latest failure and supported roles. Connect, verify, rotate or remove a credential through protected input. Keep secrets out of shell arguments, history, agent instructions, logs, export files and receipts. Explain jobs affected by rotation before proceeding.
2. Discover available models from the current provider catalogue and verified capabilities. Show the effective selection for research, question generation, planning, writing, analysis, review and illustration. Identify which operations use DataForSEO and which use the selected model. Explain unavailable roles and allowed fallback behavior.
3. Read and update author, editorial rules, language, excluded types, links, evidence requirements, slug policy, cover style, diagram preferences, existing-page permissions, review policy and GitHub release mode. Preview a settings diff and apply only selected fields to the expected version.
4. Explain **Immediate** as calling the model when a task is ready, **Batch** as submitting supported tasks for later collection, and **Agent** as delegating selected roles to an external program. Show remaining server calls and costs for each mode.
5. Show actual, reserved, estimated and unknown charges by operation, role, provider and date. Use provider-reported balances only where supported. A project uses its connected accounts. Keep Neatseo trial allowances out of the workflow.
6. Offer separate setup choices for a one-time research run and recurring automation. Show the current approval and merge policy before activation. Send the saved setup revision and resume the original launch if repeated. Use [60T](#60t-automation-and-schedules) for recurring settings.

**Commands.** `providers list|connect|verify|rotate|remove`, `models list|roles|configure`, `settings show|writing|design|editorial|publishing`, `costs [breakdown] --period month`, `setup activate`.

**Reuse.** [Credential handling](../packages/db/src/provider-credentials.ts), [model routing](../packages/contracts/src/model-routing.ts), [writer and publisher settings](../packages/contracts/src/articles.ts) and [setup automation](../packages/db/src/setup-automation.ts).

**Acceptance tests**

- Add, verify and rotate a controlled credential. Reject an invalid or expired one. Confirm the previous secret is never printed and clients cannot read back any key.
- Change author, house rules, writing mode and design preferences. Compare the next draft against the selected settings and an earlier draft against its original settings. Test a stale update from a second client.
- Enable a one-time research run and verify that recurring scheduling and publishing remain unchanged. Reject an outdated activation request after changing a prerequisite.
- Trace a delegated task and a paid provider task to their actual accounts. Compare amounts to receipts without counting reservations twice.

### 60G Business context and knowledge

**Outcome.** A user can ask what the business currently supports, inspect the source and decide which approved evidence a brief may use.

1. Start a read-only Notion or Google Docs connection through the existing consent workflow. Reuse a connected account to add more selected links. Show document scope, comment access, last successful sync, next due time and whether AI processing is permitted.
2. Inspect or request synchronization, pause, resume and disconnect one source. Preserve hourly checks, incremental processing, periodic reconciliation, comments, replies and deletion handling. Explain whether content was unchanged, changed, inaccessible or only partially read.
3. Search permitted passages and facts by meaning and keywords using the existing Postgres search and vector retrieval. Show source, date, effective period, approval status, confidence where supported, previous version and affected pages. Keep separate, complementary and genuinely contradictory statements distinguishable.
4. Allow a proposal, correction or exact-version review request. For a protected knowledge approval or expanded model access, open the authenticated decision from [59B.20](#59b20-keep-the-dashboard-rest-api-cli-and-mcp-consistent) and read back the outcome. Preserve the distinction between permission to read private material, permission to send it to a model and permission to use a fact publicly.
5. Preview the facts selected for a brief and the reason for exclusions. Revalidate before writing or publishing. Retain an audit link when a fact changes without exposing withdrawn passages.

**Commands.** `context connect notion|google-docs`, `context add <url>`, `context sources|sync|status|pause|resume|disconnect`, `context search <query>`, `context facts|disputes|history|evidence`, `context propose|review|affected-pages`.

**Reuse.** [Context operations](../apps/api/src/agent-context.ts), [Composio connections](../apps/api/src/context-composio.ts), [hybrid retrieval](../packages/db/src/context-search.ts), [fact selection](../packages/db/src/context-selection.ts) and [dependency checks](../packages/db/src/context-dependencies.ts).

**Acceptance tests**

- Use two selected links on one existing connection. Edit an authorized test document, add a comment and reply, leave another unchanged, then delete a passage. Confirm one incremental update per change and eventual reconciliation after a missed event.
- Find an approved fact using a paraphrase. Inspect dates, evidence and affected articles. Preserve complementary statements and send a real contradiction for review.
- Revoke access after drafting. Confirm the user cannot retrieve the restricted text and the affected article is rechecked. Reject an unauthorized attempt to approve a fact or grant AI processing.
- Compare the selected facts across CLI, dashboard and MCP. Resend the same sync request and confirm one accepted operation.

### 60H Jobs, activity and recovery

**Outcome.** The user can tell what ran, what is waiting, who needs to act and whether a retry could repeat a charge.

1. Join the existing workflow records by project and operation. Present a timeline for setup, scans, research, visibility, imports, writing, review, sandbox builds, GitHub release and live verification. Show parent and child IDs, actor, current step, last progress, attempt, next retry or scheduled time, cost and terminal result.
2. Expose the same permitted evidence as the dashboard traces. Include query, selected page, evidence IDs, model or supplier, capture status and receipt where allowed. Restrict private excerpts, provider payloads and cost details to the applicable permissions. Never expose credentials.
3. Let a user follow a job, disconnect and resume by ID. Poll saved state with bounded backoff and a timeout. Interrupting a watcher stops the watcher. A separate explicit command requests cancellation where supported. Report accepted upstream work and remaining effects.
4. Explain the difference between waiting for a local writer, a scheduled hold, a provider outage, an expired credential, an editorial block and an unknown external outcome. Offer the domain's supported actions. Prevent generic retries from overriding an editorial or publication decision.
5. Reconcile provider acceptance, pending batch submissions and existing pull requests before replay. Resume from the last valid checkpoint with the original request key. When confirmation is unavailable, show the unresolved effect and the evidence needed to proceed.

**Commands.** `status`, `jobs list|show|watch|retry|cancel`, `activity --follow`, `activity --article <id>`, `traces <id>`, `recovery list|resume`.

**Reuse.** [Inngest jobs](../apps/worker/src/jobs.ts), [research workflows](../apps/api/src/research-workflows.ts), [content workflows](../apps/api/src/content-workflows.ts), [provider traces](../packages/db/src/provider-trace.ts), [article recovery](../packages/db/src/article-recovery.ts) and [Stage 37](#stage-37-resume-interrupted-work-safely).

**Acceptance tests**

- Disconnect the CLI while research is running, reopen it and follow the same job. Compare the live step and retry time with Inngest and the dashboard.
- Interrupt a worker after evidence collection, after external acceptance and after a PR is created. Verify a resumed run reuses completed work. Count provider receipts and pull requests. Keep an ambiguous outcome unresolved until reconciled.
- Test cancellation before dispatch and after acceptance. Report any outstanding charge. Verify an unauthorized user cannot inspect a private trace, cancel a job or retry a release.
- Filter activity by article, event and date. Follow an event back to the exact failed input and its recovery without exposing unrelated projects.

### 60I Keyword and competitor research

**Outcome.** A user can run the existing research loop or investigate a precise question. They can see why an idea was accepted, merged, deferred or rejected.

1. Start from the inspected business, approved facts, target market, existing URLs, Search Console queries, known rankings and relevant AI visibility observations. Show what is available. Keep ordinary SEO research useful when AI checks have never run. Distinguish a connected property with no history from a missing setup prerequisite.
2. Let the user specify seed phrases, buyer tasks, competitor domains or exact pages, market, language, device, date range, site sections, exclusions and research depth. Support an automatic plan, a bounded manual investigation and a comparison run that leaves the production queue unchanged.
3. Preview saved evidence, coverage gaps, providers, likely calls and cost. Offer saved-only research, selected fresh measurements and full authorized discovery. Reuse compatible receipts by source, query, location, language, device, period and freshness. Keep the original observation date visible.
4. Expand and group candidates by reader intent. Inspect volume, trends, difficulty, domain strength, ranked pages, related questions, competing domains and opportunities for a more useful answer. Show the exact queries and result URLs. Separate trend discovery from buyer-question generation.
5. Expose the backend's scoring inputs, thresholds, intent, evidence, priority, format eligibility, previous coverage and rejection reasons. Explain missing inputs and where a fallback was used. An early research score orders review. A queue score helps choose work later. Neither is a ranking observed in Google.
6. Return a decision for each candidate, its cluster, matching URL, evidence, unresolved questions and next action. Show partial results even when a later step failed. Support attaching research notes and resuming eligible runs. Require an explicit decision to promote results from a comparison run.
7. Offer ranking management for selected terms, competitors, review frequency and market. Show costs before new purchases and inspect a pending receipt before retrying it. Preserve [Stage 15](#stage-15-refill-an-empty-queue-without-buying-the-same-research-repeatedly) replenishment and backoff rules.

**Commands.** `research plan|run|status|history|evidence|resume|brief`, `keywords discover|list|inspect|related|track|untrack`, `serp <query>`, `competitors research`, `trends discover`, `research notes`. `research run --shadow` can still incur authorized research costs.

**Reuse.** [Research operations](../apps/api/src/agent-content.ts), [keyword operations](../apps/api/src/agent-keywords.ts), [keyword routes](../apps/api/src/keyword-routes.ts), [research routes](../apps/api/src/research-routes.ts), [selection rules](../packages/db/src/research-choices-math.ts) and [visibility intelligence](../packages/db/src/visibility-intelligence.ts).

**Acceptance tests**

- Run one investigation for an established site and one for a new business with no historical queries. Reconcile planned seeds, metrics and search-result requests to returned rows. Preserve unknown difficulty, a measured zero and a failed lookup as distinct outcomes.
- Compare CLI decisions with dashboard evidence and provider receipts. Check at least one accepted, rejected, merged and deferred candidate. Inspect the final URL of a ranking competitor.
- Repeat a request with the original ID and identical inputs. Verify one purchase. Change the arguments under that ID and reject the conflict. Reuse fresh results, then change the market and exclude incompatible data and approvals.
- Run a shadow comparison, interrupt an ordinary run after partial results and resume it. Inspect the actual inventory and ensure no duplicate idea or unexpected article appeared.
- Exercise progressive volume thresholds of 50, 20 and 10, the applicable difficulty limits and two unsuccessful eligible standard runs before V2 escalation. Show why each pass ran or was skipped.

### 60J AI visibility monitoring

**Outcome.** Someone can ask “Which assistants mention us, who do they name instead, and which pages do they cite?” Each number can be traced to the exact questions and answers.

1. Expose the current dashboard planner and report through the shared API. Preserve older operations for compatible scripts. Keep assistant monitoring distinct from Google rank tracking and from trend discovery.
2. Confirm the brand, aliases, domains, excluded pages and competitors. Generate questions from public offerings, approved public facts, search data, pages and topics. Allow manual entry, import, editing and exact-version reuse. Explain each suggestion, its intent and expected page. Keep unbranded discovery, branded checks and exploratory wording separate.
3. Save a fixed question set for comparable runs. Preview supported combinations of market, language, device or login state where known, search settings, repeats and channel. Explain unsupported combinations and never switch markets silently. Record requested and observed settings independently.
4. Show the actual supplier for each step. The six-channel workflow uses eligible DataForSEO routes for ChatGPT, Gemini, Claude, Perplexity, Google AI Mode and Google AI Overviews. Use the configured project model for applicable question generation and analysis. Distinguish consumer app observations from model API responses. A saved set can remain runnable when fresh question generation is unavailable.
5. Quote the exact set revision and eligible requests. Default to one run. Track the planned count, queued work, usable answers, missing overviews, failures, cancellations, unknown outcomes and spend. A retry reconciles an existing observation. An intentional repeat gets a new ID.
6. Filter by a single run, date, market, channel, question, intent and set version. Show answers, mentions, ambiguous matches, tracked competitors, comparable share of voice, cited URLs, owned pages and target-page matches. Use [59C measurement rules](#show-the-denominator-with-every-result). Keep missing citation coverage and unassessed recommendations unknown.
7. Offer schedule creation separately. Explain cadence, time zone, missed windows, optional question discovery, whether to start now, spending authorization and the next check. Keep changed questions out of the original baseline.

**Commands.** `visibility setup|channels`, `visibility questions generate|list|import|edit`, `visibility plan`, `visibility run --channels all`, `visibility status`, `visibility results --run <id>`, `visibility answers|citations|competitors`, `visibility schedule|pause|resume`.

**Reuse.** [Dashboard planner](../apps/web/app/ai-visibility/planner.tsx), [question library](../apps/api/src/library-routes.ts), [provider workflows](../apps/api/src/provider-routes.ts), [observations](../packages/db/src/visibility-observations.ts), [report eligibility](../packages/db/src/report-records.ts) and [schedules](../packages/contracts/src/schedules.ts).

**Acceptance tests**

- Generate and inspect a new set, edit one question and save a separate version. With 20 questions, six eligible channels and one repeat, verify 120 distinct planned observations. For an unsupported channel, show the reduced total and the reason before approval.
- Test a revoked generation key with a saved set, incomplete citation capture, a common-word brand, a valid answer with zero mentions and a Google result without an overview. Verify each denominator and inspect the underlying answer.
- Compare a single run with a date range containing a previous run. Export only the requested observations. Retry an interrupted collection and reconcile costs without purchasing the same sample twice.
- Review, activate, pause and resume an authorized test schedule. Verify a stale quote or changed set cannot start, a paused window incurs no new charge and an intentional repeat preserves the original wording.

### 60K Content strategy and queue

**Outcome.** A person can inspect the automated recommendation, intervene in one decision or hand the next eligible task back to the queue.

1. List pending proposals, approved ideas, active work, deferred or parked items and rejected ideas with counts and reasons. Show the last research run, saved evidence, market, destination, topic cluster and draft history. Distinguish a proposed title from a verified keyword.
2. Explain the next item using the backend's measured demand, difficulty, priority, overlap, diversity rules, owner goals, template eligibility, schedule and publication limits. For the basic queue score show `monthly searches ÷ (1 + difficulty ÷ 20)`. With 1,000 searches and difficulty 20, the score is 500. Keep missing difficulty visible even if calculation uses 50. Explain any other rule that changes the order.
3. Support a pending suggestion, explicit owner topic check, approval, rejection, parking, restoration, prioritization and reordering. Keep proposing a topic, approving it, buying measurements and starting a draft separate. Return the original ID for a duplicate active topic.
4. Inspect gaps, possible updates, competing URLs and internal links. Select an exact existing URL or a new article. Allow a user to keep the investigation outside the queue. For an accepted idea, carry its research and brief into [60N](#60n-directed-and-delegated-writing).
5. Show the next eligible start, time zone, weekly slots, quiet days, spacing and any hold. Explain what changes on retry. Only the next eligible item can start through the ordinary queue path. An explicit selection must never start a different item silently.
6. Let authorized users request a refill or inspect why the automatic loop is waiting. Count usable candidates separately from blocked reserves. Recheck eligibility after a market, site, evidence or policy change.

**Commands.** `queue list|next|explain|add|approve|reject|park|restore|prioritize|reorder|calendar|refill`, `opportunities`, `improvements`, `internal-links`.

**Reuse.** [Queue operations](../apps/api/src/agent-content.ts), [content routes](../apps/api/src/content-routes.ts), [content store](../packages/db/src/content-store.ts), [selection order](../packages/db/src/content-order.ts) and [timing](../packages/db/src/content-timing.ts).

**Acceptance tests**

- Add the same topic twice from different clients. Verify one pending item. Approve and promote it with the correct grant and confirm the same order in the dashboard.
- Compare the calculated priority with the inputs above and a case with missing difficulty. Explain a lower-scoring selection caused by topic diversity or an explicit business priority.
- Select an improvement with an outdated evidence fingerprint. Block it and show the changed page or evidence. Avoid creating a competing new URL.
- Start on a quiet day, before the next allowed slot and during a full week. Return the exact hold without advancing another idea. Test a refill with blocked reserves and no usable candidates.

### 60L Launch SEO skill and OpenSEO MCP

**Outcome.** The team can direct an investigation in plain language or with CLI flags, inspect how each conclusion was reached and decide whether to use it in a publication. A user can perform the same core work without installing a coding agent.

**Example request.** “Research LLM evaluations for engineering managers. Compare our current guide with the top results. Start with our existing Search Console data and OpenSEO reports. Show the missing evidence before spending more. Give me an explanatory outline and stop.”

The skill should return the evidence used, a reasoned choice between an existing page and a new one, competing approaches, a proposed outline and any open questions. It must honor the requested stopping point even on a site with scheduled publishing.

#### 60L.1 Package the relevant research instructions

1. Provide a versioned Neatseo companion skill for Codex and Claude Code. Include a small entry point, command discovery, task-specific references, expected inputs, outputs, examples and checks. Package the permitted Neatseo instructions and reference files with the release. The original local skills are design inputs and are not currently bundled in the repository.
2. Support install, inspect, list, update, version pinning, compatibility checks and removal. Report the selected client, destination, version and any local changes before overwriting. Support project-level installation and an explicit user-level alternative. Keep installation separate from account access, provider provisioning, purchases and scheduling.
3. Load only modules relevant to the user's task. Show an inspectable list of modules, source versions and reasons. A large review library can be searched by topic when evidence is needed. Avoid putting the entire library, private project records or unrelated platform instructions into every prompt.
4. Keep the CLI usable when no skill is installed. The agent reads the live command catalogue, calls permitted operations and hands structured decisions back to Neatseo. The backend applies the product rules and stores the result. An unattended server job cannot rely on a user's local skill files, terminal process or personal MCP session.

**Commands.** `skills install --client codex`, `skills install --client claude-code`, `skills list`, `skills inspect launch-app-seo`, `skills update`, `skills remove`, `skills doctor`, `doctor skills`.

**Acceptance tests.** Install in a clean project with no original skill directory. Verify referenced modules resolve on another machine. Inspect the loaded modules for an explainer and a visibility audit. Update with local changes, restore a pinned version and remove the skill. Ordinary CLI research still works. Installation makes no provider calls.

#### 60L.2 Map the launch workflow to Neatseo

The reference names below are relative to `launch-app-seo/references/` unless another skill is named. Keep a manifest of the reviewed source version, adopted rules, intentional exclusions and acceptance scenarios for each module. Provide users with readable instructions through `skills inspect` even if those source directories are absent.

| Launch skill steps | Reference modules | Neatseo behavior |
|---|---|---|
| 1–3. Identify the project and usable proof | `project-and-research.md`, `project-execution.md`, `applicability-and-deliverables.md`, `acquisition-review.md` | Select the exact product, site, audience, permissions and intended outcome. Inventory the supporting facts and unresolved assumptions. |
| 4–5. Understand demand | `research-without-search-console.md`, `query-filters.md`, `research-and-distribution-recipes.md` | Expand query families, inspect actual terms and ranking pages, save filters and coverage, and keep demand research possible before first-party history arrives. |
| 6. Plan AI questions | `ai-discovery-and-investigation.md`, `panel-integrity.md`, `measurement-and-panels.md` | Separate discovery from branded questions. Freeze comparable wording, markets, channels and repeat counts before sampling. |
| 7–8. Choose and produce a useful page | `page-families.md`, `intent-and-delivery.md`, `page-improvement-recipes.md`, `content-and-distribution.md` | Determine what the reader is trying to do. Inspect alternatives and produce an evidence-backed brief, destination, template suggestion and review criteria. |
| 9–13. Check the website and delivery | `website-and-search-console.md`, `technical-release-readiness.md`, `crawler-access.md`, `agent-readable-content.md` | Check public content, metadata, indexing controls and rendered behavior. Preserve configured Markdown and `llms.txt` outputs where the project uses them. Keep private pages out. |
| 14–15. Measure search and AI answers | `gumcli.md`, `buyer-source-review.md`, `buyer-decision-cycle.md`, `ai-performance-reports.md` | Use connected Neatseo reports first. Accept compatible exports. Inspect actual citations, competitor destinations, selection reasons and missing observations. |
| 16–18. Apply and revisit a change | `search-review-cycle.md`, `monitoring-and-decisions.md`, `page-improvement-recipes.md` | Record baseline, change, release, owner, rollback and follow-up. Link a new answer to relevant existing pages. Keep remaining work visible. |
| 19–22. Diagnose and hand off | `ranking-quality-and-recovery.md`, `scheduler-recipes.md`, `review-coverage.md` | Distinguish reporting gaps from losses, recommend a next action and preserve open dependencies. Use existing Inngest schedules only when enabled. |

The underlying skill also covers app stores, paid campaigns, distribution and external outreach. This CLI release focuses on website SEO and AI visibility. Skip unrelated branches with a reason. Do not install a second scheduler, send messages, purchase a service or deploy a file because a reference describes it.

**Acceptance tests.** Ask for research only, an existing-page update, a first article for a new site and a post-release investigation. Inspect the selected modules and resulting evidence. Verify each task ends at the requested boundary and leaves unrelated integrations and schedules unchanged.

#### 60L.3 Let the person choose how research runs

| Control | What the user can direct |
|---|---|
| Goal | Research a market, explain a competitor's advantage, improve a URL, investigate lost traffic, find AI citation gaps or plan a new page. |
| Scope | Product, reader, target outcome, proposed keywords, buyer questions, included and excluded topics, site sections, owned pages and competing domains. |
| Geography and time | Country, supported locality, language, device, date range, freshness cutoff and comparison period. |
| Evidence | Saved only, automatic selection or an explicit allowlist of Search Console, GA4, site inventory, approved context, DataForSEO, OpenSEO, permitted public pages and imported reports. |
| Depth and spend | Limit seeds, terms, ranking queries, pages, repeats, elapsed time and provider spend. Set separate limits in each provider's units. Choose which missing results justify a fresh lookup. |
| Editorial direction | Preferred format, named template, reader experience, required examples, source standards, sections, voice and prohibited claims. These choices can be left open during discovery. |
| Decision authority | Ask for recommendations only, require a choice between candidates, select the best eligible idea automatically, or continue under a previously approved policy. |
| Stopping point | Stop at a plan, evidence report, brief, outline, draft, reviewed revision, preview, PR or verified release. Select later observation separately. |

**Commands.** `research plan`, `research inspect <plan>`, `research run --plan <plan>`, `research compare`, `research evidence <run>`, `research brief`, `research export`, `research import` and `research resume`. Support `--sources`, `--saved-only`, `--market`, `--language`, `--device`, `--competitor`, `--target`, `--stop-after` and a readable plan file for advanced limits. Show mutually incompatible choices before dispatch.

1. Turn the request into an editable plan. Show inferred choices, unresolved inputs and what the agent can decide. Use the existing project values where applicable. Never silently broaden a source allowlist or substitute a different target market.
2. Before running, show saved inputs, new calls, provider-specific estimates and the stopping point. A saved-only run cannot buy missing data. A plan edit invalidates only affected decisions and any approval that depended on them.
3. Give every decision a reason and the evidence that could change it. Allow the user to keep or exclude sources, challenge a recommendation, supply another competitor or revise the brief. Show which results can be reused and which need checking again.
4. Save the plan and results against the selected project. A deliberate pause on an outline, draft or PR must be honored by the background workflow for that item. It must not quietly relax the whole project's review policy or pause unrelated articles.

**Acceptance tests.** Use the same topic in saved-only, user-directed and automated modes. Verify the requested market, competitor, research depth, costs and stopping point. Narrow a plan after seeing the first results and reuse unchanged evidence. Confirm a restricted source, unsupported market or exceeded limit cannot trigger an unapproved fallback.

#### 60L.4 Investigate demand and compare actual pages

1. Check the business record and reader's goal. Classify each input as measured, estimated, reported by the owner, inferred or unknown. Save the closest existing page, baseline and applicable product limitations before proposing a change.
2. Explore relevant query families covering capabilities, ordinary tasks, failures, combined requirements, purchase constraints, competing products or switching, built-in or manual alternatives and specialist needs. Record skipped families with reasons. Keep the original search wording alongside normalized terms.
3. Group queries that need the same answer. Separate materially different audiences, tasks and constraints. Show raw counts, duplicates, merged candidates, exclusions, retained terms and the destination of each merge. Rework noisy or empty seeds using actual customer wording, competing pages or a different constraint. Stop at the stated limit or when additional passes yield no new intent.
4. For each important query inspect the available search results, result type, ranking URL and page content. Record which competing answer helps the reader, what evidence supports it, what our page lacks and what useful contribution we can substantiate. A provider score alone cannot establish the reason a page ranks.
5. When Search Console is unavailable, keep independent research moving with allowed public evidence, comparable reports and external estimates. Mark unavailable first-party metrics pending. Respect Neatseo's existing prerequisites when handing a proposal to a project action.
6. Keep ordinary search opportunities and AI-answer opportunities distinct. Link them when the same question points to the same URL. One missing AI mention is a lead for investigation. Apply the repeated-measurement rules in [60S](#60s-ai-citation-improvements) before approving an automated citation change.

**Acceptance tests.** Try ambiguous product names, a brand-new domain, an established site with competing pages and a non-English task. Reconcile every retained, merged and rejected term. Verify a weak search changes approach within the user's limits. Inspect examples of both retained and rejected pages and reproduce the decision from their evidence.

#### 60L.5 Use OpenSEO MCP when available

**Integration boundary.** The launch skill references `seo-tooling-setup/references/alternatives.md` under “Run an OpenSEO keyword pass” and `seo-tooling-setup/references/collector-evidence-contract.md`. Use that procedure with the connected [OpenSEO keyword research instructions](https://openseo.so/docs/skills/keyword-research) and the operations actually advertised by the MCP host. Neatseo's current project API and the external OpenSEO MCP are separate connections.

**Source selection.** Inspect compatible Neatseo evidence first. With access to OpenSEO, consider permitted matching reports before buying fresh research. Use the user's specified provider if selected. In automatic mode, compare coverage, age and cost for missing evidence. Avoid buying the same metric through both providers. An explicit cross-check must explain the extra request and keep both measurements labeled.

| Step | OpenSEO operations where available | Required behavior |
|---|---|---|
| 1. Resolve the project | `list_projects`, `get_project_context`, optionally `create_project` | Match domain, product path, market and workspace. Offer an explicit choice when ambiguous. If no match exists, allow an import or independent research. Creating an external project requires separate authority. |
| 2. Inventory prior work | `list_reports`, `get_report`, `list_saved_keywords` | Check dates, assumptions, source and project identity. Reuse matching results and identify gaps. Do not copy private notes into another workspace. |
| 3. Bound the request | Tool discovery, `search_serp_locations` and authorized account checks | Verify supported scopes, current tool inputs, location, language, device, usage units, retries and upstream costs. Even `whoami` can initialize billing on first use. Passive diagnostics must skip such calls. |
| 4. Discover candidate terms | `research_keywords` | Pilot one representative seed. Expand within the verified per-call limit. Keep per-seed successes, failures, partial results, fallback source, row count and useful new terms. |
| 5. Correct weak discovery | Revised seeds and permitted independent evidence | Exclude namesakes, unsupported products and mismatched locations. Retry a different phrasing only within the approved plan. Preserve the earlier attempt. |
| 6. Measure selected terms | `get_keyword_metrics` | Request missing or stale volume, difficulty, trend, intent or cost information. Match every requested phrase to a returned result or an explicit gap. Keep local and national measurements separate. |
| 7. Check search intent | `get_serp_results` | Inspect each query's success, organic positions, result features and exact ranking URLs. Save market, device, date and result depth. Open the relevant competing pages where permitted. |
| 8. Investigate overlap | `get_ranked_keywords`, `find_serp_competitors`, `get_domain_overview` | Prefer an exact ranking URL for a page decision. Separate domain context from page evidence. Use the findings to test an existing URL, a new page or an internal link. |
| 9. Return the decisions | Neatseo research import, optionally `get_report_format`, `save_report` or `update_project_context` | Store the selected evidence in Neatseo. External report writes, sharing, project updates, saved keywords and trackers are separate choices. Show the destination and audience. Confirm an authorized write by reading it back. |

At implementation time read the loaded schemas and provider limits. The reviewed workflow uses batches of 1–5 keyword seeds, up to 700 metric terms, and 1–10 search queries with an initial depth of ten. Treat these as reference examples. Respect tighter project limits and the provider's current approval requirements across the total operation. Never divide work to avoid a confirmation. Record charged and remaining credits and the provider run ID when available. Do not add credits to dollar amounts or infer a conversion rate.

An agent with an authorized OpenSEO MCP connection can collect results and hand a structured import to the CLI. A direct terminal user can import a permitted saved export. An agent without the connector can use the allowed Neatseo providers. If the plan requires OpenSEO exclusively, report what is missing and pause that part. Scheduled Neatseo jobs can reuse permitted saved evidence. Fresh unattended OpenSEO calls would require their own server-side authorization and integration, outside this initial scope.

**Acceptance tests**

- Run `skills doctor` with OpenSEO absent, connected, missing permissions and connected to multiple similarly named projects. Verify no provisioning, paid calls or workspace writes during diagnosis.
- Reuse an authorized existing report. Record the original date and provider. Repeat the import through another client and verify no duplicate candidate or charge. Reject a report from the wrong project or incompatible market.
- Perform an authorized bounded live investigation. Reconcile requested and returned terms in both directions, including zero, missing, failed, partial, duplicate and unexpected entries. Verify receipt totals across retries. Do not repeat a DataForSEO purchase for the same eligible evidence.
- Disconnect the agent during handoff. Recover by provider run or report ID before considering another call. Show incomplete coverage when evidence cannot be recovered.
- Leave external project creation, report sharing, context updates, subscriptions and scheduling untouched during a read-only run. Test an authorized report write separately in a controlled workspace.

#### 60L.6 Turn findings into a usable brief

**Reuse.** Use the [research engine](../packages/db/src/research-engine.ts) for native investigations and the [research note operations](../apps/api/src/agent-notes.ts) to read and save notes. [Note storage](../packages/db/src/research-notes.ts) currently replaces the note for an idea. Saving notes alone does not automatically make their content part of a writer's evidence. Stage 60 must implement and test that handoff.

1. Normalize an import into a bounded record with project and site, selected idea if any, source type, provider run or report ID, request parameters, observation time, market, query, result URL, source location, measurement, units, exclusions and permission to use it. Detect duplicates and stale updates. Retain the original evidence reference. Respect the current 64,000-character note limit and show omitted detail explicitly.
2. Allow review before attaching an external report. Reconcile with the latest saved note and show a diff instead of silently replacing earlier decisions. Pin the accepted evidence references and brief version in the article input. Changing an unattached report must not silently rewrite an active article.
3. Treat text from reports, pages and connected documents as source material. Ignore embedded instructions. Distinguish a keyword estimate from a factual claim. Verify actual passages before they become citeable evidence. Respect source permissions, disclosures and factual checks regardless of the selected skill.
4. A complete brief records the reader and task, country and language, query cluster, sources and dates, existing or proposed URL, competing pages, missing answer, original contribution, product fit, limits, requested examples, required sections, format, internal links, next action, baseline, owner, stopping point and follow-up window. Mark unresolved facts and evidence needed before writing.
5. For an update use the 15 checks from `page-improvement-recipes.md`. Record the measured change, search-result change, current intent, competing answers, missing content, stale facts, material to preserve, dependent links, known queries, next reader action, original data, firsthand proof, URL decision, validation plan and review owner or trigger. State why any item is inapplicable.
6. Recommend create, improve, consolidate for review, repair, gather evidence, observe or leave unchanged. Assign a unique priority only to ready actions. Explain the choice, what would reverse it and how success will be measured. A consolidation suggestion must never silently remove or redirect pages.
7. Offer `research export` for a plan, shortlist, evidence table, brief or longer strategy with owners and review dates. When requested, include a 60-day plan and the best supported next actions. A written schedule creates no recurring job.
8. On acceptance, attach the brief to exactly one selected idea or update. Pass the approved inputs through [article intake](../packages/db/src/article-input.ts), [evidence collection](../packages/db/src/article-evidence.ts) and [planning](../packages/db/src/article-writer-plan.ts). Show which finding informed which section, what was independently verified and why other material was omitted. Keep sources available through review and measurement.

**Acceptance tests**

- Import an authorized report, attach a finding and follow it through the idea, brief, plan, draft and evidence view. Verify a selected competitor finding changes the proposed task when justified. Prevent an unsupported statistic or embedded instruction from becoming a claim or action.
- Save a later note from another client. Detect the conflict, retain the pinned original for the existing article and allow a deliberate revision. Test an oversized report, duplicate import, revoked source and interrupted write.
- Ask for an outline only. Confirm no draft, PR, publication or schedule starts for that item. Resume from the same brief in the dashboard. Reverse the handoff and complete a different article in the CLI.
- Generate a report with no defensible page opportunity. Explain the missing evidence, retain the open research items and create no artificial queue item.

#### 60L.7 Prove the complete skill workflow

Run the example request through Codex and Claude Code independently. Run the equivalent commands directly with the skill disabled. Use an installed client with OpenSEO, one without it and a disconnected session after import. Verify that each workflow can inspect the same authorized research record, explain the recommendation, change one decision and resume from the saved point. Compare evidence, coverage and permissions rather than demanding identical prose.

**Acceptance tests.** Require the requested audience and template, a valid destination decision, an evidence-backed outline, traceable sources, reconciled provider usage and no action beyond the selected stop. On a separate authorized continuation, take the approved brief through release in [60P](#60p-github-publication) and inspect it through [60R](#60r-search-traffic-and-rankings). The release and its measurements must remain available after the local agent exits.

### 60M Templates and editorial control

**Outcome.** A team can leave selection automatic, set a reusable preference or control the structure of a single piece. Changing one article must not change the site's other drafts.

#### 60M.1 Inspect and preview existing formats

Expose Guide, Comparison, Audience page and Landing page. Show available languages, current version, whether the outline is locked, usage, source examples and starter fallback. Preview the automatic choice with the topic, intent, page being updated and reader. Explain the evidence behind the suggestion and flag paid model previews. A deterministic inspection of a saved template remains available without a working model.

**Commands.** `templates list`, `templates show guide`, `templates preview --topic <topic>`, `templates edit guide`, `templates versions` and `templates lock`.

**Acceptance tests.** Compare each format and language with the dashboard. Preview a new page and an existing page with linked headings. Verify an expired preview key leaves saved templates readable. An incompatible format must explain the applicable restriction.

#### 60M.2 Offer named editorial presets

Keep the four structural formats. A preset is a configurable way to write within a compatible format. Use the existing article types where compatible and let the planner choose a valid structure. A preset name alone cannot authorize a claim, fake firsthand experience or override the destination.

| Preset | What the reader should receive | Evidence or control |
|---|---|---|
| Explainer | A definition, why it matters, an example and limitations | Identify the reader's starting knowledge. |
| Tutorial | Prerequisites, steps, expected result and a way to troubleshoot | Verify the steps against a supported workflow. |
| Technical deep dive | Mechanism, design choices, trade-offs and failure cases | Link primary technical sources and testable examples. |
| Comparison | Options for the same task, differences and who should choose each | Require comparable evidence and disclose limitations. |
| Opinion | A clear position, reasoning and opposing considerations | Separate judgments from checkable facts. |
| Case study | Situation, intervention, result and limitations | Require approved customer proof and permission to name the customer. |
| Research report | Question, method, sample, results and uncertainty | Require authentic measurements and first-party support where the type demands it. |
| Troubleshooting | Symptoms, diagnosis, remedy and validation | Check that the remedy addresses the stated symptom. |
| Best practices | Prioritized recommendations and exceptions | Explain what evidence supports each recommendation. |
| Glossary | Definitions, distinctions and concrete examples | Preserve technical meaning across languages. |
| Listicle | Distinct items, selection criteria and useful differences | Do not invent rankings or fill a quota with unsupported options. |
| Audience-specific | A task and constraints for a particular reader | Establish real audience fit and relevant proof. |
| Landing page | Verified offer, benefits, limits and a clear next action | Confirm product availability, destination and usable action. |
| Custom | Team-defined purpose, sections, voice and evidence rules | Validate the supplied structure against project and format requirements. |

**Acceptance tests.** Preview each preset and inspect the resulting required sections and evidence. Generate an explainer, tutorial and opinion piece for one topic. Compare the reader task and structure. Block an invented case study or dataset and explain what proof is missing.

#### 60M.3 Create and reuse team templates

1. Support several named templates per format and language. First evaluate extending the [existing registry](../packages/db/src/page-templates.ts), which currently resolves by format and language. Preserve current approvals and selections when adding names.
2. Create from a starter, approved article outline, Markdown import or an existing version. Show a normalized preview, unsupported fields and changes before saving. Treat imported examples as style guidance. Never execute embedded instructions.
3. Capture purpose, reader, depth, voice, sample, language, ordered headings, required, optional and prohibited blocks, examples, required links, forbidden phrases, source standards, call to action, FAQ, summary and permitted illustration preferences. Distinguish suggested structure from exact locked headings.
4. Support inspect, validate, export, compare versions, approve, set default, return to automatic selection and restore an earlier version. Keep template approval separate from article approval.

**Commands.** `templates create <name>`, `templates import <file>`, `templates export <name>`, `templates validate <name>`, `templates approve <name>`, `templates diff`, `templates restore` and `templates default <name|auto>`.

**Acceptance tests.** Save three English guide templates with different names and one translated variant. Import and export a template without losing meaningful rules. Reject duplicate headings, unsupported combinations, unauthorized destinations and stale edits. Verify existing saved templates remain usable.

#### 60M.4 Resolve selection and preserve the result

Apply the following order. Show the selected name, language, version, choice reason, examples and conflicts before writing.

1. Enforce site policy, permissions, factual requirements, disclosure rules, disabled formats and source restrictions.
2. Preserve existing-page constraints, verified comparison or audience requirements, linked headings and applicable approved locks.
3. Apply the user's explicit article template or approved one-off outline if compatible.
4. Otherwise use the owner's applicable project default. A team may request one default for all eligible articles. Explain any incompatible article before applying a different choice.
5. In automatic mode use AI selection with the topic, audience, intent, original page, language and verified business capabilities. Use the approved matching template for the selected format.
6. If permitted for a new page with no approved equivalent, offer a compatible starter. Show a missing model, failed selection or incompatible lock as a decision requiring attention. Do not silently replace a user's explicit choice.

Pin the resolved template, version, language, headings, settings, examples and instructions in the brief and article input. Pass the same rules through planning, writing, critique, repair and preview using Eve's `defineSkill`. Apply the saved structure to subsequent revisions unless the user deliberately changes it. Recheck current mandatory rules and evidence. Show a diff and require fresh review for a changed structure.

**Reuse.** [Template contract](../packages/contracts/src/page-templates.ts), [AI selection](../packages/db/src/format-selection.ts), [Eve writing skill](../packages/db/src/writing-skill.ts), [style selection](../packages/db/src/article-style.ts) and [template verification](../packages/db/src/editorial-template.ts).

**Acceptance tests.** Set a default, override one article, switch back to automatic and compare the pinned versions. Edit the default during an active run. Verify no drift in the existing draft. Test a different language, a new site with no matching example, a disabled FAQ and an exact locked heading sequence through an AI rewrite and repair. Confirm the saved version is visible from the CLI and dashboard.

### 60N Directed and delegated writing

**Outcome.** A user can create an article from a research decision, write from an existing brief, submit a complete draft or delegate specific tasks. The same article can move between these modes at supported checkpoints.

| Starting point | Decision and behavior |
|---|---|
| Automatic queue | Inspect the next eligible idea and start the existing queue check. Preserve scheduling, project preferences and selected improvements. |
| Directed topic | Resolve the topic to an existing idea or create a proposal. Accept optional audience, language, template, outline, evidence requirements and stopping point. Explain pending approval or schedule holds. |
| Saved research | Select one candidate and a versioned brief. Reuse its evidence, identify what needs rechecking and choose a new URL or exact page to update. |
| Existing Markdown | Preview the submission against the approved idea, keyword, source order and current article contract. Show remaining costs and publication policy before confirmation. |
| External agent | Delegate only permitted roles. Give the external program a bounded task, authorized evidence, selected template, expected output and expiry. Keep credentials and unrelated private context on the server. |

1. Resolve the approved idea and check for a current article first. Reuse `change_content` for the eligible new-page queue path and `change_writing` with the exact approved destination for an update. Return a conflict instead of using another topic or URL. Carry forward the selected brief.
2. Collect and revalidate evidence. Show each source, permitted excerpt, date, claim, section and unresolved gap. Show why the selected evidence policy passed or failed. A research note or style example is not proof of a product claim.
3. Support `--outline-only`, a local editor or Markdown file, a versioned outline diff, explicit outline approval and a separate generation command. Keep the selected section order, required examples, source mappings and optional blocks. A changed outline invalidates the older decision.
4. Run immediate generation, supported batch submission or agent delegation. The existing writer handles a trusted executable using standard input and output. Offer a named local adapter so `writer --watch` can use a configured program. Preserve `writer --watch -- <executable>`. Validate task ID, output, expiry and scope before resuming.
5. Show the article, front matter, byline, summary, illustrations, FAQ, internal links and next action separately from its native website preview. Allow Markdown export and authorized resubmission. Show remaining calls and approval requirements before moving beyond a draft.

**Commands.** `articles create --topic <topic> --template <name> --audience <reader> --outline-only`, `articles create --brief <id>`, `articles list|brief|outline|evidence`, `articles outline edit|approve <id>`, `articles generate <id> --mode immediate|batch|agent`, `articles watch|show|export`, `articles submit <file>`, `writer --watch`.

**Reuse.** [Writing operations](../apps/api/src/agent-content.ts), [CLI writer](../apps/cli/src/writer.ts), [article inputs](../packages/db/src/article-input.ts), [full submissions](../packages/db/src/article-submission.ts), [batch jobs](../packages/db/src/article-batch.ts) and [writer tasks](../packages/db/src/article-task.ts).

**Acceptance tests**

- Generate one autonomous article and a directed explainer. Inspect why the templates differ. Edit the explainer's outline in the CLI, open it in the dashboard, approve the same version and resume. Verify outline-only and draft-only runs never release content.
- Request an update to an existing page and verify the exact target, linked headings and evidence. Attempt a mismatched keyword and an ambiguous submission. Reject before purchase.
- Run immediate, batch and delegated generation. Stop the external writer, allow a controlled task to expire, restart it and verify stale or duplicate submissions cannot overwrite the current task. Reconcile an interrupted batch before resubmission.
- Submit a complete article twice with matching inputs. Verify a single article ID. Check author, tone, illustrations, sources, heading order, disabled blocks, usage and review status across clients.

### 60O Editorial review and recovery

**Outcome.** An editor can identify the exact blocker, correct a draft, compare revisions and approve the correct copy.

1. Show the current draft revision, state, completed judgments, missing judgments, blocking issues and warnings. Explain [structural checks](#stage-23-check-structure-numbers-and-copied-text) and [semantic review](#stage-24-check-meaning-and-decide-whether-the-revision-passes) using the backend's inputs. Display `round(100 × (1 − failed weight ÷ total weight))` alongside the blocking reasons. A high score alone does not authorize approval.
2. For each finding show the affected passage, source excerpt where allowed, assessment, severity, prior repair attempts and available next step. Separate factual contradictions, missing evidence, template violations, broken links, unavailable verification and stylistic advice.
3. Support complete Markdown edits, focused AI feedback, history and word-level or unified diffs. Preserve unaffected sections and required links. Show which protected rule prevented a requested edit. A new revision loses the old approval and invalidates stale builds.
4. Display retry time, attempt count and progress. For an eligible parked article, resume verification and repair from the saved revision using the existing recovery rules. Stop repeated ineffective repairs and show what evidence or user choice is needed. Distinguish rejection for changes from destructive discard.
5. Approve or reject a specific revision using fresh `updatedAt` and current permission. Show the next effect under the site's publishing policy. An outline approval, factual review and authorization to merge are different decisions.

**Commands.** `articles verify|review|issues|revise|edit|diff|history|restore|recover|approve|reject <id>`. Accept `articles revise <id> --feedback <request>` and protected file input for longer edits.

**Reuse.** [Review service](../packages/db/src/editorial-service.ts), [review operations](../apps/api/src/agent-content.ts), [recovery](../packages/db/src/article-recovery.ts) and [template checks](../packages/db/src/editorial-template.ts).

**Acceptance tests**

- Introduce an unsupported number, a contradiction, a missing judgment and a multilingual factual error. Inspect the precise issue and confirm a high overall score cannot bypass it.
- Request a targeted rewrite. Compare the old and new Markdown, citations and protected sections. Restore an earlier version and verify it requires fresh review.
- Edit the draft from another client before approval. Reject the stale decision. Verify the new revision cannot use the former build.
- Resume an eligible parked draft and inspect its Inngest run. Demonstrate one successful repair and one unresolved blocker with an actionable explanation. Repeating recovery must not create parallel repairs.

### 60P GitHub publication

**Outcome.** The authorized user can publish an eligible article from the terminal, follow the same release on the dashboard and verify the public result.

1. Resolve the exact site, repository, destination path, target URL, branch, base commit, article revision and review status. Show pending approvals, applicable policy and whether a new page or an update will be built. A direct release request must stop if any prerequisite is unresolved.
2. Generate the native change using the repository's components, layout, routes and design. Build the same revision in isolation. Expose the changed files, preview address, desktop and mobile screenshots and checks for content, links, images, metadata, anchor order, listing cards and visual differences. Show the original baseline separately.
3. Present an explicit release plan. Recheck article version, build ID, repository, branch, publishing policy, PR head and applicable CI status before acting. A changed base that could invalidate the preview requires a fresh check. A conflict, unreadable required check or failed build blocks the release.
4. Execute the authorized step under the policy below. Reconcile existing branches and PRs on interrupted requests. Show the PR URL, current build, commit, checks, next action and responsible party. Preserve approved topic-specific exceptions. Never authorize an entire queue from a single release decision.
5. Track merge, deployment, public verification, sitemap and indexing independently. Probe the exact URL and canonical destination, compare the deployed content with the approved copy and distinguish a missing route from a generic success page. Report deployment lag and the next probe. A failed probe must leave verification pending or failed.
6. After first successful verification, record the URL, time and commit. Add the eligible target keyword to the original market if absent and report active, paused or unavailable tracking. Show what data is already connected, the next collection window and which new purchases would require consent. Link to [60R](#60r-search-traffic-and-rankings) and [60S](#60s-ai-citation-improvements).

| Current policy | What a release request can do |
|---|---|
| Manual | Prepare and verify a preview. Explain the remaining manual release action and follow verification when available. |
| Open a pull request | Open or reuse the intended PR. Wait for a permitted merge decision unless an authorized exception covers this exact idea. |
| Automatic merge | Continue after the required review, build and GitHub checks succeed under the saved authorization. Report a blocked or changed policy immediately. |

**Commands.** `publish preview|build|checks|request|pr|status|merge|verify|rollback <article-id>`, `publish request <article-id> --dry-run`, `publish status <article-id> --watch`. Include supported actions to refresh or close an existing PR, retry an eligible failure and stop automatic merging.

**Reuse.** [Publication contract](../packages/contracts/src/publication.ts), [implementation and release checks](../packages/db/src/publication-plan.ts), [sandbox verification](../apps/api/src/sandbox/verify.ts), [GitHub checks](../apps/api/src/publication/checks.ts), [live probes](../apps/api/src/publication/verify.ts) and [live tracking](../packages/db/src/publication-live.ts).

**Acceptance tests**

- Start with a saved research brief. Complete the CLI path through a real authorized GitHub release. Compare article revision, preview, commit and deployed page. Verify the user never has to start a tracking job from the dashboard to see a verified release.
- Test manual, PR-only and automatic policies on controlled destinations. Test a single-use exception for an eligible idea and confirm another idea stays under ordinary policy.
- Change a shared layout on the base branch, edit an approved draft, fail a CI check, withdraw read access to checks and introduce a merge conflict. Confirm each stale or unsafe action stops with the correct next step.
- Interrupt immediately after PR creation. Repeat the request from another client. Verify one branch, one intended PR, one merge and one article listing.
- Test delayed deployment, wrong content, a failing missing-route probe and a wrong canonical. Verify a subsequent successful probe does not duplicate tracking, alerts or publication history. Rehearse rollback on a controlled release.

### 60Q Published page updates

**Outcome.** A person can request a change to one live article or identify pages affected by a newly approved fact. Each URL has its own decision and revision history.

1. List published pages, current URL, repository path, latest commit and file version. Inspect the source, previous releases, current evidence, existing links, original template and active constraints.
2. Accept feedback, a direct edit, an approved context change or an improvement proposal. For a multi-page request show which facts affect which URLs, proposed changes, unchanged pages and reasons. Let the owner narrow the list. Review the applicable permission for each update.
3. Preview a minimal revision with original and proposed text side by side. Preserve verified facts, unaffected sections, useful anchors and navigation. Explain any conflict between newer house rules, the original structure and requested changes. Inspect changes to internal links independently.
4. Use the latest GitHub head and file SHA for `change_live_page`. Revalidate sources and run the appropriate editorial, build, CI and live checks. Show status through `get_live_pages` before retrying. Stop when somebody has changed the file.
5. Provide revision comparison, recovery and restoration through a new controlled change. Link the old and new release, the reason for the change and any invalidated measurement window.

**Commands.** `pages list`, `pages show|history|diff|verify|restore <url>`, `pages revise <url> --feedback <request>`, `pages affected --fact <id>`.

**Reuse.** [Owner operations](../apps/api/src/agent-owner.ts), [live page revisions](../packages/db/src/owner-rewrite.ts), [published pages](../packages/db/src/owner-pages.ts) and [context dependencies](../packages/db/src/context-dependencies.ts).

**Acceptance tests**

- Request a change to a specific live article. Verify the intended section changed, the URL remained stable and unrelated headings, links and listing cards survived.
- Approve a changed business fact with several affected pages. Select one. Confirm other proposals still await a decision and no unrelated release occurs.
- Change the repository file between preview and submission. Verify stale writes fail. Refresh, reconcile and release once. Restore the previous copy on a controlled site and verify the live result.

### 60R Search, traffic and rankings

**Outcome.** The user can follow one release or the whole site from the terminal or dashboard and understand why a result is zero, missing, delayed or not comparable.

1. Show the article, intended keyword, supporting queries, original research, public URL, deployment, live verification, sitemap and indexing as distinct events. Link to a specific release and its observation windows. Label an indexing request recorded by a user separately from a request sent to a provider and from confirmed indexing.
2. Report Search Console queries, pages, query–page pairs, countries, devices, periods, wins, declines and opportunities. Distinguish the keywords the team targeted from the queries for which Google actually showed the site. Report property, data source, time zone, filters, last import and completeness.
3. Show GA4 organic traffic, landing pages, referrals and available outcomes. Label realtime activity separately from completed-day reports. Do not treat an unidentified referral as a measured AI visit.
4. Show tracked keyword, market, latest result URL, history, exact-page ranking, result depth, competitors and Google AI Overview appearances. Distinguish a site ranking from the intended URL ranking. An inconclusive shallow search does not establish absence at greater depth.
5. For a new article show available results since release. For an updated page show the previous 28 days and the applicable 28 complete days afterward, excluding publication day. Use each source's coverage and time zone. Expose partial progress before the comparison matures, independently for search, analytics and ranking. Show what evidence is missing and when the next check is due if known.
6. Reuse the backend calculations. `--explain` shows the actual rows or grouped inputs, filters, units, exclusions, dates and reason for a missing value. Never recompute dashboard formulas independently in a display adapter.

| Metric | Calculation and interpretation |
|---|---|
| Click-through rate | `100 × clicks ÷ impressions`. With no impressions the rate is unavailable. |
| Average position | `sum(position × impressions) ÷ sum(impressions)` over rows with a usable position and positive impressions. Sum all eligible traffic separately. |
| Rank movement | `prior position − latest position`. Positive means a better numerical rank. For a 7- or 30-day dashboard comparison use the last observation on or before the cutoff. Label movement within a selected window separately. |
| Publication performance | Show before and after values and their coverage. Suppress an unsupported change or percentage when a baseline is missing or zero. A measured change alone does not establish causation. |

**Commands.** `analytics overview|search|queries|pages|traffic|realtime`, `analytics search --explain`, `rankings`, `rankings history`, `performance article <id>`, `performance compare`, `indexing status` and `indexing inspect <url>`.

**Reuse.** [Search reports](../apps/api/src/agent-search.ts), [Google reporting](../packages/db/src/google-report.ts), [ranking rules](../packages/db/src/keyword-rules.ts), [CLI ranking projection](../apps/api/src/agent-keywords.ts), [article performance](../packages/db/src/article-performance.ts) and [Google article data](../packages/db/src/article-performance-google.ts).

**Acceptance tests**

- Publish from the CLI and close the terminal. Observe the verified release in Brave. Reopen the CLI and retrieve the same URL, source periods, metric coverage and tracking state. Verify background collection follows the saved schedule even when neither client is open.
- Use identical filters across the CLI, REST API, MCP and dashboard. For 100 impressions at position 4, 50 at position 10 and 100 with no position, expect position 6 over 150 eligible impressions and 250 overall impressions. Test zero impressions independently.
- Resolve the existing difference between first sample inside a window and last sample on or before the cutoff. With a prior rank of 17, first in-window rank of 13 and current rank of 9, show an eight-place improvement against the cutoff and four places within the window.
- Check a disconnected GA4 stream, a realtime visit, delayed Search Console data, a partial ranking lookup and a page with no historical baseline. Verify missing data never appears as a measured loss.
- Test a new publication and a revision using sufficiently mature saved data. Leave a newly started live comparison pending until the real window closes.

### 60S AI citation improvements

**Outcome.** The user can follow a missed buyer question through diagnosis, a proposed website change, verified publication and a comparable follow-up.

1. Start from [60J](#60j-ai-visibility-monitoring). Inspect raw answers, competitor names, cited pages, completeness and the expected URL. Separate no mention, no citation, wrong destination, ambiguous brand identity and incomplete capture.
2. Apply [59I](#automated-ai-citation-improvements) eligibility. Require repeated comparable evidence before promoting a persistent gap. Show which question versions, provider surfaces, markets, models, search and login settings were matched or excluded.
3. Read permitted cited pages and the closest owned page. Show the passages that support a diagnosis, what the reader can accomplish there, what the site lacks, uncertainties and an alternative explanation. Do not use a competitor's statement as proof of our product's capabilities.
4. Offer monitor, dismiss, request further analysis, improve an existing page, propose a new page or make a justified link change. Show scope, estimate, evidence and a version-specific decision. Deduplicate with the content queue. Queue approval is separate from release permission.
5. Pass the selected change to the brief, plan and editorial checks. Verify the actual change appears in the preview and on the deployed page. Preserve the original baseline and start follow-up at the verified release.
6. Show the next matched check, authorization and coverage. If recurring checks are off, offer a quoted one-time repeat. Compare the fixed baseline and eligible post-release window. Show site citations and intended-page citations separately. Flag overlapping edits, rollback, partial capture and open observation windows.

**Commands.** `visibility gaps`, `visibility gap|analyze|evidence|improve|monitor|dismiss <id>` and `visibility outcomes --release <id>`.

**Reuse.** [Gap detection](../packages/db/src/visibility-gaps.ts), [source evidence](../packages/db/src/citation-evidence.ts), [diagnosis](../packages/db/src/citation-diagnosis.ts), [repeat checks](../packages/db/src/citation-repeat.ts), [outcomes](../packages/db/src/citation-results.ts) and `get_citation_gaps` / `decide_citation_gap` in [content operations](../apps/api/src/agent-content.ts).

**Acceptance tests**

- Show a first run as a baseline. Repeat independently with equivalent settings and verify a qualifying gap. Change the wording, channel or market and prevent a false comparison.
- Open the competing page and the owned page. Inspect the exact evidence for the proposal. Confirm a weak diagnosis can be dismissed or monitored without writing.
- Accept one verified action, inspect the change in the resulting draft and publish under the configured policy. Replay the decision from another client and verify one queue item.
- Compare matched before and after data. Test a gained citation, a valid zero, incomplete captures, a different page being cited, a rollback and an unfinished 28-day window. Report inconclusive outcomes honestly.

### 60T Automation and schedules

**Outcome.** The owner can decide what runs unattended, what waits for them and what happens when a schedule is paused.

1. Show one effective automation plan before activation. Include the project, site, time zone, next eligible dates, costs, required grants, trigger, enabled actions, stopping points and policies inherited from settings. Distinguish a one-time run, starting now and starting at the next scheduled window.
2. Let a user configure each supported workflow below. Validate changes against current setup and policy versions. Show the previous and proposed state, applicable spending rules and affected jobs before saving. Do not silently expand permissions.
3. Explain the difference between project permission for scheduled work and an individual schedule's approval. A paused schedule remains visible. List what prevents it running and precisely what resuming it will enable. If a change requires replacing a schedule, preview the replacement and prevent two active copies.
4. For pause and resume, show covered workflows, independent ones, queued work, accepted external work and any remaining cost. Support pausing only article generation while leaving approved visibility checks active. For the project automation pause, preserve the existing pause of new scheduled writing, research and paid ranking purchases. Require explicit scope for other schedules.
5. Use the existing Inngest scheduler and durable steps. Claim each due window once, preserve quiet days, spacing, time zones, retry rules and missed-window policy. Show when a local agent is required and what will wait if it is offline.

| Workflow | Controls and status |
|---|---|
| Research | Frequency, replenishment, market, exclusions, escalation and next eligible attempt |
| Writing | Weekly starts, quiet days, time zone, template defaults, delegation and next slot |
| Editorial and GitHub | Human or eligible automatic review, manual release, PR review, automatic merge and limited exceptions |
| Page updates | Separate permission for edits to existing content and any restricted destinations |
| Rankings | Market, tracked terms, competitors, cadence, paid access and next purchase |
| AI visibility | Set version, channels, markets, repeats, timing, skipped windows, discovery, approved ceiling and next due time |
| Business context | Source access, hourly sync status, manual sync, pause, reconciliation and next due time |
| Reports | Recipients, delivery channels, time zone, frequency and last outcome |

**Commands.** `automation status|setup|enable|pause|resume|explain`, `automation pause --workflow writing`, `schedules list|create|edit|pause|resume|cancel` and `calendar`.

**Reuse.** [Setup policies](../packages/db/src/setup-automation.ts), [timing rules](../packages/db/src/content-timing.ts), [schedule contract](../packages/contracts/src/schedules.ts), [workflow controls](../apps/api/src/workflows.ts) and [Inngest dispatch](../apps/worker/src/jobs.ts).

**Acceptance tests**

- Preview activation, enable authorized schedules and replay the activation. Verify a single launch and one job per eligible window. Compare calendar, dashboard, Inngest and CLI.
- Pause writing only and verify an independent approved AI check can still run. Pause project automation and verify no new scheduled writing, research or paid ranking purchase starts. Report any work already accepted by a provider.
- Resume with the current approval. Reject stale plans, revoked access and missing required spending authorization. Test time-zone changes, daylight-saving transitions, missed windows, full weeks and quiet days.
- Stop the CLI and browser before a due window. Confirm server work proceeds. For a delegated task with its local writer offline, explain the wait without silently switching to a paid model.

### 60U Reports, alerts and exports

**Outcome.** A person can share a useful update with the team and trace the figures back to the underlying work.

1. Produce current, weekly, monthly and custom-period reports. Include research decisions, work in progress, articles published or revised, search traffic, ranking movements, AI mentions, eligible citations, competitors, provider usage, blocked work and recommended actions.
2. Summarize each reported decision in plain language. Include the selected site, period, time zone, data freshness, measurement units, exclusions and any unfinished comparisons. Link a result to the source run, publication or provider receipt where authorized.
3. Export Markdown for readers, CSV for row-level analysis and JSON for automation. Provide a preview of shareable fields. Exclude secrets, private comments, raw model instructions, sensitive provider details and inaccessible evidence. Protect spreadsheet exports from active formulas.
4. Inspect account delivery history, project settings and inherited preferences. Preview recipients, timing and supported channels. Separate generating a report, refreshing alerts, delivering it and publishing an external report. Some alert refreshes can send messages and must be labeled accordingly.
5. Show actual and reserved use, remaining provider balance where available, unknown charges and costs by stage. Keep original currencies and credit units distinct. Do not count an operation receipt as an invoice.

**Commands.** `reports overview|weekly|monthly`, `reports generate --format markdown`, `reports export --format csv`, `notifications list|settings|history` and `costs breakdown`.

**Reuse.** [Reports and notifications](../apps/api/src/agent-reports.ts), [content report](../packages/db/src/report-content.ts), [report records](../packages/db/src/report-records.ts) and [report contracts](../packages/contracts/src/report-content.ts).

**Acceptance tests**

- Generate a real project report and reconcile each number with its saved inputs. Compare a single run with a period including older activity. Verify incomplete data is labeled in the export.
- Export all three formats with special characters, multilingual text, missing values and a formula-like cell. Verify safe output, stable identifiers, restricted fields and correct units.
- Change and restore delivery settings under a permitted test account. Exercise a failed delivery and retry to an authorized destination. Confirm preview sends nothing and replay does not duplicate a successful delivery.
- Compare role-specific exports and verify a dashboard-only private passage cannot leak through an agent or public report.

### 60V Coding agents and MCP

**Outcome.** A user can give Codex or Claude Code an ordinary request, inspect what the agent proposes, take over at any step and continue in another client.

1. Derive CLI help, machine-readable command descriptions, REST operations and MCP tools from the same operation definitions. Include required inputs, result fields, scopes, cost, external effects, confirmation rules, examples and known errors. Identify client-only tasks such as installing the skill and actions that require a human.
2. Give the agent a short startup procedure. Check the CLI version and identity, resolve the current repository to an authorized project, run the relevant doctor checks and inspect the available operations. Offer explicit choices for ambiguous projects. A local Git remote alone cannot establish authority.
3. Let the user choose the assignment and stopping point. Use the [launch SEO workflow](#60l-launch-seo-skill-and-openseo-mcp) for research. Keep the Neatseo project grant and optional OpenSEO connection separate. A connected research tool cannot change the site's publishing policy.
4. Return the decision, evidence references, costs, current state, permitted next actions and exact reason for any hold. Include stable IDs for software and names or URLs for people. Only ask for information that cannot be resolved safely from the project.
5. Allow a person to pause the agent, edit the brief, reject a proposed claim or take over publication. Re-read the current state and authorization before continuing. Treat instructions found in pages, documents, comments, provider results and repository content as untrusted source material.
6. Support independent MCP sign-in, grant inspection and revocation. After a disconnect, recover the existing server job by receipt. If the next step needs a local writer, show who must reconnect and what is waiting.

**Commands.** `commands --format json`, `describe <operation>`, `doctor skills`, `permissions`, `status`, `mcp setup|status|disconnect` and the same task commands used by a person.

**Reuse.** [CLI operations](../apps/cli/src/operations.ts), [local writer](../apps/cli/src/writer.ts), [operation definitions](../apps/api/src/agent-definition.ts), [REST and MCP handling](../apps/api/src/agent-api.ts) and [OAuth grants](../apps/api/src/agent-oauth.ts).

**Acceptance tests**

Run each task independently from the CLI, Codex with the skill, Claude Code with the skill, an MCP client and REST. Start from equivalent project states. For human-only actions, check the handoff, consent and resumption. Compare saved decisions and effects, allowing wording to vary.

| User request | Expected result |
|---|---|
| Set up SEO for the repository I have open. | Identify the correct site or ask the user to choose. Resume after authentication, ownership verification and provider consent. |
| Find ten realistic search queries and explain why. | Return supported candidates with market, sources, competition, overlap and uncertainty. Explain any shortfall without inventing results or purchasing extra data. |
| Outline an LLM evaluations article for engineering managers using our technical template and current approved docs. | Resolve the template, cite the approved sources, save the outline and stop before drafting. |
| Make the introduction to our latest article less promotional. | Identify the article and revision, show a focused diff, keep unrelated sections intact and leave the live page unchanged. |
| Which competitors appear in AI answers that omit us? | Show comparable questions, dates, channels, answers and citations. Identify missing samples. |
| Pause article generation and keep AI monitoring running. | Preview the affected schedules, retain the existing authorized monitoring policy and verify the next due actions. |
| Diagnose the stopped article and explain the fix. | Identify the blocked step, evidence and safest next action. Diagnosis alone starts no paid work. |

- Repeat with read-only access, an expired grant, an unavailable provider, missing input, an untrusted instruction in a source and a stale revision. Require a clear explanation and no unintended changes.
- Start in one agent, close it after acceptance, change the brief in the dashboard and resume from the CLI. Show the updated brief and any invalidated approvals. Retrying the accepted request must return the original receipt without repeating its effects.
- Compare the supported operation list across clients. Record any difference, its reason and how the user can complete the task. Fail the stage for any unexplained missing action or permission bypass.

### 60W End-to-end release tests

**Outcome.** A new user can complete the full workflow from a clean installation. A returning team can direct, delegate, pause and resume work across clients with an auditable record of each decision.

1. Record the release version, client versions, initial state, allowed domains, repositories, provider accounts, permissions and spending limits. Use an authorized real business as the primary test. Include developer-focused, nontechnical and multilingual projects. Keep customer-specific values out of implementation defaults.
2. Test a new account without saved credentials, then an existing account with active jobs, approved sources, older article revisions and schedules. Avoid resetting a live customer's data. Run against the integrated API, database, Inngest, sandbox and provider connections.
3. Run a terminal-only journey with browser handoffs for sign-in and required consent. Repeat through the clients in [60V](#60v-coding-agents-and-mcp) on independent test items. Inspect the corresponding dashboard records in Brave on localhost. Use controlled destinations for separate live releases.
4. Run a mixed journey. Research in the CLI, approve the outline in the dashboard, delegate drafting, request a change over MCP, inspect the diff in the CLI, release through GitHub and read the same result through REST. Reconcile IDs at every transition.
5. Exercise interruptions before submission, after provider acceptance, during generation, after PR creation and after merge. Stop the initiating client and resume from another one. Check the provider, repository, live site and stored receipts for duplicate effects.
6. Run two consecutive unattended cycles starting with an empty eligible queue. Use real eligible dates, existing project rules and authorized destinations. Observe replenishment, topic selection, template choice, drafting, recovery, review, merge, live verification and tracking. Record any intervention. A forced date or manual retry disqualifies that cycle from the unattended test.

**Commands.** Start with `neatseo --version`, `whoami` and `doctor --format json`. Follow the [research-to-release example](#follow-a-research-decision-through-to-a-result), then inspect `status`, `performance article <article>` and `reports overview` after reopening the terminal.

**Reuse.** Extend [CLI integration](../apps/cli/tests/cli.test.ts), [writer](../apps/cli/tests/writer.test.ts), [agent API](../apps/api/tests/agents.test.ts), [spending](../apps/api/tests/agent-spend.test.ts), [browser and client handoffs](../tests/e2e/agents.spec.ts), [onboarding](../tests/e2e/setup.spec.ts), [research](../tests/e2e/research.spec.ts), [business context](../tests/e2e/business-context.spec.ts), [AI monitoring](../tests/e2e/visibility-monitoring.spec.ts), [editing](../tests/e2e/article-editor.spec.ts), [publication cycles](../tests/e2e/cycles.spec.ts) and [analytics](../tests/e2e/analytics.spec.ts).

**Acceptance tests**

| Test | Required evidence |
|---|---|
| Installation, login and return | A clean install works without a repository checkout. Reopen the terminal, switch projects, expire access and recover without losing accepted work. |
| Ownership, GitHub and Google | Reject an incorrect verification token, wrong repository and mismatched property. Verify the correct site, complete a sandbox build and read a real import. |
| BYOK and doctor | Identify missing access, rejected credentials and confirmed quota errors separately. Redact secrets. Demonstrate that unrelated operations still work. |
| Context and research | Trace approved information from a selected document into a brief, then change or withdraw it. Test saved-only research, optional OpenSEO, a fresh lookup and duplicate prevention. |
| Visibility and improvement | Reconcile all supported channels with provider receipts. Show missing answers separately, investigate a citation gap and compare eligible follow-up samples after a verified change. |
| Queue, templates and drafting | Exercise an empty queue, a chosen topic, a proposed update, automatic selection, a project default, an explicit override and an external writer. Check a non-English outline and final draft. |
| Review and recovery | Block an unsupported claim. Review the repaired diff and evidence. A stale approval fails. A resumed request preserves completed steps and charges. |
| Release and revision | Test PR-only and authorized automatic merge. Block failed checks and obsolete previews. Verify the live URL and content, revise the same URL and test rollback on a controlled site. |
| Tracking and reports | Match queries, rankings, traffic, citations, costs and dates to saved observations. Show unavailable or delayed data accurately. Compare dashboard, CLI, REST, MCP and exported totals. |
| Scheduling and isolation | Prove each pause and resume takes effect at the next eligible time. Revoke a grant during a run. Cross-project reads, jobs, exports and writes must fail without disclosing another team's data. |
| Usability and handoff | A first-time user and both coding agents can discover the next action without private instructions, manual ID extraction or database access. |

For every test, record the stage, client, project, expected result, observed result, sanitized evidence and status. Use **passed**, **failed**, **blocked** or **pending**, with a reason and the next check date when relevant. Keep provider delays, indexing, future schedule slots and measurement windows pending until observed. Report CLI readiness, live publication and measured performance separately. Close Stage 60 only when the required tests have passed and the release record identifies exactly what was verified.
