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

**Result.** A score of 97 can still block publication. Neatseo attempts targeted corrections, with up to two model repair rounds and eligible fallback edits. The workflow allows up to eight passes including checks and repairs. It rechecks the resulting text. A remaining blocker requires attention or parks the draft.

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
