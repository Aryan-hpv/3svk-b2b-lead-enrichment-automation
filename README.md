# 3SVK — Week 1: B2B Lead Enrichment & Automated Verification Funnel

**Task ID:** TSK-DCF9295F · **Due:** 26 December 2026  
**Platform:** Google Sheets + Apps Script (V8) · **Data:** synthetic only

## 1. Run the demo (no paid APIs or configuration)

1. Create a **new blank Google Sheet** at [sheets.google.com](https://sheets.google.com). Name it `3SVK Week 1 - B2B Verification Funnel`.
2. Select **Extensions → Apps Script**. Delete the starter `myFunction` code and paste the full contents of `workflow.gs`. Rename the script file to `workflow` if desired, then save.
3. In the function dropdown choose **runTestPipeline** and click **Run**. Review and grant the Google permissions for your own script. This function creates the demo tabs and runs the offline pipeline.
4. Return to the sheet. It should contain the tabs listed below. Refresh the page to see the **3SVK Workflow** menu. Select **Run test pipeline (offline)** to repeat the demo; the output snapshots will not grow on reruns, while Run_Logs will append.
5. Optionally run **runLogicTests** in Apps Script. It should report 20 passed assertions in the execution log.
6. For submission, share the *synthetic test spreadsheet only* with the reviewer as Viewer, or choose Anyone with the link → Viewer if allowed. Copy its link. Viewers cannot run the bound script; they may make a copy to run the demo.
7. Paste the complete `workflow.gs` code (not just the ZIP link) into the task's Code / Workflow Script box; paste the viewer link or repository link into Demo / Reference Link; adapt the summary in `SUBMISSION_NOTES.md` to reflect what you actually tested.

If using a standalone Apps Script project, add `WF_SPREADSHEET_ID` under Project Settings → Script properties before running. Do not deploy as a web app or install a trigger for this demo.

## 2. Spreadsheet schema

| Tab | Role |
|---|---|
| Raw_Sample_Leads | 18 incoming records (input) |
| Leads_Master | Existing records; 1 synthetic master row (input) |
| Clean_Leads | New, locally valid, non-duplicate staging rows |
| Review_Needed | Incomplete, malformed, duplicate or conflicting rows with reason codes |
| Run_Logs | One aggregate row per completed/failed/skipped locked run |
| Outreach_Pitch_Brief | 5 research-only sample value propositions |
| Verification_Mapping | Internal touchpoint vs public certificate field mapping |

Raw and master use the same 10 headers: Lead_ID, Company, Contact_Role, Email, Website, Organization_Type, Team_Size, Automation_Readiness, Signal, Source. Use organization-level contact roles, not personal names. Paste values only (no formulas). Both input tabs are read-only during normal pipeline execution. Setup seeds only empty tabs; it is intended for a fresh demo, not production. CSV files provide a portable copy of the demo data and expected output.

## 3. Architecture

```text
Raw_Sample_Leads ──┐
                   ├── Normalize + validate
Leads_Master ──────┘         │
                       Build hash sets
                             │
                  ID / email / domain + company
                        ┌────┴────┐
                        │         │
             Valid new record    Invalid / duplicate / conflict
                        │         │
              Deterministic fit   Reason codes
                        │         │
             Optional domain      │
             verification (GET)   │
                        │         │
                 Clean_Leads    Review_Needed
                        └────┬────┘
                            Run_Logs

  Private touchpoints and public certificate schema are separate.
```

- Normalization: NFKC Unicode normalization, whitespace trimming and collapsing, company/contact-role label casing, lowercase email, syntax validation, website/email roots, and a legal-suffix-stripped company key.
- Free mail is excluded from the organization-domain key; an acceptable business website can supply it. Exact valid email remains a duplicate key.
- Master matches by normalized email or domain+company; a stable Lead_ID is also checked. First locally valid incoming record wins; later matching rows require review. Repeated input IDs, even after an invalid row, require review. Different companies sharing a root are not automatically the same entity.
- Invalid rows never reserve an email/domain; a master row with missing identity or conflicting keys causes a fail-closed result.
- Hash sets make matching linear in master + incoming row counts; Sheets access is batched instead of writing cell by cell.
- Output tabs are snapshots, not append-only CRM tables. Raw and master are not automatically changed and duplicate rows do not accumulate across identical reruns. A human should approve clean records before promoting them into Leads_Master. A subsequent run then routes them as master matches.
- ScriptLock guards competing runs from the same project. It does **not** prevent a person from manually editing the sheet or a different Apps Script project from writing. Do not edit inputs/output tabs during execution. Protect output tabs for production use.
- Formula-like text is escaped when written to the sheet. Input formulas cause an explicit failure rather than silently processing unexpected calculated values.

## 4. Transparent readiness / fit score (0–100)

| Dimension | Rule | Maximum |
|---|---|---:|
| Organization fit | EdTech, college, MSME, SaaS, training, workshop sponsor: 30; other: 10 | 30 |
| Team size | 1–9: 10; 10–49: 20; 50+: 25; unknown: 0 | 25 |
| Automation readiness | Low: 10; medium: 20; high: 30; unknown: 0 | 30 |
| Workflow signal | Workshop interest, manual workflows, or partner referral: 15; none: 0 | 15 |

Tier precedence:
- **Workshop_Sponsor:** score ≥70 and workshop signal or organization type training/workshop sponsor.
- **Workflow_Audit:** otherwise score ≥60 and MSME/SaaS or manual-workflow signal.
- **Partner_Referral:** remaining records; may be low-fit research candidates, not an instruction to contact.

Example: Northstar Learning scores 30 + 25 + 30 + 15 = 100 and is tagged Workshop_Sponsor. Scores on invalid rows are diagnostic only and do not override review routing. No financial outcome is predicted and no sales/cold calling is performed.

## 5. Resilience / optional external domain verification

By default `runTestPipeline()` is offline even if a URL is configured. `runPipeline()` is also offline unless a vetted HTTPS provider URL is set. No API keys are included. Configure only under Apps Script → Project Settings → Script properties; do not put keys in sheet cells, logs or Git.

| Property | Default | Purpose |
|---|---|---|
| WF_SPREADSHEET_ID | Current bound spreadsheet | Standalone target |
| WF_LOOKUP_URL | Unset | Approved HTTPS read-only domain lookup endpoint |
| WF_LOOKUP_API_KEY | Unset | Optional bearer token |
| WF_MAX_DAILY_RUNS | 20 | Local max pipeline attempts/day (0 disables, max 100) |
| WF_MAX_DAILY_FETCHES | 50 | Local max network attempts/day (0 disables, max 500) |
| WF_DAILY_COUNTS | Managed by script | UTC-day run and network-attempt counters |

The local UTC-day counters persist in Script Properties before requests. These are **application budgets**, not claims about remaining Google account-wide quota (which uses a different rolling reset and may be shared with other scripts). Official quotas can change. [Google Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas).

The GET contract is `<configured endpoint>?domain=<root>` → JSON `{"status":"verified"}` or `{"status":"not_found"}`. Only an organization domain is sent, no email, company/contact identity, lead ID, touchpoint or certificate data. Do not configure a real provider until its contract and data handling have been reviewed. Only one lookup per domain per run. Redirects disabled. HTTP 429/5xx/transport failures retry up to three total attempts with 1s and 2s exponential delays; Retry-After is respected within the wait budget or deferred. Other HTTP failures and invalid JSON defer without retry. Retry attempts are counted before execution. Deadline guard uses 4 minutes versus Google's documented 6-minute execution cap; UrlFetchApp itself can still block and platform-level timeouts cannot be fully controlled. Local quota exhaustion defers the remaining lookups without treating them as verified. Data-hygiene staging can still complete with deferred statuses.

`LOCAL_SYNTAX_ONLY` means local validation only. `DOMAIN_VERIFIED_BY_PROVIDER` is only a provider's domain result, not proof of a deliverable mailbox, company legitimacy, referral consent or certificate validity. `DOMAIN_NOT_FOUND` and `DEFERRED_*` need further verification before any downstream acceptance.

Daily runs, fetch attempts, row counts, duration and status are logged without contact details or provider payload. Lock contention returns BUSY without touching the spreadsheet. A logging failure or platform termination can leave no final log; consult the Apps Script executions page. Output tabs are not a multi-sheet transaction: on a write failure, disregard staging and rerun with the same input after resolving the issue. Check a successful Run_Logs entry before using any staging result.

## 6. Verification funnel / privacy

`verificationFunnelMapping()` returns two independent schema examples:
- Private operational touchpoint (opaque touchpoint_id, partner_ref, stage, consent_scope, certificate_link null).
- Public PII-free certificate schema (independent certificate_id, program_code, issued_on, status).

The sample certificate is explicitly **DEMO_NOT_ISSUED**. The pipeline cannot create certificates or update certificates.json. Do not publish internal partner/touchpoint IDs, emails, contacts, source notes, or any mapping that permits reidentification. The public verification authority owns actual certificate IDs, issuance, permissions and schema. See [official verification portal](https://3svk-ai-automation.github.io/3svk-ai-automation-certificate-verify/verify.html).

Use only synthetic/public/anonymized B2B inputs; no gated scraping, email sending, cold outreach, personal/sensitive data or commission targets. Reserve public sharing for synthetic demo data. The fictitious free-mail examples are syntax-only and never contacted.

## 7. Expected demo output & testing

18 raw → 9 clean / 9 review. Master stays at 1 row. No network requests are made offline.

| Clean | Review |
|---|---|
| L001, L002, L003, L004, L005, L006, L014, L016, L018 | L007, L008, L009, L010, L011, L012, L013, L015, L017 |

Review reasons include duplicate email and domain+company (master and batch), invalid email, missing company, free-mail without business domain, conflicting website/email domains and invalid team size.

Run local JavaScript tests using Node 18+ (no dependencies):
```sh
node --test tests/workflow.test.cjs
```
The included TEST_RESULTS.txt captures the local execution: 13 passed test cases including 20 embedded pure logic assertions; mocks exercise spreadsheet writes, repeated runs, lock contention, quota exhaustion, retries, non-retryable failures, time budget, provider caching and safe schema validation. **The local mocks are not live Google Apps Script integration tests.** Run the demo in your actual sheet, compare the counts and inspect logs before submitting. The optional provider is mocked only; there is no real external verification endpoint configured.

Known limitations: DNS root extraction uses a limited common multi-label suffix list, not a complete current Public Suffix List (PSL); replace with a vetted PSL-backed resolver for global production accuracy. Email verification is syntactic, not proof of mailbox ownership. No fuzzy matching or automatic master merge. Outputs can be partially refreshed on a write failure; use staged/transactional storage if atomic multi-tab publishing is required. Repeated runs are deterministic with unchanged ordered inputs, configuration and master, except for provider responses and log IDs/timestamps. Local quotas are conservative operational guards, not global account quota gauges.

## 8. GitHub submission alternative

Create a new repository under your account (e.g. `3svk-week1-b2b-workflow`), upload the contents of this folder (not just the ZIP) and commit. Keep workflow.gs, README.md, Outreach_Pitch_Brief.csv and tests visible. Use a public repository with synthetic-only data if permitted or add the reviewer to a private repository. Recommended commit message: `feat: add quota-aware B2B lead enrichment and verification staging`.

References: [Apps Script reference](https://developers.google.com/apps-script/reference), [Lock Service](https://developers.google.com/apps-script/reference/lock), [Quotas](https://developers.google.com/apps-script/guides/services/quotas), [GitHub docs](https://docs.github.com).


## Live Project Demo

(https://docs.google.com/spreadsheets/d/1yvYnBp_tgk0848FocsPOO75CgWtBDZPGgOGnLcwtO0w/edit?usp=sharing)

The demo includes:
- Automated lead processing
- Interactive dashboard
- Clean and review records
- Execution logs
- Project documentation

**To test the workflow:** Select File → Make a copy, open the copied spreadsheet, and run the automation.

